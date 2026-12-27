// Home page "Next at HYPE" (the one upcoming-programs section, 2026-12-17), checked on a BUILT site (dist/):
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-home.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-home.test.mjs
// Without HYPE_BUILD these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';
import { photoByKey, allowed, HELD } from '../src/lib/program-photos.mjs';
import { joinOnlineOf, liveFixture } from './build-stamp-of.mjs';
import { programPagesOf } from './build-programs-of.mjs';
import { readShown, readShipped } from './built-page.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

// The on-site photo list, read as data from src/data/share-photos.ts (comments stripped): SHARE_APPROVED's keys plus
// ON_SITE_ONLY.
const onSite = () => {
  const src = readFileSync(new URL('../src/data/share-photos.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  const body = src.slice(src.indexOf('SHARE_APPROVED'), src.indexOf('};', src.indexOf('SHARE_APPROVED')));
  const share = [...body.matchAll(/'?([a-z0-9-]+)'?\s*:\s*(?:'|RELEASED)/g)].map((m) => m[1]);
  const only = [...((src.match(/ON_SITE_ONLY = \[([^\]]*)\]/) || [])[1] || '').matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
  return new Set([...share, ...only]);
};
function htmlFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...htmlFiles(p));
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}
const page = (p) => {
  const f = join(DIST, p);
  assert.ok(existsSync(f), `${f} is missing: build first`);
  return readShown(f);
};
const home = () => page('index.html');
// The home page with every later day's parts read back in place (tests/built-page.mjs): for counsel's photo rules, which
// hold on every day the page will show, not only on the build day.
const homeAllDays = () => readShipped(join(DIST, 'index.html'));
const section = (html) => {
  const m = html.match(/<section\b[^>]*\sdata-next-event\b[^>]*>/);
  assert.ok(m, 'the Next at HYPE section is missing');
  const start = html.indexOf(m[0]);
  return html.slice(start, html.indexOf('</section>', start));
};
const items = (sec) => [...sec.matchAll(/<li class="ne [^"]*"[^>]*>[\s\S]*?<\/li>/g)].map((m) => m[0]);
// Coming-soon event rows (src/data/site.ts events, comingSoon): no program, sport or gym; checked on their own below.
const isSoon = (li) => /^<li class="ne ne-soon /.test(li);
const programItems = (sec) => items(sec).filter((li) => !isSoon(li));
const BIG = /^<li class="ne (ne-soon )?is-big/;
const liAttr = (li, name) => { const v = (li.match(new RegExp(`^<li[^>]*\\s${name}="([^"]*)"`)) || [])[1]; return v; };
const isHidden = (li) => /^<li[^>]*\shidden(=|\s|>)/.test(li);
const detailsSlug = (li) => (li.match(/<h3 class="ne-title"[^>]*><a href="\/programs\/([^/"]+)\/"/) || [])[1];
const imgKey = (img) => ((img.match(/\ssrc="([^"]+)"/) || [])[1] || '').match(/\/_astro\/([a-z0-9-]+)\.[A-Za-z0-9_-]+\./)?.[1];
// The home page's camp card stills (page B's, src/data/home-b.ts `next`; Jamal chose page B, 2026-12-18), shown where
// the media ledger allows (everything on the test site, 'live' entries on the real site). Counsel's rule: each only on
// its own gym's basketball camp cards, never a Wayne-only card for the Dearborn Heights still or the reverse. Not on
// the share list (never a share image), so they are checked against this table instead.
const CAMP = {
  'dh-courts-camp-shot': { gym: 'dearborn-heights', sport: 'basketball', alt: 'A boy watching his shot drop toward the hoop on a court at HYPE Dearborn Heights' },
  'wayne-courts-camp-game': { gym: 'wayne', sport: 'basketball', alt: 'Kids playing a basketball game on the court at HYPE Wayne' },
};
const progOf = (li) => {
  const r = liAttr(li, 'data-range');
  return { slug: liAttr(li, 'data-slug'), sport: liAttr(li, 'data-sport'), location: liAttr(li, 'data-loc'), range: r ? r.split('-').map(Number) : null };
};

test('home: one upcoming-programs section; the old "Registering now" section and its program cards are gone', { skip }, () => {
  const html = home();
  assert.ok(!/Registering now/.test(homeAllDays()), '"Registering now" is still on the home page');
  assert.ok(!/<article class="pc"/.test(homeAllDays()), 'program cards are still on the home page');
  // Count section tags, not the bare attribute name (the page script also names the selector).
  assert.equal((html.match(/<section\b[^>]*\sdata-next-event\b/g) || []).length, 1, 'not exactly one Next at HYPE section');
  for (const w of ['Coming up', 'Next at HYPE']) assert.ok(section(html).includes(w), `missing "${w}"`);
});

test('home: no program is listed twice, and no other part of the home page links to a program listed in the section', { skip }, () => {
  const html = home();
  const sec = section(html);
  const slugs = programItems(sec).map(detailsSlug);
  assert.ok(slugs.length > 0, 'no items in the section');
  assert.ok(slugs.every(Boolean), 'an item has no details link');
  assert.equal(new Set(slugs).size, slugs.length, `a program is listed twice: ${slugs.join(' ')}`);
  const rest = html.replace(sec, '');
  const dup = slugs.filter((s) => rest.includes(`href="/programs/${s}/"`));
  assert.deepEqual(dup, [], `listed again outside the section: ${dup.join(' ')}`);
});

test('home: at most five items show at build time; exactly one is the big card, and it is first', { skip }, () => {
  const its = items(section(home()));
  const shown = its.filter((li) => !isHidden(li));
  assert.ok(shown.length >= 1 && shown.length <= 5, `${shown.length} shown`);
  assert.match(shown[0], BIG);
  assert.equal(its.filter((li) => BIG.test(li)).length, 1);
});

test('home: every photo is on the on-site list, lazy, with real alt text, and never from another host', { skip }, () => {
  const ok = onSite();
  assert.ok(ok.size > 15, 'could not read the on-site photo list');
  assert.ok(/<img\s/.test(section(home())), 'no photos in the section on the build day');
  const sec = section(homeAllDays());
  const imgs =sec.match(/<img\s[^>]*>/g) || [];
  assert.ok(imgs.length > 0, 'no photos in the section');
  for (const img of imgs) {
    const key = imgKey(img);
    assert.ok(key && (ok.has(key) || CAMP[key]), `photo not on the on-site list: ${img.slice(0, 120)}`);
    assert.ok(!HELD.includes(key), `held photo placed: ${key}`);
    assert.match(img, /\sloading="lazy"/, `not lazy: ${key}`);
    const alt = (img.match(/\salt="([^"]*)"/) || [])[1] || '';
    assert.equal(alt, (CAMP[key] ?? photoByKey[key])?.alt, `alt text for ${key} is not the table's`);
    assert.ok(!/program|camp|league|class|session/i.test(alt), `alt text names a program: "${alt}"`);
  }
  for (const li of items(sec)) assert.ok(/data-ne-media/.test(li), `item without a photo box: ${detailsSlug(li)}`);
  assert.ok(!/<img\s[^>]*src="https?:/.test(sec), 'an image comes from another host');
});

test('home: no item may ever be paired with a photo against counsel\'s rules (age group, sport, named team, gym)', { skip }, () => {
  const sec = section(homeAllDays());
  assert.ok(programItems(sec).length > 0, 'no program items to check');
  // A coming-soon row may use only its own event's photo, which must be on the on-site list.
  for (const li of items(sec).filter(isSoon)) {
    const pics = (liAttr(li, 'data-pics') || '').split(' ').filter(Boolean);
    assert.ok(pics.length <= 1 && pics.every((k) => onSite().has(k) && photoByKey[k]), `${liAttr(li, 'data-slug')}: photos ${pics}`);
    assert.deepEqual([liAttr(li, 'data-sport'), liAttr(li, 'data-loc')], ['', ''], `${liAttr(li, 'data-slug')}: a coming-soon row names a sport or gym`);
    const pic = liAttr(li, 'data-pic');
    if (pic) assert.ok(pics.includes(pic));
  }
  for (const li of programItems(sec)) {
    const prog = progOf(li);
    assert.ok(prog.slug && prog.sport && prog.location, `item without its data: ${detailsSlug(li)}`);
    const pics = (liAttr(li, 'data-pics') || '').split(' ').filter(Boolean);
    for (const k of pics) {
      // A camp still: only on its own gym's basketball cards (counsel).
      if (CAMP[k]) assert.ok(prog.location === CAMP[k].gym && prog.sport === CAMP[k].sport, `${prog.slug}: may not use ${k}`);
      else assert.ok(allowed(photoByKey[k], prog), `${prog.slug}: may not use ${k}`);
    }
    const pic = liAttr(li, 'data-pic');
    if (pic) assert.ok(pics.includes(pic), `${prog.slug}: shows ${pic}, not one of its allowed photos`);
    // The photos inside the item are its assigned photo.
    const inLi = [...new Set((li.match(/<img\s[^>]*>/g) || []).map(imgKey))];
    assert.deepEqual(inLi, pic ? [pic] : [], `${prog.slug}: photos in the item`);
  }
});

test('home: the big card shows only a photo allowed on the big card (never a rows-only photo)', { skip }, () => {
  for (const li of items(section(homeAllDays()))) {
    const all = (liAttr(li, 'data-pics') || '').split(' ').filter(Boolean);
    const big = (liAttr(li, 'data-pics-big') || '').split(' ').filter(Boolean);
    // The camp stills are allowed on the big card (they were chosen for it).
    assert.ok(big.every((k) => all.includes(k) && (CAMP[k] ? true : photoByKey[k].big !== false)), `${liAttr(li, 'data-slug')}: big list ${big}`);
    const pic = liAttr(li, 'data-pic');
    if (BIG.test(li) && pic) assert.ok(big.includes(pic), `big card shows ${pic}, not on its big-card list`);
  }
});

test('home: among the items shown at build time, no photo repeats while an unused allowed one remains', { skip }, () => {
  const shown = items(section(home())).filter((li) => !isHidden(li));
  const used = new Set();
  for (const [i, li] of shown.entries()) {
    const pics = (liAttr(li, i === 0 ? 'data-pics-big' : 'data-pics') || '').split(' ').filter(Boolean);
    const pic = liAttr(li, 'data-pic');
    if (pic && used.has(pic)) assert.ok(pics.every((k) => used.has(k)), `${liAttr(li, 'data-slug')} repeats ${pic} though ${pics.filter((k) => !used.has(k))} is unused`);
    if (pic) used.add(pic);
  }
});

// CTO, 2026-12-18: an age label must say its bucket's real range in programs.ts (the youngest bucket starts at 0 but
// reads "Ages 3–6", the programs' youngest age; adults end at 99 and read "Adults": those two are checked by name).
test('age buckets: each label matches its range in programs.ts', () => {
  const src = readFileSync(new URL('../src/data/programs.ts', import.meta.url), 'utf8');
  const rows = [...src.matchAll(/\{ id: '([a-z]+)', label: '([^']+)', min: (\d+), max: (\d+) \}/g)]
    .map((m) => ({ id: m[1], label: m[2], min: +m[3], max: +m[4] }));
  assert.deepEqual(rows.map((r) => r.id), ['tots', 'kids', 'tweens', 'teens', 'adults']);
  for (const r of rows) {
    if (r.id === 'tots') assert.equal(r.label, 'Ages 3–6');
    else if (r.id === 'adults') assert.equal(r.label, 'Adults');
    else assert.equal(r.label, `Ages ${r.min}–${r.max}`, `${r.id}`);
  }
});

// Jamal, 2026-12-18: "Instead of saying teens show the next age range and then have one for adults or 18+". The row
// reads by age range in order and ends with "Adults" (never "18+": counsel's rule for the Tae Kwon Do 17+ class)
// exactly while a current program is open to adults (the programs page lists those with "adults" in data-ages). The
// Adults chip filters in place when the block holds an adult program, else it is a plain link (data-age-link).
test('home: age row reads Ages 3–6 … Ages 14–17, then Adults while a program is open to adults; Adults links out when the block has none', { skip }, () => {
  const sec = section(home());
  const row = (sec.match(/<div class="ne-ages"[^>]*>[\s\S]*?<\/div>/) || [''])[0];
  assert.ok(row, 'no age row');
  const chips = [...row.matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].map((m) => ({ attrs: m[1], label: m[2].trim() }));
  const ORDER = ['Ages 3–6', 'Ages 7–9', 'Ages 10–13', 'Ages 14–17', 'Adults'];
  const labels = chips.map((c) => c.label);
  for (const l of labels) assert.ok(ORDER.includes(l), `unexpected age chip "${l}"`);
  assert.deepEqual(labels, ORDER.filter((l) => labels.includes(l)), `out of order: ${labels}`);
  // The visible words only: the id 'teens' stays in the links on purpose (?age=teens keeps working).
  const words = row.replace(/<[^>]*>/g, ' ');
  assert.ok(!/Teens|18\+|adults-only/i.test(words), 'Teens, 18+ or adults-only in the age row');
  const programs = page('programs/index.html');
  const adultsOpen = [...programs.matchAll(/data-ages="([^"]*)"/g)].some((m) => m[1].split(' ').includes('adults'));
  const adult = chips.find((c) => c.label === 'Adults');
  assert.equal(Boolean(adult), adultsOpen, adultsOpen ? 'no Adults chip while a program is open to adults' : 'an Adults chip with no adult program');
  if (adult) {
    assert.equal(labels[labels.length - 1], 'Adults', 'Adults is not last');
    assert.match(adult.attrs, /href="\/programs\/\?age=adults"/);
    const inBlock = [...sec.matchAll(/<li\b[^>]*\sdata-ages="([^"]*)"/g)].some((m) => m[1].split(' ').includes('adults'));
    if (inBlock) assert.match(adult.attrs, /\sdata-age="adults"/, 'the block has an adult program but Adults does not filter in place');
    else {
      assert.match(adult.attrs, /\sdata-age-link="adults"/, 'Adults is not a plain link');
      assert.ok(!/\sdata-age=/.test(adult.attrs), 'Adults would filter to an empty list');
    }
  }
});

test('home: age chips are links to the programs page filtered by age; the link to all programs is there once', { skip }, () => {
  const sec = section(home());
  const chips = sec.match(/<a href="\/programs\/\?age=[a-z]+" data-age="[a-z]+"/g) || [];
  assert.ok(chips.length >= 2, `${chips.length} age chips`);
  for (const c of chips) { const [, a, b] = c.match(/age=([a-z]+)" data-age="([a-z]+)"/); assert.equal(a, b); }
  assert.equal((sec.match(/class="btn btn-secondary ne-all"/g) || []).length, 1);
  assert.match(sec, /All \d+ programs/);
});

// Which photo each share image was made from: recorded by integrations/og-images.mjs on every build, outside dist
// (.astro/og-sources.json), because each share image carries its own page title and so can't be compared by bytes.
const ogRecord = () => {
  const f = new URL('../.astro/og-sources.json', import.meta.url);
  assert.ok(existsSync(f), '.astro/og-sources.json is missing: build first');
  const rec = JSON.parse(readFileSync(f, 'utf8'));
  // CTO: the record must be from the dist under test, so a stale file from another build can't pass or fail a test.
  assert.equal(resolve(rec.dist).replace(/\/$/, ''), resolve(DIST), 'the record is from another build folder');
  return rec;
};

// CTO: share-image changes are invisible to the HTML manifest (the og URL stays the same), so the live share photos
// are stored too: tests/fixtures/live-og-sources.on.json / .off.json by the build's mode (page -> photo key) from the
// last release's live build of that mode. This
// test lists every page whose share photo changed, for Jamal's sheet of new public imagery. Write it on purpose from a
// release's live build with HYPE_WRITE_OG_SOURCES=1 (the deploy check refuses that flag); no stored copy fails.
test('live build: every page\'s share photo matches the stored last-release record (lists the pages that changed)', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  const rec = ogRecord();
  const now = Object.fromEntries(Object.entries(rec.pages).map(([p, v]) => [p, v.key]).sort(([a], [b]) => (a < b ? -1 : 1)));
  // Which program pages exist depends on the build date (finished programs drop off), so the record keeps it too.
  // Joining-on and joining-off live builds differ (/join/ has a share photo only when it is built): one stored record
  // per mode (live-og-sources.on.json / .off.json, technical reviewer 2026-12-19), picked by the build's own stamp.
  // Each keeps the joinOnline value it came from and must match. Write mode writes only this build's mode.
  const joinOnline = joinOnlineOf(DIST);
  const { url: OG_STORED, name } = liveFixture('live-og-sources', joinOnline);
  if (process.env.HYPE_WRITE_OG_SOURCES) { writeFileSync(OG_STORED, JSON.stringify({ buildDate: rec.buildDate, joinOnline, pages: now }, null, 1) + '\n'); return; }
  assert.ok(existsSync(OG_STORED), `${name} is missing: the share photos of a joining-${joinOnline ? 'on' : 'off'} build cannot be compared (write it from such a build with HYPE_WRITE_OG_SOURCES=1)`);
  const stored = JSON.parse(readFileSync(OG_STORED, 'utf8'));
  assert.equal(typeof stored.joinOnline, 'boolean', `${name} does not say whether it was written from a joining-on build: rewrite it from a live build (HYPE_WRITE_OG_SOURCES=1)`);
  assert.equal(joinOnline, stored.joinOnline, `this is a joining-${joinOnline ? 'on' : 'off'} build; ${name} was written from a joining-${stored.joinOnline ? 'on' : 'off'} build`);
  assert.equal(rec.buildDate, stored.buildDate, `this build used ${rec.buildDate}; build again with HYPE_BUILD_DATE=${stored.buildDate} to compare`);
  const was = stored.pages;
  const pages = [...new Set([...Object.keys(was), ...Object.keys(now)])].sort();
  const changed = pages.filter((p) => was[p] !== now[p]).map((p) => `${p}: ${was[p] ?? '(none)'} -> ${now[p] ?? '(none)'}`);
  assert.deepEqual(changed, [], `share photos changed:\n${changed.join('\n')}`);
});
test('share images: no share image is made from an on-site-only or held photo; the four sport pages and their program pages use the fallback', { skip }, async () => {
  const rec = ogRecord();
  // The record covers exactly the built pages that have a share image (so it is this build's record).
  const withOg = htmlFiles(DIST).filter((p) => /<meta property="og:image"/.test(readShown(p))).map((p) => relative(DIST, p).split(sep).join('/')).sort();
  assert.deepEqual(Object.keys(rec.pages).sort(), withOg, 'the record does not match this build');
  const src = readFileSync(new URL('../src/data/share-photos.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  const fallback = (src.match(/SHARE_FALLBACK = '([a-z0-9-]+)'/) || [])[1];
  const only = [...((src.match(/ON_SITE_ONLY = \[([^\]]*)\]/) || [])[1] || '').matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
  assert.ok(fallback && only.length >= 8, 'could not read the share lists');
  for (const [p, { key }] of Object.entries(rec.pages)) {
    assert.ok(!only.includes(key), `${p}: share image made from on-site-only photo ${key}`);
    assert.ok(!['wayne-exterior', 'safe', 'after-school-tutoring'].includes(key), `${p}: share image made from ${key}`);
  }
  // The sport pages whose own photo is on-site only: the fallback. (Their program pages use the sport's photo as the
  // page photo, so the loop above, which finds no on-site-only key on any page, covers every program page too.)
  const sportPages = { volleyball: 'volleyball', 'martial-arts': 'martial-arts', boxing: 'boxing', football: 'football',
    'basketball-camp': 'basketball', gymnastics: 'gymnastics', pickleball: 'pickleball' };
  for (const [photo, s] of Object.entries(sportPages)) {
    assert.ok(only.includes(photo), `${photo} is not on ON_SITE_ONLY`);
    assert.equal(rec.pages[`${s}/index.html`]?.key, fallback, `${s}/: share image is not the fallback`);
  }
  const progPages = withOg.filter((p) => p.startsWith('programs/') && p !== 'programs/index.html');
  // Exactly the programs the data says are current on the build's day (CTO, 2026-12-27; was "at least 20", which
  // failed as winter camps ended).
  const { day, current } = await programPagesOf(DIST);
  assert.equal(rec.buildDate, day);
  assert.deepEqual(progPages.map((p) => p.split('/')[1]).sort(), current, `the program pages with a share image are not the programs current on ${day}`);
  // Per-gym fallback (CTO): a program page never shares the other gym's court photo. The page's gym is read from its
  // own Register button (data-location, placement "detail").
  const gymOf = (p) => (readShown(join(DIST, p)).match(/<a [^>]*data-location="([a-z-]+)"[^>]*data-placement="detail"/) || [])[1];
  let wayne = 0;
  for (const p of progPages) {
    const gym = gymOf(p);
    const key = rec.pages[p].key;
    if (gym === 'wayne') { wayne++; assert.notEqual(key, 'dh-courts', `${p}: a Wayne page shares the Dearborn Heights courts`); }
    if (gym === 'dearborn-heights') assert.notEqual(key, 'wayne-courts', `${p}: a Dearborn Heights page shares the Wayne courts`);
  }
  // At least the two ongoing Wayne programs (karate, gymnastics) are always built; dated ones come and go.
  assert.ok(wayne >= 2, `only ${wayne} Wayne program pages found`);
  // The five the CTO named (each checked only while its program is still built; finished programs drop off).
  const named = ['wayne-gymnastics', 'wayne-hype-up-classic', 'wayne-karate', 'wayne-winter-break-camp', 'wayne-winter-league-2027']
    .map((s) => `programs/${s}/index.html`).filter((p) => rec.pages[p]);
  assert.ok(named.length > 0, 'none of the five named Wayne program pages was built');
  for (const p of named) assert.equal(rec.pages[p].key, 'wayne-courts', `${p}: share image is not the Wayne fallback`);
  assert.notEqual(rec.pages['soccer/index.html']?.key, fallback, 'sanity: a page with an approved photo keeps its own');
  // The Daddy Daughter Dance is a coming-soon event on /events/ since 2026-12-18, not a program page: none is built.
  assert.equal(rec.pages['programs/daddy-daughter-dance-2027/index.html'], undefined, 'the old dance program page is still built');
});
