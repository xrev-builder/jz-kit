// Front-desk state (CTO, 2026-12-17): when /api/join/prices has no prices for a gym, for any reason, the membership
// picker and /join/ show the gym's phone (tel:), address, today's hours and a front-desk line, and no "Join online".
// The cards are built by src/lib/front-desk.mjs; the pages only decide when (this file pins both). The DOM itself is
// checked by the CoS screenshots (live mode, 0 plans).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { frontDeskOn, frontDeskCard, hoursToday, telHref, FRONT_DESK_TITLE, FRONT_DESK_LINE, CALL_TO_JOIN } from '../src/lib/front-desk.mjs';
import { checkPrices } from '../server/join-flow.mjs';
import { handleJoin } from '../server/join.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SITE = read('../src/data/site.ts');
const PICKER = read('../src/components/AbcPlanPicker.astro');
const JOIN = read('../src/pages/join.astro');
const FEE_LINE = 'Plus an enrollment fee and a yearly fee. Full terms on the next screen, before you pay.';

// Each gym's values exactly as typed in site.ts (read as text, so the test and the page share one source).
function gymFromSite(id, name) {
  const start = SITE.indexOf(`id: '${id}',`);
  assert.ok(start > 0, `${id} is in site.ts`);
  const block = SITE.slice(start, start + 1500);
  const pick = (k) => { const m = new RegExp(`${k}: '([^']+)'`).exec(block); assert.ok(m, `${id}.${k}`); return m[1]; };
  return { id, name, street: pick('street'), city: pick('city'), region: pick('region'), zip: pick('zip'),
    phone: pick('phone'), phoneHref: pick('phoneHref'), mapsUrl: pick('mapsUrl'),
    hours: [{ days: 'Monday – Friday', time: '6:00 AM – 11:00 PM' }, { days: 'Saturday – Sunday', time: '8:00 AM – 8:00 PM' }] };
}
const DH = gymFromSite('dearborn-heights', 'Dearborn Heights');
const WAYNE = gymFromSite('wayne', 'Wayne');

test('front desk: on whenever there are no prices, for any reason', () => {
  assert.equal(frontDeskOn(null), true);                                   // unreadable reply / ABC down
  assert.equal(frontDeskOn(checkPrices({ club: '9554', prices: [] })), true);   // empty list (no agreement, stale list)
  assert.equal(frontDeskOn(checkPrices({ prices: [{ key: 'me', cents: 'x' }] })), true);   // a reply that fails its check
  assert.equal(frontDeskOn(checkPrices({ club: '9554', prices: [{ key: 'me', cents: 4000, price: '$40', per: '/month', term: '' }] })), false);
});

test('front desk: /api/join/prices with no saved list gives the front-desk state for both gyms', async () => {
  const stmt = { bind() { return stmt; }, async first() { return null; }, async run() { return { meta: { changes: 1 } }; }, async all() { return { results: [] }; } };
  const env = { JOIN_ENABLED: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 's', JOIN_DB: { prepare() { return stmt; }, async batch() { return []; } } };
  const realFetch = globalThis.fetch; let abc = 0;
  globalThis.fetch = async () => { abc++; return new Response('{}', { status: 500 }); };
  try {
    for (const club of ['9554', '9553']) {
      const r = await handleJoin(new Request(`https://hype.test/api/join/prices?club=${club}`), env, 'prices');
      const body = r.ok ? await r.json() : null;
      assert.equal(frontDeskOn(checkPrices(body)), true, club);
    }
  } finally { globalThis.fetch = realFetch; }
  assert.equal(abc, 0, '/prices never calls ABC');
});

test('front desk: the card has the gym phone (tel: from site.ts), address, map link and today\'s hours; no sale words', () => {
  const monday = new Date(2026, 11, 21, 12);
  for (const g of [DH, WAYNE]) {
    const html = frontDeskCard(g, { date: monday, withCall: true });
    assert.ok(html.includes(`href="tel:${g.phoneHref}"`), `${g.id}: tel ${g.phoneHref}`);
    assert.equal(telHref(g), `tel:${g.phoneHref}`);
    assert.ok(html.includes(g.phone), `${g.id}: phone shown`);
    assert.ok(html.includes(g.street) && html.includes(g.zip), `${g.id}: address`);
    assert.ok(html.includes(`href="${g.mapsUrl.replace(/&/g, '&amp;')}"`), `${g.id}: map link`);
    assert.ok(html.includes('6:00 AM – 11:00 PM'), `${g.id}: today's hours`);
    assert.ok(html.includes(FRONT_DESK_TITLE) && html.includes(FRONT_DESK_LINE) && html.includes(CALL_TO_JOIN));
    for (const bad of ['Join online', 'coming soon', FEE_LINE, '$']) assert.ok(!html.includes(bad), `${g.id}: no "${bad}"`);
  }
  assert.equal(SITE.match(/phoneHref: '\+13134360043'/g).length > 0, true);
  assert.equal(DH.phoneHref, '+13134360043');
  assert.equal(WAYNE.phoneHref, '+17347217400');
});

test('front desk: today\'s hours come from the list, and are left out when the list does not say', () => {
  const h = DH.hours;
  assert.equal(hoursToday(h, new Date(2026, 11, 17, 9)), '6:00 AM – 11:00 PM');   // Thursday
  assert.equal(hoursToday(h, new Date(2026, 11, 19, 9)), '8:00 AM – 8:00 PM');    // Saturday
  assert.equal(hoursToday(h, new Date(2026, 11, 20, 9)), '8:00 AM – 8:00 PM');    // Sunday
  assert.equal(hoursToday([], new Date(2026, 11, 17)), '');
  assert.ok(!frontDeskCard({ ...DH, hours: [] }).includes('fd-hours'));
});

test('front desk: no "coming soon online" in the new copy', () => {
  assert.ok(!/coming soon/i.test(read('../src/lib/front-desk.mjs').replace(/\/\/.*$/gm, '')));
});

test('front desk: the membership picker switches on frontDeskOn(prices), hides the fee line and Who, and calls instead of joining', () => {
  assert.match(PICKER, /const fd = frontDeskOn\(prices\);/);
  assert.match(PICKER, /\[data-who-set\]'\)!\.hidden = fd;/);
  assert.match(PICKER, /\[data-sum-fees\]'\)!\.hidden = fd;/);
  assert.match(PICKER, /callMode\(join, fd, gym,/);
  assert.match(PICKER, /if \(bar && bar0\) callMode\(bar, fd, gym,/);   // the phone bar: "Call to join" for the selected gym
  assert.match(PICKER, /a\.href = telHref\(gyms\[gym\]\); a\.textContent = CALL_TO_JOIN;/);
});

test('front desk: /join/ shows the card for a gym with 0 plans (no plan kind, Who hidden), and both cards when neither gym has prices', () => {
  assert.match(JOIN, /const nothing = plans\.length === 0 && !st\.promo;/);
  assert.match(JOIN, /if \(nothing\) \{ frontDeskHere\('join_front_desk'\); return; \}/);
  assert.match(JOIN, /if \(data\.blocked\) \{ frontDeskHere\(/);   // a blocked gym and a failed load: the same card
  assert.match(JOIN, /if \(!data\) \{[^\n]*frontDeskHere\(/);
  assert.match(JOIN, /\(\$\('\[data-who-wrap\]'\) as HTMLElement\)\.hidden = true;/);
  assert.match(JOIN, /box\.innerHTML = frontDeskCard\(c, \{ withCall: true, heading: 'h3' \}\);/);
  assert.match(JOIN, /\$\('\[data-fd-both\]'\)\.hidden = true;/);   // a gym picked: the two cards go
  assert.match(JOIN, /if \(st\.club \|\| !all\.every\(\(p\) => frontDeskOn\(p\)\)\) return;/);
  assert.match(JOIN, /<div class="group fd-both" data-fd-both hidden><\/div>/);
});
