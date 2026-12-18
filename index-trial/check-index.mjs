// Read-only check of a crossing record index.
// Compares what the index returns with the records in the project account's
// own repository, and verifies the signature on the indexed copies.
//
//   node check-index.mjs https://<your index>
//
// Options:
//   --tools <dir>   the tools/ folder of this repository, with its packages
//                   installed (default: ../tools)
//   --plc <url>     DID directory (default: https://plc.directory)
//
// If the instance refuses anonymous calls, set HV_CLIENT_KEY and
// HV_CLIENT_SECRET in the environment. They are sent to the index only.
//
// Exit code: 0 all passed, 1 a check failed, 2 the check could not run.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DID = 'did:plc:4xoefmmbsulm4xns3kbb6mnk';
const NSID = 'org.governedcrossing.temp.crossingRecord';
const ENTRY = `at://${DID}/com.whtwnd.blog.entry/3mwucfb56cu2n`;
const NO_RECORD_ENTRY = `at://${DID}/com.whtwnd.blog.entry/2222222222222`;
const RECORDS = { intent: '3mwuctw3bov2g', completion: '3mwuctwkdx62t' };
const GET = 'org.governedcrossing.temp.getCrossingRecord';
const LIST = 'org.governedcrossing.temp.listCrossingRecords';

function stop(message) {
  console.error(`CANNOT RUN: ${message}`);
  process.exit(2);
}

const args = process.argv.slice(2);
function option(name, fallback) {
  const i = args.indexOf(name);
  if (i === -1) return fallback;
  const [, value] = args.splice(i, 2);
  if (!value) stop(`${name} needs a value`);
  return value;
}
const toolsDir = resolve(option('--tools', fileURLToPath(new URL('../tools', import.meta.url))));
const plc = option('--plc', 'https://plc.directory').replace(/\/$/, '');
if (args.length !== 1) stop('usage: node check-index.mjs https://<your index> [--tools <dir>]');

let index;
try {
  index = new URL(args[0]);
} catch {
  stop(`not a web address: ${args[0]}`);
}
if (index.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(index.hostname)) stop('the index address must use https');

if (!existsSync(join(toolsDir, 'lib.mjs'))) stop(`no lib.mjs in ${toolsDir}; pass --tools <dir>`);
if (!existsSync(join(toolsDir, 'node_modules'))) stop(`packages are not installed; run npm ci in ${toolsDir}`);
const lib = await import(pathToFileURL(join(toolsDir, 'lib.mjs')).href);
// Imported by path so that this folder needs no packages of its own.
const fromTools = (path) => import(pathToFileURL(join(toolsDir, 'node_modules', path)).href);
const dagCbor = await fromTools('@ipld/dag-cbor/src/index.js');
const { CID } = await fromTools('multiformats/dist/src/cid.js');
const { sha256 } = await fromTools('multiformats/dist/src/hashes/sha2.js');

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${url} returned ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

const headers = {};
if (process.env.HV_CLIENT_KEY) headers['X-Client-Key'] = process.env.HV_CLIENT_KEY;
if (process.env.HV_CLIENT_SECRET) headers['X-Client-Secret'] = process.env.HV_CLIENT_SECRET;
function ask(method, params) {
  const url = new URL(`/xrpc/${method}`, index);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return getJson(url, headers);
}

// The CID of the whole record, signatures included, as the PDS computes it.
async function recordCid(record) {
  const bytes = dagCbor.encode(lib.toDataModel(record));
  return CID.createV1(dagCbor.code, await sha256.digest(bytes)).toString();
}

const results = [];
async function check(text, run) {
  let problem;
  try {
    problem = await run();
  } catch (e) {
    problem = e.message;
  }
  results.push(!problem);
  console.log(`  ${problem ? 'FAIL' : 'PASS'}  ${text}${problem ? `\n              ${problem}` : ''}`);
}
const differs = (got, expected) => (got === expected ? '' : `expected ${expected}, got ${got}`);

console.log(`Index:   ${index.origin}\nChecked: ${new Date().toISOString()}\n`);

// The reference copies, straight from the project account's repository.
let didDoc;
const reference = {};
try {
  didDoc = await getJson(`${plc}/${DID}`);
  const pds = didDoc.service?.find((s) => s.type === 'AtprotoPersonalDataServer')?.serviceEndpoint;
  if (!pds) throw new Error('the DID document names no PDS');
  for (const [name, rkey] of Object.entries(RECORDS)) {
    reference[name] = await getJson(`${pds.replace(/\/$/, '')}/xrpc/com.atproto.repo.getRecord?repo=${DID}&collection=${NSID}&rkey=${rkey}`);
    if ((await recordCid(reference[name].value)) !== reference[name].cid) throw new Error(`the ${name} from the PDS does not match its own CID`);
  }
} catch (e) {
  stop(`could not load the reference records. ${e.message}`);
}

const uriOf = (name) => `at://${DID}/${NSID}/${RECORDS[name]}`;

await check('both records are listed', async () => {
  const seen = new Set();
  let cursor;
  let pages = 0;
  do {
    const page = await ask(LIST, { limit: 100, ...(cursor ? { cursor } : {}) });
    if (!Array.isArray(page.records)) return 'the answer has no records list';
    page.records.forEach((r) => seen.add(r.uri));
    cursor = page.cursor;
    pages += 1;
  } while (cursor && pages < 20);
  const missing = Object.keys(RECORDS).filter((n) => !seen.has(uriOf(n)));
  console.log(`        (${seen.size} record(s) in the index, all publishers)`);
  return missing.length ? `missing: ${missing.join(', ')}` : '';
});

const indexed = {};
for (const name of Object.keys(RECORDS)) {
  try {
    const answer = await ask(GET, { uri: uriOf(name) });
    if (answer.found) indexed[name] = answer.entry;
  } catch (e) {
    console.log(`        (${name}: ${e.message})`);
  }
  const copy = () => {
    if (!indexed[name]?.record) throw new Error('the index did not return this record');
    return indexed[name];
  };
  await check(`${name}: the index reports the PDS CID`, () => differs(copy().cid, reference[name].cid));
  await check(`${name}: the copy is unaltered`, async () => differs(await recordCid(copy().record), reference[name].cid));
  await check(`${name}: the emitter signature verifies on the copy`, async () => {
    const { record } = copy();
    const sig = (record.signatures ?? []).find((s) => s.$type === lib.SIGNATURE_TYPE && s.role === 'emitter');
    if (!sig) return 'no emitter signature';
    if (record.emittedBy !== DID || sig.key.split('#')[0] !== DID) return 'not signed by the project account';
    const fragment = `#${sig.key.split('#')[1]}`;
    const method = (didDoc.verificationMethod ?? []).find((v) => v.id === sig.key || v.id === fragment);
    if (!method) return `${sig.key} is not in the DID document`;
    const key = lib.publicFromDidKey(method.publicKeyMultibase);
    const ok = lib.verifyCid(await lib.signedCid(record, sig), lib.unb64(sig.signature.$bytes), key);
    return ok ? '' : 'the signature does not verify';
  });
}

const only = (page, uri) => {
  if (!Array.isArray(page.records)) return 'the answer has no records list';
  const uris = page.records.map((r) => r.uri);
  return uris.includes(uri) ? '' : `not returned; got ${uris.length} record(s)`;
};

await check('the intent leads to its completion, and the link CID matches', async () => {
  if (!indexed.intent?.record) return 'the index did not return the intent';
  const { record } = indexed.intent;
  const page = await ask(LIST, { upstream: record.recordId });
  const problem = only(page, uriOf('completion'));
  if (problem) return problem;
  const completion = page.records.find((r) => r.uri === uriOf('completion')).record;
  return differs((await lib.linkCid(record)).toString(), completion.chainReference.cid);
});

await check('the published entry leads to its completion', async () => only(await ask(LIST, { target: ENTRY }), uriOf('completion')));

await check('an entry with no record gives an empty list', async () => {
  const { records } = await ask(LIST, { target: NO_RECORD_ENTRY });
  return Array.isArray(records) && records.length === 0 ? '' : `expected [], got ${JSON.stringify(records)?.slice(0, 120)}`;
});

const failed = results.filter((ok) => !ok).length;
console.log(`\nRESULT: ${failed ? `FAIL (${failed} of ${results.length})` : `PASS (${results.length} of ${results.length})`}`);
process.exitCode = failed ? 1 : 0;
