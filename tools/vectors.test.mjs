import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { RECORD_NSID } from './lib.mjs';
import { CASES, VECTOR_DIR, build } from './vectors.mjs';
import { verifyRecord } from './verify-core.mjs';
import { findLeaks } from './leak.mjs';

const vectors = readdirSync(VECTOR_DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(VECTOR_DIR, f), 'utf8')));

export const offline = (v) => ({
  didDocument: async (did) => { if (!v.didDocuments[did]) throw new Error(`no DID document for ${did}`); return v.didDocuments[did]; },
  getRecord: async (uri) => v.targets[uri] ?? null,
  findRecord: async (_did, recordId) => ({ record: v.published.find((r) => r.recordId === recordId) ?? null, searched: v.published.length }),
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
