const path = require('path');
const { randomUUID } = require('crypto');
const { getBucket } = require('../config/gcs');

const SIGNED_URL_TTL_MS = 60 * 60 * 1000; // 1 hour

// Two possible backends, picked by whichever bucket env var is set -
// S3_BUCKET_NAME takes priority (the AWS migration path forward). Every
// exported function below keeps the exact same signature either way, so
// none of the 20+ call sites across the app (uploadBuffer(buffer, folder,
// name, mimetype), etc.) ever need to know or care which one is live.
const useS3 = () => !!process.env.S3_BUCKET_NAME;

// The bucket is private (Public Access Prevention is on, for both backends),
// so every read URL handed to the frontend has to be a short-lived signed
// URL generated on demand - never a bare public URL, which the browser
// would get AccessDenied on for an anonymous request.

// Uploads a buffer under `<folder>/<uuid><ext>` and returns the *object
// path* (not a URL) - that's what callers should store in Postgres. Signed,
// browsable URLs are generated separately, at read time, by getReadUrl()/
// signUrls() below. Same folder convention regardless of backend - S3 has
// no real folders either, just key prefixes, so nothing changes for callers.
async function uploadBuffer(buffer, folder, originalName, mimetype) {
  const ext = path.extname(originalName || '');
  const objectPath = `${folder}/${randomUUID()}${ext}`;

  if (useS3()) {
    const { client, bucketName } = require('../config/s3');
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    await client.send(new PutObjectCommand({ Bucket: bucketName(), Key: objectPath, Body: buffer, ContentType: mimetype }));
    return objectPath;
  }

  await getBucket().file(objectPath).save(buffer, {
    resumable: false,
    contentType: mimetype,
  });

  return objectPath;
}

// Writes a buffer to an *exact* caller-chosen object path (unlike
// uploadBuffer(), which always generates a random name under a folder) -
// for callers that need a deterministic, cacheable path, e.g. a watermarked
// copy keyed by viewer + document version. Same backend switch as everywhere
// else, so callers never need to know which one is live.
async function putBuffer(objectPath, buffer, mimetype) {
  if (useS3()) {
    const { client, bucketName } = require('../config/s3');
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    await client.send(new PutObjectCommand({ Bucket: bucketName(), Key: objectPath, Body: buffer, ContentType: mimetype }));
    return objectPath;
  }

  await getBucket().file(objectPath).save(buffer, {
    resumable: false,
    contentType: mimetype,
  });

  return objectPath;
}

// Accepts whatever shape happens to be stored in the DB - a bare object path
// (new uploads, either backend), a legacy GCS `https://storage.googleapis.com/
// <bucket>/...` URL, a GCS virtual-hosted URL, a `gs://<bucket>/...` URI, or
// an S3 `https://<bucket>.s3.<region>.amazonaws.com/...` URL - and normalizes
// it down to the object path relative to *our* configured bucket. Returns
// null for anything that isn't one of ours (a different bucket, or a fully
// external URL, e.g. a pre-hosted media link added via
// /properties/:id/media) - those are left untouched by the caller rather
// than "signed" into nonsense.
function toObjectPath(stored) {
  if (!stored || typeof stored !== 'string') return null;

  const s3Bucket = process.env.S3_BUCKET_NAME;
  if (s3Bucket) {
    const s3Prefixes = [
      `https://${s3Bucket}.s3.amazonaws.com/`,
      `https://${s3Bucket}.s3.${process.env.AWS_REGION || 'ap-south-1'}.amazonaws.com/`,
      `https://s3.${process.env.AWS_REGION || 'ap-south-1'}.amazonaws.com/${s3Bucket}/`,
    ];
    for (const prefix of s3Prefixes) {
      if (stored.startsWith(prefix)) return decodeURIComponent(stored.slice(prefix.length));
    }
  }

  const bucketName = process.env.GCS_BUCKET_NAME;
  if (bucketName) {
    if (stored.startsWith(`gs://${bucketName}/`)) {
      return stored.slice(`gs://${bucketName}/`.length);
    }

    const pathStylePrefix = `https://storage.googleapis.com/${bucketName}/`;
    if (stored.startsWith(pathStylePrefix)) {
      return decodeURIComponent(stored.slice(pathStylePrefix.length));
    }

    const virtualHostedPrefix = `https://${bucketName}.storage.googleapis.com/`;
    if (stored.startsWith(virtualHostedPrefix)) {
      return decodeURIComponent(stored.slice(virtualHostedPrefix.length));
    }
  }

  // Not an absolute URL at all - treat it as already being a bare object
  // path (the format new uploads store going forward, either backend).
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(stored)) {
    return stored;
  }

  // Some other absolute URL (different bucket, or a fully external host) -
  // not ours to sign.
  return null;
}

// The reusable signing primitive. `objectPath` must already be relative to
// the configured bucket (use toObjectPath()/getReadUrl() if you have a
// stored value that might be in another format).
async function generateSignedReadUrl(objectPath, expiresInMs = SIGNED_URL_TTL_MS) {
  if (useS3()) {
    const { client, bucketName } = require('../config/s3');
    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
    return getSignedUrl(client, new GetObjectCommand({ Bucket: bucketName(), Key: objectPath }), { expiresIn: Math.floor(expiresInMs / 1000) });
  }

  const [url] = await getBucket()
    .file(objectPath)
    .getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + expiresInMs,
    });

  return url;
}

// Takes whatever is stored in the DB for a single file field and returns a
// fresh signed URL - or the original value unchanged if it isn't one of our
// bucket's objects (external URL), or null if signing itself fails (deleted
// object, bad IAM permissions, etc). Never throws - a broken image is far
// better than a 500 on the whole API response.
async function getReadUrl(stored) {
  if (!stored) return stored;

  const objectPath = toObjectPath(stored);
  if (!objectPath) return stored;

  try {
    return await generateSignedReadUrl(objectPath);
  } catch (err) {
    console.error(`[storage] Failed to sign read URL for object "${objectPath}": ${err.message}`);
    return null;
  }
}

// Signs a single field across an array of rows (or a single row) in place,
// concurrently. Returns the same shape it was given - array in, array out;
// object in, object out.
async function signUrls(rowsOrRow, field) {
  if (Array.isArray(rowsOrRow)) {
    return Promise.all(
      rowsOrRow.map(async (row) => (row ? { ...row, [field]: await getReadUrl(row[field]) } : row))
    );
  }
  if (!rowsOrRow) return rowsOrRow;
  return { ...rowsOrRow, [field]: await getReadUrl(rowsOrRow[field]) };
}

// Best-effort delete of a previously uploaded object, given whatever value
// is stored in the DB for it (object path, legacy full URL, or gs:// URI).
// Silently no-ops on values that aren't one of ours (e.g. an externally
// hosted URL added via the "attach pre-hosted media" endpoint) and swallows
// "already gone" errors.
async function deleteObject(stored) {
  const objectPath = toObjectPath(stored);
  if (!objectPath) return;

  if (useS3()) {
    const { client, bucketName } = require('../config/s3');
    const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucketName(), Key: objectPath }));
    } catch (err) {
      if (err.name !== 'NoSuchKey') throw err;
    }
    return;
  }

  try {
    await getBucket().file(objectPath).delete();
  } catch (err) {
    if (err.code !== 404) throw err;
  }
}

// Reads one of our stored objects back as a Buffer (null when it is not ours
// or cannot be read) - e.g. to show stored photos to a model on request.
async function downloadBuffer(stored) {
  const objectPath = toObjectPath(stored);
  if (!objectPath) return null;

  if (useS3()) {
    const { client, bucketName } = require('../config/s3');
    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    try {
      const res = await client.send(new GetObjectCommand({ Bucket: bucketName(), Key: objectPath }));
      const chunks = [];
      for await (const chunk of res.Body) chunks.push(chunk);
      return Buffer.concat(chunks);
    } catch (err) {
      console.error(`[storage] Failed to read object "${objectPath}": ${err.message}`);
      return null;
    }
  }

  try {
    const [buf] = await getBucket().file(objectPath).download();
    return buf;
  } catch (err) {
    console.error(`[storage] Failed to read object "${objectPath}": ${err.message}`);
    return null;
  }
}

module.exports = { uploadBuffer, putBuffer, deleteObject, generateSignedReadUrl, getReadUrl, signUrls, toObjectPath, downloadBuffer };
