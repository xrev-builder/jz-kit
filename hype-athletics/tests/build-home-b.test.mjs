// Home page B (/home-b/, src/data/home-b.ts), checked on a BUILT site (dist/). Run after a build, naming which build:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-home-b.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-home-b.test.mjs
// Counsel's conditions (2026-12-18): the four photos on the test site's /home-b/ only (never on the home page, another
// page, a share image or the live site); the uncropped originals nowhere; /home-b/ in no sitemap or llms.txt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

const KEYS = ['dh-courts-people', 'dh-weights-people', 'dh-cardio-people', 'wayne-gym-people'];
// The uncropped originals (data/drive-media/photographer-picks-2026-12-18/): never in any build, by name or by bytes.
const UNCROPPED = { 'DSC00592': 'b545275b9274aa59a22853032dac08fb', 'A4107275': '92d9ff7711ec61c8c0e3be830052fa5b' };
const ALTS = [
  'A player shooting on a Dearborn Heights court during a training session',
  'People on treadmills and bikes on the Dearborn Heights cardio floor',
  'A youth basketball session on the court at HYPE Wayne',
];
const TEXT = /\.(html|js|mjs|css|json|xml|txt|webmanifest)$/;

function allFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...allFiles(p)); else out.push(p);
  }
  return out;
}
const rel = (f) => relative(DIST, f).split(sep).join('/');
const usesKey = (text, k) => text.includes(`/_astro/${k}.`) || text.includes(`/_astro/${k}_`);
const visibleText = (h) => h.replace(/<(script|style|template)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('either build: the uncropped originals are in no file (name or md5); /home-b/ in no sitemap or llms.txt; the four keys in no share image', { skip }, () => {
  const files = allFiles(DIST);
  assert.ok(files.length > 100, `${DIST}/ is missing or empty: build first`);
  const bad = [];
  for (const f of files) {
    const raw = readFileSync(f);
    const md5 = createHash('md5').update(raw).digest('hex');
    for (const [name, sum] of Object.entries(UNCROPPED)) {
      if (md5 === sum) bad.push(`${rel(f)}: a copy of ${name}.jpg`);
      if (rel(f).includes(name) || (TEXT.test(f) && raw.includes(name))) bad.push(`${rel(f)}: names ${name}`);
    }
  }
  assert.deepEqual(bad, []);
  for (const f of files.filter((x) => /sitemap[^/]*\.xml$/.test(x))) assert.ok(!readFileSync(f, 'utf8').includes('home-b'), `${rel(f)} lists /home-b/`);
  if (existsSync(join(DIST, 'llms.txt'))) assert.ok(!readFileSync(join(DIST, 'llms.txt'), 'utf8').includes('home-b'), 'llms.txt names /home-b/');
  const rec = JSON.parse(readFileSync(new URL('../.astro/og-sources.json', import.meta.url), 'utf8'));
  const shared = Object.entries(rec.pages).filter(([, v]) => KEYS.includes(v.key));
  assert.deepEqual(shared, [], 'a share image is made from a home page B photo');
  for (const f of files.filter((x) => rel(x).startsWith('og/'))) assert.ok(!KEYS.some((k) => rel(f).includes(k)), rel(f));
});

test('test-site build: /home-b/ has the four photos with counsel\'s alt text, noindex; no other page uses them', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  const b = join(DIST, 'home-b', 'index.html');
  assert.ok(existsSync(b), '/home-b/ was not built');
  const html = readFileSync(b, 'utf8');
  for (const k of KEYS) assert.ok(usesKey(html, k), `/home-b/ does not use ${k}`);
  for (const a of ALTS) assert.ok(html.includes(`alt="${a}"`), `/home-b/ lacks the alt "${a}"`);
  assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
  // The photos it replaced are gone from the hero (its first two slides) and the tour (three slides). Only there: the
  // "Next at HYPE" rows may still show dh-weight-room or wayne-courts, as on the home page.
  const part = (start) => { const i = html.indexOf(start); assert.ok(i >= 0, start); return html.slice(i, html.indexOf('</section>', i)); };
  const hero = part('<section class="hero');
  const tour = part('id="home-tour"');
  assert.ok(usesKey(hero, 'dh-courts-people') && usesKey(hero, 'dh-weights-people'), 'the hero does not use the two new photos');
  assert.ok(['dh-courts-people', 'dh-cardio-people', 'wayne-gym-people'].every((k) => usesKey(tour, k)), 'the tour does not use the three new photos');
  for (const old of ['dh-courts-flags', 'dh-weight-room']) assert.ok(!usesKey(hero, old), `the hero still uses ${old}`);
  for (const old of ['dh-courts-flags-wide', 'dh-fitness', 'wayne-courts']) assert.ok(!usesKey(tour, old), `the tour still uses ${old}`);
  // No other page uses any of the four (the home page, /facilities/, every other page and script).
  const others = allFiles(DIST).filter((f) => TEXT.test(f) && rel(f) !== 'home-b/index.html');
  const hits = others.flatMap((f) => { const t = readFileSync(f, 'utf8'); return KEYS.filter((k) => usesKey(t, k) || t.includes(k)).map((k) => `${rel(f)}: ${k}`); });
  assert.deepEqual(hits, []);
});

test('test-site build: the two home pages are the same page but for the photos (same visible text), and the strip links each to the other', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  const a = readFileSync(join(DIST, 'index.html'), 'utf8');
  const b = readFileSync(join(DIST, 'home-b', 'index.html'), 'utf8');
  assert.equal(visibleText(b), visibleText(a));
  // [^>]*: the built tags also carry the component's scoped data-astro-cid attribute.
  assert.match(a, /<strong aria-current="page"[^>]*>Home page A: current photos<\/strong><a href="\/home-b\/"[^>]*>Home page B: photos with people<\/a>/);
  assert.match(b, /<a href="\/"[^>]*>Home page A: current photos<\/a><strong aria-current="page"[^>]*>Home page B: photos with people<\/strong>/);
  // Only the home page links to /home-b/ (through the strip); no other page, menu or sitemap does.
  const linking = allFiles(DIST).filter((f) => f.endsWith('.html') && rel(f) !== 'home-b/index.html' && readFileSync(f, 'utf8').includes('/home-b/')).map(rel);
  assert.deepEqual(linking, ['index.html']);
});

test('real-site build: no /home-b/, no file of the four photos and no reference to them, no strip', { skip: skip || (MODE !== 'live' && 'real-site build only') }, () => {
  assert.ok(!existsSync(join(DIST, 'home-b')), '/home-b/ was built on the real site');
  const files = allFiles(DIST);
  assert.deepEqual(files.map(rel).filter((p) => KEYS.some((k) => p.split('/').pop().startsWith(k))), []);
  const sums = KEYS.map((k) => createHash('md5').update(readFileSync(new URL(`../src/assets/photos/${k}.jpg`, import.meta.url))).digest('hex'));
  const copies = files.filter((f) => sums.includes(createHash('md5').update(readFileSync(f)).digest('hex'))).map(rel);
  assert.deepEqual(copies, []);
  const named = files.filter((f) => TEXT.test(f)).flatMap((f) => { const t = readFileSync(f, 'utf8'); return [...KEYS, 'home-b', 'Home page A', 'Home page B'].filter((k) => t.includes(k)).map((k) => `${rel(f)}: ${k}`); });
  assert.deepEqual(named, []);
});
