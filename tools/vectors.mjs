// Builds the test vectors in vectors/. Everything is signed with a throwaway
// key made from a fixed string, so the output is the same on every run. The
// key and the fixed salts are for tests only.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { p256 } from '@noble/curves/p256';
import { RECORD_NSID, SIGNATURE_TYPE, b64, contentDigest, didKeyFromPublic, linkCid, recordCid, signCid, signedCid } from './lib.mjs';

export const VECTOR_DIR = join(dirname(fileURLToPath(import.meta.url)), 'vectors');
const EMITTER = 'did:web:emitter.example';
const TARGET = `at://${EMITTER}/com.whtwnd.blog.entry/example`;
const bytes = (label) => createHash('sha256').update(`governedcrossing test vector: ${label}`).digest();
const secret = bytes('emitter key');
const didDocument = (id, key) => ({
  id,
  verificationMethod: [{
    id: `${id}#governedcrossing`,
    type: 'Multikey',
    controller: id,
    publicKeyMultibase: didKeyFromPublic(p256.getPublicKey(key, true)).slice('did:key:'.length),
  }],
});
const OWNER = 'did:web:owner.example';
const ownerSecret = bytes('owner key');
const didDocuments = { [EMITTER]: didDocument(EMITTER, secret) };
const withOwner = { ...didDocuments, [OWNER]: didDocument(OWNER, ownerSecret) };

const entry = {
  $type: 'com.whtwnd.blog.entry', title: 'Test entry', content: 'A test entry.', createdAt: '2026-12-30T17:00:00.000Z', visibility: 'public',
};

const OWNED = `at://${OWNER}/com.whtwnd.blog.entry/example`;
const NOTE = `at://${EMITTER}/com.example.note/example`;
const note = { $type: 'com.example.note', text: 'A test note.' };

async function signature(record, did, role, key) {
  const meta = { $type: SIGNATURE_TYPE, key: `${did}#governedcrossing`, role };
  return { ...meta, signature: { $bytes: b64(signCid(await signedCid(record, meta), key)) } };
}

async function sign(record) {
  const signatures = [await signature(record, record.emittedBy, 'emitter', record.emittedBy === OWNER ? ownerSecret : secret)];
  return { ...record, signatures };
}

const common = {
  $type: RECORD_NSID, emittedBy: EMITTER, provenanceStatus: 'asserted', governanceEvent: 'substrate-crossing',
  boundType: 'exposure-unbounded', lineageAnchorType: 'author-declared',
};

async function baseIntent() {
  return {
    ...common,
    recordId: 'urn:uuid:00000000-0000-4000-8000-000000000001',
    recordType: 'crossing-intent',
    emittedAt: '2026-12-30T17:00:01.000Z',
    crossingIntent: {
      grantorDID: EMITTER,
      targetDID: EMITTER,
      identityCustodyClass: 'provider-custodied',
      sourceDocumentURI: 'automerge:testsource',
      sourceDocumentCID: 'testheads',
      authorizedContentDigest: contentDigest(entry),
      targetLexicon: 'com.whtwnd.blog.entry',
      targetService: 'https://pds.example',
      crossingType: 'publication',
      regimeAcknowledgment: 'Publishing places this entry outside the source document\'s access controls.',
      declaredBoundType: 'exposure-unbounded',
      recallSemantics: 'propagated-request',
      crossingTimeoutHorizon: '2026-12-30T17:02:00.000Z',
      grantReference: 'test:grant:read',
      gateResult: 'pass',
      gateCheckedAt: '2026-12-30T17:00:00.500Z',
    },
    salt: { $bytes: b64(bytes('intent salt')) },
  };
}

async function baseCompletion() {
  return {
    ...common,
    recordId: 'urn:uuid:00000000-0000-4000-8000-000000000002',
    recordType: 'crossing-completion',
    emittedAt: '2026-12-30T17:00:02.000Z',
    chainDepth: 1,
    crossingCompletion: {
      crossingTargetURI: TARGET,
      crossingTargetCID: (await recordCid(entry)).toString(),
      completedAt: '2026-12-30T17:00:02.000Z',
      crossingOutcome: 'completed',
    },
    salt: { $bytes: b64(bytes('completion salt')) },
  };
}

/** Changes are made before signing, except afterSigning. */
export async function build({ name, about, expect, intent: editIntent, completion: editCompletion, afterSigning, targets, countersign = false, publishIntent = true, documents = didDocuments, intentIsSubject = false }) {
  const i = await baseIntent();
  await editIntent?.(i);
  const intent = await sign(i);
  const c = await baseCompletion();
  c.chainReference = { recordId: intent.recordId, cid: (await linkCid(intent)).toString() };
  await editCompletion?.(c);
  const completion = await sign(c);
  if (countersign) completion.signatures.push(await signature(completion, OWNER, 'counterparty', ownerSecret));
  afterSigning?.({ intent, completion });
  return { name, about, expect, subject: intentIsSubject ? intent : completion, repository: EMITTER, published: intentIsSubject ? [intent] : publishIntent ? [intent, completion] : [completion], targets: targets ?? { [TARGET]: entry }, didDocuments: documents };
}

const PASS = { signature: 'PASS', rules: 'PASS', target: 'PASS', overall: 'PASS' };
const RULES = { signature: 'PASS', rules: 'FAIL', target: 'PASS', overall: 'FAIL' };

export const CASES = [
  { name: 'valid-pair', about: 'A correct intent and completion.', expect: PASS },
  { name: 'completion-alone', about: 'The intent is not published. Allowed, and noted.', expect: PASS, publishIntent: false },
  { name: 'altered-after-signing', about: 'The completion was changed after it was signed.', expect: { ...PASS, signature: 'FAIL', overall: 'FAIL' }, afterSigning: ({ completion }) => { completion.emittedAt = '2026-12-30T17:00:03.000Z'; } },
  { name: 'missing-salt', about: 'The completion has no salt.', expect: RULES, completion: (c) => { delete c.salt; } },
  { name: 'exposure-overclaim', about: 'A public write that claims attestation.', expect: RULES, intent: (i) => { i.boundType = 'attestation'; i.crossingIntent.declaredBoundType = 'attestation'; }, completion: (c) => { c.boundType = 'attestation'; } },
  { name: 'blocked-gate', about: 'The gate blocked, so nothing may be published.', expect: RULES, intent: (i) => { i.crossingIntent.gateResult = 'blocked'; } },
  { name: 'not-an-intent', about: 'The completion links to a record that is not an intent.', expect: RULES, intent: (i) => { i.recordType = 'provenance'; i.governanceEvent = 'action-provenance'; delete i.crossingIntent; } },
  { name: 'completion-before-intent', about: 'The completion is dated before its intent.', expect: RULES, completion: (c) => { c.emittedAt = '2020-01-01T00:00:00.000Z'; c.crossingCompletion.completedAt = c.emittedAt; } },
  { name: 'wrong-link', about: 'The link CID is not the CID of the intent.', expect: RULES, completion: (c) => { c.chainReference.cid = c.crossingCompletion.crossingTargetCID; } },
  {
    name: 'unrelated-target', about: 'The completion names a record in another repository.', expect: { ...RULES, target: 'CHANGED' },
    completion: (c) => { c.crossingCompletion.crossingTargetURI = 'at://did:web:other.example/app.bsky.feed.post/x'; },
    targets: { 'at://did:web:other.example/app.bsky.feed.post/x': { $type: 'app.bsky.feed.post', text: 'Unrelated', createdAt: '2026-12-30T17:00:00.000Z' } },
  },
  {
    name: 'landed-differs', about: 'What landed is not what the intent authorized.', expect: RULES,
    completion: async (c) => { c.crossingCompletion.crossingTargetCID = (await recordCid({ ...entry, content: 'Something else.' })).toString(); },
    targets: { [TARGET]: { ...entry, content: 'Something else.' } },
  },
  { name: 'target-edited', about: 'The target was edited after the crossing.', expect: { ...PASS, target: 'CHANGED', overall: 'INCOMPLETE' }, targets: { [TARGET]: { ...entry, content: 'Edited later.' } } },
  { name: 'source-missing', about: 'The intent does not name its source.', expect: RULES, intent: (i) => { delete i.crossingIntent.sourceDocumentURI; } },
  {
    name: 'no-digest-rule', about: 'No digest rule is defined for the target lexicon, so the content is not compared.', expect: { ...PASS, overall: 'INCOMPLETE' },
    intent: (i) => { i.crossingIntent.targetLexicon = 'com.example.note'; },
    completion: async (c) => { c.crossingCompletion.crossingTargetURI = NOTE; c.crossingCompletion.crossingTargetCID = (await recordCid(note)).toString(); },
    targets: { [NOTE]: note },
  },
  {
    name: 'strangers-target', about: 'The target is in someone else\'s repository, and its owner did not countersign.', expect: RULES, documents: withOwner,
    intent: (i) => { i.crossingIntent.targetDID = OWNER; }, completion: (c) => { c.crossingCompletion.crossingTargetURI = OWNED; }, targets: { [OWNED]: entry },
  },
  {
    name: 'countersigned-target', about: 'The target is in someone else\'s repository, and its owner countersigned the completion.', expect: PASS, documents: withOwner, countersign: true,
    intent: (i) => { i.crossingIntent.targetDID = OWNER; }, completion: (c) => { c.crossingCompletion.crossingTargetURI = OWNED; }, targets: { [OWNED]: entry },
  },
  {
    name: 'signer-unreadable', about: 'The owner countersigned, but the owner\'s DID document can\'t be read.', expect: { ...PASS, signature: 'NOT CHECKED', overall: 'INCOMPLETE' }, countersign: true,
    intent: (i) => { i.crossingIntent.targetDID = OWNER; }, completion: (c) => { c.crossingCompletion.crossingTargetURI = OWNED; }, targets: { [OWNED]: entry },
  },
  { name: 'different-emitters', about: 'The completion names an intent that someone else emitted.', expect: RULES, documents: withOwner, intent: (i) => { i.emittedBy = OWNER; } },
  { name: 'intent-without-completion', about: 'An intent is published, and no completion links to it.', expect: { ...PASS, target: 'n/a', overall: 'INCOMPLETE' }, intentIsSubject: true },
  { name: 'target-deleted', about: 'The target no longer exists.', expect: { ...PASS, target: 'NOT FOUND', overall: 'INCOMPLETE' }, targets: {} },
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(VECTOR_DIR, { recursive: true });
  for (const c of CASES) writeFileSync(join(VECTOR_DIR, `${c.name}.json`), JSON.stringify(await build(c), null, 2) + '\n');
  console.log(`${CASES.length} vectors written to ${VECTOR_DIR}`);
}
