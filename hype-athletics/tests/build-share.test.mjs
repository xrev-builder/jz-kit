// Share images and icons, checked on a BUILT site (dist/). Run after a build, naming which build it is:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-share.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-share.test.mjs
// Without HYPE_BUILD (plain `npm test`) these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import sharp from 'sharp';
import { isLive } from '../src/data/media-approvals.mjs';
import { HOME_MEDIA } from '../src/data/home-media.mjs';
import { programPagesOf } from './build-programs-of.mjs';
import { readShown, readShipped } from './built-page.mjs';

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
  for (const f of files) (isStub(readShipped(f)) ? stubs : real).push(f);
  assert.ok(real.length >= 60, `only ${real.length} real pages`);
  console.log(`redirect stubs (${stubs.length}): ${stubs.map((f) => '/' + relative(DIST, f)).join(' ')}`);
  const seen = new Map();
  for (const f of real) {
    const html = readShown(f);
    const where ='/' + relative(DIST, f);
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
    const html = readShown(join(DIST, page));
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

// Daddy Daughter Dance: a "coming soon" event (HYPE staff and Jamal, 2026-12-18), wording passed by General Counsel
// 2026-12-18. Counsel's condition 1: the same facts everywhere it appears, and no time, no gym, no price, no "Free" and
// no link to LeagueApps listing 5259743 anywhere in the built output (either mode). Condition 2: no "as listed on" or
// read date. Checked while the event is still ahead (its card drops off after Feb 12, 2027).
const DD_TITLE = 'Daddy Daughter Dance';
const DD_DATE = 'Friday, February 12, 2027';
const DD_NOTE = 'Registration is not open yet. Check back here.';
const DD_ALT = 'Silhouettes of a man and a girl in a dress dancing by a window';
const DD_SLUG = 'event-2027-02-12-daddy-daughter-dance';
const COOK = /cook|kitchen|menu|whisk|chicken|veggie/i;
// What may never be said about the dance: a clock time, a gym, a price, free, a LeagueApps link, a read date.
const DD_NEVER = [/\b\d{1,2}(:\d{2})?\s*(AM|PM)\b/i, /Dearborn|Wayne|Belle Isle/i, /\$\s*\d/, /\bfree\b/i, /leagueapps/i, /as listed on/i, /5259743/];
const visibleText = (h) => unesc(h.replace(/<(script|style|template)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
const attrValues = (h) => [...h.matchAll(/\s(?:alt|title|content|href|aria-label)="([^"]*)"/g)].map((m) => unesc(m[1]));
function allFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...allFiles(p)); else out.push(p);
  }
  return out;
}
const neverSaid = (where, text) => { for (const re of DD_NEVER) assert.ok(!re.test(text), `${where}: ${re} in ${JSON.stringify(text.slice(0, 300))}`); };

test('Daddy Daughter Dance: no built file of any kind contains LeagueApps listing 5259743', { skip }, () => {
  const files = allFiles(DIST);
  assert.ok(files.length > 100);
  const hits = files.filter((f) => readFileSync(f).includes('5259743')).map((f) => relative(DIST, f));
  assert.deepEqual(hits, []);
});

test('Daddy Daughter Dance: a coming-soon event with the passed wording and nothing else (events page, home row, llms.txt, sitemap)', { skip }, () => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });
  const ahead = (process.env.HYPE_BUILD_DATE || today) <= '2027-02-12';
  // No program page: the old addresses 301 to /events/ (dist/_redirects), never a page of their own.
  assert.ok(!existsSync(join(DIST, 'programs', 'daddy-daughter-dance-2027')), 'the old program page is still built');
  const redirects = readFileSync(join(DIST, '_redirects'), 'utf8').split('\n').filter((l) => /daddy/i.test(l) && !l.startsWith('#'));
  assert.deepEqual(redirects.map((l) => l.trim().split(/\s+/).slice(1)), [['/events/', '301'], ['/events/', '301']]);
  for (const f of allFiles(DIST).filter((x) => /sitemap.*\.xml$/.test(x))) assert.ok(!/daddy/i.test(readShipped(f)), `${f} lists a dance page`);
  if (!ahead) return;

  // The Events page card: label, title, date, note and photo, and nothing more.
  const ev = readShown(join(DIST, 'events', 'index.html'));
  const card = ev.split('<article').find((a) => a.includes(DD_TITLE));
  assert.ok(card, 'no dance card on /events/');
  const cardText = visibleText('<article' + card.split('</article>')[0]);
  for (const s of ['Coming soon', DD_TITLE, DD_DATE, DD_NOTE]) assert.ok(cardText.includes(s), `the card lacks "${s}"`);
  neverSaid('/events/ card', cardText);
  neverSaid('/events/ card values', attrValues(card.split('</article>')[0]).join(' | '));
  assert.ok(card.includes(`alt="${DD_ALT}"`), 'the card photo is not the dance photo with counsel\'s alt');
  assert.ok(!COOK.test(cardText), 'cooking wording on the card');
  // JSON-LD: the dance is left out (no confirmed place, no offer), on every day. Meta: the page's own never names it.
  const ld = [...readShipped(join(DIST, 'events', 'index.html')).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]).join(' ');
  assert.ok(!/Daddy/i.test(ld), 'the dance is in the JSON-LD');
  for (const k of ['description', 'og:description', 'twitter:description', 'og:image:alt', 'og:title']) assert.ok(!/Daddy/i.test(meta(ev, k) ?? ''), `${k} names the dance`);

  // The home "Next at HYPE" row: no Register button, no gym, the only link /events/.
  const home = readShown(join(DIST, 'index.html'));
  const li = (home.match(new RegExp('<li[^>]*data-slug="' + DD_SLUG + '"[\\s\\S]*?</li>')) || [])[0];
  assert.ok(li, 'no coming-soon row for the dance on the home page');
  const liText = visibleText(li);
  for (const s of ['Coming soon', DD_TITLE, DD_DATE, DD_NOTE]) assert.ok(liText.includes(s), `the home row lacks "${s}"`);
  neverSaid('home row', liText);
  neverSaid('home row values', attrValues(li).join(' | '));
  assert.ok(!/Register|btn-primary|data-la-id|data-fee|ne-fee|ne-datefee/.test(li), 'the home row has a register button, an id or a price');
  assert.deepEqual([...li.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), ['/events/', '/events/']);
  assert.match(li, /data-loc=""/);
  assert.ok(/data-pic="daddy-daughter-dance"/.test(li) && li.includes(`alt="${DD_ALT}"`), 'the home row does not use the dance photo');

  // llms.txt: the same facts.
  const llms = join(DIST, 'llms.txt');
  if (existsSync(llms)) {
    const line = readFileSync(llms, 'utf8').split('\n').find((l) => l.includes(DD_TITLE)) || '';
    assert.equal(line, `- ${DD_TITLE}: ${DD_DATE}. Coming soon. ${DD_NOTE}`);
  }
});

// Counsel's word edits and the menus (General Counsel, 2026-12-17).
test('counsel 2026-12-17: a sport with nothing open is in no menu or sport list but its page still builds; the wording edits', { skip }, () => {
  // As shown on the build day: a page also holds the menus and the "Nothing open" line of later days (tests/built-page.mjs).
  const all = htmlFiles(DIST).map((f) => [f, readShown(f)]);
  // A sport page that shows "Nothing open right now" has nothing open; no menu, footer or "More at HYPE" list links it.
  const empty = all.filter(([, h]) => h.includes('Nothing open right now')).map(([f]) => relative(DIST, f).split(sep)[0]);
  for (const s of empty) {
    for (const [f, html] of all) {
      const menus = [...html.matchAll(/<(header|footer)\b[\s\S]*?<\/\1>|<ul class="others"[\s\S]*?<\/ul>/g)].map((m) => m[0]).join(' ');
      assert.ok(!menus.includes(`href="/${s}/"`), `${relative(DIST, f)}: a menu or sport list links /${s}/, which has nothing open`);
    }
  }
  // Sports with something open stay in the menu (basketball always has programs).
  assert.ok(/<header\b[\s\S]*?href="\/basketball\/"[\s\S]*?<\/header>/.test(readShown(join(DIST, 'index.html'))), 'basketball fell out of the menu');
  for (const [f] of all) assert.ok(!readShipped(f).includes('Next season is coming'), relative(DIST, f) + ': the old empty-page heading');
  const pol = readShown(join(DIST, 'policies-2', 'index.html'));
  assert.ok(pol.includes('No phones, bags or belongings on the courts or bleachers.') && !/Keep belongings with you|locker/i.test(pol), 'the policies belongings line');
  const foot = join(DIST, 'football', 'index.html');
  assert.ok(existsSync(foot), '/football/ must stay reachable by its address');
  assert.ok(readShown(foot).includes('When it runs, football training at HYPE covers position-specific skills, game strategy and technique in a safe, structured setting.'), 'the football lede');
  const tr = readShown(join(DIST, 'our-trainers', 'index.html'));
  assert.ok(!/trainers in Dearborn Heights and Wayne/.test(tr), 'the trainers page still names Wayne');
});

// HYPE staff's program changes (via Jamal, 2026-12-17). Premier Winter Basketball keeps its listing with no Register
// button and no link to its LeagueApps page anywhere; the removed programs are not built; the Saad Soccer Mondays
// listing links to exactly the address staff gave, over https.
test('staff changes 2026-12-17: Premier Winter has no Register anywhere, removed programs are gone, Saad Soccer Mondays links exactly', { skip }, () => {
  const PREMIER = 'premier-winter-league-2026-27';
  const all = htmlFiles(DIST).map((f) => [f, readShipped(f)]);
  // No page links (or names in any other way) its closed registration. The one exception: the home block's
  // data-la-known list on preview builds, which carries the bare id as data so the reader never adds it back (CTO,
  // 2026-12-17). That attribute is not a link; it is removed before the check, and only on preview builds.
  const noKnown = (h) => (MODE === 'preview' ? h.replace(/\sdata-la-known="[^"]*"/g, '') : h);
  for (const [f, html] of all) assert.ok(!noKnown(html).includes('5063232'), relative(DIST, f) + ': links the Premier Winter registration page');
  // No Register for this program on any page. Other programs' cards (the related list on its own page) keep theirs,
  // so only tags naming this program count.
  for (const [f, html] of all) {
    const own = [...html.matchAll(/<[a-z]+\b[^>]*>/g)].map((m) => m[0]).filter((t) => t.includes(`data-program="${PREMIER}"`));
    assert.ok(!own.some((t) => t.includes('program_register_click')), relative(DIST, f) + ': a Register button for Premier Winter');
  }
  const page = join(DIST, 'programs', PREMIER, 'index.html');
  if (existsSync(page)) {   // built while the league runs (to Jan 30, 2027)
    const html = readShipped(page);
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
  if (existsSync(saad)) assert.ok(readShown(saad).includes('href="https://hypedearborn.leagueapps.com/events/5244188-saad-soccer-train--play-mondays"'), 'Saad Soccer Mondays does not link the exact address');
});

// The transaction-fee note (General Counsel, 2026-12-17): a flagged program's price reads "<amount> + transaction fee at
// checkout" on its page, on every card and in its home row; an unflagged one (every Wayne program) never has the words.
// The flags come from src/data/programs.ts, loaded the way the build loads it.
const WORDS = '+ transaction fee at checkout';
const text = (h) => unesc(h.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ');
async function loadPrograms() {
  const { createServer } = await import('vite');
  const vite = await createServer({ logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
  try { return (await vite.ssrLoadModule('/src/data/programs.ts')).programs; } finally { await vite.close(); }
}
test('transaction fee: flagged prices carry counsel\'s words on the page, cards and home row; no unflagged or Wayne price does', { skip }, async () => {
  const { feeParts, feeLine, TX_FEE_WORDS_ONLINE } = await import('../src/lib/fee-text.mjs');
  const programs = await loadPrograms();
  const desk = programs.filter((p) => p.frontDesk && p.txFee).map((p) => p.slug).sort();
  assert.deepEqual(desk, ['tae-kwon-do-adults', 'tae-kwon-do-youth-mwf', 'tae-kwon-do-youth-tue-thu', 'youth-boxing'],
    'counsel named the three Tae Kwon Do listings and Youth Boxing for the online-checkout words');
  const built = programs.filter((p) => existsSync(join(DIST, 'programs', p.slug, 'index.html')));
  assert.ok(built.some((p) => p.txFee) && built.some((p) => p.location === 'wayne' && p.fee), 'sanity: flagged and Wayne priced programs are built');
  assert.ok(!programs.some((p) => p.location === 'wayne' && p.txFee), 'a Wayne program is flagged (none of the 7 Wayne listings showed the marker)');
  const index = readShown(join(DIST, 'programs', 'index.html'));
  const home = readShown(join(DIST, 'index.html'));
  const cards = [...index.matchAll(/<article\b[^>]*class="pc[^"]*"[\s\S]*?<\/article>/g)].map((m) => m[0]);
  const cardOf = (slug) => cards.find((c) => c.includes(`href="/programs/${slug}/"`));
  const rowOf = (slug) => (home.match(new RegExp('<li[^>]*data-slug="' + slug + '"[\\s\\S]*?</li>')) || [])[0];
  let rows = 0;
  for (const p of built) {
    const html = readShown(join(DIST, 'programs', p.slug, 'index.html'));
    const own = text(html.split('You might also like')[0]);
    const card = cardOf(p.slug);
    const row = rowOf(p.slug);
    const f = feeParts(p.fee, p.feeNote, p.txFee, p.frontDesk);
    if (f && f.tx) {
      const words = p.frontDesk ? TX_FEE_WORDS_ONLINE : WORDS;
      const other = p.frontDesk ? WORDS : TX_FEE_WORDS_ONLINE;
      const want = `${f.amount} ${words}`;
      assert.ok(own.includes(want), `${p.slug}: its page does not show "${want}"`);
      // The whole fee row, drop-in words included ("$40 drop-in + transaction fee").
      assert.ok(own.includes(feeLine(p.fee, p.feeNote, p.txFee, p.frontDesk)), `${p.slug}: its fee row is not the full fee line`);
      if (/\$\d[\d,.]* drop-in/.test(p.feeNote ?? '')) assert.match(own, /\$\d[\d,.]* drop-in \+ transaction fee/, `${p.slug}: drop-in without the words`);
      for (const h of [own, card ?? '', row ?? '']) assert.ok(!text(h).includes(other), `${p.slug}: shows "${other}"`);
      assert.ok(card && text(card).includes(want), `${p.slug}: its card does not show "${want}"`);
      if (row) { rows++; assert.ok(text(row).includes(want), `${p.slug}: its home row does not show "${want}"`); }
      // JSON-LD: the price stays the plain number.
      const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]).join(' ');
      assert.ok(!ld.includes('transaction fee'), `${p.slug}: the JSON-LD carries the words`);
      for (const m of ld.matchAll(/"price":"([^"]*)"/g)) assert.match(m[1], /^\d+(\.\d+)?$/, `${p.slug}: JSON-LD price "${m[1]}"`);
    } else {
      assert.ok(!own.includes('transaction fee'), `${p.slug}: unflagged, but its page shows the words`);
      if (card) assert.ok(!text(card).includes('transaction fee'), `${p.slug}: unflagged, but its card shows the words`);
      if (row) assert.ok(!text(row).includes('transaction fee'), `${p.slug}: unflagged, but its home row shows the words`);
    }
  }
  // Wayne, wherever its prices show: no card, row or llms.txt line for a Wayne program has the words.
  // On every day the pages will show, not only the build day (tests/built-page.mjs).
  const everyCard = [...readShipped(join(DIST, 'programs', 'index.html')).matchAll(/<article\b[^>]*class="pc[^"]*"[\s\S]*?<\/article>/g)].map((m) => m[0]);
  for (const c of everyCard.filter((c) => /data-loc="wayne"/.test(c))) assert.ok(!text(c).includes('transaction fee'), 'a Wayne card shows the words');
  for (const m of readShipped(join(DIST, 'index.html')).matchAll(/<li[^>]*data-loc="wayne"[\s\S]*?<\/li>/g)) assert.ok(!text(m[0]).includes('transaction fee'), 'a Wayne home row shows the words');
  const llms = join(DIST, 'llms.txt');
  if (existsSync(llms)) {
    for (const line of readFileSync(llms, 'utf8').split('\n').filter((l) => l.includes(', Wayne)'))) assert.ok(!line.includes('transaction fee'), 'llms.txt: a Wayne price has the words');
    const lt = readFileSync(llms, 'utf8');
    assert.ok(lt.includes(WORDS), 'llms.txt: no flagged price has the words');
    // Every built flagged program's full fee line is in llms.txt, with the wording for its kind.
    for (const p of built.filter((p) => p.txFee && p.fee)) assert.ok(lt.includes(feeLine(p.fee, p.feeNote, p.txFee, p.frontDesk)), `llms.txt: ${p.slug} fee line`);
  }
  assert.ok(rows > 0, 'no flagged program in the home rows to check');
});

// Meta descriptions (counsel C-a, 2026-12-17): never cut inside a piece. The description is the title sentence, then
// whole facts (fee line first) and whole blurb sentences; if it shows a "$", the program's full fee line is there.
test('meta description on every program page: whole pieces only, fee line whole or absent, at most 160', { skip }, async () => {
  const { feeLine } = await import('../src/lib/fee-text.mjs');
  const { locations } = await (async () => {
    const { createServer } = await import('vite');
    const vite = await createServer({ logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
    try { return await vite.ssrLoadModule('/src/data/site.ts'); } finally { await vite.close(); }
  })();
  const programs = await loadPrograms();
  let n = 0;
  for (const p of programs) {
    const f = join(DIST, 'programs', p.slug, 'index.html');
    if (!existsSync(f)) continue;
    n++;
    const d = meta(readShown(f), 'description');
    assert.ok(d && d.length <= 160, `${p.slug}: description missing or over 160 (${d?.length})`);
    const head = `${p.title} at HYPE Athletics ${locations[p.location].name}.`;
    assert.ok(d.startsWith(head), `${p.slug}: description does not start with its title sentence`);
    const fee = feeLine(p.fee, p.feeNote, p.txFee, p.frontDesk);
    const facts = [fee, p.ages, p.days, p.time, p.dates].filter(Boolean);
    const after = d.slice(head.length);
    const kept = facts.filter((x) => after.includes(x));
    const list = kept.length ? ` ${kept.join(' · ')}.` : '';
    assert.ok(after.startsWith(list), `${p.slug}: the facts are not whole pieces: "${d}"`);
    // What follows is whole blurb sentences: the blurb starts with it, and it ends a sentence or the blurb.
    const tail = after.slice(list.length).trim();
    if (tail) {
      assert.ok(p.blurb && p.blurb.startsWith(tail), `${p.slug}: text after the facts is not the blurb's start: "${tail}"`);
      assert.ok(tail === p.blurb.trim() || /[.!?]$/.test(tail), `${p.slug}: the blurb is cut mid-sentence: "${tail}"`);
    }
    if (d.includes('$')) assert.ok(fee && d.includes(fee), `${p.slug}: shows a price but not its full fee line: "${d}"`);
    if (fee) assert.ok(d.includes(fee), `${p.slug}: its fee line did not fit first: "${d}"`);
  }
  // Every program the data says is current on the build's day was checked (CTO, 2026-12-27; was "more than 20").
  const { day, current } = await programPagesOf(DIST);
  assert.equal(n, current.length, `${n} program pages checked, ${current.length} programs current on ${day}`);
});

// Preview home rows carry what the browser needs to rebuild a price when only the flag flips (CTO, 2026-12-17): the
// hand-kept fee, flag, front-desk mark and fee note, exactly as programs.ts has them. Live rows carry none of these.
test('home rows: preview rows carry data-fee, data-tx, data-desk and data-note from programs.ts; live rows none', { skip }, async () => {
  const programs = await loadPrograms();
  const home = readShipped(join(DIST, 'index.html'));   // each row in every form it will take
  const rows = [...home.matchAll(/<li\b[^>]*data-slug="([^"]+)"[^>]*>/g)];
  assert.ok(rows.length > 0, 'no home rows');
  // An attribute's value; '' when written with no value; undefined when absent.
  const attr = (tag, k) => { const m = tag.match(new RegExp(`\\s${k}(?:="([^"]*)")?(?=[\\s/>])`)); return m ? unesc(m[1] ?? '') : undefined; };
  for (const [tag, slug] of rows) {
    const p = programs.find((x) => x.slug === slug);
    if (!p) continue;
    if (MODE === 'preview') {
      assert.equal(attr(tag, 'data-fee'), p.fee ?? '', `${slug}: data-fee`);
      assert.equal(attr(tag, 'data-tx'), p.txFee ? '1' : '', `${slug}: data-tx`);
      assert.equal(attr(tag, 'data-desk'), p.frontDesk ? '1' : undefined, `${slug}: data-desk`);
      assert.equal(attr(tag, 'data-note'), p.feeNote || undefined, `${slug}: data-note`);
    } else {
      for (const k of ['data-fee', 'data-tx', 'data-desk', 'data-note']) assert.equal(attr(tag, k), undefined, `${slug}: live row has ${k}`);
    }
  }
});

// Registration-off programs keep their LeagueApps id as data (CTO, 2026-12-17): on preview builds the home block's known
// list has it, so the reader never adds the program back as a bare row; on live builds it appears nowhere.
test('registration-off programs: each has a laId and no link; preview known list carries it; live pages never do', { skip }, async () => {
  const programs = await loadPrograms();
  const off = programs.filter((p) => p.registerOff);
  assert.ok(off.length >= 2, 'sanity: Premier Winter and the Fundamental Clinic are registration-off');
  for (const p of off) {
    assert.ok(!p.url, `${p.slug}: registration-off with a link`);
    assert.match(p.laId ?? '', /^\d{4,12}$/, `${p.slug}: registration-off without its LeagueApps id`);
  }
  assert.ok(!programs.some((p) => p.laId && !p.registerOff), 'a laId on a program that is not registration-off');
  const home = readShipped(join(DIST, 'index.html'));
  const attr = (home.match(/\sdata-la-known="([^"]*)"/) || [])[1];
  if (MODE === 'preview') {
    assert.ok(attr, 'preview home has no data-la-known');
    const known = JSON.parse(unesc(attr));
    for (const p of off.filter((p) => existsSync(join(DIST, 'programs', p.slug, 'index.html')))) {
      assert.ok((known[p.location] || []).includes(p.laId), `${p.slug}: its id is not in the known list`);
    }
  } else {
    assert.equal(attr, undefined, 'live home carries data-la-known');
    for (const f of htmlFiles(DIST)) {
      const html = readShipped(f);
      for (const p of off) assert.ok(!html.includes(p.laId), `${relative(DIST, f)}: carries ${p.slug}'s LeagueApps id`);
    }
  }
});

// "Schedule and fee as listed on" shows the read that set them (counsel C-d, 2026-12-17).
test('program pages: "as listed on" is Dec 17, 2026 for every program read that day, Nov 18, 2026 for the rest', { skip }, async () => {
  const programs = await loadPrograms();
  let n = 0;
  for (const p of programs) {
    const f = join(DIST, 'programs', p.slug, 'index.html');
    if (!existsSync(f)) continue;
    n++;
    const want = p.readOn === '2026-12-17' ? 'Dec 17, 2026' : 'Nov 18, 2026';
    assert.ok(text(readShown(f)).includes(`Schedule and fee as listed on ${want}.`), `${p.slug}: not "as listed on ${want}"`);
    if (p.url && /\.leagueapps\.com\//.test(p.url)) assert.equal(p.readOn, '2026-12-17', `${p.slug}: a LeagueApps program not marked read on Dec 17`);
  }
  const { day, current } = await programPagesOf(DIST);
  assert.equal(n, current.length, `${n} program pages checked, ${current.length} programs current on ${day}`);
});

// Ended programs leave as designed (CTO, 2026-12-27), never silently: each program that ended before the build's day
// has no page, no sitemap entry and no link anywhere, so the Worker answers its old address with the 404 page
// (deploy/worker.js: not in the build, not a redirect), unless public/_redirects sends it on, to a page that is built.
// The ended ones are listed in the test output.
test('program pages: every current program is built; every ended one is gone (404, or a redirect to a built page), and listed', { skip }, async (t) => {
  const { day, current, ended } = await programPagesOf(DIST);
  const built = readdirSync(join(DIST, 'programs'), { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(DIST, 'programs', e.name, 'index.html'))).map((e) => e.name).sort();
  assert.deepEqual(built, current, `the built program pages are not the programs current on ${day}`);
  t.diagnostic(`build day ${day}: ${current.length} program pages built; ${ended.length} ended and gone: ${ended.join(', ') || 'none'}`);
  const redirects = Object.fromEntries(readFileSync(join(DIST, '_redirects'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/)).map(([from, to]) => [from, to]));
  const sitemap = allFiles(DIST).filter((f) => /sitemap.*\.xml$/.test(f)).map((f) => readShipped(f)).join('\n');
  const pages = htmlFiles(DIST).map((f) => [relative(DIST, f), readShipped(f)]);
  for (const slug of ended) {
    const path = `/programs/${slug}/`;
    assert.equal(existsSync(join(DIST, 'programs', slug)), false, `${slug}: ended before ${day} but its page is built`);
    assert.equal(sitemap.includes(path), false, `${slug}: ended but still in the sitemap`);
    for (const [f, html] of pages) assert.equal(html.includes(`href="${path}"`), false, `${f}: links to ended ${path}`);
    const to = redirects[path];
    if (to) assert.ok(existsSync(join(DIST, to.replace(/^\//, ''), 'index.html')), `${path} redirects to ${to}, which is not built`);
  }
  // The 404 page the Worker answers with is built.
  assert.ok(existsSync(join(DIST, '404.html')), 'no 404 page');
});

// Fundamental Basketball Clinic: LeagueApps shows registration closed (page 5184588, 2026-12-17). Counsel: while closed,
// no Register button anywhere for it, and no open-registration wording; the listing stays.
test('Fundamental Basketball Clinic: registration closed, so no Register for it anywhere; its listing stays', { skip }, () => {
  const SLUG = 'fundamental-basketball-clinic-winter-2027';
  const all = htmlFiles(DIST).map((f) => [f, readShipped(f)]);
  for (const [f, html] of all) {
    const own = [...html.matchAll(/<[a-z]+\b[^>]*>/g)].map((m) => m[0]).filter((t) => t.includes(`data-program="${SLUG}"`));
    assert.ok(!own.some((t) => t.includes('program_register_click')), relative(DIST, f) + ': a Register button for the Fundamental Clinic');
    assert.ok(!html.includes('5184588-fundamental-basketball-clinic'), relative(DIST, f) + ': links its closed registration page');
  }
  const page = join(DIST, 'programs', SLUG, 'index.html');
  if (!existsSync(page)) return;   // built until it ends (Mar 3, 2027)
  const html = readShipped(page);
  const ownOf = (h) => text(h.split('You might also like')[0]);
  const own = ownOf(readShown(page));
  assert.ok(own.includes('Fundamental Basketball Clinic') && own.includes('$60'), 'the listing or its fee is gone');
  assert.ok(!/Register now|View & register|registration page|front desk, or call us|to confirm before you come/i.test(ownOf(html)), 'open-registration wording on its page');
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]).join(' ');
  assert.ok(!/"offers"/.test(ld), 'its JSON-LD carries an offer');
});

// Jamal, 2026-12-18, on the "Stock photo" label: "why in the fuck would you ever put this on this or any site". It was
// removed everywhere and must not come back: either build fails if any served page, script or stylesheet carries the
// words or a photo-label element.
test('either build: no served file says "Stock photo" or has a photo label (data-photonote, .photonote)', { skip }, () => {
  const files = allFiles(DIST).filter((f) => /\.(html|js|mjs|css|json|xml|txt)$/.test(f));
  assert.ok(files.length > 50, `${DIST}/ is missing or empty: build first`);
  const hits = files.filter((f) => /stock photo|data-photonote|\.photonote\b/i.test(readShipped(f)))
    .map((f) => relative(DIST, f).split(sep).join('/'));
  assert.deepEqual(hits, []);
});

// Jamal, 2026-12-18: "Look at the text coming off the button" (the tour's side list, "Child care & after-school
// tutoring"). From 1100 px, where the list is a column, its labels wrap inside their buttons. A built page cannot
// measure text against a box; this checks the rule that lets them wrap is in each tour page's stylesheets, and the
// Chief of Staff measures every label's box against its button's.
test('facility tour: the side list lets long labels wrap inside their buttons from 1100 px', { skip }, () => {
  const pages = ['index.html', 'facilities/index.html', 'membership/index.html'].filter((p) => existsSync(join(DIST, p)));
  assert.ok(pages.length >= 2, `the tour pages were not built: ${pages}`);
  for (const p of pages) {
    const html = readShown(join(DIST, p));
    const css = [...[...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => readFileSync(join(DIST, m[1]), 'utf8')),
      ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1])].join('\n');
    const block = (css.match(/@media\s*\(min-width:\s*1100px\)\s*\{((?:[^{}]*\{[^{}]*\})*?[^{}]*\.list[^{}]*button[^{}]*\{[^}]*white-space:\s*normal[^}]*\})/) || [])[1];
    assert.ok(block, `${p}: no rule letting the side list's labels wrap from 1100 px`);
  }
});

// The page B tour photos the home page may show (src/data/home-b.ts tour).
const PROMOTED = /\/_astro\/(dh-courts-camp-wide|dh-turf-camp-wide|dh-cardio-clip-still|dh-strength-turf-clip-still|wayne-gym-people)[._]/;

// Facility tour photos (counsel PASS 2026-12-17). The tour is on the home, facilities and membership pages.
test('facility tour: no photo carries a label; the stock photo\'s alt says nothing about HYPE; studio, sauna and courts photos as passed by counsel', { skip }, () => {
  const pages = ['index.html', 'facilities/index.html', 'membership/index.html'].filter((p) => existsSync(join(DIST, p)));
  assert.ok(pages.length >= 2, `the tour pages were not built: ${pages}`);
  let stock = 0, studio = 0, courts = 0, sauna = 0;
  for (const p of pages) {
    const html = readShown(join(DIST, p));
    const slides = [...html.matchAll(/<figure[^>]*data-slide="([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/figure>/g)];
    assert.ok(slides.length >= 10, `${p}: only ${slides.length} tour slides`);
    for (const [, id, body] of slides) {
      const alt = unesc((body.match(/<img [^>]*alt="([^"]*)"/) || [])[1] ?? '');
      // The home page is page B (Jamal, 2026-12-18): a slide showing a page B photo (src/data/home-b.ts tour, gated by
      // the media ledger) is checked in tests/build-home-b.test.mjs, where the two 1920 x 1080 clip stills may build
      // to 1920. Every other slide here as before.
      const promoted = p === 'index.html' && PROMOTED.test(body);
      // Image weight (CTO, 2026-12-17): no tour image is built wider than 1400.
      const built = [...body.matchAll(/ (\d+)w\b/g)].map((m) => Number(m[1]));
      if (/<img /.test(body)) assert.ok(built.length && Math.max(...built) <= (promoted ? 1920 : 1400), `${p} ${id}: tour widths ${built}`);
      // No label on any photo (Jamal, 2026-12-18: the "Stock photo" label removed, never to come back).
      assert.ok(!/data-photonote|Stock photo/i.test(body), `${p} ${id}: a label on the photo`);
      if (/\/after-school-tutoring\./.test(body)) {
        stock++;
        assert.equal(alt, 'Children writing in notebooks at a table', `${p} ${id}: alt`);
      }
      if (id === 'kids') assert.ok(/\/after-school-tutoring\./.test(body), `${p}: the kids slide does not show the tutoring photo`);
      if (id === 'studio') {
        studio++;
        assert.ok(/\/dh-martial-arts-studio\./.test(body), `${p}: the studio slide does not show its photo`);
        assert.equal(alt, 'A student jumps to kick a pad held by a coach in the martial arts studio', `${p}: studio alt`);
        assert.match(body, /object-position:\s*center 35%/, `${p}: studio photo position`);
        // The source is 1080 wide: no larger size is built.
        const ws = [...body.matchAll(/ (\d+)w\b/g)].map((m) => Number(m[1]));
        assert.ok(ws.length && Math.max(...ws) <= 1080, `${p}: studio widths ${ws}`);
      }
      if (id === 'sauna') {
        sauna++;
        assert.ok(/\/dh-sauna\./.test(body), `${p}: the sauna slide does not show its photo`);
        assert.equal(alt, 'Wood benches and a tiled floor inside the sauna', `${p}: sauna alt`);
        // The source is 863 wide: no larger size is built.
        const ws = [...body.matchAll(/ (\d+)w\b/g)].map((m) => Number(m[1]));
        assert.ok(ws.length && Math.max(...ws) <= 863, `${p}: sauna widths ${ws}`);
      }
      if (id === 'courts') {
        courts++;
        if (promoted) continue;
        assert.ok(/\/dh-courts-flags-wide\./.test(body), `${p}: the courts slide does not show the flags photo`);
        assert.equal(alt, 'Hardwood basketball courts under a row of flags at HYPE Dearborn Heights', `${p}: courts alt`);
      }
    }
  }
  assert.ok(stock >= pages.length && studio === pages.length && courts === pages.length && sauna === pages.length,
    `stock ${stock}, studio ${studio}, courts ${courts}, sauna ${sauna}`);
});

// Women-only gym clip (Chief of Staff, 2026-12-18; counsel PASS WITH CONDITIONS, test site only): the poster photo and
// the clip on that slide only, the clip unchanged and not loaded at build, the pause button there, and neither file
// used anywhere else (no other page, no share image).
// Test-site builds only: the real-site build leaves the media out (next test).
test('facility tour: the women-only gym slide has its poster, its clip (no src at build) and a pause button; no other slide has a clip', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  // /home-b/ is no longer built (page B is the home page and /home-b/ forwards to /, 2026-12-18).
  assert.ok(!existsSync(join(DIST, 'home-b')), '/home-b/ was built');
  const pages = ['index.html', 'facilities/index.html', 'membership/index.html'].filter((p) => existsSync(join(DIST, p)));
  assert.ok(pages.length >= 2, `the tour pages were not built: ${pages}`);
  let found = 0;
  for (const p of pages) {
    const html = readShown(join(DIST, p));
    for (const [, id, body] of html.matchAll(/<figure[^>]*data-slide="([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/figure>/g)) {
      if (id !== 'womens-gym') {
        // The home page's (page B's) courts, turf, studio, fitness and strength slides play their own clips (2026-12-18;
        // tests/build-home-b.test.mjs checks them); never the women's gym clip, and no other slide or page has one.
        const ownClip = p === 'index.html' && ['courts', 'turf', 'studio', 'fitness', 'strength'].includes(id);
        assert.ok(!/womens-gym\.mp4/.test(body), `${p} ${id}: the women's gym clip on another slide`);
        if (!ownClip) assert.ok(!/<video|clip-toggle/.test(body), `${p} ${id}: a clip on another slide`);
        continue;
      }
      found++;
      assert.ok(/\/dh-womens-gym\./.test(body), `${p}: no poster photo`);
      assert.equal(unesc((body.match(/<img [^>]*alt="([^"]*)"/) || [])[1] ?? ''), 'A woman training on a machine in the women-only gym', `${p}: alt`);
      assert.ok(!/Photo coming soon|class="nophoto"/.test(body), `${p}: still "Photo coming soon"`);
      assert.ok(!/data-photonote/.test(body), `${p}: a label on the slide`);
      const video = (body.match(/<video\b[^>]*>/) || [])[0];
      assert.ok(video, `${p}: no clip`);
      assert.match(video, /data-src="\/video\/womens-gym\.mp4"/);
      for (const a of [/\smuted\b/, /\sloop\b/, /\splaysinline\b/, /preload="none"/, /aria-hidden="true"/, /tabindex="-1"/]) assert.match(video, a, `${p}: clip ${a}`);
      assert.ok(!/\ssrc=|\scontrols\b|\sautoplay\b/.test(video), `${p}: clip has src, controls or autoplay at build: ${video}`);
      const btn = (body.match(/<button\b[^>]*data-tour-video-toggle[^>]*>/) || [])[0];
      assert.ok(btn, `${p}: no pause button`);
      assert.match(btn, /aria-label="Pause video"/);
      assert.match(btn, /\shidden\b/);
      assert.ok(/<h3[^>]*>Women-only gym<\/h3>/.test(body) && /<p[^>]*>A private gym and group fitness classes for women only\.<\/p>/.test(body), `${p}: slide copy changed`);
    }
  }
  assert.equal(found, pages.length, 'the women-only gym slide is missing on a tour page');
  // The clip is shipped byte for byte.
  const built = join(DIST, 'video', 'womens-gym.mp4');
  assert.ok(existsSync(built), 'dist/video/womens-gym.mp4 missing');
  assert.ok(readFileSync(built).equals(readFileSync(new URL('../public/video/womens-gym.mp4', import.meta.url))), 'the built clip differs from public/video/womens-gym.mp4');
  // Used nowhere else, and never a share image.
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  for (const f of walk(DIST).filter((x) => x.endsWith('.html'))) {
    const html = readShipped(f);
    const rel = relative(DIST, f).split(sep).join('/');
    for (const m of html.matchAll(/<meta[^>]*(?:og:image|twitter:image)[^>]*>/g)) assert.ok(!/womens-gym/.test(m[0]), `${rel}: share image uses the women's gym`);
    if (pages.includes(rel)) continue;
    assert.ok(!/womens-gym\.mp4|dh-womens-gym/.test(html), `${rel}: uses the women's gym clip or still outside the tour`);
  }
});

// Counsel's limits on three site pictures (media ledger notes, 2026-12-18): the sauna picture on the "Steam rooms &
// saunas" slide only; the tutoring stock photo on its tour slide only; the martial arts studio still on its slide and,
// as counsel passed for the hero (2026-12-18 14:36), the hero wall's "Martial Arts" panel. Checked on every built page:
// cut out the allowed parts, and the file's name must appear nowhere else.
test('either build: the sauna, tutoring and studio pictures appear only where counsel allowed them', { skip }, () => {
  const LIMITS = { 'dh-sauna': ['sauna'], 'after-school-tutoring': ['kids'], 'dh-martial-arts-studio': ['studio'] };
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  const bad = [];
  let seen = 0;
  for (const f of walk(DIST).filter((x) => x.endsWith('.html'))) {
    const html = readShipped(f);
    for (const [key, slides] of Object.entries(LIMITS)) {
      if (!html.includes(`/${key}.`) && !html.includes(`/${key}_`)) continue;
      let rest = html;
      for (const id of slides) rest = rest.replace(new RegExp(`<figure[^>]*data-slide="${id}"[^>]*>[\\s\\S]*?<\\/figure>`, 'g'), () => { seen++; return ''; });
      if (key === 'dh-martial-arts-studio') rest = rest.replace(/<div\b[^>]*data-hero-wall[^>]*>[\s\S]*?<button\b[^>]*data-hero-wall-toggle[\s\S]*?<\/button>\s*<\/div>/, '');
      if (rest.includes(`/${key}.`) || rest.includes(`/${key}_`)) bad.push(`${relative(DIST, f)}: ${key} outside its slide`);
    }
  }
  assert.ok(seen > 0, 'none of the three pictures was found on any page');
  assert.deepEqual(bad, []);
});

// Real-site builds (counsel, 2026-12-18, a condition before any live deploy): the clip and still are passed for the
// test site only, so the real-site build has neither. The slide is as it was before them ("Photo coming soon", no
// picture, clip or button), dist/ holds neither file, and no page, script or stylesheet names them.
test('real-site build: the women-only gym slide has no photo, clip or button; neither file is in dist/ or named anywhere; other tour slides have a clip exactly when it is live', { skip: skip || (MODE !== 'live' && 'real-site build only') }, () => {
  const pages = ['index.html', 'facilities/index.html', 'membership/index.html'].filter((p) => existsSync(join(DIST, p)));
  assert.ok(pages.length >= 2, `the tour pages were not built: ${pages}`);
  let found = 0;
  for (const p of pages) {
    const html = readShown(join(DIST, p));
    for (const [, id, body] of html.matchAll(/<figure[^>]*data-slide="([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/figure>/g)) {
      // A tour slide has a clip exactly when the home page's set gives it one and that clip is live in the ledger;
      // never on /facilities/ or /membership/, never on the women-only gym slide.
      const clip = HOME_MEDIA.tour[id]?.video?.replace('/video/', '');
      const want = p === 'index.html' && Boolean(clip) && isLive(clip);
      assert.equal(/<video|clip-toggle|data-tour-video/.test(body), want, `${p} ${id}: ${want ? 'its live clip is missing' : 'a clip or its button'}`);
      if (want) assert.ok(body.includes(`data-src="/video/${clip}"`), `${p} ${id}: not its own clip`);
      if (id !== 'womens-gym') continue;
      found++;
      assert.ok(/class="nophoto"/.test(body) && /Photo coming soon/.test(body), `${p}: the slide is not back to "Photo coming soon"`);
      assert.ok(!/<picture|<img\b/.test(body), `${p}: a photo on the women-only gym slide`);
      assert.ok(/<h3[^>]*>Women-only gym<\/h3>/.test(body) && /<p[^>]*>A private gym and group fitness classes for women only\.<\/p>/.test(body), `${p}: slide copy changed`);
    }
  }
  assert.equal(found, pages.length, 'the women-only gym slide is missing on a tour page');
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  const all = walk(DIST).map((f) => relative(DIST, f).split(sep).join('/'));
  assert.ok(!all.includes('video/womens-gym.mp4'), 'dist/video/womens-gym.mp4 is in the real-site build');
  assert.deepEqual(all.filter((f) => /dh-womens-gym/.test(f)), [], 'a built copy of the still is in the real-site build');
  for (const f of all.filter((x) => /\.(html|js|mjs|css|json|xml|txt)$/.test(x))) {
    assert.ok(!/womens-gym\.mp4|dh-womens-gym/.test(readShipped(join(DIST, f))), `${f}: names the test-site-only clip or still`);
  }
});

// Image weight (CTO conditions, 2026-12-17, updated after 150dece): each tour is built with real image sources on
// exactly one slide, the first panel's first slide; every other slide holds them in data-src, data-srcset and
// data-sizes (the script loads the neighbours later). Other locations' panels carry no real source. Alt text and labels
// are in the markup either way.
test('facility tour: one slide per tour has real image sources at build; the rest are held; no file wider than its source or 1400', { skip }, async () => {
  const pages = ['index.html', 'facilities/index.html', 'membership/index.html'].filter((p) => existsSync(join(DIST, p)));
  assert.ok(pages.length >= 2, `the tour pages were not built: ${pages}`);
  const PHOTOS = new URL('../src/assets/photos/', import.meta.url);
  const srcWidth = new Map();
  const widthOf = async (key) => {
    if (!srcWidth.has(key)) {
      const f = readdirSync(PHOTOS).find((n) => n.replace(/\.[a-z]+$/, '') === key);
      assert.ok(f, `no source file for ${key}`);
      srcWidth.set(key, (await sharp(new URL(f, PHOTOS).pathname).metadata()).width);
    }
    return srcWidth.get(key);
  };
  const realSrc = /<(?:img|source) [^>]*?(?<![\w-])(?:src|srcset)="/;
  for (const p of pages) {
    const html = readShown(join(DIST, p));
    const tours = html.split(/<div class="tour[^"]*"[^>]*data-tour/).slice(1);
    assert.equal(tours.length, 1, `${p}: ${tours.length} tours`);
    const panels = tours[0].split(/<div class="panel[^"]*"[^>]*data-panel="/).slice(1);
    assert.ok(panels.length >= 2, `${p}: ${panels.length} panels`);
    let live = 0;
    for (const [pi, panel] of panels.entries()) {
      const slides = [...panel.matchAll(/<figure[^>]*data-slide="([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/figure>/g)];
      const n = slides.length;
      for (const [si, [, id, body]] of slides.entries()) {
        const pic = (body.match(/<picture[\s\S]*?<\/picture>/) || [])[0];
        if (!pic) continue;
        const where = `${p} ${id}`;
        // Alt text is always there.
        assert.match(pic, /<img [^>]*alt="[^"]{10,}"/, `${where}: no alt`);
        const isLive = realSrc.test(pic);
        const held = /data-srcset="/.test(pic);
        assert.ok(isLive !== held, `${where}: both real and held sources, or neither`);
        if (isLive) {
          live++;
          assert.equal(pi, 0, `${where}: a slide in another location's panel loads with the page`);
          assert.equal(si, 0, `${where}: slide ${si + 1} of ${n} loads with the page`);
          assert.ok(!/data-src(?:set)?="/.test(pic), `${where}: real sources and held ones mixed`);
        } else {
          assert.match(pic, /<img [^>]*data-src="[^"]+"/, `${where}: held img without data-src`);
          assert.ok(!/<img [^>]*?(?<![\w-])src="/.test(pic), `${where}: held img has a src`);
          assert.ok((pic.match(/data-sizes="/g) || []).length >= 3, `${where}: held sources without data-sizes`);
        }
        // No file wider than its source, or than 1400 (held or not).
        const key = (pic.match(/\/_astro\/([a-z0-9-]+)\.[^.\s"]+\.(?:avif|webp|jpg)/) || [])[1];
        assert.ok(key, `${where}: no built image name`);
        // The home page's two 1920 x 1080 clip stills (page B's, PROMOTED above) may build to 1920; every other photo 1400.
        const max = Math.min(p === 'index.html' && PROMOTED.test(pic) ? 1920 : 1400, await widthOf(key));
        const ws = [...pic.matchAll(/ (\d+)w\b/g)].map((m) => Number(m[1]));
        assert.ok(ws.length && Math.max(...ws) <= max, `${where}: widths ${ws}, max ${max}`);
      }
    }
    assert.equal(live, 1, `${p}: ${live} tour slides load with the page, not 1`);
  }
});

// A failed or held tour photo is never shown as a broken image (CTO, 2026-12-17): the built CSS hides a tour slide's
// img while it has no src, and when the script marks it img-failed. Read from the built stylesheets and any inline
// style on the tour pages.
test('facility tour: the built CSS hides a held (no src) or failed (img-failed) slide photo', { skip }, () => {
  const astroDir = join(DIST, '_astro');
  const pages = ['index.html', 'facilities/index.html'].filter((p) => existsSync(join(DIST, p)));
  const css = [
    ...readdirSync(astroDir).filter((n) => n.endsWith('.css')).map((n) => readFileSync(join(astroDir, n), 'utf8')),
    ...pages.flatMap((p) => [...readShown(join(DIST, p)).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1])),
  ].join('\n');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].split(',').map((s) => s.trim()), body: m[2] }));
  const hides = (want) => rules.some((r) => /visibility:\s*hidden/.test(r.body)
    && r.sel.some((s) => /^\.slide(?:\[data-astro-cid-[\w-]+\]|\.astro-[\w-]+|:where\(\.astro-[\w-]+\))* img/.test(s) && want.test(s)));
  assert.ok(hides(/img\.img-failed$/), 'no rule hides a tour slide img with class img-failed');
  assert.ok(hides(/img:not\(\[src\]\)$/), 'no rule hides a tour slide img without src');
});
