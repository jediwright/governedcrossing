// This computer's side ("the Mac" on screen). Serves the phone's page, holds
// this computer's own key, and drives the crossing with the prototype's modules
// and the tools in the folder above, unmodified.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import '@automerge/automerge-subduction';
import * as Automerge from '@automerge/automerge';
import { decodeHeads, encodeHeads } from '@automerge/automerge-repo';
import { Access, ContactCard, initKeyhiveWasm } from '@automerge/automerge-repo-keyhive';
import { LinkAdapter, decode, encode } from './link.mjs';
import { grant, makeKey, makeParty, matchWords, sleep, untilConnected } from './party.mjs';

const here = fileURLToPath(new URL('./', import.meta.url));
const say = (text) => console.log(text);
const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const localDate = (d = new Date()) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
const FRESH_MS = 6_000; // time for a removal to arrive before each attempt

function lanAddress() {
  const all = Object.entries(networkInterfaces()).flatMap(([name, list]) =>
    list.filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => ({ name, address: a.address })));
  return (all.find((a) => a.name === 'en0') ?? all.find((a) => a.name.startsWith('en')) ?? all[0])?.address;
}

async function buildPage(seam, tools) {
  const esbuild = createRequire(join(seam, 'package.json'))('esbuild');
  const out = await esbuild.build({
    entryPoints: [join(here, 'phone.mjs')], bundle: true, write: false, format: 'esm', target: 'safari17',
    platform: 'neutral', mainFields: ['browser', 'module', 'main'], nodePaths: [join(seam, 'node_modules')],
    alias: { '@noble/curves/ed25519': join(tools, 'node_modules/@noble/curves/esm/ed25519.js'), '@noble/hashes/sha2': join(tools, 'node_modules/@noble/hashes/esm/sha2.js') }, minify: true, logLevel: 'error',
  });
  return Buffer.from(out.outputFiles[0].contents);
}

export async function main({ seam, tools }) {
  const load = (path) => import(pathToFileURL(path).href);
  const lib = await load(join(tools, 'lib.mjs'));
  const { findLeaks } = await load(join(tools, 'leak.mjs'));
  const { parseEntry } = await load(join(tools, 'entry.mjs'));
  const { assembleCrossingContent } = await load(join(seam, 'src/assembly.ts'));
  const { initiateCrossing } = await load(join(seam, 'src/crossing-intent.ts'));
  const { makeTimedPutRecord, emptyTimings, createCompletionHook } = await load(join(seam, 'src/crossing-fire.ts'));
  const { writeCrossingCompletion, deriveDocumentCrossingState } = await load(join(seam, 'src/crossing-completion.ts'));
  const { head } = lib.assertPrototypePinned();
  lib.assertOutsideGit(lib.storeRoot());

  const host = option('host', lanAddress());
  const port = Number(option('port', '8480'));
  if (!host) throw new Error('No Wi-Fi or network address was found. Connect to Wi-Fi and run this again.');
  say('Building the phone page…');
  const page = { '/': ['text/html; charset=utf-8', readFileSync(join(here, 'index.html'))], '/app.js': ['text/javascript', await buildPage(seam, tools)] };
  initKeyhiveWasm();

  const me = await makeKey();
  const link = new LinkAdapter();
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const token = randomBytes(24).toString('hex');
  let triesLeft = 5;
  let phone = null; // { id, agent }
  let party = null;
  let lastSeen = 0;
  let wake = () => {};
  link.onQueued = () => wake();

  const run = {
    mode: 'rehearsal', sourceIsPrivate: true, label: 'two-device', startedAt: new Date().toISOString(),
    prototype: { repository: 'jediwright/employment-seam', commit: head }, status: 'started',
    did: lib.EMITTER_DID, targetService: 'https://rehearsal.invalid',
  };
  const folder = join(lib.storeRoot(), `${localDate()}-two-device-rehearsal-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}`);
  const saveRun = () => lib.writeJson(join(folder, 'run.json'), run, { overwrite: true });
  const result = { macKey: me.id, note: 'Rehearsal. Nothing was published.' };
  const saveResult = () => lib.writeJson(join(folder, 'two-device-result.json'), result, { overwrite: true });

  let source = null; // the phone's document, as the Mac sees it
  const myId = () => party.hive.active.individual.id;

  /** The Mac's own view of its permission. The phone is not asked. */
  async function gate({ documentURI }) {
    const at = new Date().toISOString();
    if (Date.now() - lastSeen > 15_000) {
      return { result: 'blocked', grantReference: null, gateCheckedAt: at, documentURI, reason: 'the phone is out of contact, so a removal could have been missed' };
    }
    const access = await party.hive.accessForDoc(myId(), documentURI);
    if (access?.isReader) {
      const level = access.toString();
      const holder = Buffer.from(myId().toBytes()).toString('hex');
      return { result: 'pass', grantReference: `keyhive:${holder}:${level.toLowerCase()}`, gateCheckedAt: at, access: level, documentURI };
    }
    return { result: 'blocked', grantReference: null, gateCheckedAt: at, documentURI, reason: 'no authorizing grant present' };
  }

  async function openSource(url) {
    const end = Date.now() + 45_000;
    let last = 'the permission did not arrive';
    while (Date.now() < end) {
      if (await party.hive.accessForDoc(myId(), url)) {
        try {
          const h = await Promise.race([party.repo.find(url), sleep(3_000).then(() => { throw new Error('the note did not arrive'); })]);
          const d = await h.doc();
          if (typeof d?.title === 'string' && typeof d?.content === 'string') return h;
        } catch (e) {
          last = String(e?.message ?? e);
          try { party.repo.resyncSubduction(url.replace(/^automerge:/, '')); } catch { /* try again */ }
        }
      }
      await sleep(300);
    }
    throw new Error(`The Mac could not read the note (${last}).`);
  }

  /** One attempt, by the same path the crossing tool takes. */
  async function attempt(put) {
    await sleep(FRESH_MS);
    const d = await source.doc();
    const input = { url: source.url, doc: () => source.doc(), heads: () => source.heads() };
    const { title, content, createdAt } = assembleCrossingContent([{ title: d.title, content: d.content, createdAt: d.createdAt }]);
    const presented = { title, content, createdAt };
    const asm = await party.repo.create2({ title: '', content: '', createdAt: null });
    await grant(party.hive, asm.url, phone.card, Access.read());
    const log = [];
    const outcome = await initiateCrossing({
      inputs: [input], handle: asm, presentedContent: presented, gateCheck: gate, putRecord: put(asm, presented),
      identity: { grantorDID: run.did, targetDID: run.did, identityCustodyClass: 'provider-custodied' },
      targetPDS: run.targetService, regimeAcknowledgment: lib.ENTRY_ACKNOWLEDGMENT,
      crossingTimeoutHorizon: new Date(Date.now() + 120_000).toISOString(), log,
    });
    return { outcome, asm, log };
  }

  function saveSource(asmDoc, intent, presented, sourceDoc) {
    const dir = join(folder, 'source');
    lib.ensureDir(dir);
    run.sourceFiles = {};
    const keep = (name, bytes) => {
      writeFileSync(join(dir, name), bytes, { mode: 0o600, flag: 'wx' });
      run.sourceFiles[name] = createHash('sha256').update(bytes).digest('hex');
    };
    const [from] = intent.sourceLineage;
    for (const [name, doc, uri, heads] of [
      ['source', sourceDoc, from.documentURI, from.documentCID],
      ['assembly', asmDoc, intent.sourceDocumentURI, intent.sourceDocumentCID],
    ]) {
      const bytes = Automerge.save(doc);
      const at = Automerge.view(Automerge.load(bytes), decodeHeads(heads.split(',')));
      if (encodeHeads(Automerge.getHeads(at)).join(',') !== heads || ['title', 'content', 'createdAt'].some((k) => at[k] !== presented[k])) {
        throw new Error(`The saved ${name} document is not the one the intent names.`);
      }
      keep(`${name}.automerge`, bytes);
      if (name === 'source') keep('source.json', `${JSON.stringify({ documentURI: uri, documentCID: heads, ...JSON.parse(JSON.stringify(at)) }, null, 2)}\n`);
    }
  }

  const jobs = {
    async cross({ url }) {
      if (run.status !== 'started') throw new Error('This note has already been crossed. Start the test again on the Mac.');
      if (typeof url !== 'string' || !url.startsWith('automerge:')) throw new Error('Not a document address.');
      say('\nThe phone shared a note. Reading it…');
      const t0 = Date.now();
      source = await openSource(url);
      const d = await source.doc();
      parseEntry(`# ${d.title}\n${d.content}`); // same limits as the tool
      result.secondsToRead = (Date.now() - t0) / 1000;
      say(`The Mac can read it: "${d.title}". Rehearsing the crossing…`);
      run.status = 'crossing';
      lib.ensureDir(join(folder, 'old-shape'));
      saveRun();

      const timings = emptyTimings();
      let payload = null;
      const { outcome, asm, log } = await attempt((asmHandle, presented) => makeTimedPutRecord({
        record: { $type: 'com.whtwnd.blog.entry', ...presented, visibility: 'public' },
        timings, attachSeamCrossingRef: false,
        publish: async (rec) => {
          const asmDoc = await asmHandle.doc();
          const intent = (asmDoc.crossingRecords ?? []).at(-1);
          if (intent?.recordType !== 'crossing-intent') throw new Error('There is no intent record.');
          lib.writeJson(join(folder, 'old-shape', 'intent.json'), JSON.parse(JSON.stringify(intent)));
          saveSource(asmDoc, intent, presented, await source.doc());
          if (findLeaks(intent, rec, run.did).length) throw new Error('The entry contains details of its private source.');
          payload = rec;
          // The publish is simulated. This program has no way to write to the network.
          return { uri: `at://${run.did}/com.whtwnd.blog.entry/rehearsal${randomBytes(4).toString('hex')}`, cid: (await lib.recordCid({ ...rec })).toString() };
        },
      }));
      if (outcome.status !== 'fired') throw new Error(`The crossing did not go ahead: ${outcome.reason ?? outcome.status}`);
      lib.writeJson(join(folder, 'entry.json'), { uri: outcome.put.uri, cid: outcome.put.cid, payload });
      run.entry = { uri: outcome.put.uri, cid: outcome.put.cid };
      const completion = await writeCrossingCompletion({
        handle: asm, intent: outcome.intent, put: { uri: timings.uri, cid: timings.cid },
        pdsAcceptedAt: timings.pdsAcceptedAt, relayIngestedAt: null, hook: createCompletionHook(), log,
      });
      lib.writeJson(join(folder, 'old-shape', 'completion.json'), JSON.parse(JSON.stringify(completion)));
      lib.writeJson(join(folder, 'crossing-log.json'), log);
      run.documentState = deriveDocumentCrossingState(await asm.doc());
      run.status = 'completed';
      run.finishedAt = new Date().toISOString();
      saveRun();

      for (const args of [['2-project-sign.mjs', '--store', folder, '--throwaway-key'], ['3-check.mjs', '--store', folder]]) {
        const done = spawnSync(process.execPath, args, { cwd: tools, encoding: 'utf8' });
        if (done.status !== 0) throw new Error(`${args[0]} failed:\n${done.stdout}${done.stderr}`);
        result.checks = done.stdout.match(/\d+ of \d+ checks passed/)?.[0];
      }
      result.firstCrossing = 'allowed';
      result.grantReference = outcome.intent.grantReference;
      saveResult();
      say(`Rehearsed and signed with a throwaway key. ${result.checks}.`);
      say("\nNow press \"Remove my Mac's permission\" on the phone.");
      return { checks: result.checks };
    },

    async 'see-edit'({ text }) {
      if (!source) throw new Error('No note has been shared yet.');
      const end = Date.now() + 15_000;
      let seen = false;
      while (!seen && Date.now() < end) {
        seen = (await source.doc()).check === text;
        if (!seen) await sleep(200);
      }
      return { seen };
    },

    async 'try-again'({ sawEditBefore }) {
      if (run.status !== 'completed') throw new Error('The first crossing has not finished.');
      say('\nTrying the same note again, after the phone removed permission…');
      let published = false;
      const { outcome, asm, log } = await attempt(() => async () => { published = true; throw new Error('Not refused.'); })
        .catch((e) => { if (published) return { outcome: { status: 'NOT-REFUSED' }, asm: null, log: [] }; throw e; });
      const records = asm ? ((await asm.doc()).crossingRecords ?? []).length : null;
      const blocked = outcome.status === 'gate-blocked' && /no authorizing grant/.test(outcome.reason) && records === 0;
      result.secondCrossing = blocked ? 'refused' : outcome.status;
      result.secondCrossingReason = outcome.reason ?? null;
      result.recordsWrittenBySecondCrossing = records;
      result.editBeforeRemovalReachedMac = sawEditBefore === true;
      result.editAfterRemovalReachedMac = (await source.doc()).check === 'edit made after removal';
      result.macStillHasEarlierCopy = typeof (await source.doc()).content === 'string';
      const pass = blocked && result.editBeforeRemovalReachedMac && !result.editAfterRemovalReachedMac;
      result.result = pass ? 'PASS' : 'FAIL';
      lib.writeJson(join(folder, 'second-attempt-log.json'), log);
      saveResult();
      say(blocked ? 'Refused: the Mac no longer has permission. No record was written.' : `NOT refused as expected: ${outcome.status} ${outcome.reason ?? ''}`);
      say(`An edit made before removal reached the Mac: ${result.editBeforeRemovalReachedMac ? 'yes' : 'no'}. After removal: ${result.editAfterRemovalReachedMac ? 'yes' : 'no'}.`);
      say(`\nRESULT: ${result.result}\nFiles: ${folder}\n`);
      setTimeout(() => process.exit(pass ? 0 : 1), 4_000); // lets the phone collect the answer
      return { blocked, sawEditAfter: result.editAfterRemovalReachedMac };
    },
  };

  // --- requests ---------------------------------------------------------------
  const running = new Map();
  const readBody = async (req) => {
    const parts = [];
    let size = 0;
    for await (const p of req) {
      size += p.length;
      if (size > 20_000_000) throw new Error('Too large.');
      parts.push(p);
    }
    return Buffer.concat(parts);
  };
  const sameText = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

  async function handle(req, res) {
    const reply = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    const path = req.url.split('?')[0];
    res.setHeader('cache-control', 'no-store');
    if (req.method === 'GET') {
      if (!page[path]) return reply(404, { error: 'Not found.' });
      res.writeHead(200, { 'content-type': page[path][0], 'content-security-policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self'" });
      return res.end(page[path][1]);
    }
    if (req.method !== 'POST') return reply(405, { error: 'Not allowed.' });
    const bytes = await readBody(req);
    if (path === '/pair') {
      const body = JSON.parse(bytes);
      if (phone) return reply(409, { error: 'A phone is already connected. To start over, press Control-C on the Mac and run the test again.' });
      if (triesLeft <= 0) return reply(429, { error: 'Too many wrong codes. Run the test again on the Mac.' });
      if (!sameText(body.code, code)) { triesLeft--; return reply(403, { error: 'That code does not match the one on your Mac.' }); }
      if (typeof body.id !== 'string' || Buffer.from(body.id, 'base64').length !== 32) return reply(400, { error: 'Not a valid key.' });
      phone = { id: body.id, agent: req.headers['user-agent'] ?? '' };
      result.phoneKey = phone.id;
      result.phoneBrowser = phone.agent;
      lastSeen = Date.now();
      party = await makeParty({ ...me, remote: phone.id, adapter: link, label: 'mac', role: 'accept' });
      say(`\nA phone connected. Check that it also shows ${await matchWords(me.id, phone.id)}`);
      return reply(200, { token, macId: me.id });
    }
    if (!sameText(req.headers['x-token'], token)) return reply(403, { error: 'Not connected.' });
    lastSeen = Date.now();
    if (path === '/up' || path === '/down') {
      link.accept(decode(bytes));
      if (path === '/down' && !link.outbox.length) {
        await Promise.race([new Promise((r) => { wake = r; }), sleep(5_000)]);
        lastSeen = Math.max(lastSeen, res.destroyed ? 0 : Date.now());
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return res.end(Buffer.from(encode(link.packet())));
    }
    const body = JSON.parse(bytes);
    if (path === '/hello') {
      phone.card = ContactCard.fromJson(body.card);
      link.introduce(body.peerId);
      return reply(200, { peerId: link.peerId, card: party.hive.active.contactCard.toJson() });
    }
    if (path === '/ask') {
      if (!Object.hasOwn(jobs, body.action)) return reply(400, { error: 'Unknown request.' });
      const job = randomBytes(6).toString('hex');
      running.set(job, { done: false });
      (async () => {
        await untilConnected(party.repo, 20_000);
        return jobs[body.action](body);
      })().then((r) => running.set(job, { done: true, result: r }), (e) => {
        say(`Problem: ${e?.message ?? e}`);
        running.set(job, { done: true, error: String(e?.message ?? e).split('\n')[0] });
      });
      return reply(200, { job });
    }
    if (path === '/answer') return reply(200, running.get(body.job) ?? { done: true, error: 'The Mac has no such request.' });
    return reply(404, { error: 'Not found.' });
  }

  const server = createServer((req, res) => handle(req, res).catch((e) => {
    if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e?.message ?? e) })); }
  }));
  server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Add --port 8481 and run again.` : e); process.exit(1); });
  server.listen(port, option('listen', '0.0.0.0'), () => {
    say(`\nOn your iPhone, on the same Wi-Fi, open this in Safari:\n\n    http://${host}:${port}\n\nThen type this code:  ${code.slice(0, 3)} ${code.slice(3)}\n\nUse a made-up note. Nothing is published. Press Control-C to stop.`);
  });
}
