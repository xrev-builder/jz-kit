// Join buttons, checked on a BUILT site (dist/). Run after a build, naming which build it is:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-join-links.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-join-links.test.mjs
// Without HYPE_BUILD (plain `npm test`) these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { joinOnlineOf, liveFixture } from './build-stamp-of.mjs';
import { readShown, readShipped } from './built-page.mjs';
import { NEW_YEAR_OFFERS } from '../server/abc.js';

const MODE = process.env.HYPE_BUILD;               // 'preview' | 'live' | undefined
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

// THE STOP: the New Year offer's real-site switches are on in the code but Jamal has not said go. It is in this file
// because the release runs it on every real-site build (deploy-preview.py BUILD_TESTS), so nothing can be released
// until the Chief of Staff writes his go into server/abc.js, as "Jamal, YYYY-MM-DD: ...".
test('real-site build: the New Year offer is not released before Jamal\'s go is written down', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  // Each gym's offer on its own: one gym's go never covers the other.
  for (const o of NEW_YEAR_OFFERS.filter((x) => x.enabled)) {
    assert.equal(/GO PENDING/i.test(o.go), false, `${o.id}: waiting for Jamal's go: do not release`);
    assert.match(o.go, /Jamal, 20\d\d-\d\d-\d\d/, `${o.id}: his go, with its date`);
  }
});

function htmlFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...htmlFiles(p));
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}
const pages = () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  // html: what the page shows on its build day; every: with every later day's parts read back (tests/built-page.mjs).
  return htmlFiles(DIST).map((f) => ({ f, html: readShown(f), every: readShipped(f) }));
};
// Every <a ...> opening tag in a page.
const anchors = (html) => html.match(/<a\s[^>]*>/g) || [];
const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');
const pickerData = (html) => [...html.matchAll(/data-plans="([^"]*)"/g)].map((m) => JSON.parse(unesc(m[1])));
const isJoinClick = (tag) => attr(tag, 'data-track') === 'join_click';

// The checkout-shown truths, checked on a preview build and on a joining-on live build (the build's own stamp says
// which: tests/build-stamp-of.mjs, never a test-only setting).
function checkoutJoinButtons(all) {
  let joins = 0;
  for (const { f, html, every } of all) {
    // No ABC sign-up link anywhere (any signup.myiclubonline.com address); the member login below stays.
    assert.ok(!every.includes('signup.myiclubonline.com'), `${f} still links ABC's sign-up page`);
    joins += anchors(html).filter((t) => isJoinClick(t) && attr(t, 'href') !== '#plans').length;
    for (const tag of anchors(every)) {
      const href = attr(tag, 'href') || '';
      assert.ok(!href.startsWith('/membership/#plans'), `${f}: ${tag}`);
      if (!isJoinClick(tag)) continue;
      if (href === '#plans') { assert.match(tag, /data-placement="hero"/); continue; }   // home "See plans" (day pass on) scrolls to its own picker
      assert.equal(unesc(href).includes('#'), false, `${f}: a join_click link carries a hash: ${tag}`);
      const plain = unesc(href).replace(/^(\/join\/\?club=(?:dearborn-heights|wayne))&offer=new-year$/, '$1');   // the New Year banner's, one per gym
      assert.match(plain, /^\/join\/(\?club=(dearborn-heights|wayne)(&who=(me|couple|family|senior(&partner=1)?))?)?$/, `${f}: ${tag}`);
      assert.equal(attr(tag, 'target'), undefined, `${f}: join opens in the same tab`);
    }
    for (const d of pickerData(html)) {
      for (const [gym, v] of Object.entries(d)) assert.equal(v.join, `/join/?club=${gym}`, `${f}: plan picker for ${gym}`);
    }
  }
  assert.ok(joins >= 4, `found ${joins} join buttons`);
  // The header button is on every real page (spot check: home, membership, a program page).
  const home = all.find((p) => p.f === join(DIST, 'index.html')).html;
  assert.ok(anchors(home).some((t) => isJoinClick(t) && attr(t, 'data-placement') === 'header' && attr(t, 'href') === '/join/'));
  assert.ok(anchors(home).some((t) => isJoinClick(t) && attr(t, 'data-placement') === 'plan_picker' && attr(t, 'href') === '/join/?club=dearborn-heights'));
  // The picker quotes no typed-in price while the checkout (ABC's prices) is one click away.
  for (const page of ['index.html', 'membership/index.html']) {
    const html = all.find((p) => p.f === join(DIST, page)).html;
    assert.equal(pickerData(html).length, 0, `${page}: typed-price picker shown`);
    assert.ok(html.includes('data-abc-picker'), `${page}: the ABC price picker`);
    assert.ok(html.includes('value="wayne"'), `${page}: Wayne choice in the picker`);
  }
  // The member login is not a join link and stays where it was.
  assert.ok(all.some(({ html }) => html.includes('https://www.myiclubonline.com/iclub/members')));
}

test('preview build: every join button opens /join/ in the same tab; nothing points at ABC sign-up or /membership/#plans', { skip: skip || (MODE !== 'preview' && 'preview only') }, () => {
  const all = pages();
  checkoutJoinButtons(all);
  // The home New Year cards' buttons are the only links to the limited offer: each gym's own ads' address.
  const offers = all.flatMap(({ f, html }) => anchors(html).filter((t) => unesc(attr(t, 'href') || '').includes('offer=')).map((t) => ({ f, t })));
  assert.deepEqual(offers.map(({ t }) => unesc(attr(t, 'href'))), ['/join/?club=dearborn-heights&offer=new-year', '/join/?club=wayne&offer=new-year']);
  for (const { f, t } of offers) assert.deepEqual([f, attr(t, 'data-placement')], [join(DIST, 'index.html'), 'ny_banner']);
});

// joinOrigin: where /join/ really is on this build (counsel): the test site on a preview build, hypeathletics.org on a
// joining-on live build.
function checkoutNoTypedPrices(all, joinOrigin) {
  for (const { f, every: html } of all) {
    // Membership prices were written "$25/mo" and "$29<small>/mo</small>"; program fees ("$80/month") are not plans.
    assert.ok(!/\$\d+(\.\d{2})?(<small>)?\/mo(?!nth)/.test(html), `${f}: a "/mo" price is typed into the page`);
    assert.ok(!/a month by bank draft/.test(html), `${f}: typed price sentence`);
    assert.ok(!html.includes('UnitPriceSpecification'), `${f}: JSON-LD price offers`);
    assert.ok(!html.includes('data-plans='), `${f}: typed-price picker data`);
  }
  for (const page of ['dearborn-heights/index.html', 'wayne/index.html', 'insurance/index.html']) {
    const html = all.find((p) => p.f === join(DIST, page)).html;
    assert.ok(html.includes('data-abc-prices'), `${page}: prices come from ABC`);
  }
  const llms = readFileSync(join(DIST, 'llms.txt'), 'utf8');
  const memb = llms.split('## Membership')[1].split('\n## ')[0];
  assert.ok(!/\$\d/.test(memb), 'llms.txt membership section has a typed price');
  if (joinOrigin === 'https://hypeathletics.org') {
    // Joining-on live build: the join lines point at the real /join/, and nothing in llms.txt at ABC's sign-up.
    assert.match(memb, /https:\/\/hypeathletics\.org\/join\/\?club=wayne/);
    assert.ok(!llms.includes('signup.myiclubonline.com'), 'llms.txt links ABC\'s sign-up page');
  } else {
    // Counsel: the join line points at the page that exists on this build (the test site), never hypeathletics.org/join/.
    assert.ok(!llms.includes('hypeathletics.org/join/'), 'llms.txt points at the live /join/, which is not live yet');
    assert.match(memb, /https:\/\/[a-z.-]+\/join\/\?club=wayne/);
  }
}

test('preview build: no typed-in membership price anywhere while the checkout is shown (General Counsel launch condition)', { skip: skip || (MODE !== 'preview' && 'preview only') }, () => {
  checkoutNoTypedPrices(pages(), 'preview');
});

// Live builds come in two kinds (2026-12-19, Jamal turned the checkout on): joining-off (typed tables, ABC sign-up
// links) and joining-on (the preview's checkout truths on hypeathletics.org). The stamp of the build under test decides.
const liveJoinOn = () => joinOnlineOf(DIST);

test('live build: membership prices are the typed tables when the checkout is off, and none is typed when it is on', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  const all = pages();
  if (liveJoinOn()) { checkoutNoTypedPrices(all, 'https://hypeathletics.org'); return; }
  const wayne = all.find((p) => p.f === join(DIST, 'wayne/index.html')).html;
  assert.ok(wayne.includes('$25/mo') && wayne.includes('Bank draft (EFT)'));
  assert.ok(!all.some(({ every }) => every.includes('data-abc-p')), 'no ABC price tools on the live build');
});

// CTO, 2026-12-17: the live build may carry the join tools' unused CSS and script files, but no live page may use them.
// Joining-on: the price pages use them (ABC's prices), the same as the preview build.
test('live build: no page references the ABC price tools when the checkout is off; the price pages use them when it is on', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  const all = pages();
  if (liveJoinOn()) {
    for (const page of ['dearborn-heights/index.html', 'wayne/index.html', 'insurance/index.html']) {
      assert.ok(all.find((p) => p.f === join(DIST, page)).html.includes('data-abc-prices'), `${page}: prices come from ABC`);
    }
    for (const page of ['index.html', 'membership/index.html']) {
      assert.ok(all.find((p) => p.f === join(DIST, page)).html.includes('data-abc-picker'), `${page}: the ABC price picker`);
    }
    return;
  }
  for (const { f, every: html } of all) {
    for (const name of ['AbcPlanPicker', 'AbcPriceFill', 'join-prices']) assert.ok(!html.includes(name), `${f} references ${name}`);
  }
  // The picker's scoped id, read from the built CSS: the rule for its fee line (.fees) exists only in AbcPlanPicker.
  const astroDir = join(DIST, '_astro');
  const css = readdirSync(astroDir).filter((n) => n.endsWith('.css')).map((n) => readFileSync(join(astroDir, n), 'utf8')).join('\n');
  const cids = new Set([...css.matchAll(/\.fees\[data-astro-cid-([a-z0-9]+)\]/g)].map((m) => m[1]));
  for (const cid of cids) for (const { f, every: html } of all) assert.ok(!html.includes(`data-astro-cid-${cid}`), `${f} uses the picker's styles (${cid})`);
});

// CTO (c): every live page equals the last release apart from asset hashes. The stored manifest is
// tests/fixtures/live-pages.on.json or live-pages.off.json, by the build's mode (page -> sha256 of its HTML with
// /_astro/ file hashes taken out). Write it from a release build with HYPE_WRITE_LIVE_MANIFEST=1; with no manifest
// stored for the build's mode the test fails. (Until 2026-12-19 one file for both modes.)
// Stored copy: the live build of 8db2295 (written 2026-12-17 by the Chief of Staff; the home page, Adult Leagues and
// its two program pages, and careers changed on purpose from the c4f5756 copy). Whenever a release INTENDS to change live
// pages, rewrite it on purpose from that release's live build (HYPE_WRITE_LIVE_MANIFEST=1) and commit it with the
// release; otherwise this test fails on the intended change.
// Format since the fixed build date (CTO, 2026-12-17): { buildDate, pages }. The stored 8db2295 copy is the older flat
// format with no date, so this test fails until it is rewritten from a live build (README, release steps).
// "/_astro/index.Ce-d6Jwn.css" -> "/_astro/index.css"; "/_astro/join.astro_astro_type_script_index_0_lang.dIownYf4.js"
// -> "/_astro/join.astro_astro_type_script_index_0_lang.js": the last dotted segment before the extension is the hash.
// % too: in a later day's folded part a "-" in the hash is written %2D (server/dated.mjs esc).
const normalize = (html) => html.replace(/(\/_astro\/[^"'\s)<>]*?)\.[A-Za-z0-9_%-]+\.(css|js|mjs|jpe?g|png|webp|avif|svg|woff2?)\b/g, '$1.$2');
// The hashes are of the files as they are (later days' parts and markers included), so any change to them shows here.
const pageHashes = () => Object.fromEntries(pages().map(({ f }) => [f.slice(DIST.length + 1), createHash('sha256').update(normalize(readFileSync(f, 'utf8'))).digest('hex')]).sort(([a], [b]) => (a < b ? -1 : 1)));
// Unskippable on a live check (CTO): no stored manifest is a failure, not a skip. The deploy check also refuses to run
// with HYPE_WRITE_LIVE_MANIFEST set (deploy/deploy-preview.py check_build).
// The build date (CTO, 2026-12-17): page content depends on the day a build is made (finished programs drop off,
// "Starts ..." labels, the home page's upcoming list, the footer year), so the manifest records the date its build
// used: { buildDate, pages }. The build records its own date in .astro/og-sources.json (integrations/og-images.mjs).
// The check needs the candidate built with the manifest's date: HYPE_BUILD_DATE=<buildDate> npm run build. A build
// made with any other date fails here with that instruction, before any page is compared.
const builtWith = () => {
  const f = new URL('../.astro/og-sources.json', import.meta.url);
  assert.ok(existsSync(f), '.astro/og-sources.json is missing: build first');
  const rec = JSON.parse(readFileSync(f, 'utf8'));
  assert.equal(resolve(rec.dist).replace(/\/$/, ''), resolve(DIST), '.astro/og-sources.json is from another build folder');
  assert.match(String(rec.buildDate), /^\d{4}-\d{2}-\d{2}$/, 'the build did not record its date');
  return rec.buildDate;
};
test('live build: every page matches the stored last-release manifest, apart from asset hashes', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  const pagesNow = pageHashes();
  const date = builtWith();
  // Two valid live shapes (2026-12-19): joining-off and joining-on, one stored manifest each
  // (tests/fixtures/live-pages.on.json / .off.json, technical reviewer), picked by the build's own stamp. Each keeps the
  // joinOnline value it was written from and must match the build, so the two can't cross. Write mode writes only the
  // file for this build's mode.
  const joinOnline = liveJoinOn();
  const { url: MANIFEST, name } = liveFixture('live-pages', joinOnline);
  if (process.env.HYPE_WRITE_LIVE_MANIFEST) { writeFileSync(MANIFEST, JSON.stringify({ buildDate: date, joinOnline, pages: pagesNow }, null, 1) + '\n'); return; }
  assert.ok(existsSync(MANIFEST), `${name} is missing: the live pages of a joining-${joinOnline ? 'on' : 'off'} build cannot be checked (write it from such a build with HYPE_WRITE_LIVE_MANIFEST=1)`);
  const stored = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  assert.ok(stored && typeof stored.buildDate === 'string' && stored.pages && typeof stored.pages === 'object',
    `${name} has no build date: rewrite it from a live build (HYPE_WRITE_LIVE_MANIFEST=1)`);
  assert.equal(typeof stored.joinOnline, 'boolean', `${name} does not say whether it was written from a joining-on build: rewrite it from a live build (HYPE_WRITE_LIVE_MANIFEST=1)`);
  assert.equal(joinOnline, stored.joinOnline, `this is a joining-${joinOnline ? 'on' : 'off'} build; ${name} was written from a joining-${stored.joinOnline ? 'on' : 'off'} build`);
  assert.equal(date, stored.buildDate, `this build used ${date}; build again with HYPE_BUILD_DATE=${stored.buildDate} to compare with the manifest`);
  const now = pagesNow;
  const was = stored.pages;
  assert.deepEqual(Object.keys(now), Object.keys(was), 'live page list changed');
  const changed = Object.keys(now).filter((k) => now[k] !== was[k]);
  assert.deepEqual(changed, [], `live pages changed: ${changed.join(', ')}`);
});

test('live build: join buttons keep their old targets when the checkout is off, and open /join/ in the same tab when it is on', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  const all = pages();
  if (liveJoinOn()) { checkoutJoinButtons(all); return; }
  const home = all.find((p) => p.f === join(DIST, 'index.html')).html;
  const tags = anchors(home);
  assert.ok(tags.some((t) => isJoinClick(t) && attr(t, 'data-placement') === 'header' && attr(t, 'href') === '/membership/#plans'));
  const picker = tags.find((t) => isJoinClick(t) && attr(t, 'data-placement') === 'plan_picker');
  assert.equal(attr(picker, 'href'), 'https://signup.myiclubonline.com/iclub/signup/home.htm#plans?clubNumber=9554');
  assert.equal(attr(picker, 'target'), '_blank');
  assert.deepEqual(pickerData(home).map((d) => [d['dearborn-heights'].join, d.wayne.join]), [[
    'https://signup.myiclubonline.com/iclub/signup/home.htm#plans?clubNumber=9554',
    'https://signup.myiclubonline.com/iclub/signup/home.htm#plans?clubNumber=9553',
  ]]);
  for (const { f, every: html } of all) {
    for (const tag of anchors(html)) {
      const href = attr(tag, 'href') || '';
      assert.ok(!href.startsWith('/join/'), `${f}: no page links /join/ while the checkout is off: ${tag}`);
    }
  }
});
