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

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;
const files = (dir, ext) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  return e.isDirectory() ? files(p, ext) : (ext.some((x) => e.name.endsWith(x)) ? [p] : []);
});
// Every trace the banner could leave: its markup, its script, its class names and its words.
const TRACES = ['data-ny-banner', 'banner-date', 'ny-banner', 'ny-btn', 'ny-items', 'ny_banner', '.ny-', B.heading, B.eyebrow, B.line, B.small, B.terms];
const HOME = join(DIST, 'index.html');
const decode = (s) => s.replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&#38;|&amp;/g, '&');

// The banner as built, the same on either site: on the home page only, hidden until the server says it is open.
function banner({ testSite }) {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const home = decode(readShown(HOME));
  const tag = (home.match(/<section class="ny-banner"[^>]*>/) || [])[0] || '';
  assert.ok(tag, 'no banner on the home page');
  assert.match(tag, /\shidden(\s|>)/);
  assert.equal(tag.includes('data-show-until'), Boolean(B.showUntil), 'no last day: the attribute is left out');
  assert.equal(/January 10|whichever comes first/.test(home), false);
  assert.equal(tag.includes('data-test-site="1"'), testSite, 'the date override is the test site\'s only');
  // The words as read and copied: the no-wrap spans around hyphenated words taken out, nothing else.
  const read = home.replace(/<span class="ny-nw"[^>]*>([^<]*)<\/span>/g, '$1');
  for (const w of [B.heading, B.eyebrow, B.line, ...B.items, `${B.small} ${B.terms}`, B.after]) assert.ok(read.includes(w), w);
  const part = (re) => { const m = re.exec(home); assert.ok(m, String(re)); return m[1]; };
  for (const p of [part(/<p class="ny-line"[^>]*>([\s\S]*?)<\/p>/), part(/<p class="ny-small[^>]*>([\s\S]*?)<\/p>/)]) {
    assert.equal(/\w-\w/.test(p.replace(/<span class="ny-nw"[^>]*>[^<]*<\/span>/g, '')), false, `a hyphenated word can break: ${p}`);
  }
  assert.ok(home.includes('.ny-nw { white-space: nowrap; }'));
  assert.equal(/waitlist/i.test(home), false);
  assert.ok(home.includes('href="tel:+13134360043"'));
  // Three plan tiles, each with the reviewer's whole line for screen readers.
  assert.equal((home.match(/<li class="ny-plan"/g) || []).length, 3);
  for (const item of B.items) assert.ok(home.includes(`<span class="sr-only">${item}</span>`), item);
  for (const f of files(DIST, ['.html']).filter((p) => p !== HOME)) assert.equal(readShipped(f).includes('data-ny-banner'), false, f);
  // The button: the ads' own address, and the block it opens is on /join/, hidden.
  const joinPage = join(DIST, 'join', 'index.html');
  if (!existsSync(joinPage) || !readShown(joinPage).includes('id="join"')) return;   // a joining-off build
  const btn = (home.match(/<a [^>]*data-ny-button[^>]*>/) || [])[0] || '';
  assert.match(btn, /href="\/join\/\?club=dearborn-heights&offer=new-year"/);
  assert.ok(home.slice(home.indexOf(btn), home.indexOf('</a>', home.indexOf(btn))).includes(B.button.label));
  assert.match(readShown(joinPage), /<section class="ny" id="join-offer"[^>]*data-offer="new-year"[^>]*\shidden/);
}

test('real-site build, banner on: built hidden, on the home page only, to the ads\' address', { skip: skip || (MODE !== 'live' && 'live only') || (!B.realSiteEnabled && 'switched off') }, () => banner({ testSite: false }));

test('real-site build, banner off: no page, script or stylesheet carries any trace of it', { skip: skip || (MODE !== 'live' && 'live only') || (B.realSiteEnabled && 'switched on') }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const all = files(DIST, ['.html', '.css', '.js', '.mjs', '.txt', '.xml']);
  assert.ok(all.some((f) => f.endsWith(HOME)));
  for (const f of all) {
    const text = readShipped(f);
    for (const t of TRACES) assert.equal(text.includes(t), false, `${f} carries "${t}"`);
  }
});

test('test-site build: the banner, built hidden, on the home page only, with the reviewer\'s words, to the ads\' address', { skip: skip || (MODE !== 'preview' && 'preview only') }, () => banner({ testSite: true }));
