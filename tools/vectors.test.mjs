import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { RECORD_NSID } from './lib.mjs';
import { CASES, VECTOR_DIR, build } from './vectors.mjs';
import { verifyRecord } from './verify-core.mjs';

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
