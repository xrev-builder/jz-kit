// How the built-site tests read a page (Chief of Staff, 2026-12-27). Since programs end by themselves (server/dated.mjs)
// a built page also holds, inside comments, the parts it will show on later days, with "-" as %2D and "%" as %25. Read
// raw, such a page counts those parts as if they showed (a program "listed twice"), and a search for a name with a "-"
// misses them. So no built test reads an .html file raw to judge its words, links or pictures; it asks for one of:
//   readShown(file):   what the page shows on its build day. For "is there", "how many", "in what order".
//   readShipped(file): everything in the file, the later days' parts read back in place. For "never, on any day": a held
//                      photo, a removed program, a link that must not exist.
// Other files (.js, .css, .txt, .xml ...) come back as they are from both. Raw reads stay right only for bytes: the
// stored page list's hashes, md5 checks, and the tests of the markers themselves.
import { readFileSync } from 'node:fs';
import { MARKERS, unesc } from '../server/dated.mjs';

// The pattern is written inside the function, so each nested call has its own (a shared one can lose its place).
const readBack = (html) => html.replace(/<!--hd:[0-9~,-]*?\|([^-]*)-->/g, (_, part) => readBack(unesc(part)));

// Only the day markers come out, so any other comment left in a page is still there for a test to find.
export const shown = (html) => html.replace(MARKERS, '');
export const shipped = (html) => readBack(html).replace(MARKERS, '');

const read = (view) => (file) => {
  const text = readFileSync(file, 'utf8');
  return String(file).endsWith('.html') ? view(text) : text;
};
export const readShown = read(shown);
export const readShipped = read(shipped);
