// Read-only. Fetches a published crossing record and checks it from the
// network: its signatures, the CONFORMANCE.md rules, and, for a completion,
// its intent and the record that crossed.
//
//   npm run verify -- at://<did>/org.governedcrossing.temp.crossingRecord/<rkey>
//
// No sign-in. Uses the same encoding code as the other tools in this folder, so
// it is a way to reproduce the check, not an independent implementation.

import { RECORD_NSID } from './lib.mjs';
import { verifyRecord } from './verify-core.mjs';

const AT_URI = /^at:\/\/(did:[a-z]+:[^/]+)\/([^/]+)\/([^/]+)$/;
const uri = process.argv[2];
const m = uri?.match(AT_URI);
if (!m) {
  console.error('Usage: npm run verify -- at://<did>/<collection>/<record key>');
  process.exit(2);
}
const [, repo, collection] = m;

async function getJson(url) {
  const res = await fetch(url);
  if (res.ok) return res.json();
  const error = new Error(`${url} returned ${res.status}`);
  error.code = (await res.json().catch(() => ({}))).error;
  throw error;
}

const documents = new Map();
async function didDocument(id) {
  if (!documents.has(id)) {
    if (id.startsWith('did:plc:')) documents.set(id, await getJson(`https://plc.directory/${id}`));
    else if (id.startsWith('did:web:')) documents.set(id, await getJson(`https://${id.slice(8).replace(/:/g, '/')}/.well-known/did.json`));
    else throw new Error(`unsupported DID method: ${id}`);
  }
  return documents.get(id);
}

async function pdsOf(did) {
  const svc = ((await didDocument(did)).service ?? []).find((s) => s.type === 'AtprotoPersonalDataServer');
  if (!svc) throw new Error('the DID document names no PDS');
  return svc.serviceEndpoint.replace(/\/$/, '');
}

async function getRecord(at) {
  const parts = at.match(AT_URI);
  if (!parts) throw new Error(`${at} is not a record address with a DID`);
  const [, did, coll, rkey] = parts;
  try {
    const query = new URLSearchParams({ repo: did, collection: coll, rkey });
    return (await getJson(`${await pdsOf(did)}/xrpc/com.atproto.repo.getRecord?${query}`)).value;
  } catch (e) {
    if (e.code === 'RecordNotFound') return null;
    throw e;
  }
}

async function findRecord(did, recordId) {
  const pds = await pdsOf(did);
  let searched = 0;
  let cursor;
  do {
    const query = new URLSearchParams({ repo: did, collection: RECORD_NSID, limit: '100', ...(cursor ? { cursor } : {}) });
    const page = await getJson(`${pds}/xrpc/com.atproto.repo.listRecords?${query}`);
    const records = page.records ?? [];
    searched += records.length;
    const hit = records.find((r) => r.value?.recordId === recordId);
    if (hit) return { record: hit.value, searched };
    cursor = records.length ? page.cursor : undefined;
  } while (cursor);
  return { record: null, searched };
}

const record = await getRecord(uri);
if (!record) {
  console.error(`${uri} was not found.`);
  process.exit(1);
}
console.log(`${uri}\n  record ${record.recordId}, ${record.recordType}, emitted by ${record.emittedBy}`);
const out = await verifyRecord({ record, repo, collection }, { didDocument, getRecord, findRecord });
for (const [name, items] of Object.entries(out.items)) {
  console.log(`\n${name}`);
  for (const i of items) console.log(`  ${i.status.toUpperCase()}  ${i.rule}${i.status === 'fail' && i.detail ? `  [${i.detail}]` : ''}`);
}
console.log(`\nSignature: ${out.signature}\nRules:     ${out.rules}\nTarget:    ${out.target}  (${out.targetDetail})`);
console.log(`\nRESULT: ${out.overall}`);
process.exit({ PASS: 0, FAIL: 1, INCOMPLETE: 3 }[out.overall]);
