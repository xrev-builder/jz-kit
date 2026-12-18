// The home page's page B media (src/data/home-b.ts, gated by the media ledger in src/data/media-approvals.mjs), checked
// on a BUILT site (dist/). Page B became the home page (Jamal, 2026-12-18); its old test-site address /home-b/ is not
// built and answers 301 to / on the test site only. Run after a build, naming which build:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-home-b.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-home-b.test.mjs
// Counsel's conditions (2026-12-18): page B's media on the home page only (never another page or a share image), on
// the real site only once 'live' in the ledger; the uncropped originals nowhere; /home-b/ in no sitemap or llms.txt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { isLive } from '../src/data/media-approvals.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

const KEYS = ['dh-courts-people', 'dh-weights-people', 'dh-cardio-people', 'wayne-gym-people'];
// The uncropped originals (data/drive-media/photographer-picks-2026-12-18/): never in any build, by name or by bytes.
// The first cut of the courts clip (sponsor banners; re-cut 2026-12-18 13:22) the same way: never in any build.
const UNCROPPED = { 'DSC00592': 'b545275b9274aa59a22853032dac08fb', 'A4107275': '92d9ff7711ec61c8c0e3be830052fa5b',
  'the first cut of dh-courts-clip.mp4': 'f771104e953801746573bf7e1b30f2e3',
  // And the uncropped Wayne camp frame (wayne-courts-camp-game-full-frame.jpg, for counsel only).
  'wayne-courts-camp-game-full-frame': '0dbd5ca50cc362bedf5179ea9ee0d8cc',
  // And the martial arts clip's first cut (quick cuts; counsel asked for the re-cut).
  'the first cut of dh-martial-arts-clip.mp4': 'd5e69b299328b77d88cfbe63931ca246',
  // And the cardio and strength clips' plain 2 s loops (the camera slides, so the loop snapped back).
  'the first cut of dh-cardio-clip.mp4': 'e73021460b0e6f21694c45332ff369f1',
  'the first cut of dh-strength-turf-clip.mp4': 'cef16217f2497010593c27bcbe0caaef' };
// Counsel's alts for the tour slides that still show the four photos. dh-courts-people's alt ('A player shooting on a
// Dearborn Heights court during a training session') left with its tour slide on 2026-12-18: the courts slide shows
// the camp clip's still now, and dh-courts-people is only in the hero, which has alt="" (decorative).
// dh-cardio-people's alt left with it on 2026-12-18: the fitness slide shows the cardio clip's still now, and page B
// no longer shows dh-cardio-people (still listed in KEYS: it must stay off every other page and the real site).
const ALTS = [
  'A youth basketball session on the court at HYPE Wayne',
];
const SHOWN_KEYS = KEYS.filter((k) => k !== 'dh-cardio-people');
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
  // Also the clips' stills, the hero wall's included (counsel, 2026-12-18 14:36: the hero never becomes the share image).
  const shared = Object.entries(rec.pages).filter(([, v]) => [...KEYS, ...MEDIA].includes(v.key));
  assert.deepEqual(shared, [], 'a share image is made from a home page B photo');
  for (const f of files.filter((x) => rel(x).startsWith('og/'))) assert.ok(![...KEYS, ...MEDIA].some((k) => rel(f).includes(k)), rel(f));
});

// Page B is the home page (Jamal, 2026-12-18); /home-b/ is gone (it forwards to / on the test site).
const HOME = 'index.html';
test('test-site build: the home page has page B\'s photos with counsel\'s alt text; no other page uses them', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  const html = readFileSync(join(DIST, HOME), 'utf8');
  for (const k of SHOWN_KEYS) assert.ok(usesKey(html, k), `the home page does not use ${k}`);
  assert.ok(!usesKey(html, 'dh-cardio-people'), 'the home page still shows dh-cardio-people');
  for (const a of ALTS) assert.ok(html.includes(`alt="${a}"`), `the home page lacks the alt "${a}"`);
  // The photos it replaced are gone from the hero (its first two slides) and the tour (four slides: courts and turf now
  // show the camp clips' stills, fitness and the Wayne gym two of the four photos). Only there: the
  // "Next at HYPE" rows may still show dh-weight-room or wayne-courts, as on the home page.
  const part = (start) => { const i = html.indexOf(start); assert.ok(i >= 0, start); return html.slice(i, html.indexOf('</section>', i)); };
  const hero = part('<section class="hero');
  const tour = part('id="home-tour"');
  assert.ok(usesKey(hero, 'dh-courts-people') && usesKey(hero, 'dh-weights-people'), 'the hero does not use the two new photos');
  // The courts slide moved on to the camp clip's still (2026-12-18), so the tour uses the other two of the four.
  assert.ok(['wayne-gym-people', 'dh-courts-camp-wide', 'dh-turf-camp-wide', 'dh-cardio-clip-still', 'dh-strength-turf-clip-still'].every((k) => usesKey(tour, k)), 'the tour does not use its page B photos');
  for (const old of ['dh-courts-flags', 'dh-weight-room']) assert.ok(!usesKey(hero, old), `the hero still uses ${old}`);
  for (const old of ['dh-courts-flags-wide', 'dh-fitness', 'dh-gym', 'wayne-courts', 'dh-soccer-field']) assert.ok(!usesKey(tour, old), `the tour still uses ${old}`);
  // No other page uses any of them, nor the clips (/facilities/, every other page and script).
  const others = allFiles(DIST).filter((f) => TEXT.test(f) && rel(f) !== HOME);
  const hits = others.flatMap((f) => { const t = readFileSync(f, 'utf8'); return [...KEYS, ...MEDIA, ...CLIPS].filter((k) => usesKey(t, k) || t.includes(k)).map((k) => `${rel(f)}: ${k}`); });
  assert.deepEqual(hits, []);
});

// The courts and indoor turf clips (Jamal, 2026-12-18), the camp still on the Winter Break Basketball Camp card.
const MEDIA = ['dh-courts-camp-wide', 'dh-turf-camp-wide', 'dh-turf-camp-goal', 'dh-courts-camp-shot', 'wayne-courts-camp-game', 'dh-cardio-clip-still', 'dh-strength-turf-clip-still', 'dh-strength-floor-hero-background'];
// The tour clips, and the hero wall's 540 x 960 versions: page B only, never on the real site.
const CLIPS = ['dh-courts-clip.mp4', 'dh-turf-clip.mp4', 'dh-martial-arts-clip.mp4', 'dh-cardio-clip.mp4', 'dh-strength-turf-clip.mp4',
  'dh-courts-clip-hero-540.mp4', 'dh-turf-clip-hero-540.mp4', 'dh-martial-arts-clip-hero-540.mp4'];
const slideOf = (html, id) => {
  const i = html.indexOf(`data-slide="${id}"`);
  assert.ok(i >= 0, `no ${id} slide`);
  return html.slice(i, html.indexOf('</figure>', i));
};
test('test-site build: the home page\'s courts, turf and martial arts studio slides play their clips over their stills, as the women-only gym slide does; /facilities/ does not', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  const b = readFileSync(join(DIST, HOME), 'utf8');
  for (const [id, clip, still, alt, maxW = 1080] of [
    ['courts', 'dh-courts-clip.mp4', 'dh-courts-camp-wide', 'A line of kids holding basketballs on a court at HYPE Dearborn Heights'],
    ['turf', 'dh-turf-clip.mp4', 'dh-turf-camp-wide', 'Kids playing soccer on the indoor turf at HYPE Dearborn Heights'],
    // The studio keeps its own site still under the clip.
    ['studio', 'dh-martial-arts-clip.mp4', 'dh-martial-arts-studio', 'A student jumps to kick a pad held by a coach in the martial arts studio'],
    // The two wide clips (counsel 2026-12-18 14:36; alts never say "member"), 1920 x 1080 stills.
    ['fitness', 'dh-cardio-clip.mp4', 'dh-cardio-clip-still', 'A man walking on a treadmill on the Dearborn Heights cardio floor', 1920],
    ['strength', 'dh-strength-turf-clip.mp4', 'dh-strength-turf-clip-still', 'People training on the turf lane of the Dearborn Heights strength floor', 1920],
  ]) {
    const s = slideOf(b, id);
    // The same mechanism: data-src only (nothing downloads first), muted, looped, no preload, hidden from screen
    // readers, and the pause control.
    const v = (s.match(/<video\b[^>]*>/) || [])[0];
    assert.ok(v, `${id}: no clip`);
    assert.ok(v.includes(`data-src="/video/${clip}"`) && !/\ssrc=/.test(v), `${id}: the clip is not held in data-src`);
    for (const attr of ['data-tour-video', 'muted', 'loop', 'playsinline', 'preload="none"', 'aria-hidden="true"', 'tabindex="-1"']) assert.ok(v.includes(attr), `${id}: ${attr}`);
    assert.match(s, /data-tour-video-toggle[^>]*aria-label="Pause video"[^>]*hidden/);
    assert.ok(usesKey(s, still), `${id}: the still is not ${still}`);
    assert.ok(s.includes(`alt="${alt}"`), `${id}: alt`);
    // Never upscaled: no built width over the source's.
    const ws = [...s.matchAll(/(\d+)w\b/g)].map((m) => Number(m[1]));
    assert.ok(ws.length && Math.max(...ws) <= maxW, `${id}: widths ${ws.join(', ')}`);
    assert.ok(!/member/i.test(alt), `${id}: the alt says member`);
    assert.ok(existsSync(join(DIST, 'video', clip)), `dist/video/${clip} missing`);
  }
  // An unswapped slide keeps its own clip (the women-only gym).
  assert.match(slideOf(b, 'womens-gym'), /data-src="\/video\/womens-gym\.mp4"/);
  // /facilities/ keeps the studio's still alone; no page but page B names a page B clip.
  if (existsSync(join(DIST, 'facilities', 'index.html'))) assert.ok(!/<video\b/.test(slideOf(readFileSync(join(DIST, 'facilities', 'index.html'), 'utf8'), 'studio')), '/facilities/ studio slide has a clip');
  // Counsel's condition for the martial arts clip (2026-12-17): the instructor is named nowhere on that slide. The slide
  // text names no person; this pins the coach's surname out of it.
  assert.ok(!/Zriek/i.test(slideOf(b, 'studio')), 'the instructor is named on the studio slide');
  // No alt says the footage is the winter camp (it is from spring 2026 camps).
  const tpl = (b.match(/<template data-ne-tpl="dh-courts-camp-shot"[^>]*>[\s\S]*?<\/template>/) || [''])[0];
  for (const part of [slideOf(b, 'courts'), slideOf(b, 'turf'), slideOf(b, 'fitness'), slideOf(b, 'strength'), tpl]) {
    for (const alt of [...part.matchAll(/alt="([^"]*)"/g)].map((m) => m[1])) assert.ok(!/winter|camp/i.test(alt), `alt "${alt}"`);
  }
  // The hero wall (counsel, 2026-12-18 14:36): nothing in it calls the footage the winter camp, nor names the instructor.
  const wall = wallOf(b);
  assert.ok(!/winter|camp/i.test(visibleText(wall)) && !/alt="[^"]*(winter|camp)/i.test(wall), 'the hero wall calls the footage camp');
  assert.ok(!/Zriek/i.test(wall), 'the hero wall names the instructor');
});

// Counsel, 2026-12-18 (the studio still's ledger note): the instructor is named nowhere on the page that shows the
// martial arts footage or still. Either build, the whole home page, markup and templates included (a hidden "Next at
// HYPE" row counts).
test('either build: the home page names the martial arts instructor nowhere', { skip }, () => {
  assert.ok(!/Zriek/i.test(readFileSync(join(DIST, HOME), 'utf8')), 'the home page names the instructor');
});

// Each camp still goes first only on its own gym's camp cards on page B (counsel: a Wayne-only card never shows the
// Dearborn Heights gym, and the reverse). Once every named session has started on the build day, the cards are gone
// and the test is SKIPPED with that reason, never passed silently (CTO, 2026-12-18).
const CAMP_STILLS = [
  { key: 'dh-courts-camp-shot', gym: 'Dearborn Heights', mine: ['winter-break-basketball-camp-1', 'winter-break-basketball-camp-2'],
    others: ['wayne-winter-break-camp'], alt: 'A boy watching his shot drop toward the hoop on a court at HYPE Dearborn Heights', pos: 'center 72%' },
  { key: 'wayne-courts-camp-game', gym: 'Wayne', mine: ['wayne-winter-break-camp'],
    others: ['winter-break-basketball-camp-1', 'winter-break-basketball-camp-2'], alt: 'Kids playing a basketball game on the court at HYPE Wayne', pos: 'center 35%' },
];
const liOf = (html, slug) => (html.match(new RegExp(`<li\\b[^>]*data-slug="${slug}"[^>]*>`)) || [])[0];
for (const c of CAMP_STILLS) {
  test(`test-site build: the home page's ${c.gym} Winter Break Basketball Camp card(s) get ${c.key} first; the other gym's camp never shows it`, { skip: skip || (MODE !== 'preview' && 'test-site build only') }, (t) => {
    const b = readFileSync(join(DIST, HOME), 'utf8');
    const mine = c.mine.filter((s) => liOf(b, s));
    if (!mine.length) { t.skip(`every ${c.gym} camp session had started by the build day, so no card to check`); return; }
    for (const s of mine) {
      assert.match(liOf(b, s), new RegExp(`data-pics="${c.key}[ "]`), `${s}: ${c.key} is not first`);
      assert.match(liOf(b, s), new RegExp(`data-pics-big="${c.key}[ "]`), `${s}: ${c.key} is not first for the big card`);
    }
    for (const s of c.others) { const o = liOf(b, s); if (o) assert.ok(!o.includes(c.key), `${s} (the other gym) lists ${c.key}`); }
    // Its template has its own alt and position. [^>]*: the built template also carries the scoped data-astro-cid.
    const tpl = (b.match(new RegExp(`<template data-ne-tpl="${c.key}"[^>]*>[\\s\\S]*?<\\/template>`)) || [])[0];
    assert.ok(tpl, `no template for ${c.key}`);
    assert.ok(tpl.includes(`alt="${c.alt}"`), `${c.key}: alt`);
    assert.ok(tpl.includes(`object-position:${c.pos}`), `${c.key}: position`);
    assert.ok(!/winter|camp/i.test(c.alt));
    // Never upscaled: no built width over the 1080 px source.
    const ws = [...tpl.matchAll(/(\d+)w\b/g)].map((m) => Number(m[1]));
    assert.ok(ws.length && Math.max(...ws) <= 1080, `${c.key}: widths ${ws.join(', ')}`);
  });
}

// The desktop hero wall (src/components/home-b/HeroWall.astro, Chief of Staff's brief 2026-12-18).
const WALL = [
  ['Basketball', 'dh-courts-camp-wide', 'dh-courts-clip-hero-540.mp4'],
  ['Soccer', 'dh-turf-camp-wide', 'dh-turf-clip-hero-540.mp4'],
  ['Martial Arts', 'dh-martial-arts-studio', 'dh-martial-arts-clip-hero-540.mp4'],
];
const wallOf = (html) => (html.match(/<div\b[^>]*data-hero-wall[^>]*>[\s\S]*?<button\b[^>]*data-hero-wall-toggle[\s\S]*?<\/button>\s*<\/div>/) || [''])[0];

test('test-site build: the home page\'s hero has the wall: three held clips over their stills with their labels, one pause button, the first still eager; no other page has it', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  const b = readFileSync(join(DIST, HOME), 'utf8');
  const wall = wallOf(b);
  assert.ok(wall, 'the home page has no hero wall');
  // Inside the hero section.
  const hero = (b.match(/<section\b[^>]*class="hero"[\s\S]*?<\/section>/) || [''])[0];
  assert.ok(hero.includes('data-hero-wall'), 'the wall is outside the hero');
  const panels = wall.match(/<figure\b[\s\S]*?<\/figure>/g) || [];
  assert.equal(panels.length, 3);
  WALL.forEach(([label, still, clip], i) => {
    const p = panels[i];
    assert.match(p, /<figure\b[^>]*aria-hidden="true"/);
    // Held: data-src only, no src, so nothing downloads until the script allows it.
    const v = (p.match(/<video\b[^>]*>/) || [''])[0];
    assert.ok(v.includes(`data-src="/video/${clip}"`), `${label}: clip`);
    assert.ok(!/\ssrc=/.test(v), `${label}: the clip has a src in the HTML`);
    // No <source> inside the <video> (it would download the clip); the <picture>'s own sources are allowed.
    const inVideo = (p.match(/<video\b[\s\S]*?<\/video>/) || [''])[0];
    assert.ok(!/<source\b/.test(inVideo), `${label}: a <source> in the video would download the clip`);
    for (const a of ['data-hero-clip', 'muted', 'loop', 'playsinline', 'preload="none"', 'aria-hidden="true"', 'tabindex="-1"']) assert.ok(v.includes(a), `${label}: ${a}`);
    assert.ok(!/\sautoplay\b/.test(v), `${label}: autoplay`);
    // Its own still under it, decorative, sized; never wider than 540.
    assert.ok(usesKey(p, still), `${label}: still ${still}`);
    const img = (p.match(/<img\b[^>]*>/) || [''])[0];
    assert.match(img, /\salt=""/);
    assert.match(img, /\swidth="\d+"/); assert.match(img, /\sheight="\d+"/);
    for (const w of [...p.matchAll(/\s(\d+)w\b/g)].map((m) => +m[1])) assert.ok(w <= 540, `${label}: ${w}w`);
    // Phones and tablets get a blank for the panel picture (the wall is desktop only).
    assert.match(p, /<source media="\(max-width: 1023px\)" srcset="data:image\/gif;base64,/);
    assert.ok(visibleText(p).includes(label), `${label}: label`);
    // The first panel's still eager (normal priority: the background is the main picture), the others lazy.
    assert.match(img, i === 0 ? /loading="eager"/ : /loading="lazy"/);
    assert.ok(!/fetchpriority="high"/.test(img), `${label}: high priority beside the background`);
  });
  // The background (Jamal, 2026-12-18): the remodeled strength floor behind the whole hero, decorative, the main
  // picture on desktop (eager, high), a blank on phones and tablets, never wider than 1920.
  const bgBlock = (hero.match(/<div\b[^>]*data-hero-bg[^>]*>[\s\S]*?<\/picture>/) || [''])[0];
  assert.ok(bgBlock, 'no hero background');
  assert.match(bgBlock, /aria-hidden="true"/);
  assert.ok(usesKey(bgBlock, 'dh-strength-floor-hero-background'), 'the background is not the strength floor picture');
  const bgImg = (bgBlock.match(/<img\b[^>]*>/) || [''])[0];
  assert.match(bgImg, /\salt=""/);
  assert.match(bgImg, /loading="eager"/);
  assert.match(bgImg, /fetchpriority="high"/);
  assert.match(bgBlock, /<source media="\(max-width: 1023px\)" srcset="data:image\/gif;base64,/);
  for (const w of [...bgBlock.matchAll(/\s(\d+)w\b/g)].map((m) => +m[1])) assert.ok(w <= 1920, `background ${w}w`);
  assert.equal(visibleText(bgBlock), '', 'the background carries words');
  // One button for the whole wall, hidden until a clip plays, named.
  const buttons = wall.match(/<button\b[^>]*>/g) || [];
  assert.equal(buttons.length, 1);
  assert.match(buttons[0], /data-hero-wall-toggle/);
  assert.match(buttons[0], /aria-label="Pause video"/);
  assert.match(buttons[0], /\shidden\b/);
  // The rotating slide labels stay in the markup for phones; the wall adds no other words.
  assert.equal(visibleText(wall).replace(/\s+/g, ' ').trim(), WALL.map((w) => w[0]).join(' '));
  // The hero is keyed for the wall layout; no other page has a wall.
  assert.match(hero, /^<section\b[^>]*\sdata-wall(=""|\s|>)/, 'the hero is not marked data-wall');
  const others = allFiles(DIST).filter((f) => f.endsWith('.html') && rel(f) !== HOME && readFileSync(f, 'utf8').includes('data-hero-wall')).map(rel);
  assert.deepEqual(others, []);
});

// The tour's tall slides on page B (src/components/home-b/TourTall.astro): every slide whose picture is taller than
// wide. The four clip slides at 9:16; the sauna, café and Wayne track stills at their own shape.
const TALL = { courts: '0.5625', turf: '0.5625', studio: '0.5625', 'womens-gym': '0.5625', sauna: null, cafe: null, 'wayne-track': null };
const WIDE = ['fitness', 'strength', 'machines', 'kids', 'wayne-courts', 'wayne-fitness', 'wayne-hall'];

test('test-site build: the home page\'s tall tour slides carry the desktop card layout (shape, blurred backdrop, card-sized sizes); wide slides and /facilities/ do not', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  const b = readFileSync(join(DIST, HOME), 'utf8');
  for (const [id, ar] of Object.entries(TALL)) {
    const s = slideOf(b, id);
    const tag = s.slice(0, s.indexOf('>'));
    assert.match(tag, /\sdata-tall(=""|\s|$)/, `${id}: not marked tall`);
    const m = tag.match(/--ar:([\d.]+);--bd:url\((\/_astro\/[^)]+\.webp)\)/);
    assert.ok(m, `${id}: no --ar and --bd`);
    if (ar) assert.equal(m[1], ar, `${id}: shape`);
    else assert.ok(+m[1] < 1, `${id}: a tall still at a wide shape`);
    assert.ok(existsSync(join(DIST, m[2])), `${id}: backdrop file ${m[2]} missing`);
    assert.match(s, /<span class="tall-bd"[^>]*aria-hidden="true"/, `${id}: no backdrop`);
    // The photo asks for the card's width on desktop; the clip and its button are as before.
    const sizes = [...s.matchAll(/(?:data-)?sizes="([^"]+)"/g)].map((x) => x[1]);
    assert.ok(sizes.length && sizes.every((z) => /^\(min-width: 1024px\) \d+px, /.test(z)), `${id}: sizes ${sizes[0]}`);
  }
  for (const id of WIDE) assert.ok(!/data-tall|tall-bd/.test(slideOf(b, id)), `${id}: a wide slide marked tall`);
  // /facilities/ (no swap) has none.
  if (existsSync(join(DIST, 'facilities', 'index.html'))) {
    assert.ok(!/data-tall|tall-bd/.test(readFileSync(join(DIST, 'facilities', 'index.html'), 'utf8')), '/facilities/ has a tall slide');
  }
});

// The home page's desktop stylesheets (HeroWall, TourTall, HomeDesk): linked or inlined by the home page only.
const cssOf = (html) => {
  const links = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => readFileSync(join(DIST, m[1]), 'utf8'));
  const inline = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
  return [...links, ...inline].join('\n');
};
test('test-site build: the desktop layout rules (cards in the content width, the story headline) reach the home page, and not /facilities/', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  for (const p of [HOME]) {
    const html = readFileSync(join(DIST, p), 'utf8');
    const css = cssOf(html);
    assert.match(css, /\.split\.split\.split\{[^}]*var\(--max\)/, `${p} lacks the split card rule`);
    assert.match(css, /\.quote\.quote\{[^}]*4\.6vw/, `${p} lacks the story headline rule`);
  }
  if (existsSync(join(DIST, 'facilities', 'index.html'))) {
    const css = cssOf(readFileSync(join(DIST, 'facilities', 'index.html'), 'utf8'));
    assert.ok(!/\.split\.split\.split|\.quote\.quote|\.tour\.tour|data-hero-wall/.test(css), '/facilities/ carries the home page\'s desktop rules');
  }
});

test('test-site build: /home-b/ is not built, it answers 301 to / (dist/_redirects); no strip, no page links /home-b/', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  const a = readFileSync(join(DIST, HOME), 'utf8');
  assert.ok(!existsSync(join(DIST, 'home-b')), '/home-b/ was built');
  const redirects = readFileSync(join(DIST, '_redirects'), 'utf8');
  assert.match(redirects, /^\/home-b\/\s+\/\s+301$/m);
  assert.match(redirects, /^\/home-b\s+\/\s+301$/m);
  assert.ok(wallOf(a), 'the home page has no wall');
  assert.ok(!/Home page A|Home page B|aria-label="Home page versions"/.test(a), 'the comparison strip is still there');
  const linking = allFiles(DIST).filter((f) => f.endsWith('.html') && readFileSync(f, 'utf8').includes('/home-b/')).map(rel);
  assert.deepEqual(linking, []);
});

// The real site, while every ledger entry is 'test' (src/data/media-approvals.mjs): today's photos in every slot, no
// wall, no tall slide in the markup. Its desktop layout pass (HomeDesk) applies on both sites (CTO, 2026-12-18).
test('real-site build: the home page carries the desktop layout rules (split cards, story headline); /facilities/ does not', { skip: skip || (MODE !== 'live' && 'real-site build only') }, () => {
  const css = cssOf(readFileSync(join(DIST, 'index.html'), 'utf8'));
  assert.match(css, /\.split\.split\.split\{[^}]*var\(--max\)/, 'the home page lacks the split card rule');
  assert.match(css, /\.quote\.quote\{[^}]*4\.6vw/, 'the home page lacks the story headline rule');
  if (existsSync(join(DIST, 'facilities', 'index.html'))) {
    assert.ok(!/\.split\.split\.split|\.quote\.quote/.test(cssOf(readFileSync(join(DIST, 'facilities', 'index.html'), 'utf8'))), '/facilities/ carries the home page\'s desktop rules');
  }
});
// The real site follows the media ledger (src/data/media-approvals.mjs): these, and only these, are present. Read from
// the ledger, so each test holds whatever is live: today counsel's 2026-12-18 rulings.
const PAGE_B = [...KEYS, ...MEDIA, ...CLIPS];
const LIVE = PAGE_B.filter((k) => isLive(k));
const HELD = PAGE_B.filter((k) => !isLive(k));
const mediaFile = (k) => (k.endsWith('.mp4') ? `../public/video/${k}` : `../src/assets/photos/${k}.jpg`);
test('real-site build: no /home-b/ and no strip; held page B media in no file (name or bytes) and named nowhere; live ones on the home page only', { skip: skip || (MODE !== 'live' && 'real-site build only') }, () => {
  assert.ok(!existsSync(join(DIST, 'home-b')), '/home-b/ was built on the real site');
  if (existsSync(join(DIST, '_redirects'))) assert.ok(!readFileSync(join(DIST, '_redirects'), 'utf8').includes('home-b'), 'the real site forwards /home-b/');
  const files = allFiles(DIST);
  const base = (k) => k.replace(/\.mp4$/, '');
  assert.deepEqual(files.map(rel).filter((p) => HELD.some((k) => p.split('/').pop().startsWith(`${base(k)}.`) || p.split('/').pop().startsWith(`${base(k)}_`))), []);
  const sums = HELD.map((k) => createHash('md5').update(readFileSync(new URL(mediaFile(k), import.meta.url))).digest('hex'));
  assert.deepEqual(files.filter((f) => sums.includes(createHash('md5').update(readFileSync(f)).digest('hex'))).map(rel), []);
  const named = files.filter((f) => TEXT.test(f)).flatMap((f) => { const t = readFileSync(f, 'utf8'); return [...HELD, 'home-b', 'Home page A', 'Home page B'].filter((k) => t.includes(k)).map((k) => `${rel(f)}: ${k}`); });
  assert.deepEqual(named, []);
  // Live items: on the home page only (no other page, counsel: on-site, the home page).
  const elsewhere = files.filter((f) => f.endsWith('.html') && rel(f) !== HOME).flatMap((f) => { const t = readFileSync(f, 'utf8'); return LIVE.filter((k) => usesKey(t, k) || t.includes(`/video/${k}`)).map((k) => `${rel(f)}: ${k}`); });
  assert.deepEqual(elsewhere, []);
  // Every live clip ships byte for byte (the page asks for it by data-src).
  for (const c of LIVE.filter((k) => k.endsWith('.mp4'))) {
    assert.ok(existsSync(join(DIST, 'video', c)), `dist/video/${c} missing`);
    assert.equal(createHash('md5').update(readFileSync(join(DIST, 'video', c))).digest('hex'), createHash('md5').update(readFileSync(new URL(mediaFile(c), import.meta.url))).digest('hex'), c);
  }
  assert.ok(!files.some((f) => f.endsWith('.html') && readFileSync(f, 'utf8').includes(' data-home-desk')), 'a desktop-pass key in the markup');
});

// The hero wall: on the real home page only when all three panels' stills and clips are live (with the background when
// it is live), never half filled; no other page ever.
const WALL_ITEMS = ['dh-courts-camp-wide', 'dh-turf-camp-wide', 'dh-courts-clip-hero-540.mp4', 'dh-turf-clip-hero-540.mp4', 'dh-martial-arts-clip-hero-540.mp4'];
test('real-site build: the home page has the hero wall exactly when all its media are live; no other page has one', { skip: skip || (MODE !== 'live' && 'real-site build only') }, () => {
  const a = readFileSync(join(DIST, HOME), 'utf8');
  const wallLive = WALL_ITEMS.every((k) => isLive(k));
  assert.equal(Boolean(wallOf(a)), wallLive, wallLive ? 'the wall is missing' : 'a wall with held media');
  assert.equal(/<section\b[^>]*class="hero"[^>]*\sdata-wall(=""|\s|>)/.test(a), wallLive, 'the hero data-wall key');
  assert.equal(/data-hero-bg/.test(a), wallLive && isLive('dh-strength-floor-hero-background'), 'the hero background');
  if (wallLive) assert.equal((wallOf(a).match(/<figure\b/g) || []).length, 3, 'a wall that is not three panels');
  const others = allFiles(DIST).filter((f) => f.endsWith('.html') && rel(f) !== HOME).flatMap((f) => { const t = readFileSync(f, 'utf8'); return ['data-hero-wall', 'data-hero-bg', ' data-wall'].filter((k) => t.includes(k)).map((k) => `${rel(f)}: ${k}`); });
  assert.deepEqual(others, []);
});

// Tall slides (CTO, 2026-12-18): a tour swap is kept only when it shows a live ledger item, and any swap turns on the
// tall layout for every tall slide on the home tour. So with no tour item live the real tour has no tall marks at all;
// with one live, sauna, café, studio and the Wayne track (page A's own photos) are tall too. /facilities/ (no swap)
// never is.
const TOUR_ITEMS = ['dh-courts-camp-wide', 'dh-turf-camp-wide', 'dh-cardio-clip-still', 'dh-strength-turf-clip-still', 'wayne-gym-people',
  'dh-courts-clip.mp4', 'dh-turf-clip.mp4', 'dh-martial-arts-clip.mp4', 'dh-cardio-clip.mp4', 'dh-strength-turf-clip.mp4'];
test('real-site build: tall tour slides on the home page exactly when a tour item is live (sauna, café, studio, Wayne track among them); none on /facilities/ or any other page', { skip: skip || (MODE !== 'live' && 'real-site build only') }, () => {
  const a = readFileSync(join(DIST, HOME), 'utf8');
  const tourLive = TOUR_ITEMS.some((k) => isLive(k));
  if (!tourLive) {
    assert.ok(!/ data-tall|class="tall-bd"/.test(a), 'tall marks on the home tour with no tour item live');
  } else {
    for (const id of ['sauna', 'cafe', 'studio', 'wayne-track']) {
      const s = slideOf(a, id);
      assert.match(s.slice(0, s.indexOf('>')), /\sdata-tall(=""|\s|$)/, `${id}: not marked tall`);
      assert.match(s, /<span class="tall-bd"[^>]*aria-hidden="true"/, `${id}: no backdrop`);
    }
    for (const id of WIDE) assert.ok(!/data-tall|tall-bd/.test(slideOf(a, id)), `${id}: a wide slide marked tall`);
  }
  const others = allFiles(DIST).filter((f) => f.endsWith('.html') && rel(f) !== HOME && /\sdata-tall|class="tall-bd"/.test(readFileSync(f, 'utf8'))).map(rel);
  assert.deepEqual(others, [], 'tall marks off the home page');
  if (existsSync(join(DIST, 'facilities', 'index.html'))) assert.ok(!/\sdata-tall|class="tall-bd"/.test(readFileSync(join(DIST, 'facilities', 'index.html'), 'utf8')), '/facilities/ has a tall slide');
});
