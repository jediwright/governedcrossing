// Finds a crossing's source details in anything about to be published.
// Used for crossings with a private source (CONFORMANCE.md section 5).

/**
 * The strings that identify the source: addresses, content addresses, the grant and,
 * for a source in a space, the space and the DIDs in its address. `emitter` is left out,
 * since a record always names it.
 */
export function sourceTerms(source, emitter) {
  const terms = new Set();
  const add = (value) => { if (typeof value === 'string' && value.length >= 8) terms.add(value); };
  const addAddress = (uri) => {
    add(uri);
    // The part after the scheme identifies the source even without it.
    if (typeof uri === 'string') add(uri.replace(/^[a-z][a-z0-9+.-]*:(\/\/)?/i, ''));
    // at:space/{spaceDid}/{spaceType}/{skey}[/{authorDid}/{collection}/{rkey}]
    const space = typeof uri === 'string' && uri.startsWith('at:space/') ? uri.split('/') : null;
    if (space) {
      add(space.slice(0, 4).join('/'));
      for (const did of [space[1], space[4]]) if (did !== emitter) add(did);
    }
  };
  const addContentAddress = (value) => {
    if (typeof value === 'string' && value !== 'heads-unavailable') value.split(',').forEach(add);
  };
  addAddress(source.sourceDocumentURI);
  addContentAddress(source.sourceDocumentCID);
  for (const entry of source.sourceLineage ?? []) {
    addAddress(entry.documentURI);
    addContentAddress(entry.documentCID);
  }
  add(source.grantReference);
  // A Keyhive grant reference is keyhive:<holder>:<level>; the holder alone is enough to match on.
  const holder = source.grantReference?.match(/^keyhive:([^:]+):/)?.[1];
  add(holder);
  return [...terms];
}

/** Every string in `value`, field names included. */
function stringsIn(value) {
  const strings = [];
  const walk = (v) => {
    if (typeof v === 'string') strings.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, inner] of Object.entries(v)) { strings.push(k); walk(inner); }
  };
  walk(value);
  return strings;
}

/** Returns the source terms found in `value`, whatever field they are in. */
export function findLeaks(source, value, emitter) {
  const strings = stringsIn(value);
  return sourceTerms(source, emitter).filter((term) => strings.some((s) => s.includes(term)));
}

const squash = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * Whether a record repeats the entry's whole title or content (CONFORMANCE.md section 9),
 * whatever the spacing. Text under 20 characters counts only as a field's whole value,
 * since a short title can turn up in a sentence by chance. A partial copy is not found.
 */
export function repeatsContent(record, { title, content }) {
  const strings = stringsIn(record).map(squash);
  return [title, content].filter((t) => typeof t === 'string').map(squash).filter(Boolean)
    .some((text) => strings.some((s) => (text.length >= 20 ? s.includes(text) : s === text)));
}

/** Lines of the private notes, 20 characters or longer, that also appear in the entry. */
export function findNotes(notes, { title, content }) {
  const text = squash(`${title}\n${content}`);
  return notes.split(/\r?\n/).map(squash).filter((line) => line.length >= 20 && text.includes(line));
}
