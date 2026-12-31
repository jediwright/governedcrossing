// The CONFORMANCE.md rules that can be checked from a published record alone,
// or from a completion and its intent. Used by checks.mjs before publishing
// and by verify-core.mjs afterwards.

import { Lexicons, jsonToLex } from '@atproto/lexicon';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECORD_NSID, SIGNATURE_TYPE, contentDigest, hasDigestRule, linkCid, unb64 } from './lib.mjs';
import { repeatsContent } from './leak.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const LEXICON_DIR = join(here, '..', 'lexicons', 'org', 'governedcrossing', 'temp');
const LEXICON_FILES = ['defs.json', 'crossingRecord.json', 'commitment.json'];

const STRONG_REF = {
  lexicon: 1,
  id: 'com.atproto.repo.strongRef',
  defs: {
    main: {
      type: 'object',
      required: ['uri', 'cid'],
      properties: { uri: { type: 'string', format: 'at-uri' }, cid: { type: 'string', format: 'cid' } },
    },
  },
};

export function loadLexicons() {
  const lex = new Lexicons();
  const docs = {};
  const texts = {};
  for (const file of LEXICON_FILES) {
    texts[file] = readFileSync(join(LEXICON_DIR, file), 'utf8');
    docs[file] = JSON.parse(texts[file]);
    lex.add(docs[file]);
  }
  lex.add(STRONG_REF);
  return { lex, docs, texts };
}

const { docs } = loadLexicons();
const RECORD = docs['crossingRecord.json'].defs.main.record.properties;
const DEFS = docs['defs.json'].defs;
const INTENT = DEFS.crossingIntent.properties;
const CLOCK_ALLOWANCE_MS = 5 * 60 * 1000;

const collector = () => {
  const out = [];
  const add = (rule, ok, detail = '') => out.push({ rule, status: ok ? 'pass' : 'fail', detail: String(detail ?? '') });
  add.note = (rule) => out.push({ rule, status: 'note', detail: '' });
  // A check the rules call for that could not be made. The overall result is then INCOMPLETE.
  add.unchecked = (rule) => out.push({ rule, status: 'not checked', detail: '' });
  add.out = out;
  return add;
};

/** The signatures array, or an empty one when the record holds something else there. */
export const signaturesOf = (record) => (Array.isArray(record.signatures) ? record.signatures.filter((s) => s && typeof s === 'object') : []);

const saltOf = (record) => (typeof record.salt?.$bytes === 'string' ? unb64(record.salt.$bytes) : new Uint8Array());

export const isPublicAtUri = (uri) => typeof uri === 'string' && uri.startsWith('at://');

/** Rules for one record. */
export function checkRecord(record, lex) {
  const add = collector();
  try {
    lex.assertValidRecord(RECORD_NSID, jsonToLex(record));
    add('valid against the lexicon', true);
  } catch (e) {
    add('valid against the lexicon', false, e?.message ?? e);
  }

  // Section 1
  for (const field of ['recordType', 'governanceEvent', 'boundType', 'provenanceStatus']) {
    add(`${field} is a registered value`, RECORD[field].knownValues.includes(record[field]), record[field]);
  }
  if (record.lineageAnchorType !== undefined) {
    add('lineageAnchorType is author-declared', record.lineageAnchorType === 'author-declared', record.lineageAnchorType);
  }

  // Section 2
  const { recordType, crossingIntent: ci, crossingCompletion: cc } = record;
  add('crossingIntent is present only on a crossing-intent', (recordType === 'crossing-intent') === (ci !== undefined));
  add('crossingCompletion is present only on a crossing-completion', (recordType === 'crossing-completion') === (cc !== undefined));
  if (recordType === 'crossing-completion') add('a completion names its intent', !!record.chainReference);
  if (record.chainReference) {
    add('chainDepth and lineageAnchorType accompany chainReference',
      Number.isInteger(record.chainDepth) && record.lineageAnchorType !== undefined);
  }
  if (record.provenanceStatus !== 'asserted') add('provenanceStatusBasis is present', !!record.provenanceStatusBasis);
  if (record.provenanceStatus !== 'asserted') add.note(`the emitter marks this record as ${record.provenanceStatus}`);
  if (record.provenanceStatus === 'superseded') add('supersededBy is present', !!record.supersededBy);

  if (ci || cc) add('governanceEvent is substrate-crossing', record.governanceEvent === 'substrate-crossing', record.governanceEvent);

  // Section 5
  add('emittedAt is not in the future', Date.parse(record.emittedAt) <= Date.now() + CLOCK_ALLOWANCE_MS, record.emittedAt);

  // Section 10
  const undefinedFields = [[record, RECORD], [ci, INTENT], [cc, DEFS.crossingCompletion.properties], [record.chainReference, DEFS.recordRef.properties]]
    .flatMap(([value, known]) => Object.keys(value && typeof value === 'object' ? value : {}).filter((k) => k !== '$type' && !Object.hasOwn(known, k)));
  if (undefinedFields.length) add.note(`the lexicon does not define these fields: ${undefinedFields.join(', ')}`);
  for (const { role } of signaturesOf(record).filter((s) => s.$type === SIGNATURE_TYPE)) {
    if (role !== undefined && !DEFS.signature.properties.role.knownValues.includes(role)) add.note(`the signature role ${role} is not registered`);
  }

  // Section 3
  add('carries an emitter signature',
    signaturesOf(record).some((s) => s.$type === SIGNATURE_TYPE && s.role === 'emitter'));

  // Section 4
  const salt = saltOf(record);
  add('salt is at least 16 bytes', salt.length >= 16, `${salt.length} bytes`);

  // Section 7
  for (const id of [record.recordId, record.chainReference?.recordId]) {
    if (id !== undefined) add('a recordId is not the address of a copy', !isPublicAtUri(id), id);
  }
  if (record.chainReference && recordType !== 'crossing-completion') add.note('the record named by chainReference was not looked up');

  if (ci) {
    for (const field of ['identityCustodyClass', 'crossingType', 'declaredBoundType', 'recallSemantics', 'gateResult']) {
      add(`crossingIntent.${field} is a registered value`, INTENT[field].knownValues.includes(ci[field]), ci[field]);
    }
    add('the gate passed (a blocked gate check is never published)', ci.gateResult === 'pass', ci.gateResult);
    for (const field of ['regimeAcknowledgment', 'grantReference', 'sourceDocumentCID']) {
      add(`crossingIntent.${field} is not empty`, typeof ci[field] === 'string' && ci[field].trim() !== '');
    }
    add('the gate was not checked after the intent was written', Date.parse(ci.gateCheckedAt) <= Date.parse(record.emittedAt), ci.gateCheckedAt);
    if (ci.grantorDID !== record.emittedBy) add.note('grantorDID is the emitter\'s statement, which this check does not confirm');
    add('declaredBoundType equals boundType', ci.declaredBoundType === record.boundType);
  }
  if (cc) {
    add('the crossing completed', cc.crossingOutcome === 'completed', cc.crossingOutcome);
    add('the completion is not dated before the crossing it reports', Date.parse(cc.completedAt) <= Date.parse(record.emittedAt), cc.completedAt);
    if (isPublicAtUri(cc.crossingTargetURI)) {
      add('a public write claims exposure-unbounded', record.boundType === 'exposure-unbounded', record.boundType);
      const [repo] = cc.crossingTargetURI.slice('at://'.length).split('/');
      // Whether that countersignature is genuine is part of the signature result.
      add('the target is in the emitter\'s repository, or its owner countersigned', repo === record.emittedBy
        || signaturesOf(record).some((s) => s.$type === SIGNATURE_TYPE && s.role === 'counterparty' && typeof s.key === 'string' && s.key.split('#')[0] === repo), repo);
    }
  }
  return add.out;
}

/** Rules that need a completion and its intent. */
export async function checkPairAsync(completion, intent) {
  const add = collector();
  const expected = (await linkCid(intent)).toString();
  add('the completion links to this intent', completion.chainReference?.recordId === intent.recordId && completion.chainReference?.cid === expected, expected);
  add.out.push(...checkPair(completion, intent));
  return add.out;
}

export function checkPair(completion, intent) {
  const add = collector();
  add('the linked record is a crossing-intent', intent.recordType === 'crossing-intent', intent.recordType);
  add('both records have the same emitter', completion.emittedBy === intent.emittedBy);
  add('both records make the same exposure claim', completion.boundType === intent.boundType);
  add('the two salts differ', Buffer.compare(saltOf(completion), saltOf(intent)) !== 0);
  add('chainDepth is one more than the intent\'s', completion.chainDepth === (intent.chainDepth ?? 0) + 1, completion.chainDepth);
  const ci = intent.crossingIntent;
  const cc = completion.crossingCompletion;
  if (!ci || !cc) return add.out;
  const before = Date.parse(intent.emittedAt);
  add('the completion is not dated before the intent',
    Date.parse(completion.emittedAt) >= before && Date.parse(cc.completedAt) >= before, `${intent.emittedAt} then ${cc.completedAt}`);
  if (ci.crossingGrantHorizon !== undefined) {
    add('the crossing did not complete before crossingGrantHorizon', Date.parse(cc.completedAt) >= Date.parse(ci.crossingGrantHorizon), ci.crossingGrantHorizon);
  }
  if (isPublicAtUri(cc.crossingTargetURI)) {
    const [repo, collection] = cc.crossingTargetURI.slice('at://'.length).split('/');
    add('the target is in the authorized repository and collection',
      repo === ci.targetDID && collection === ci.targetLexicon, cc.crossingTargetURI);
  }
  return add.out;
}

/** Rules that need the record that crossed, as it landed. `intent` is null when it is not published. */
export function checkContent(completion, intent, target) {
  const add = collector();
  const collection = completion.crossingCompletion.crossingTargetURI.split('/')[3];
  // The digest rule follows the collection, so a record can't avoid it by naming another type.
  if (hasDigestRule(collection)) {
    add('the target\'s $type is its collection', target.$type === collection, target.$type);
    add('no record contains the content that crossed', !repeatsContent([completion, intent], target));
  }
  if (!intent) return add.out;
  const digest = contentDigest({ ...target, $type: collection });
  if (digest) add('the content that landed is what was authorized', digest === intent.crossingIntent?.authorizedContentDigest, digest);
  else add.unchecked(`no digest rule is defined for ${collection}, so the content was not compared with what was authorized`);
  return add.out;
}
