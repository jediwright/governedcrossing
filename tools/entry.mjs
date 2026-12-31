// Reads the text of an entry, and any private notes, from files.

import { readFileSync } from 'node:fs';

const MAX_TITLE = 1000;
const MAX_CONTENT = 100000;

/** A Markdown file whose first line is `# Title`. Everything after it is the content. */
export function parseEntry(text) {
  const [first, ...rest] = text.replace(/^\uFEFF/, '').trimStart().split(/\r?\n/);
  const title = first.match(/^#\s+(.+?)\s*$/)?.[1];
  if (!title) throw new Error('The first line of the entry file must be the title, written as "# Title".');
  const content = rest.join('\n').trim();
  if (!content) throw new Error('The entry file has a title and no content.');
  if (title.length > MAX_TITLE) throw new Error(`The title is longer than ${MAX_TITLE} characters.`);
  if (content.length > MAX_CONTENT) throw new Error(`The content is longer than ${MAX_CONTENT} characters.`);
  return { title, content };
}

export const readEntry = (path) => parseEntry(readFileSync(path, 'utf8'));

export function readNotes(path) {
  const notes = readFileSync(path, 'utf8').trim();
  if (!notes) throw new Error('The notes file is empty.');
  return notes;
}
