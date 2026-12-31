// One Keyhive party: its own key, its own store, one connection.
import { Repo } from '@automerge/automerge-repo';
import { DummyStorageAdapter } from '@automerge/automerge-repo/helpers/DummyStorageAdapter.js';
import { initializeAutomergeRepoKeyhive } from '@automerge/automerge-repo-keyhive';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function makeKey() {
  const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
  return { keyPair, id: btoa(String.fromCharCode(...raw)) };
}

/** Both screens show this. If they match, no one has swapped a key in between. */
export async function matchWords(a, b) {
  const text = new TextEncoder().encode([a, b].sort().join('|'));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', text));
  const hex = [...hash.slice(0, 6)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.match(/.{4}/g).join(' ');
}

export function makeParty({ keyPair, remote, adapter, label, role }) {
  return initializeAutomergeRepoKeyhive({
    storage: new DummyStorageAdapter(),
    peerIdSuffix: label,
    keyPair,
    syncServer: 'none',
    remotePeerId: remote,
    shareConfigDebounceMs: 0,
    createRepo: (cfg) => new Repo(cfg),
    repo: {
      storage: new DummyStorageAdapter(),
      subductionAdapters: [{ adapter, serviceName: 'governedcrossing-two-device', role }],
    },
  });
}

export async function untilConnected(repo, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (repo.isSubductionConnected()) return;
    await sleep(100);
  }
  throw new Error('The phone and the Mac did not connect.');
}

export async function grant(hive, url, card, access) {
  for (let i = 0; i < 40; i++) {
    try { return await hive.addMemberToDoc(url, card, access); } catch (e) {
      if (e?.name === 'UnprotectedDocError' || /unprotected/i.test(String(e))) await sleep(250);
      else throw e;
    }
  }
  throw new Error('The document never became access-controlled.');
}
