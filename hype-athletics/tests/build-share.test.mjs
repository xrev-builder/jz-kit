// Share images and icons, checked on a BUILT site (dist/). Run after a build, naming which build it is:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-share.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-share.test.mjs
// Without HYPE_BUILD (plain `npm test`) these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import sharp from 'sharp';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;
const ORIGIN = MODE === 'preview' ? (process.env.PUBLIC_PREVIEW_ORIGIN || 'https://hypeathletics.xrev.co') : 'https://hypeathletics.org';

function htmlFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...htmlFiles(p));
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}
// Astro writes quotes as &#34; (and may write other numeric entities): decode them all, &amp; last.
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');
const meta = (html, key) => { const v = (html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`)) || [])[1]; return v === undefined ? v : unesc(v); };
const isStub = (html) => /http-equiv="refresh"/i.test(html);

test('every real built page has its share image, alt text, Twitter card and the icon links; redirect stubs are the only pages without', { skip }, async () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const files = htmlFiles(DIST);
  const stubs = [], real = [];
  for (const f of files) (isStub(readFileSync(f, 'utf8')) ? stubs : real).push(f);
  assert.ok(real.length >= 60, `only ${real.length} real pages`);
  console.log(`redirect stubs (${stubs.length}): ${stubs.map((f) => '/' + relative(DIST, f)).join(' ')}`);
  const seen = new Map();
  for (const f of real) {
    const html = readFileSync(f, 'utf8');
    const where = '/' + relative(DIST, f);
    assert.ok(!html.includes('name="hype-og"'), `${where}: the build marker was not removed`);
    const img = meta(html, 'og:image');
    assert.ok(img, `${where}: no og:image`);
    const u = new URL(img);
    assert.equal(u.origin, ORIGIN, `${where}: og:image on ${u.origin}`);
    assert.match(u.pathname, /^\/og\/[a-z0-9-]+\.jpg$/, where);
    assert.equal(meta(html, 'twitter:image'), img, `${where}: twitter:image`);
    assert.equal(meta(html, 'twitter:card'), 'summary_large_image', where);
    assert.ok((meta(html, 'og:image:alt') || '').length > 10, `${where}: og:image:alt`);
    assert.ok((meta(html, 'twitter:image:alt') || '').length > 10, `${where}: twitter:image:alt`);
    assert.ok(html.includes('<link rel="icon" href="/favicon.ico" sizes="32x32">') || html.includes('<link rel="icon" href="/favicon.ico" sizes="32x32"/>'), `${where}: favicon.ico link`);
    assert.match(html, /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml"/, where);
    assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"/, where);
    assert.match(html, /<link rel="manifest" href="\/site\.webmanifest"/, where);
    seen.set(u.pathname, where);
  }
  // Every share image exists, is a 1200 x 630 JPEG and stays under 300 KB.
  for (const [p, where] of seen) {
    const file = join(DIST, p);
    assert.ok(existsSync(file), `${where}: ${p} missing`);
    const m = await sharp(file).metadata();
    assert.deepEqual([m.format, m.width, m.height], ['jpeg', 1200, 630], p);
    assert.ok(statSync(file).size <= 300 * 1024, `${p} is ${statSync(file).size} bytes`);
  }
  // The join and membership pages carry their own joining image (/join/ is only a redirect on a live build today).
  for (const page of ['join/index.html', 'membership/index.html']) {
    const html = readFileSync(join(DIST, page), 'utf8');
    if (page === 'join/index.html' && isStub(html)) { assert.equal(MODE, 'live'); continue; }
    assert.match(meta(html, 'og:image:alt'), /Join HYPE/, page);
  }
});

test('icons: favicon.ico (16, 32, 48), favicon.svg, apple-touch-icon 180 with no transparency, 192 and 512, and a manifest naming them', { skip }, async () => {
  const png = async (name, size) => {
    const m = await sharp(join(DIST, name)).metadata();
    assert.deepEqual([m.format, m.width, m.height], ['png', size, size], name);
    return m;
  };
  assert.equal((await png('apple-touch-icon.png', 180)).hasAlpha, false, 'apple-touch-icon has an alpha channel');
  await png('icon-192.png', 192);
  await png('icon-512.png', 512);

  const ico = readFileSync(join(DIST, 'favicon.ico'));
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 3]);
  const sizes = [];
  for (let i = 0; i < 3; i++) {
    const o = 6 + 16 * i, len = ico.readUInt32LE(o + 8), at = ico.readUInt32LE(o + 12);
    const m = await sharp(ico.subarray(at, at + len)).metadata();
    assert.equal(m.width, ico.readUInt8(o));
    sizes.push([m.width, m.height]);
  }
  assert.deepEqual(sizes, [[16, 16], [32, 32], [48, 48]]);

  const svg = readFileSync(join(DIST, 'favicon.svg'), 'utf8');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /href="data:image\/png;base64,/);

  const man = JSON.parse(readFileSync(join(DIST, 'site.webmanifest'), 'utf8'));
  assert.equal(man.name, 'HYPE Athletics');
  for (const ic of man.icons) {
    const n = Number(ic.sizes.split('x')[0]);
    await png(ic.src.slice(1), n);
  }
  assert.deepEqual(man.icons.map((i) => i.sizes), ['192x192', '512x512']);
});

// Daddy & Daughter (Jamal, 2026-12-17: "Daddy daughter is not a free program"; prices only from LeagueApps): LeagueApps
// still says FREE, so no price is shown anywhere until the real one is known. Checked while the event is still built.
const DD = 'daddy-daughter-whisking-up-memories-2027';
test('Daddy & Daughter shows no price and is never called free: program page, JSON-LD, home section, llms.txt', { skip }, () => {
  const page = join(DIST, 'programs', DD, 'index.html');
  if (!existsSync(page)) return;   // the event has finished and is no longer built
  const html = readFileSync(page, 'utf8');
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]).join(' ');
  assert.ok(ld.length > 0, 'no JSON-LD on the page');
  assert.ok(!/"offers"|isAccessibleForFree|"price"/.test(ld), 'the event JSON-LD carries an offer or a free flag');
  assert.ok(!/>\s*Free\s*</i.test(html), 'the program page prints Free');
  const home = readFileSync(join(DIST, 'index.html'), 'utf8');
  const li = (home.match(new RegExp('<li[^>]*data-slug="' + DD + '"[\\s\\S]*?</li>')) || [])[0];
  if (li) assert.ok(!/ne-fee|ne-datefee|>\s*Free\s*</i.test(li), 'the home section prints a price for the event');
  const llms = join(DIST, 'llms.txt');
  if (existsSync(llms)) {
    const line = readFileSync(llms, 'utf8').split('\n').find((l) => l.includes('Daddy & Daughter')) || '';
    assert.ok(!/free/i.test(line), 'llms.txt calls the event free');
  }
});

// HYPE staff's program changes (via Jamal, 2026-12-17). Premier Winter Basketball keeps its listing with no Register
// button and no link to its LeagueApps page anywhere; the removed programs are not built; the Saad Soccer Mondays
// listing links to exactly the address staff gave, over https.
test('staff changes 2026-12-17: Premier Winter has no Register anywhere, removed programs are gone, Saad Soccer Mondays links exactly', { skip }, () => {
  const PREMIER = 'premier-winter-league-2026-27';
  const all = htmlFiles(DIST).map((f) => [f, readFileSync(f, 'utf8')]);
  for (const [f, html] of all) assert.ok(!html.includes('5063232'), relative(DIST, f) + ': links the Premier Winter registration page');
  // No Register for this program on any page. Other programs' cards (the related list on its own page) keep theirs,
  // so only tags naming this program count.
  for (const [f, html] of all) {
    const own = [...html.matchAll(/<[a-z]+\b[^>]*>/g)].map((m) => m[0]).filter((t) => t.includes(`data-program="${PREMIER}"`));
    assert.ok(!own.some((t) => t.includes('program_register_click')), relative(DIST, f) + ': a Register button for Premier Winter');
  }
  const page = join(DIST, 'programs', PREMIER, 'index.html');
  if (existsSync(page)) {   // built while the league runs (to Jan 30, 2027)
    const html = readFileSync(page, 'utf8');
    // (The related-program cards lower down may be other programs' "Front desk" cards; only this page's own lines count.)
    assert.ok(!/front desk, or call us/.test(html) && !/to confirm before you come/.test(html), 'the Premier Winter page claims front-desk registration');
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]).join(' ');
    assert.ok(!/"offers"/.test(ld), 'the Premier Winter JSON-LD carries an offer');
  }
  for (const s of ['winter-indoor-soccer-clinic', 'elite-football-training', 'mens-winter-basketball-league', 'adult-coed-volleyball-league', 'fearless-small-group-4', 'fearless-small-group-12', 'fearless-walk-in']) {
    assert.ok(!existsSync(join(DIST, 'programs', s, 'index.html')), s + ' is still built');
    for (const [f, html] of all) assert.ok(!html.includes('/programs/' + s + '/'), relative(DIST, f) + ' links removed ' + s);
  }
  const saad = join(DIST, 'programs', 'saad-soccer-train-and-play-mondays', 'index.html');
  if (existsSync(saad)) assert.ok(readFileSync(saad, 'utf8').includes('href="https://hypedearborn.leagueapps.com/events/5244188-saad-soccer-train--play-mondays"'), 'Saad Soccer Mondays does not link the exact address');
});
