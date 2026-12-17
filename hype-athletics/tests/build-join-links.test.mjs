// Join buttons, checked on a BUILT site (dist/). Run after a build, naming which build it is:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-join-links.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-join-links.test.mjs
// Without HYPE_BUILD (plain `npm test`) these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const MODE = process.env.HYPE_BUILD;               // 'preview' | 'live' | undefined
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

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
  return htmlFiles(DIST).map((f) => ({ f, html: readFileSync(f, 'utf8') }));
};
// Every <a ...> opening tag in a page.
const anchors = (html) => html.match(/<a\s[^>]*>/g) || [];
const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');
const pickerData = (html) => [...html.matchAll(/data-plans="([^"]*)"/g)].map((m) => JSON.parse(unesc(m[1])));
const isJoinClick = (tag) => attr(tag, 'data-track') === 'join_click';

test('preview build: every join button opens /join/ in the same tab; nothing points at ABC sign-up or /membership/#plans', { skip: skip || (MODE !== 'preview' && 'preview only') }, () => {
  const all = pages();
  let joins = 0;
  for (const { f, html } of all) {
    assert.ok(!html.includes('signup.myiclubonline.com/iclub/signup'), `${f} still links ABC's sign-up page`);
    for (const tag of anchors(html)) {
      const href = attr(tag, 'href') || '';
      assert.ok(!href.startsWith('/membership/#plans'), `${f}: ${tag}`);
      if (!isJoinClick(tag)) continue;
      if (href === '#plans') { assert.match(tag, /data-placement="hero"/); continue; }   // home "See plans" (day pass on) scrolls to its own picker
      joins++;
      assert.match(unesc(href), /^\/join\/(\?club=(dearborn-heights|wayne)(&who=(me|couple|family|senior(&partner=1)?))?)?$/, `${f}: ${tag}`);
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
});

test('preview build: no typed-in membership price anywhere while the checkout is shown (General Counsel launch condition)', { skip: skip || (MODE !== 'preview' && 'preview only') }, () => {
  const all = pages();
  for (const { f, html } of all) {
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
});

test('live build: the typed price tables are unchanged (checkout off)', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  const all = pages();
  const wayne = all.find((p) => p.f === join(DIST, 'wayne/index.html')).html;
  assert.ok(wayne.includes('$25/mo') && wayne.includes('Bank draft (EFT)'));
  assert.ok(!all.some(({ html }) => html.includes('data-abc-p')), 'no ABC price tools on the live build');
});

test('live build with the checkout off: join buttons keep their old targets (live site unchanged)', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  const all = pages();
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
  for (const { f, html } of all) {
    for (const tag of anchors(html)) {
      const href = attr(tag, 'href') || '';
      assert.ok(!href.startsWith('/join/'), `${f}: no page links /join/ while the checkout is off: ${tag}`);
    }
  }
});
