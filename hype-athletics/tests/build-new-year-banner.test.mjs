// The New Year 2027 home banner, checked on a BUILT site (dist/). Run after a build, naming which build it is:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-new-year-banner.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-new-year-banner.test.mjs
// Without HYPE_BUILD (plain `npm test`) these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readShown, readShipped } from './built-page.mjs';
import { NEW_YEAR_BANNER as B } from '../src/data/new-year-banner.mjs';
import { NEW_YEAR_2027 } from '../server/abc.js';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;
const files = (dir, ext) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  return e.isDirectory() ? files(p, ext) : (ext.some((x) => e.name.endsWith(x)) ? [p] : []);
});
// Every trace the banner could leave: its markup, its script, its class names and its words.
const TRACES = ['data-ny-banner', 'banner-date', 'ny-banner', 'ny-btn', 'ny-items', 'ny_banner', '.ny-', B.heading, B.line, B.small];

// THE STOP: the real-site switches are on in the code but Jamal has not said go. The deploy runs this file on the
// real-site build, so nothing can be released until the Chief of Staff writes his go into server/abc.js.
test('real-site build: the New Year offer is not released before Jamal\'s go is written down', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  if (!NEW_YEAR_2027.enabled) return;
  assert.equal(/GO PENDING/i.test(NEW_YEAR_2027.go), false, 'waiting for Jamal\'s go: do not release');
  assert.match(NEW_YEAR_2027.go, /Jamal, 20\d\d-\d\d-\d\d/, 'his go, with its date');
});

test('real-site build, banner on: on the home page only, built hidden, no test-site date override; its button goes to the block on /join/; the privacy bullet is there', { skip: skip || (MODE !== 'live' && 'live only') || (!B.realSiteEnabled && 'switched off') }, () => {
  const home = readShown(join(DIST, 'index.html'));
  const tag = (home.match(/<section class="ny-banner"[^>]*>/) || [])[0] || '';
  assert.match(tag, /\shidden(\s|>)/);
  assert.match(tag, /data-show-until="2027-01-10"/);
  assert.equal(tag.includes('data-test-site'), false);
  for (const f of files(DIST, ['.html']).filter((p) => p !== join(DIST, 'index.html'))) assert.equal(readShipped(f).includes('data-ny-banner'), false, f);
  const joinPage = join(DIST, 'join', 'index.html');
  if (existsSync(joinPage)) {   // a joining-on build
    assert.match((home.match(/<a [^>]*data-ny-button[^>]*>/) || [])[0] || '', /href="\/join\/\?club=dearborn-heights#join-waitlist"/);
    const j = readShown(joinPage);
    assert.match(j, /<section class="ny" id="join-waitlist"[^>]*data-offer="new-year"[^>]*\shidden/);
  }
  assert.ok(readShown(join(DIST, 'privacy', 'index.html')).includes('New Year waitlist:'));
});

test('real-site build, banner off: no page, script or stylesheet carries any trace of it', { skip: skip || (MODE !== 'live' && 'live only') || (B.realSiteEnabled && 'switched on') }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const all = files(DIST, ['.html', '.css', '.js', '.mjs', '.txt', '.xml']);
  assert.ok(all.some((f) => f.endsWith(join(DIST, 'index.html'))));
  for (const f of all) {
    const text = readShipped(f);
    for (const t of TRACES) assert.equal(text.includes(t), false, `${f} carries "${t}"`);
  }
});

test('test-site build: the banner is on the home page only, built hidden, with the reviewer\'s words and the Dearborn Heights checkout', { skip: skip || (MODE !== 'preview' && 'preview only') }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const pages = files(DIST, ['.html']);
  const home = readShown(join(DIST, 'index.html'));
  const tag = (home.match(/<section class="ny-banner"[^>]*>/) || [])[0] || '';
  assert.ok(tag, 'no banner on the home page');
  assert.match(tag, /\shidden(\s|>)/);
  assert.match(tag, /data-show-until="2027-01-10"/);
  assert.match(tag, /data-test-site="1"/);
  const btn = (home.match(/<a [^>]*data-ny-button[^>]*>/) || [])[0] || '';
  assert.match(btn, /href="\/join\/\?club=dearborn-heights#join-waitlist"/);
  assert.match(btn, /\shidden(\s|>)/);
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/'/g, '&#39;');
  // Waitlist for now: the /join/ block's line and button words, not the offer line or the checkout label.
  const SOON = 'Not open yet. Join the waitlist and we’ll email you when it opens.';
  for (const w of [B.eyebrow, SOON, ...B.items, B.small, 'Join the waitlist']) assert.ok(home.includes(w) || home.includes(esc(w)), w);
  // The offer line is on the page once, only as the words the script puts in from January 1 (data-open).
  const homeAll = readShipped(join(DIST, 'index.html'));
  assert.equal(homeAll.split(B.line).length - 1, 1, B.line);
  assert.ok(homeAll.includes(`data-open="${B.line}"`));
  assert.equal(btn.includes(B.button.label), false);   // (the same words may be on other home buttons, so only this one)
  assert.ok(home.slice(home.indexOf(btn), home.indexOf('</a>', home.indexOf(btn))).includes('Join the waitlist'));
  // The block the button goes to is on the test site's /join/.
  assert.ok(readShown(join(DIST, 'join', 'index.html')).includes('id="join-waitlist"'));
  assert.ok(home.includes('href="tel:+13134360043"'));
  // Three plan tiles, each with the reviewer's whole line for screen readers.
  assert.equal((home.match(/<li class="ny-plan"/g) || []).length, 3);
  for (const item of B.items) assert.ok(home.includes(`<span class="sr-only">${item}</span>`), item);
  for (const f of pages.filter((p) => p !== join(DIST, 'index.html'))) assert.equal(readShipped(f).includes('data-ny-banner'), false, f);
});
