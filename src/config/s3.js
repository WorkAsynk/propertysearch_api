const { S3Client } = require('@aws-sdk/client-s3');

// No access key/secret here on purpose - the EC2 instance has an IAM role
// (instance profile) scoped to just this bucket, and the SDK's default
// credential provider chain picks that up automatically. Nothing to rotate,
// nothing in .env to leak.
const client = new S3Client({ region: process.env.AWS_REGION || 'ap-south-1' });

// Resolved lazily, same reason as config/gcs.js's getBucket(): don't crash
// the whole server on boot just because S3_BUCKET_NAME isn't set yet.
function bucketName() {
  if (!process.env.S3_BUCKET_NAME) {
    const err = new Error('S3_BUCKET_NAME is not set - required to upload/delete files in S3');
    err.statusCode = 500;
    throw err;
  }
  return process.env.S3_BUCKET_NAME;
}

module.exports = { client, bucketName };
