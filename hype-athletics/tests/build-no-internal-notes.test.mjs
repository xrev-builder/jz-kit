// No internal notes in what ships (Chief of Staff, 2026-12-19): a client's public pages carry no person's name, no
// reviewer role and no HTML comment. Checked on a BUILT site (dist/), every kind of build:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-no-internal-notes.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-no-internal-notes.test.mjs          (joining off)
//   PUBLIC_JOIN_ONLINE=1 npm run build && HYPE_BUILD=live node --test tests/build-no-internal-notes.test.mjs
// Without HYPE_BUILD (plain `npm test`) it is skipped, because dist/ may be stale or missing.
// integrations/strip-comments.mjs removes the comments; this test catches anything else (a note in a data value, a
// legal comment in a bundle, a new file type).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { MARKERS, DATED_FILE, validSpec, unesc } from '../server/dated.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  return e.isDirectory() ? files(p) : [p];
});

// What must never ship. Word-bounded where a plain substring would hit ordinary words ("DOCTOR", "counseling").
export const NOTES = [
  ['Jamal', /Jamal/],
  ['CTO', /\bCTO\b/],
  ['technical reviewer', /technical reviewer/i],
  ['legal reviewer', /legal reviewer/i],
  ['counsel', /\bcounsel\b/i],
  ['Chief of Staff', /Chief of Staff/i],
];
// ALLOW: [file (path in dist/), note name, reason]. Empty: nothing is needed.
export const ALLOW = [];
const TEXT = /\.(html|js|mjs|css|txt|xml|json|svg|webmanifest)$/;

test('built site: no file carries a name, a reviewer role or (in HTML) a comment', { skip }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const all = files(DIST).map((f) => relative(DIST, f).split(sep).join('/')).filter((f) => TEXT.test(f));
  // llms.txt and the sitemap are scanned like everything else.
  for (const must of ['index.html', 'llms.txt']) assert.ok(all.includes(must), `${must} is not in ${DIST}/`);
  assert.ok(all.some((f) => /^sitemap.*\.xml$/.test(f)), 'no sitemap in dist/');
  const found = [];
  for (const f of all) {
    const text = readFileSync(join(DIST, f), 'utf8');
    for (const [name, re] of NOTES) {
      if (re.test(text) && !ALLOW.some(([af, an]) => af === f && an === name)) found.push(`${f}: "${name}" near "${text.slice(Math.max(0, text.search(re) - 40), text.search(re) + 40).replace(/\s+/g, ' ')}"`);
    }
    if (f.endsWith('.html')) for (const part of htmlParts(text)) {
      // The only comments kept are the markers of the parts that show on some days (server/dated.mjs); a folded part's
      // html is read back and checked the same way, and for the notes above.
      const rest = part.replace(MARKERS, '');
      if (rest.includes('<!--')) found.push(`${f}: an HTML comment near "${rest.slice(rest.indexOf('<!--'), rest.indexOf('<!--') + 60).replace(/\s+/g, ' ')}"`);
      for (const [name, re] of NOTES) if (part !== text && re.test(part) && !ALLOW.some(([af, an]) => af === f && an === name)) found.push(`${f}: "${name}" in a folded part`);
    }
  }
  assert.deepEqual(found, []);
});

// The page, then every folded part's html (nested ones too), read back.
function htmlParts(html) {
  const out = [html];
  for (let i = 0; i < out.length; i++) {
    for (const m of out[i].matchAll(/<!--hd:[0-9~,-]*?\|([^-]*)-->/g)) out.push(unesc(m[1]));
  }
  return out;
}

test('built site: _dated.json lists only program pages and llms.txt lines, with valid day ranges; it holds no words', { skip }, () => {
  const d = JSON.parse(readFileSync(join(DIST, DATED_FILE), 'utf8'));
  assert.match(d.day, /^\d{4}-\d{2}-\d{2}$/);
  for (const [k, spec] of Object.entries(d.pages)) { assert.match(k, /^programs\/[a-z0-9-]+\/index\.html$/, k); assert.ok(validSpec(spec), spec); }
  for (const [k, spec] of Object.entries(d.llms)) { assert.match(k, /^\d+$/); assert.ok(validSpec(spec), spec); }
  assert.equal(readFileSync(join(DIST, 'llms.txt'), 'utf8').includes('<!--'), false, 'the line list is taken off llms.txt');
});
