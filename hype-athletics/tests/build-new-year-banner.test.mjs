// The New Year 2027 home banner, checked on a BUILT site (dist/). Run after a build, naming which build it is:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-new-year-banner.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-new-year-banner.test.mjs
// Without HYPE_BUILD (plain `npm test`) these tests are skipped, because dist/ may be stale or missing.
// One card per gym (2026-12-28), each with its own switch: Dearborn Heights first, then Wayne.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readShown, readShipped } from './built-page.mjs';
import { NEW_YEAR_BANNER, NEW_YEAR_WAYNE_BANNER } from '../src/data/new-year-banner.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;
const files = (dir, ext) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  return e.isDirectory() ? files(p, ext) : (ext.some((x) => e.name.endsWith(x)) ? [p] : []);
});
const DH = { B: NEW_YEAR_BANNER, name: 'Dearborn Heights', id: 'ny-banner-h', club: 'dearborn-heights', tel: '+13134360043' };
const WAYNE = { B: NEW_YEAR_WAYNE_BANNER, name: 'Wayne', id: 'ny-banner-wayne-h', club: 'wayne', tel: '+17347217400' };
// Every trace the banner could leave: its markup, its script, its class names and its words.
const words = (B) => [B.heading, B.eyebrow, B.line, B.small, B.terms];
const TRACES = ['data-ny-banner', 'banner-date', 'ny-banner', 'ny-btn', 'ny-items', 'ny_banner', '.ny-', ...words(NEW_YEAR_BANNER), ...words(NEW_YEAR_WAYNE_BANNER)];
// What only one gym's card carries.
const ownTraces = ({ B, id }) => [`id="${id}"`, ...B.items, B.terms, B.after, ...(id === WAYNE.id ? ['ny-banner-wayne', 'offer?club=9553', B.line] : [])];
const HOME = join(DIST, 'index.html');
const decode = (s) => s.replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&#38;|&amp;/g, '&');
const cardsOf = (home) => home.match(/<section class="ny-banner"[\s\S]*?<\/section>/g) || [];

// The cards as built, the same on either site: on the home page only, hidden until the server says they are open.
function banner(gyms, { testSite }) {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const home = decode(readShown(HOME));
  const cards = cardsOf(home);
  assert.equal(cards.length, gyms.length, 'one card per gym, no other');
  assert.equal(/January 10|whichever comes first/.test(home), false);
  assert.equal(/waitlist/i.test(home), false);
  assert.equal(home.split('.ny-nw { white-space: nowrap; }').length, 2, 'the styles, once');
  for (const f of files(DIST, ['.html']).filter((p) => p !== HOME)) assert.equal(readShipped(f).includes('data-ny-banner'), false, f);
  const joinPage = join(DIST, 'join', 'index.html');
  const joining = existsSync(joinPage) && readShown(joinPage).includes('id="join"');   // false: a joining-off build
  gyms.forEach(({ B, name, id, club, tel }, i) => {
    const card = cards[i];
    const tag = card.match(/<section class="ny-banner"[^>]*>/)[0];
    assert.match(tag, /\shidden(\s|>)/, name);
    assert.ok(tag.includes(`aria-labelledby="${id}"`) && card.includes(`id="${id}"`), name);
    assert.equal(tag.includes('data-gym='), club === 'wayne', name);
    assert.equal(tag.includes('data-show-until'), Boolean(B.showUntil), 'no last day: the attribute is left out');
    assert.equal(tag.includes('data-test-site="1"'), testSite, 'the date override is the test site\'s only');
    // The words as read and copied: the no-wrap spans around hyphenated words taken out, nothing else.
    const read = card.replace(/<span class="ny-nw"[^>]*>([^<]*)<\/span>/g, '$1');
    for (const w of [B.heading, B.eyebrow, B.line, ...B.items, `${B.small} ${B.terms}`, B.after]) assert.ok(read.includes(w), `${name}: ${w}`);
    const part = (re) => { const m = re.exec(card); assert.ok(m, `${name}: ${re}`); return m[1]; };
    for (const p of [part(/<p class="ny-line"[^>]*>([\s\S]*?)<\/p>/), part(/<p class="ny-small[^>]*>([\s\S]*?)<\/p>/)]) {
      assert.equal(/\w-\w/.test(p.replace(/<span class="ny-nw"[^>]*>[^<]*<\/span>/g, '')), false, `a hyphenated word can break: ${p}`);
    }
    assert.ok(card.includes(`href="tel:${tel}"`), name);
    // Three plan tiles, each with the reviewer's whole line for screen readers.
    assert.equal((card.match(/<li class="ny-plan"/g) || []).length, 3, name);
    for (const item of B.items) assert.ok(card.includes(`<span class="sr-only">${item}</span>`), item);
    if (!joining) return;
    // The button: the ads' own address, and the block it opens is on /join/, hidden.
    const btn = (card.match(/<a [^>]*data-ny-button[^>]*>/) || [])[0] || '';
    assert.ok(btn.includes(`href="/join/?club=${club}&offer=new-year"`), btn);
    assert.ok(card.slice(card.indexOf(btn), card.indexOf('</a>', card.indexOf(btn))).includes(B.button.label), name);
  });
  if (joining) assert.match(readShown(joinPage), /<section class="ny" id="join-offer"[^>]*data-offer="new-year"[^>]*\shidden/);
}
const ON = [DH, WAYNE].filter(({ B }) => B.realSiteEnabled);

test('real-site build, a gym\'s banner on: built hidden, on the home page only, to the ads\' address; no trace of a gym that is off', { skip: skip || (MODE !== 'live' && 'live only') || (!ON.length && 'switched off') }, () => {
  banner(ON, { testSite: false });
  const all = files(DIST, ['.html', '.css', '.js', '.mjs', '.txt', '.xml']);
  for (const gym of [DH, WAYNE].filter((g) => !ON.includes(g))) {
    for (const f of all) { const text = decode(readShipped(f)); for (const t of ownTraces(gym)) assert.equal(text.includes(t), false, `${f} carries ${gym.name}'s "${t}"`); }
  }
});

test('real-site build, banner off: no page, script or stylesheet carries any trace of it', { skip: skip || (MODE !== 'live' && 'live only') || (ON.length && 'switched on') }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const all = files(DIST, ['.html', '.css', '.js', '.mjs', '.txt', '.xml']);
  assert.ok(all.some((f) => f.endsWith(HOME)));
  for (const f of all) {
    const text = readShipped(f);
    for (const t of TRACES) assert.equal(text.includes(t), false, `${f} carries "${t}"`);
  }
});

test('test-site build: both gyms\' banners, built hidden, on the home page only, with the reviewer\'s words, to the ads\' address', { skip: skip || (MODE !== 'preview' && 'preview only') }, () => banner([DH, WAYNE], { testSite: true }));
