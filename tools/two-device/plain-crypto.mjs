// Browsers switch off their built-in key functions (crypto.subtle) on pages
// that aren't https. This puts back the few that Keyhive uses, from the same
// library the crossing tools sign with. Random numbers still come
// from the browser. It must be the first import in phone.mjs.
import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';

const bytes = (x) => (ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x));
const buffer = (x) => Uint8Array.from(x).buffer;
const b64u = (x) => btoa(String.fromCharCode(...x)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64u = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const nameOf = (a) => (typeof a === 'string' ? a : a?.name);
const only = (a, name) => { if (nameOf(a) !== name) throw new Error(`This page supports ${name} only, not ${nameOf(a)}.`); };
const secrets = new WeakMap(); // key object -> secret bytes
const publics = new WeakMap(); // key object -> public bytes

function makeKey(type, secret, pub) {
  const key = Object.freeze({ type, extractable: true, algorithm: { name: 'Ed25519' }, usages: [type === 'private' ? 'sign' : 'verify'] });
  if (secret) secrets.set(key, secret);
  publics.set(key, pub);
  return key;
}

export const subtle = {
  async generateKey(algorithm) {
    only(algorithm, 'Ed25519');
    const secret = ed25519.utils.randomPrivateKey();
    const pub = ed25519.getPublicKey(secret);
    return { privateKey: makeKey('private', secret, pub), publicKey: makeKey('public', null, pub) };
  },
  async exportKey(format, key) {
    const pub = publics.get(key);
    const secret = secrets.get(key);
    if (format === 'raw' && !secret) return buffer(pub);
    if (format === 'jwk') return { kty: 'OKP', crv: 'Ed25519', x: b64u(pub), ...(secret ? { d: b64u(secret) } : {}), key_ops: key.usages, ext: true };
    throw new Error(`This page can't export a ${key.type} key as ${format}.`);
  },
  async importKey(format, data, algorithm) {
    only(algorithm, 'Ed25519');
    if (format === 'raw') return makeKey('public', null, bytes(data).slice());
    if (format === 'jwk') return data.d ? makeKey('private', unb64u(data.d), unb64u(data.x)) : makeKey('public', null, unb64u(data.x));
    throw new Error(`This page can't import a key as ${format}.`);
  },
  async sign(algorithm, key, data) { only(algorithm, 'Ed25519'); return buffer(ed25519.sign(bytes(data), secrets.get(key))); },
  async verify(algorithm, key, signature, data) { only(algorithm, 'Ed25519'); return ed25519.verify(bytes(signature), bytes(data), publics.get(key), { zip215: false }); },
  async digest(algorithm, data) { only(algorithm, 'SHA-256'); return buffer(sha256(bytes(data))); },
};

if (!globalThis.crypto.subtle) Object.defineProperty(globalThis.crypto, 'subtle', { value: subtle });
