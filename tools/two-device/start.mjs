// Two-device rehearsal: a note written on a phone crosses from this computer.
//
//   npm run two-device [-- --host <address> --port <number>]
//
// It serves a page for the phone's browser, on the local network, over plain
// http. It never signs in and has no code that publishes.
import { register } from 'node:module';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tools = fileURLToPath(new URL('../', import.meta.url));
const clone = process.env.EMPLOYMENT_SEAM_DIR && resolve(process.env.EMPLOYMENT_SEAM_DIR);
const seam = clone && join(clone, 'substrate-crossing');
if (!seam || !existsSync(join(seam, 'node_modules', 'tsx'))) {
  console.error('Set EMPLOYMENT_SEAM_DIR to a clone of jediwright/employment-seam, with npm ci run in its substrate-crossing folder.');
  process.exit(1);
}

// The same lookup the crossing tool uses: find Automerge and Keyhive in the pinned prototype.
register(pathToFileURL(join(tools, 'proto-hooks.mjs')).href, import.meta.url, {
  data: { parent: pathToFileURL(join(seam, 'scripts', 'anchor.ts')).href, tools: new URL('./', import.meta.url).href },
});
(await import(pathToFileURL(join(seam, 'node_modules/tsx/dist/esm/api/index.mjs')).href)).register();
const { main } = await import('./mac.mjs');
await main({ seam, tools });
