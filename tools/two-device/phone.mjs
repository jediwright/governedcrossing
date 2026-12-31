// Runs in the phone's browser. The key is made here and is never sent anywhere.
import './plain-crypto.mjs'; // first, before anything that needs a key
import '@automerge/automerge-subduction';
import { Access, ContactCard, initKeyhiveWasm } from '@automerge/automerge-repo-keyhive';
import { LinkAdapter, decode, encode } from './link.mjs';
import { grant, makeKey, makeParty, matchWords, sleep, untilConnected } from './party.mjs';

const $ = (id) => document.getElementById(id);
const say = (text, kind = '') => { $('status').textContent = text; $('status').className = kind; };
const show = (id) => { for (const s of document.querySelectorAll('section')) s.hidden = s.id !== id; };

let token = '';
async function call(path, body, raw = false) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': raw ? 'application/octet-stream' : 'application/json', 'x-token': token },
    body: raw ? body : JSON.stringify(body ?? {}),
  });
  if (raw && res.ok) return decode(await res.arrayBuffer());
  const out = await res.json();
  if (!res.ok) throw new Error(out.error ?? `The Mac answered ${res.status}.`);
  return out;
}

let me, hive, repo, mac, handle;
const link = new LinkAdapter();

function runLink() {
  let sending = false;
  const send = async () => {
    if (sending) return;
    sending = true;
    while (link.outbox.length) {
      try { link.accept(await call('/up', encode(link.packet()), true)); } catch { await sleep(700); }
    }
    sending = false;
  };
  link.onQueued = send;
  (async () => {
    for (;;) {
      try { link.accept(await call('/down', encode(link.packet()), true)); } catch { await sleep(700); }
    }
  })();
}

/** Asks the Mac to do something, then waits for its answer. */
async function ask(action, body = {}) {
  const { job } = await call('/ask', { action, ...body });
  for (;;) {
    await sleep(500);
    let answer;
    try { answer = await call('/answer', { job }); } catch (e) {
      if (e instanceof TypeError) continue; // the connection dropped; try again
      throw e;
    }
    if (answer.done) {
      if (answer.error) throw new Error(answer.error);
      return answer.result;
    }
  }
}

const press = (id, busy, work) => $(id).addEventListener('click', async () => {
  $(id).disabled = true;
  say(busy);
  try { await work(); } catch (e) { say(String(e?.message ?? e), 'bad'); $(id).disabled = false; }
});

press('pair', 'Connecting to your Mac…', async () => {
  const code = $('code').value.replace(/\D/g, '');
  if (code.length !== 6) throw new Error('Type the 6-digit code shown on your Mac.');
  me ??= await makeKey();
  const paired = await call('/pair', { code, id: me.id });
  token = paired.token;
  runLink();
  ({ hive, repo } = await makeParty({ keyPair: me.keyPair, remote: paired.macId, adapter: link, label: 'phone', role: 'connect' }));
  const hello = await call('/hello', { peerId: link.peerId, card: hive.active.contactCard.toJson() });
  link.introduce(hello.peerId);
  await untilConnected(repo, 20_000);
  mac = { card: ContactCard.fromJson(hello.card) };
  mac.person = await hive.receiveContactCard(mac.card);
  if (!mac.person) throw new Error("Your Mac's identity could not be read.");
  $('words').textContent = await matchWords(me.id, paired.macId);
  $('match').hidden = false;
  say('Connected.');
  show('write');
});

press('share', 'Encrypting the note and giving your Mac permission…', async () => {
  const title = $('title').value.trim();
  const content = $('text').value.trim();
  if (!title || !content) throw new Error('Write a title and some text first.');
  if (!handle) {
    const made = await repo.create2({ title, content, createdAt: new Date().toISOString() });
    await grant(hive, made.url, mac.card, Access.read());
    handle = made;
  }
  say('Shared. Your Mac is reading it and rehearsing the crossing…');
  const r = await ask('cross', { url: handle.url });
  say(`Your Mac read the note, rehearsed the crossing and signed it. ${r.checks}. Nothing was published.`, 'good');
  show('remove');
});

press('revoke', 'Checking that the Mac still gets your edits…', async () => {
  if (handle.checkedBefore === undefined) {
    handle.change((d) => { d.check = 'edit made while permitted'; });
    handle.checkedBefore = (await ask('see-edit', { text: 'edit made while permitted' })).seen;
  }
  say('Taking permission away…');
  if (!handle.removed) {
    await hive.revokeMemberFromDoc(handle.url, mac.person.id);
    handle.removed = true;
    handle.change((d) => { d.check = 'edit made after removal'; });
  }
  say('Permission removed. Your Mac is trying to cross the note again…');
  const r = await ask('try-again', { sawEditBefore: handle.checkedBefore });
  const ok = r.blocked && !r.sawEditAfter && handle.checkedBefore;
  show('done');
  $('summary').textContent = [
    r.blocked ? 'Your Mac refused the second crossing.' : 'Your Mac did NOT refuse the second crossing.',
    handle.checkedBefore ? 'An edit you made while it had permission reached it.' : 'An edit made while it had permission did not reach it, so the next line proves little.',
    r.sawEditAfter ? 'An edit made after removal still reached it.' : 'An edit made after removal did not.',
  ].join(' ');
  say(ok ? 'Test passed.' : 'Test finished, but not as expected.', ok ? 'good' : 'bad');
});

window.addEventListener('beforeunload', (e) => { if (token && $('done').hidden) e.preventDefault(); });

try {
  initKeyhiveWasm();
  await makeKey().then((k) => { me = k; });
  say('Type the code to begin.');
  show('start');
} catch (e) {
  say(e?.name === 'NotSupportedError' ? 'This browser is too old for the test. Update it and try again.' : String(e?.message ?? e), 'bad');
}
