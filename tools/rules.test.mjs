// One broken record for each rule the verifier checks, with the exact line that
// must fail. The stored vectors compare only the overall results, so a rule can
// stop working there without a test noticing.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { p256 } from '@noble/curves/p256';
import { RECORD_NSID, SIGNATURE_TYPE, b64, contentDigest, didKeyFromPublic, linkCid, recordCid, signCid, signedCid, unb64 } from './lib.mjs';
import { build } from './vectors.mjs';
import { verifyRecord } from './verify-core.mjs';

const EMITTER = 'did:web:emitter.example';
const OTHER = 'did:web:other.example';
const TARGET = `at://${EMITTER}/com.whtwnd.blog.entry/example`;
const otherKey = createHash('sha256').update('governedcrossing test: another key').digest();
const otherDocument = {
  id: OTHER,
  verificationMethod: [{ id: `${OTHER}#key`, type: 'Multikey', controller: OTHER, publicKeyMultibase: didKeyFromPublic(p256.getPublicKey(otherKey, true)).slice('did:key:'.length) }],
};
const entry = { $type: 'com.whtwnd.blog.entry', title: 'Test entry', content: 'A test entry.', createdAt: '2026-12-30T17:00:00.000Z', visibility: 'public' };

const make = async (edits = {}) => {
  const v = await build({ name: '', about: '', expect: {}, ...edits });
  v.didDocuments = { ...v.didDocuments, [OTHER]: otherDocument };
  return v;
};
const intentOf = (v) => v.published.find((r) => r.recordId !== v.subject.recordId);
const signedBy = async (record, key, did, role) => {
  const meta = { $type: SIGNATURE_TYPE, key: did, role };
  return { ...meta, signature: { $bytes: b64(signCid(await signedCid(record, meta), key)) } };
};

/** `records` maps a repository to the records it holds. */
const verify = (v, { record = v.subject, repo = EMITTER, collection = RECORD_NSID, records = { [EMITTER]: v.published }, find } = {}) =>
  verifyRecord({ record, repo, collection }, {
    didDocument: async (did) => { if (!v.didDocuments[did]) throw new Error(`no DID document for ${did}`); return v.didDocuments[did]; },
    getRecord: async (uri) => v.targets[uri] ?? null,
    findRecord: find ?? (async (did, id) => ({ record: records[did]?.find((r) => r.recordId === id) ?? null, searched: records[did]?.length ?? 0 })),
  });
const failed = (out) => [...out.items.signature, ...out.items.rules].filter((i) => i.status === 'fail').map((i) => i.rule);
const fails = (out, rule) => {
  assert.equal(out.overall, 'FAIL');
  assert.ok(failed(out).some((r) => r.includes(rule)), `expected "${rule}" to fail, got: ${failed(out).join(' | ') || 'nothing'}`);
};
const landed = async (c, record) => { c.crossingCompletion.crossingTargetCID = (await recordCid(record)).toString(); };

// [rule, { intent, completion }]. Changes are made before signing, so only the rule can fail.
const COMPLETION_CASES = [
  ['recordType is a registered value', { completion: (c) => { c.recordType = 'crossing'; } }],
  ['governanceEvent is a registered value', { completion: (c) => { c.governanceEvent = 'crossing'; } }],
  ['boundType is a registered value', { completion: (c) => { c.boundType = 'private'; } }],
  ['provenanceStatus is a registered value', { completion: (c) => { c.provenanceStatus = 'verified'; } }],
  ['lineageAnchorType is author-declared', { completion: (c) => { c.lineageAnchorType = 'witness-signed'; } }],
  ['crossingIntent is present only on a crossing-intent', { completion: (c) => { c.crossingIntent = {}; } }],
  ['crossing-intent: crossingIntent is present only on a crossing-intent', { intent: (i) => { delete i.crossingIntent; } }],
  ['crossingCompletion is present only on a crossing-completion', { completion: (c) => { delete c.crossingCompletion; } }],
  ['crossing-intent: crossingCompletion is present only', { intent: (i) => { i.crossingCompletion = {}; } }],
  ['a completion names its intent', { completion: (c) => { delete c.chainReference; } }],
  ['chainDepth and lineageAnchorType accompany chainReference', { completion: (c) => { delete c.chainDepth; } }],
  ['chainDepth and lineageAnchorType accompany chainReference', { completion: (c) => { delete c.lineageAnchorType; } }],
  ['provenanceStatusBasis is present', { completion: (c) => { c.provenanceStatus = 'confirmed'; } }],
  ['supersededBy is present', { completion: (c) => { c.provenanceStatus = 'superseded'; c.provenanceStatusBasis = 'Replaced.'; } }],
  ['salt is at least 16 bytes', { completion: (c) => { c.salt = { $bytes: b64(new Uint8Array(15)) }; } }],
  ['declaredBoundType equals boundType', { intent: (i) => { i.crossingIntent.declaredBoundType = 'attestation'; } }],
  ['the crossing completed', { completion: (c) => { c.crossingCompletion.crossingOutcome = 'failed'; } }],
  ['the linked record is a crossing-intent', { intent: (i) => { i.recordType = 'provenance'; delete i.crossingIntent; } }],
  ['both records have the same emitter', { intent: (i) => { i.emittedBy = OTHER; } }],
  ['both records make the same exposure claim', { intent: (i) => { i.boundType = 'attestation'; } }],
  ['the completion is not dated before the intent', { completion: (c) => { c.emittedAt = '2020-01-01T00:00:00.000Z'; } }],
  ['the completion is not dated before the intent', { completion: (c) => { c.crossingCompletion.completedAt = '2020-01-01T00:00:00.000Z'; } }],
  ['the target is in the authorized repository and collection', { intent: (i) => { i.crossingIntent.targetDID = OTHER; } }],
  ['the target is in the authorized repository and collection', { intent: (i) => { i.crossingIntent.targetLexicon = 'com.example.note'; } }],
  ...['identityCustodyClass', 'crossingType', 'declaredBoundType', 'recallSemantics', 'gateResult'].map((field) =>
    [`crossingIntent.${field} is a registered value`, { intent: (i) => { i.crossingIntent[field] = 'unregistered'; } }]),
];

for (const [rule, edits] of COMPLETION_CASES) {
  test(`caught: ${rule} (${Object.values(edits)[0].toString().match(/\{ (.*) \}/)[1]})`, async () => fails(await verify(await make(edits)), rule));
}

test('the unchanged pair passes, so each case above fails for its own reason', async () => {
  assert.equal((await verify(await make())).overall, 'PASS');
});

test('caught: the recordId in chainReference is not the intent\'s, whatever the CID says', async () => {
  const v = await make({ completion: (c) => { c.chainReference.recordId = 'urn:uuid:another'; } });
  fails(await verify(v, { find: async () => ({ record: intentOf(v), searched: 1 }) }), 'the completion links to this intent');
});

test('caught: no emitter signature, on either check', async () => {
  const v = await make();
  delete v.subject.signatures;
  const out = await verify(v);
  fails(out, 'carries an emitter signature');
  assert.deepEqual([out.signature, out.rules], ['FAIL', 'FAIL']);
});

test('caught: an emitter signature made by someone other than emittedBy', async () => {
  const v = await make();
  v.subject.signatures = [await signedBy(v.subject, otherKey, `${OTHER}#key`, 'emitter')];
  fails(await verify(v), 'is made by the emittedBy DID');
});

test('caught: a high-S signature', async () => {
  const v = await make();
  const bytes = unb64(v.subject.signatures[0].signature.$bytes);
  const s = BigInt(`0x${Buffer.from(bytes.slice(32)).toString('hex')}`);
  const high = Buffer.from((p256.CURVE.n - s).toString(16).padStart(64, '0'), 'hex');
  v.subject.signatures[0].signature.$bytes = b64(Buffer.concat([bytes.slice(0, 32), high]));
  fails(await verify(v), 'verifies (P-256)');
});

test('caught: the signature\'s key or role changed after signing', async () => {
  for (const change of [{ role: 'institution' }, { key: `${OTHER}#key` }]) {
    const v = await make();
    Object.assign(v.subject.signatures[0], change);
    assert.equal((await verify(v)).signature, 'FAIL');
  }
});

test('a countersignature is checked, and a bad one fails', async () => {
  const v = await make();
  v.subject.signatures.push(await signedBy(v.subject, otherKey, `${OTHER}#key`, 'counterparty'));
  assert.equal((await verify(v)).overall, 'PASS');
  v.subject.signatures[1] = await signedBy({ ...v.subject, emittedAt: '2026-12-31T00:00:00.000Z' }, otherKey, `${OTHER}#key`, 'counterparty');
  assert.equal((await verify(v)).signature, 'FAIL');
});

test('caught: a record in another collection', async () => {
  fails(await verify(await make(), { collection: 'com.example.other' }), `collection is ${RECORD_NSID}`);
});

test('the link CID ignores signatures, status and $type, and nothing else', async () => {
  const intent = intentOf(await make());
  const before = (await linkCid(intent)).toString();
  const same = { ...intent, signatures: [], provenanceStatus: 'superseded', provenanceStatusBasis: 'x', supersededBy: 'urn:x:y', $type: 'a.b.c', crossingIntent: { ...intent.crossingIntent, $type: 'a.b.c#d' } };
  assert.equal((await linkCid(same)).toString(), before);
  for (const key of Object.keys(intent).filter((k) => !['signatures', 'provenanceStatus', '$type'].includes(k))) {
    const { [key]: dropped, ...rest } = intent;
    assert.notEqual((await linkCid(rest)).toString(), before, key);
  }
});

test('the content digest of an entry with no createdAt uses null', () => {
  const { createdAt, ...undated } = entry;
  assert.equal(contentDigest(undated), createHash('sha256').update('["Test entry","A test entry.",null]').digest('hex'));
});
