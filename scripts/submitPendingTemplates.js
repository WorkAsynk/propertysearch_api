// Run this ONLY after the client has approved the wording in
// docs/WHATSAPP_TEMPLATES_TO_REGISTER.md. Submits the 3 templates in
// scripts/meta_templates_pending_client_approval.json to Meta.
//
// Usage:
//   node scripts/submitPendingTemplates.js            create what's missing
//   node scripts/submitPendingTemplates.js --status    just check, create nothing
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const WABA_ID = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
const TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;
const GRAPH_VERSION = 'v19.0';

if (!WABA_ID || !TOKEN) {
  console.error('Missing WHATSAPP_BUSINESS_ACCOUNT_ID or WHATSAPP_ACCESS_TOKEN in .env');
  process.exit(1);
}

const templates = JSON.parse(fs.readFileSync(path.join(__dirname, 'meta_templates_pending_client_approval.json'), 'utf8'));

async function getExisting(name) {
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/message_templates?fields=name,status,components&name=${encodeURIComponent(name)}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Lookup failed for ${name}: ${data.error?.message || res.statusText}`);
  return (data.data || [])[0] || null;
}

async function createTemplate(payload) {
  const { registryKey, note, ...clean } = payload; // eslint-disable-line no-unused-vars
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/message_templates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(clean),
  });
  const data = await res.json();
  return { ok: res.ok, data };
}

async function main() {
  const statusOnly = process.argv.includes('--status');

  for (const t of templates) {
    const existing = await getExisting(t.name);

    if (!existing) {
      console.log(`\n${t.name}: not on Meta yet.`);
      if (statusOnly) continue;
      const { ok, data } = await createTemplate(t);
      if (ok) console.log(`  OK -> id ${data.id}, status ${data.status}`);
      else console.log(`  FAIL: ${data.error?.message || 'unknown error'}${data.error?.error_user_msg ? ` (${data.error.error_user_msg})` : ''}`);
      if (t.registryKey) console.log(`  Once approved, add "${t.registryKey}": "${t.name}" to the notifications.whatsapp_templates config.`);
      continue;
    }

    const newBody = t.components.find((c) => c.type === 'BODY')?.text;
    const existingBody = existing.components?.find((c) => c.type === 'BODY')?.text;
    if (existingBody === newBody) {
      console.log(`\n${t.name}: already on Meta with this exact wording, status ${existing.status}. Nothing to do.`);
      continue;
    }

    console.log(`\n${t.name}: already exists on Meta (status ${existing.status}) but with DIFFERENT wording than the approved draft.`);
    console.log('Current body:', existingBody);
    console.log('New body:   ', newBody);
    if (t.note) console.log('Note:', t.note);
    console.log(`To update it, delete then recreate (same as ar_mandate_complete_link earlier - Meta's delete is asynchronous, wait a few minutes between the two if the recreate says "language is being deleted"):`);
    console.log(`  curl -s -X DELETE "https://graph.facebook.com/${GRAPH_VERSION}/${WABA_ID}/message_templates?name=${t.name}" -H "Authorization: Bearer \${TOKEN}"`);
    console.log(`  node scripts/submitPendingTemplates.js   # re-run after the delete clears`);
  }

  console.log('\nRe-run with --status in a few minutes to check approval status.');
}

main().catch((err) => {
  console.error('Script failed:', err.message);
  process.exit(1);
});
