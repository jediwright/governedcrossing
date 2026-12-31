// Read-only. Fetches a published crossing record and checks it from the
// network: its signatures, the CONFORMANCE.md rules, and, for a completion,
// its intent and the record that crossed.
//
//   npm run verify -- at://<did>/org.governedcrossing.temp.crossingRecord/<rkey>
//
// To check an intent that its emitter gave you privately against a published
// completion. The file is read locally and is not sent anywhere:
//
//   npm run verify -- at://<completion> --intent <file>
//
// No sign-in. Uses the same encoding code as the other tools in this folder, so
// it is a way to reproduce the check, not an independent implementation.

import { RECORD_NSID, flag, option, readJson } from './lib.mjs';
import { verifyRecord } from './verify-core.mjs';

// Records hold text written by other people. Control characters in it could change what the terminal shows.
const say = (line) => console.log(line.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '\uFFFD'));

const AT_URI = /^at:\/\/(did:[a-z]+:[^/]+)\/([^/]+)\/([^/]+)$/;
const uri = process.argv[2];
const m = uri?.match(AT_URI);
if (!m) {
  console.error('Usage: npm run verify -- at://<did>/<collection>/<record key> [--intent <file>]');
  process.exit(2);
}
const [, repo, collection] = m;
let privateIntent = null;
if (flag('intent')) {
  try {
    privateIntent = readJson(option('intent', ''));
    if (privateIntent?.recordType !== 'crossing-intent') throw new Error('it is not a crossing-intent record');
  } catch (e) {
    console.error(`The intent file could not be used: ${e.message}`);
    process.exit(2);
  }
}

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

/** The first record in the emitter's collection that `test` accepts. */
async function search(did, test) {
  const pds = await pdsOf(did);
  let searched = 0;
  let cursor;
  do {
    const query = new URLSearchParams({ repo: did, collection: RECORD_NSID, limit: '100', ...(cursor ? { cursor } : {}) });
    const page = await getJson(`${pds}/xrpc/com.atproto.repo.listRecords?${query}`);
    const records = page.records ?? [];
    searched += records.length;
    const hit = records.find((r) => test(r.value ?? {}));
    if (hit) return { record: hit.value, searched };
    cursor = records.length ? page.cursor : undefined;
  } while (cursor);
  return { record: null, searched };
}

const findRecord = (did, recordId) => search(did, (r) => r.recordId === recordId);
const findCompletion = (did, recordId, cid) => search(did, (r) => r.recordType === 'crossing-completion' && r.emittedBy === did
  && r.chainReference?.recordId === recordId && r.chainReference?.cid === cid);

const record = await getRecord(uri);
if (!record) {
  console.error(`${uri} was not found.`);
  process.exit(1);
}
say(uri);
say(`  record ${record.recordId}, ${record.recordType}, emitted by ${record.emittedBy}`);
if (privateIntent && record.recordType !== 'crossing-completion') {
  console.error('--intent needs the address of a completion.');
  process.exit(2);
}
if (privateIntent) console.log('  checked with a private intent from a file');
const out = await verifyRecord({ record, repo, collection, privateIntent }, { didDocument, getRecord, findRecord, findCompletion });
for (const [name, items] of Object.entries(out.items)) {
  console.log(`\n${name}`);
  for (const i of items) say(`  ${i.status.toUpperCase()}  ${i.rule}${i.status === 'fail' && i.detail ? `  [${i.detail}]` : ''}`);
}
console.log(`\nSignature: ${out.signature}\nRules:     ${out.rules}`);
say(`Target:    ${out.target}  (${out.targetDetail})`);
console.log(`\nRESULT: ${out.overall}`);
process.exit({ PASS: 0, FAIL: 1, INCOMPLETE: 3 }[out.overall]);
