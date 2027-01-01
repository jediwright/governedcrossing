// One broken record for each rule the verifier checks, with the exact line that
// must fail. The stored vectors compare only the overall results, so a rule can
// stop working there without a test noticing.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { p256 } from '@noble/curves/p256';
import { RECORD_NSID, SIGNATURE_TYPE, b64, contentDigest, didKeyFromPublic, linkCid, recordCid, signCid, signedCid, unb64 } from './lib.mjs';
import { repeatsContent } from './leak.mjs';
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
    findCompletion: find ?? (async (did, id, cid) => ({ record: records[did]?.find((r) => r.chainReference?.recordId === id && r.chainReference.cid === cid) ?? null, searched: records[did]?.length ?? 0 })),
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
  ['governanceEvent is substrate-crossing', { completion: (c) => { c.governanceEvent = 'gate-check'; } }],
  ['governanceEvent is substrate-crossing', { intent: (i) => { i.governanceEvent = 'gate-check'; } }],
  ['chainDepth is one more than the intent\'s', { completion: (c) => { c.chainDepth = 2; } }],
  ['emittedAt is not in the future', { completion: (c) => { c.emittedAt = '2099-01-01T00:00:00.000Z'; } }],
  ['the gate was not checked after the intent was written', { intent: (i) => { i.crossingIntent.gateCheckedAt = '2026-12-30T17:00:01.001Z'; } }],
  ['the completion is not dated before the crossing it reports', { completion: (c) => { c.crossingCompletion.completedAt = '2026-12-30T17:00:02.001Z'; } }],
  ['the crossing did not complete before crossingGrantHorizon', { intent: (i) => { i.crossingIntent.crossingGrantHorizon = '2026-12-30T17:00:02.001Z'; } }],
  ...['regimeAcknowledgment', 'grantReference', 'sourceDocumentCID'].map((field) => [`crossingIntent.${field} is not empty`, { intent: (i) => { i.crossingIntent[field] = ' '; } }]),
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

test('a signer whose DID document can\'t be read leaves the signature unchecked', async () => {
  const v = await make();
  v.didDocuments = {};
  const out = await verify(v);
  assert.deepEqual([out.signature, out.rules, out.overall], ['NOT CHECKED', 'PASS', 'INCOMPLETE']);
  assert.ok(out.items.signature.every((i) => i.status === 'not checked'));
});

test('an unreadable DID document hides no failure', async () => {
  const wrongSigner = await make();
  wrongSigner.subject.signatures = [await signedBy(wrongSigner.subject, otherKey, `${OTHER}#key`, 'emitter')];
  delete wrongSigner.didDocuments[OTHER];
  fails(await verify(wrongSigner), 'is made by the emittedBy DID');

  const altered = await make();
  altered.subject.signatures.push(await signedBy(altered.subject, otherKey, `${OTHER}#key`, 'counterparty'));
  altered.subject.emittedAt = '2026-12-30T17:00:03.000Z';
  delete altered.didDocuments[OTHER];
  assert.deepEqual([(await verify(altered)).signature, (await verify(altered)).overall], ['FAIL', 'FAIL']);
});

test('caught: a key that is missing from a DID document that can be read, or is no DID key reference', async () => {
  const gone = await make();
  gone.didDocuments[EMITTER] = { id: EMITTER, verificationMethod: [] };
  assert.deepEqual([(await verify(gone)).signature, (await verify(gone)).overall], ['FAIL', 'FAIL']);
  for (const key of ['not-a-did#key', EMITTER, undefined, 7]) {
    const v = await make();
    v.subject.signatures[0].key = key;
    assert.equal((await verify(v)).signature, 'FAIL');
  }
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

test('the content digest of an entry with no title or createdAt uses null', () => {
  const { createdAt, ...undated } = entry;
  assert.equal(contentDigest(undated), createHash('sha256').update('["Test entry","A test entry.",null]').digest('hex'));
  const { title, ...untitled } = entry;
  assert.equal(contentDigest(untitled), createHash('sha256').update('[null,"A test entry.","2026-12-30T17:00:00.000Z"]').digest('hex'));
});

const noted = (out, text) => assert.ok([...out.items.signature, ...out.items.rules].some((i) => i.status === 'note' && i.rule.includes(text)), `expected a note: ${text}`);

test('caught: a $sig field added to a signed record', async () => {
  const v = await make();
  v.subject.$sig = { note: 'Not written by the emitter.' };
  const out = await verify(v);
  fails(out, 'has no $sig field of its own');
  assert.equal(out.signature, 'FAIL');
});

test('fields a signature does not cover, and entries that are not inline signatures, are noted', async () => {
  const v = await make();
  Object.assign(v.subject.signatures[0], { cid: 'not a cid', repository: OTHER });
  v.subject.signatures.push({ $type: 'com.atproto.repo.strongRef', uri: `at://${OTHER}/com.example.proof/x`, cid: v.subject.chainReference.cid });
  const out = await verify(v);
  noted(out, 'also holds cid and repository');
  noted(out, '1 of the entries in signatures');
});

test('caught: content that was not authorized, under another $type or none', async () => {
  for (const $type of ['com.example.other', undefined]) {
    const target = JSON.parse(JSON.stringify({ ...entry, $type, content: 'Something else.' }));
    const out = await verify(await make({ completion: (c) => landed(c, target), targets: { [TARGET]: target } }));
    fails(out, 'the target\'s $type is its collection');
    fails(out, 'the content that landed is what was authorized');
  }
});

test('caught: a record that contains the content that crossed', async () => {
  const content = 'The first line of the entry.\n\nThe second line says "yes".';
  const target = { ...entry, content };
  const intent = (i) => { i.crossingIntent.authorizedContentDigest = contentDigest(target); };
  const edits = { intent, targets: { [TARGET]: target } };
  assert.equal((await verify(await make({ ...edits, completion: (c) => landed(c, target) }))).overall, 'PASS');
  fails(await verify(await make({ ...edits, completion: async (c) => { await landed(c, target); c.note = content; } })), 'no record contains the content');
  fails(await verify(await make({ ...edits, intent: (i) => { intent(i); i.crossingIntent.regimeAcknowledgment = content; }, completion: (c) => landed(c, target) })), 'no record contains the content');
  const alone = await make({ ...edits, completion: async (c) => { await landed(c, target); c.note = content; }, publishIntent: false });
  fails(await verify(alone), 'no record contains the content');
});

test('a short title counts as content only when it is a whole field', () => {
  assert.equal(repeatsContent({ a: 'A test of this' }, { title: 'test', content: '' }), false);
  assert.equal(repeatsContent({ a: ['test'] }, { title: 'test', content: '' }), true);
});

test('caught: the same salt in both records', async () => {
  const { salt } = intentOf(await make());
  fails(await verify(await make({ completion: (c) => { c.salt = salt; } })), 'the two salts differ');
});

test('caught: a recordId that is the address of a copy', async () => {
  fails(await verify(await make({ intent: (i) => { i.recordId = `at://${EMITTER}/${RECORD_NSID}/x`; } })), 'a recordId is not the address of a copy');
});

test('a copy in another repository is checked against the intent in the emitter\'s', async () => {
  const v = await make();
  const out = await verify(v, { repo: OTHER, records: { [OTHER]: [v.subject], [EMITTER]: v.published } });
  assert.equal(out.overall, 'PASS');
  noted(out, `this copy is in the repository of ${OTHER}`);
  assert.ok(out.items.rules.some((i) => i.rule === 'the completion links to this intent' && i.status === 'pass'));
});

test('the result is incomplete when the emitter\'s repository can\'t be searched', async () => {
  const out = await verify(await make(), { find: async () => { throw new Error('unreachable'); } });
  assert.equal(out.overall, 'INCOMPLETE');
  assert.ok(out.items.rules.some((i) => i.status === 'not checked' && i.rule.includes('could not be searched for the intent (unreachable)')));
});

test('a target in someone else\'s repository needs its owner\'s countersignature on the completion', async () => {
  const rule = 'the target is in the emitter\'s repository, or its owner countersigned';
  const uri = `at://${OTHER}/com.whtwnd.blog.entry/theirs`;
  const theirs = () => make({
    intent: (i) => { i.crossingIntent.targetDID = OTHER; },
    completion: (c) => { c.crossingCompletion.crossingTargetURI = uri; },
    targets: { [uri]: entry },
  });
  const v = await theirs();
  fails(await verify(v), rule);
  fails(await verify({ ...v, published: [v.subject] }), rule);

  const signed = await theirs();
  signed.subject.signatures.push(await signedBy(signed.subject, otherKey, `${OTHER}#key`, 'counterparty'));
  assert.equal((await verify(signed)).overall, 'PASS');

  const wrongRole = await theirs();
  wrongRole.subject.signatures.push(await signedBy(wrongRole.subject, otherKey, `${OTHER}#key`, 'institution'));
  fails(await verify(wrongRole), rule);

  const onIntentOnly = await theirs();
  const intent = intentOf(onIntentOnly);
  intent.signatures.push(await signedBy(intent, otherKey, `${OTHER}#key`, 'counterparty'));
  fails(await verify(onIntentOnly), rule);

  const emitterAsOwner = await theirs();
  emitterAsOwner.subject.signatures.push({ ...emitterAsOwner.subject.signatures[0], role: 'counterparty' });
  fails(await verify(emitterAsOwner), rule);

  const forged = await theirs();
  const wrongKey = createHash('sha256').update('governedcrossing test: a forger').digest();
  forged.subject.signatures.push(await signedBy(forged.subject, wrongKey, `${OTHER}#key`, 'counterparty'));
  const out = await verify(forged);
  assert.deepEqual([out.signature, out.overall], ['FAIL', 'FAIL']);
});

test('a status other than asserted is noted', async () => {
  const out = await verify(await make({ completion: (c) => { c.provenanceStatus = 'contested'; c.provenanceStatusBasis = 'Disputed.'; } }));
  assert.equal(out.overall, 'PASS');
  noted(out, 'marks this record as contested');
});

test('a malformed record fails instead of stopping the verifier', async () => {
  for (const damage of [(r) => { r.signatures = 1; }, (r) => { r.signatures = [null]; }, (r) => { r.salt = { $bytes: 1 }; }, (r) => { r.salt = null; }]) {
    const v = await make();
    damage(v.subject);
    assert.equal((await verify(v)).overall, 'FAIL');
  }
});

test('text in a record can\'t control the terminal', async () => {
  const v = await make();
  v.subject.recordId = 'urn:x:\u001b[2J\u001b[8m\nRESULT: PASS';
  const pds = { service: [{ type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example' }] };
  const network = `const v = ${JSON.stringify(v)}; globalThis.fetch = async (u) => new Response(JSON.stringify(
    String(u).includes('did.json') ? { ...v.didDocuments['${EMITTER}'], ...${JSON.stringify(pds)} }
    : String(u).includes('listRecords') ? { records: [] }
    : { value: String(u).includes('whtwnd') ? v.targets['${TARGET}'] : v.subject }));`;
  const run = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(network)}`,
    fileURLToPath(new URL('./verify.mjs', import.meta.url)), `at://${EMITTER}/${RECORD_NSID}/x`], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  assert.ok(!run.stdout.includes('\u001b'));
  assert.deepEqual(run.stdout.match(/^RESULT: .*$/gm), ['RESULT: FAIL']);
});

test('an intent passes once a completion that links to it is published', async () => {
  const v = await make();
  const intent = intentOf(v);
  const out = await verify(v, { record: intent });
  assert.equal(out.overall, 'PASS');
  noted(out, `completion ${v.subject.recordId} links to this intent`);
  assert.equal((await verify(v, { record: intent, records: { [EMITTER]: [intent] } })).overall, 'INCOMPLETE');
  assert.equal((await verify(v, { record: intent, find: async () => { throw new Error('unreachable'); } })).overall, 'INCOMPLETE');
});

test('undefined fields and unregistered signature roles are noted', async () => {
  const v = await make({ completion: (c) => { c.extra = 1; c.crossingCompletion.more = 2; } });
  v.subject.signatures.push(await signedBy(v.subject, otherKey, `${OTHER}#key`, 'observer'));
  const out = await verify(v);
  assert.equal(out.overall, 'PASS');
  noted(out, 'does not define these fields: extra, more');
  noted(out, 'the signature role observer is not registered');
});
