// Clips on a BUILT site (dist/): the phone hero video held with one pause control, and every clip container marked
// for the site's switch (src/lib/motion-policy.mjs; Jamal, 2026-12-18: "Play for everyone"). Run after a build:
//   HYPE_BUILD=preview|live node --test tests/build-motion.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readShown, readShipped } from './built-page.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;
const read = (p) => readShown(join(DIST, p));

test('either build: the phone hero video is held (no autoplay, no source, data-src) with exactly one pause control, hidden until it plays', { skip }, () => {
  // Page B is the home page (2026-12-18); /home-b/ is no longer built.
  const pages = ['index.html'];
  assert.ok(existsSync(join(DIST, 'index.html')), 'no home page built');
  for (const p of pages) {
    const html = read(p);
    const hero = (html.match(/<section\b[^>]*class="hero"[\s\S]*?<\/section>/) || [''])[0];
    assert.match(hero, /^<section\b[^>]*data-motion="always"/, `${p}: the hero is not marked for the switch`);
    const vids = hero.match(/<video\b[^>]*data-hero-phone[^>]*>[\s\S]*?<\/video>/g) || [];
    assert.equal(vids.length, 1, `${p}: phone hero videos`);
    const tag = vids[0].match(/<video\b[^>]*>/)[0];
    assert.ok(!/\sautoplay\b/.test(tag), `${p}: autoplay in the HTML`);
    assert.ok(!/\ssrc=/.test(tag) && !/<source\b/.test(vids[0]), `${p}: the video would download before the script allows it`);
    assert.match(tag, /data-src="\/video\/hero-mobile\.mp4"/);
    for (const a of ['muted', 'loop', 'playsinline', 'preload="none"', 'aria-hidden="true"', 'tabindex="-1"']) assert.ok(tag.includes(a), `${p}: ${a}`);
    const toggles = hero.match(/<button\b[^>]*data-hero-phone-toggle[^>]*>/g) || [];
    assert.equal(toggles.length, 1, `${p}: phone hero pause controls`);
    assert.match(toggles[0], /aria-label="Pause video"/);
    assert.match(toggles[0], /\shidden\b/);
  }
});

// Counsel's limit on hero-mobile.mp4 (media ledger, 2026-12-18): phone hero only. On every built page and script, the
// file is named only by the home page's phone hero video tag.
test('either build: hero-mobile.mp4 is named only by the home page\'s phone hero video', { skip }, () => {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  const bad = [];
  for (const f of walk(DIST).filter((x) => /\.(html|js|mjs|css|json|xml|txt)$/.test(x))) {
    let t = readShipped(f);
    if (!t.includes('hero-mobile.mp4')) continue;
    if (relative(DIST, f) === 'index.html') t = t.replace(/<video\b[^>]*data-hero-phone[^>]*>/, '');
    if (t.includes('hero-mobile.mp4')) bad.push(relative(DIST, f));
  }
  assert.deepEqual(bad, []);
  assert.ok(existsSync(join(DIST, 'video', 'hero-mobile.mp4')), 'dist/video/hero-mobile.mp4 is missing');
});

// CTO, 2026-12-18: the phone hero's pause control hides by its own rule, not only through a global [hidden] rule.
test('either build: the home page stylesheets hide the phone hero pause control by its own [hidden] rule', { skip }, () => {
  const html = read('index.html');
  const css = [...[...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => read(m[1].replace(/^\//, ''))),
    ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1])].join('\n');
  // Astro puts its scope attribute between the class and [hidden], and the minifier may merge the rule into another
  // selector list (Chief of Staff, 5db0acd): so look in every rule's selector list for a selector that is the control
  // itself (.hero-toggle with attributes only, [hidden] among them, no descendant) and a body that sets display none.
  const own = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(([, sel, body]) => /display:\s*none/.test(body)
    && sel.split(',').some((s) => /^\s*\.hero-toggle(?:\[[^\]]*\])*\[hidden\](?:\[[^\]]*\])*\s*$/.test(s)));
  assert.ok(own, 'no .hero-toggle[hidden] rule');
});

// The phone hero video's zoom (Jamal's phone screenshot, 2026-12-19; the Chief of Staff's frame tests): scale 1.5 from
// 50% 70%. Only the video is transformed: the pause control and the words are not inside it and carry no transform.
test('either build: the phone hero video is zoomed 1.5 from 50% 70%; the pause control and the words are not transformed', { skip }, () => {
  const html = read('index.html');
  const css = [...[...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => read(m[1].replace(/^\//, ''))),
    ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1])].join('\n');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sels: sel.split(',').map((s) => s.trim()), body }));
  // A selector that is the element itself: the class with attributes only (Astro's scope attribute), no descendant.
  const self = (cls) => (s) => new RegExp(`^\\.${cls}(?:\\[[^\\]]*\\])*$`).test(s);
  const video = rules.filter((r) => r.sels.some(self('hero-video')));
  assert.ok(video.some((r) => /transform:\s*scale\(1\.5\)/.test(r.body)), 'no scale(1.5) on .hero-video');
  assert.ok(video.some((r) => /transform-origin:\s*50%\s+70%/.test(r.body)), 'no transform-origin 50% 70% on .hero-video');
  for (const cls of ['hero-toggle', 'hero-in', 'hero-h', 'btn-row']) {
    const hit = rules.filter((r) => r.sels.some((s) => new RegExp(`\\.${cls}\\b`).test(s)) && /(^|;)\s*transform\s*:/.test(r.body));
    assert.deepEqual(hit.map((r) => r.sels.join(',')), [], `.${cls} has a transform`);
  }
  // The video holds nothing: the pause control and the words sit outside it.
  const hero = (html.match(/<section\b[^>]*class="hero"[\s\S]*?<\/section>/) || [''])[0];
  const vid = (hero.match(/<video\b[^>]*data-hero-phone[^>]*>[\s\S]*?<\/video>/) || [''])[0];
  assert.match(vid, /^<video\b[^>]*><\/video>$/);
  assert.ok(hero.indexOf('data-hero-phone-toggle') > hero.indexOf('</video>'), 'the pause control comes after the video');
});

test('either build: every tour is marked for the switch', { skip }, () => {
  for (const p of ['index.html', 'facilities/index.html', 'membership/index.html'].filter((x) => existsSync(join(DIST, x)))) {
    const tours = read(p).match(/<div\b[^>]*data-tour\b[^>]*>/g) || [];
    assert.ok(tours.length, `${p}: no tour`);
    for (const t of tours) assert.match(t, /data-motion="always"/, `${p}: a tour not marked`);
  }
});

// The home page's hero wall: always on the test site; on the real site only when the ledger has all its media live
// (tests/build-home-b.test.mjs checks when). Wherever it is built, it is marked for the switch.
test('either build: the home page\'s hero wall, where built, is marked for the switch (always built on the test site)', { skip }, () => {
  const wall = (read('index.html').match(/<div\b[^>]*data-hero-wall[^>]*>/) || [''])[0];
  if (MODE === 'preview') assert.ok(wall, 'the test-site home page has no hero wall');
  if (wall) assert.match(wall, /data-motion="always"/);
});
