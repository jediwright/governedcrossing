// The page's replacement key functions must agree with the platform's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { subtle } from './plain-crypto.mjs';

const native = globalThis.crypto.subtle;
const data = new TextEncoder().encode('a note');

test('a key made here works with the platform, both ways', async () => {
  const ours = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pub = await native.importKey('jwk', await subtle.exportKey('jwk', ours.publicKey), 'Ed25519', true, ['verify']);
  const secret = await native.importKey('jwk', await subtle.exportKey('jwk', ours.privateKey), 'Ed25519', true, ['sign']);
  assert.ok(await native.verify('Ed25519', pub, await subtle.sign('Ed25519', ours.privateKey, data), data));
  assert.ok(await subtle.verify('Ed25519', ours.publicKey, await native.sign('Ed25519', secret, data), data));
  assert.deepEqual(await subtle.exportKey('raw', ours.publicKey), await native.exportKey('raw', pub));
});

test('a changed message or another key does not verify', async () => {
  const [a, b] = await Promise.all([subtle.generateKey('Ed25519'), subtle.generateKey('Ed25519')]);
  const signature = await subtle.sign('Ed25519', a.privateKey, data);
  assert.equal(await subtle.verify('Ed25519', a.publicKey, signature, new TextEncoder().encode('a n0te')), false);
  assert.equal(await subtle.verify('Ed25519', b.publicKey, signature, data), false);
});

test('the digest matches, and a secret key is not exported as raw bytes', async () => {
  assert.deepEqual(await subtle.digest('SHA-256', data), await native.digest('SHA-256', data));
  const { privateKey } = await subtle.generateKey('Ed25519');
  await assert.rejects(subtle.exportKey('raw', privateKey));
});
