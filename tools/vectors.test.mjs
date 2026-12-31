import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { RECORD_NSID } from './lib.mjs';
import { CASES, VECTOR_DIR, build } from './vectors.mjs';
import { verifyRecord } from './verify-core.mjs';
import { findLeaks, findNotes } from './leak.mjs';
import { parseEntry } from './entry.mjs';

const vectors = readdirSync(VECTOR_DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(VECTOR_DIR, f), 'utf8')));

export const offline = (v) => ({
  didDocument: async (did) => { if (!v.didDocuments[did]) throw new Error(`no DID document for ${did}`); return v.didDocuments[did]; },
  getRecord: async (uri) => v.targets[uri] ?? null,
  findRecord: async (_did, recordId) => ({ record: v.published.find((r) => r.recordId === recordId) ?? null, searched: v.published.length }),
  findCompletion: async (_did, recordId, cid) => ({
    record: v.published.find((r) => r.chainReference?.recordId === recordId && r.chainReference.cid === cid) ?? null, searched: v.published.length,
  }),
});

for (const v of vectors) {
  test(`${v.name}: ${v.about}`, async () => {
    const { signature, rules, target, overall, items } = await verifyRecord({ record: v.subject, repo: v.repository, collection: RECORD_NSID }, offline(v));
    assert.deepEqual({ signature, rules, target, overall }, v.expect, JSON.stringify(items.rules.filter((i) => i.status === 'fail')));
  });
}

test('the stored vectors are what vectors.mjs builds', async () => {
  for (const c of CASES) {
    assert.deepEqual(vectors.find((v) => v.name === c.name), JSON.parse(JSON.stringify(await build(c))), c.name);
  }
});

test('the leak search finds a source in any field, with or without its scheme', () => {
  const source = {
    sourceDocumentURI: 'automerge:sourceaddress', sourceDocumentCID: 'headnumber1,headnumber2', grantReference: 'keyhive:holderidentifier:read',
    sourceLineage: [{ documentURI: 'at:space/did:plc:abc/x.y.z/key', documentCID: 'lineagehead' }],
  };
  assert.deepEqual(findLeaks(source, { title: 'Nothing here' }), []);
  for (const text of ['see automerge:sourceaddress', 'sourceaddress', 'headnumber2', 'holderidentifier', 'at:space/did:plc:abc/x.y.z/key/more', 'lineagehead']) {
    assert.notDeepEqual(findLeaks(source, { a: [{ b: text }] }), [], text);
  }
});

test('the leak search finds a space and the people in its address, but not the emitter', () => {
  const [owner, author] = ['did:web:owner.example', 'did:web:author.example'];
  const source = { sourceDocumentURI: `at:space/${owner}/com.example.space/team/${author}/com.example.skill/one` };
  for (const text of [owner, author, `at:space/${owner}/com.example.space/team`]) {
    assert.notDeepEqual(findLeaks(source, { grantorDID: text }, 'did:web:emitter.example'), [], text);
  }
  assert.deepEqual(findLeaks(source, { emittedBy: author }, author), []);
});

const rulesWith = async (privateIntent) => {
  const v = vectors.find((x) => x.name === 'completion-alone');
  const input = { record: v.subject, repo: v.repository, collection: RECORD_NSID, privateIntent };
  return verifyRecord(input, { ...offline(v), findRecord: async () => { throw new Error('a private intent is not looked up'); } });
};
const pairedIntent = () => structuredClone(vectors.find((x) => x.name === 'valid-pair').published.find((r) => r.recordType === 'crossing-intent'));

test('a private intent is checked against a completion published alone', async () => {
  const out = await rulesWith(pairedIntent());
  assert.equal(out.overall, 'PASS');
  for (const rule of ['the completion links to this intent', 'the content that landed is what was authorized']) {
    assert.equal(out.items.rules.find((r) => r.rule === rule)?.status, 'pass', rule);
  }
});

test('a private intent that was altered, or belongs to another crossing, fails', async () => {
  const altered = pairedIntent();
  altered.crossingIntent.sourceDocumentURI = 'automerge:somethingelse';
  const out = await rulesWith(altered);
  assert.deepEqual([out.signature, out.rules], ['FAIL', 'FAIL']);
  const other = pairedIntent();
  other.recordId = 'urn:uuid:00000000-0000-4000-8000-00000000ffff';
  assert.equal((await rulesWith(other)).rules, 'FAIL');
});

test('an entry file needs a title and content', () => {
  assert.deepEqual(parseEntry('# A title\r\n\r\nOne.\r\n\r\nTwo.\r\n'), { title: 'A title', content: 'One.\n\nTwo.' });
  for (const bad of ['', 'No heading\n\nText', '# Only a title\n', '## Second level\n\nText']) assert.throws(() => parseEntry(bad), undefined, bad);
});

test('the notes search finds a repeated line, whatever its spacing', () => {
  const entry = { title: 'A title', content: 'Some text. The client asked us\nto wait until March. More.' };
  assert.deepEqual(findNotes('short\n  The client  asked us to wait until March.', entry), ['The client asked us to wait until March.']);
  assert.deepEqual(findNotes('Something else that is not in the entry', entry), []);
});
