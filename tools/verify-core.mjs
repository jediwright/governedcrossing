// The verifier. Network access is passed in, so the same code runs against the
// network (verify.mjs) and against the test vectors (vectors.test.mjs).

import { base58btc } from 'multiformats/bases/base58';
import { p256 } from '@noble/curves/p256';
import { secp256k1 } from '@noble/curves/secp256k1';
import { RECORD_NSID, SIGNATURE_TYPE, recordCid, signedCid, unb64 } from './lib.mjs';
import { checkContent, checkPairAsync, checkRecord, isPublicAtUri, loadLexicons } from './rules.mjs';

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
  const inline = (record.signatures ?? []).filter((s) => s.$type === SIGNATURE_TYPE);
  if (!inline.some((s) => s.role === 'emitter')) out.push({ status: 'fail', rule: `${label}: carries an emitter signature`, detail: '' });
  for (const sig of inline) {
    const who = `${label}: ${sig.role ?? 'unlabelled'} signature by ${sig.key}`;
    try {
      const signer = sig.key.split('#')[0];
      const { curve, name, key } = keyFromDocument(await net.didDocument(signer), sig.key);
      const cid = await signedCid(record, sig);
      const bytes = unb64(sig.signature.$bytes);
      const ok = bytes.length === 64 && curve.verify(bytes, cid.bytes, key, { lowS: true, prehash: true });
      out.push({ status: ok ? 'pass' : 'fail', rule: `${who} verifies (${name})`, detail: '' });
      if (sig.role === 'emitter' && signer !== record.emittedBy) {
        out.push({ status: 'fail', rule: `${who} is made by the emittedBy DID`, detail: record.emittedBy });
      }
    } catch (e) {
      out.push({ status: 'fail', rule: who, detail: e.message });
    }
  }
  return out;
}

const summary = (items) => (items.some((i) => i.status === 'fail') ? 'FAIL' : 'PASS');

/**
 * net.didDocument(did), net.getRecord(uri) -> value or null when it does not
 * exist, net.findRecord(did, recordId) -> { record, searched }.
 * `privateIntent` is an intent received from the emitter. It is used in place
 * of a published one.
 */
export async function verifyRecord({ record, repo, collection, privateIntent = null }, net) {
  const { lex } = loadLexicons();
  const signature = await checkSignatures(record, net, record.recordType);
  const rules = [{ status: collection === RECORD_NSID ? 'pass' : 'fail', rule: `collection is ${RECORD_NSID}`, detail: collection }];
  rules.push(...checkRecord(record, lex).map((r) => ({ ...r, rule: `${record.recordType}: ${r.rule}` })));
  let intent = null;
  if (privateIntent && record.recordType !== 'crossing-completion') throw new Error('An intent can be checked only against a completion.');
  let target = { status: 'n/a', detail: 'only a completion names a target' };

  if (record.recordType === 'crossing-completion') {
    const upstreamId = record.chainReference?.recordId;
    const { record: found, searched } = privateIntent ? { record: privateIntent, searched: 0 } : upstreamId ? await net.findRecord(repo, upstreamId) : { record: null, searched: 0 };
    intent = found;
    if (intent) {
      signature.push(...await checkSignatures(intent, net, intent.recordType));
      rules.push(...checkRecord(intent, lex).map((r) => ({ ...r, rule: `${intent.recordType}: ${r.rule}` })));
      rules.push(...await checkPairAsync(record, intent));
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
            : { status: 'FAIL', detail: `${uri} is now ${now}. It was changed after the crossing, or never matched` };
          // Only the record that landed can be compared with what was authorized.
          if (intent && now === cid) rules.push(...checkContent(intent, value));
        }
      } catch (e) {
        target = { status: 'UNREADABLE', detail: e.message };
      }
    }
  }

  const result = { signature: summary(signature), rules: summary(rules), target: target.status };
  const failed = Object.values(result).includes('FAIL');
  const incomplete = ['NOT FOUND', 'UNREADABLE', 'NOT CHECKED'].includes(target.status);
  return { ...result, overall: failed ? 'FAIL' : incomplete ? 'INCOMPLETE' : 'PASS', items: { signature, rules }, targetDetail: target.detail };
}
