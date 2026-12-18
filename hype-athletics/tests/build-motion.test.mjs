// Clips on a BUILT site (dist/): the phone hero video held with one pause control, and every clip container marked
// for the site's switch (src/lib/motion-policy.mjs; Jamal, 2026-12-18: "Play for everyone"). Run after a build:
//   HYPE_BUILD=preview|live node --test tests/build-motion.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;
const read = (p) => readFileSync(join(DIST, p), 'utf8');

test('either build: the phone hero video is held (no autoplay, no source, data-src) with exactly one pause control, hidden until it plays', { skip }, () => {
  const pages = ['index.html', 'home-b/index.html'].filter((p) => existsSync(join(DIST, p)));
  assert.ok(pages.includes('index.html'), 'no home page built');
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

test('either build: every tour is marked for the switch', { skip }, () => {
  for (const p of ['index.html', 'facilities/index.html', 'membership/index.html'].filter((x) => existsSync(join(DIST, x)))) {
    const tours = read(p).match(/<div\b[^>]*data-tour\b[^>]*>/g) || [];
    assert.ok(tours.length, `${p}: no tour`);
    for (const t of tours) assert.match(t, /data-motion="always"/, `${p}: a tour not marked`);
  }
});

test('test-site build: page B\'s hero wall is marked for the switch', { skip: skip || (MODE !== 'preview' && 'test-site build only') }, () => {
  const wall = (read('home-b/index.html').match(/<div\b[^>]*data-hero-wall[^>]*>/) || [''])[0];
  assert.match(wall, /data-motion="always"/);
});
