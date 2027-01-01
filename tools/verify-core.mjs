// The verifier. Network access is passed in, so the same code runs against the
// network (verify.mjs) and against the test vectors (vectors.test.mjs).

import { base58btc } from 'multiformats/bases/base58';
import { p256 } from '@noble/curves/p256';
import { secp256k1 } from '@noble/curves/secp256k1';
import { RECORD_NSID, SIGNATURE_TYPE, linkCid, recordCid, signedCid, unb64 } from './lib.mjs';
import { checkContent, checkPairAsync, checkRecord, isPublicAtUri, loadLexicons, signaturesOf } from './rules.mjs';

function keyFromDocument(doc, keyRef) {
  const fragment = `#${keyRef.split('#')[1]}`;
  const method = (doc.verificationMethod ?? []).find((v) => v.id === keyRef || v.id === fragment);
  if (!method) throw new Error(`verification method ${keyRef} is not in the DID document`);
  const bytes = base58btc.decode(method.publicKeyMultibase.replace(/^did:key:/, ''));
  if (bytes[0] === 0x80 && bytes[1] === 0x24) return { curve: p256, name: 'P-256', key: bytes.slice(2) };
  if (bytes[0] === 0xe7 && bytes[1] === 0x01) return { curve: secp256k1, name: 'K-256', key: bytes.slice(2) };
  throw new Error('unsupported key type');
}

async function checkSignatures(record, net, label) {
  const out = [];
  const all = signaturesOf(record);
  const inline = all.filter((s) => s.$type === SIGNATURE_TYPE);
  // Signing puts $sig in the record, so a $sig already there is replaced and never signed.
  if (Object.hasOwn(record, '$sig')) out.push({ status: 'fail', rule: `${label}: has no $sig field of its own, which no signature covers`, detail: '' });
  if (inline.length !== all.length) out.push({ status: 'note', rule: `${label}: ${all.length - inline.length} of the entries in signatures are not inline signatures and were not checked`, detail: '' });
  if (!inline.some((s) => s.role === 'emitter')) out.push({ status: 'fail', rule: `${label}: carries an emitter signature`, detail: '' });
  for (const sig of inline) {
    const who = `${label}: ${sig.role ?? 'unlabelled'} signature by ${sig.key}`;
    const signer = typeof sig.key === 'string' ? sig.key.match(/^(did:[a-z]+:[^#]+)#[^#]+$/)?.[1] : undefined;
    if (!signer) {
      out.push({ status: 'fail', rule: who, detail: 'key is not a DID verification method reference' });
      continue;
    }
    // Needs no DID document, so it is checked even when the document can't be read.
    if (sig.role === 'emitter' && signer !== record.emittedBy) {
      out.push({ status: 'fail', rule: `${who} is made by the emittedBy DID`, detail: record.emittedBy });
    }
    let document;
    try {
      document = await net.didDocument(signer);
    } catch (e) {
      out.push({ status: 'not checked', rule: `${who}: the signer's DID document could not be read (${e.message}), so the signature was not checked`, detail: '' });
      continue;
    }
    try {
      const { curve, name, key } = keyFromDocument(document, sig.key);
      const cid = await signedCid(record, sig);
      const bytes = unb64(sig.signature.$bytes);
      const ok = bytes.length === 64 && curve.verify(bytes, cid.bytes, key, { lowS: true, prehash: true });
      out.push({ status: ok ? 'pass' : 'fail', rule: `${who} verifies (${name})`, detail: '' });
      const unsigned = ['cid', 'repository'].filter((field) => Object.hasOwn(sig, field));
      if (unsigned.length) out.push({ status: 'note', rule: `${who} also holds ${unsigned.join(' and ')}, which it does not cover`, detail: '' });
    } catch (e) {
      out.push({ status: 'fail', rule: who, detail: e.message });
    }
  }
  return out;
}

const summary = (items) => (items.some((i) => i.status === 'fail') ? 'FAIL' : 'PASS');

/**
 * net.didDocument(did), net.getRecord(uri) -> value or null when it does not
 * exist, net.findRecord(did, recordId) -> { record, searched }. A copy can be in
 * any repository, so the intent is looked up in the emitter's.
 * net.findCompletion(did, recordId, cid) -> the same, for a completion that links to that intent.
 * `privateIntent` is an intent received from the emitter. It is used in place
 * of a published one.
 */
export async function verifyRecord({ record, repo, collection, privateIntent = null }, net) {
  const { lex } = loadLexicons();
  const signature = await checkSignatures(record, net, record.recordType);
  const rules = [{ status: collection === RECORD_NSID ? 'pass' : 'fail', rule: `collection is ${RECORD_NSID}`, detail: collection }];
  rules.push(...checkRecord(record, lex).map((r) => ({ ...r, rule: `${record.recordType}: ${r.rule}` })));
  if (repo !== record.emittedBy) rules.push({ status: 'note', rule: `this copy is in the repository of ${repo}, not the emitter's`, detail: '' });
  let intent = null;
  if (privateIntent && record.recordType !== 'crossing-completion') throw new Error('An intent can be checked only against a completion.');
  let target = { status: 'n/a', detail: 'only a completion names a target' };

  if (record.recordType === 'crossing-completion') {
    const upstreamId = record.chainReference?.recordId;
    let searched = 0;
    let unread = null;
    if (privateIntent) intent = privateIntent;
    else if (upstreamId) {
      try {
        ({ record: intent, searched } = await net.findRecord(record.emittedBy, upstreamId));
      } catch (e) {
        unread = e.message;
      }
    }
    if (intent) {
      signature.push(...await checkSignatures(intent, net, intent.recordType));
      rules.push(...checkRecord(intent, lex).map((r) => ({ ...r, rule: `${intent.recordType}: ${r.rule}` })));
      rules.push(...await checkPairAsync(record, intent));
    } else if (unread) {
      rules.push({ status: 'not checked', rule: `the emitter's repository could not be searched for the intent (${unread}), so the link, the grantor and what was authorized were not checked`, detail: '' });
    } else if (upstreamId) {
      rules.push({ status: 'note', rule: `the intent is not published (${searched} records searched), so the link, the grantor and what was authorized were not checked`, detail: '' });
    }

    const { crossingTargetURI: uri, crossingTargetCID: cid } = record.crossingCompletion ?? {};
    if (!isPublicAtUri(uri)) {
      target = { status: 'NOT CHECKED', detail: 'the target is not a public AT Protocol record' };
    } else {
      try {
        const value = await net.getRecord(uri);
        if (!value) target = { status: 'NOT FOUND', detail: `${uri} does not exist now. It may have been deleted` };
        else {
          const now = (await recordCid(value)).toString();
          target = now === cid
            ? { status: 'PASS', detail: `${uri} has the CID the completion names` }
            : { status: 'CHANGED', detail: `${uri} is now ${now}. It was changed after the crossing, or never matched` };
          // Only the record that landed can be compared with what was authorized.
          if (now === cid) rules.push(...checkContent(record, intent, value));
        }
      } catch (e) {
        target = { status: 'UNREADABLE', detail: e.message };
      }
    }
  }

  if (record.recordType === 'crossing-intent') {
    let problem = null;
    try {
      const { record: completion, searched } = await net.findCompletion(record.emittedBy, record.recordId, (await linkCid(record)).toString());
      if (!completion) problem = `no completion that links to this intent is published (${searched} records searched). An intent is published only once its crossing completed`;
      else rules.push({ status: 'note', rule: `completion ${completion.recordId} links to this intent. Check it by its own address`, detail: '' });
    } catch (e) {
      problem = `the emitter's repository could not be searched for a completion (${e.message})`;
    }
    if (problem) rules.push({ status: 'not checked', rule: problem, detail: '' });
  }

  const unverified = signature.some((i) => i.status === 'not checked');
  const signed = summary(signature) === 'PASS' && unverified ? 'NOT CHECKED' : summary(signature);
  const result = { signature: signed, rules: summary(rules), target: target.status };
  const failed = Object.values(result).includes('FAIL');
  const incomplete = unverified || rules.some((i) => i.status === 'not checked') || ['CHANGED', 'NOT FOUND', 'UNREADABLE', 'NOT CHECKED'].includes(target.status);
  return { ...result, overall: failed ? 'FAIL' : incomplete ? 'INCOMPLETE' : 'PASS', items: { signature, rules }, targetDetail: target.detail };
}
