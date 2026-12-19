// The GA4 purchase event on /join/. Value: the amount paid today (Jamal, 2026-12-19, via the Chief of Staff).
// Source fields (technical reviewer, 2026-12-19): source_channel, source_label, heard_about, each from a fixed list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { purchaseParams, adsPurchaseParams, purchaseSource, saleValue, planFacts, planTab, PLAN_TABS, CHANNELS, HEARD_OPTIONS, SOURCE_LABELS, HEARD_NOT_ANSWERED } from '../server/join-flow.mjs';
import * as abc from '../server/abc.js';

const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
const ID = 'a'.repeat(20);
const KEYS = ['transaction_id', 'value', 'currency', 'gym', 'plan_tab', 'plan_type', 'plan_term', 'source_channel', 'source_label', 'heard_about', 'items'];

const PLAN = { planId: 'p'.repeat(32), name: 'individual - 12 Month Term', tab: 'single', termMonths: 12, dueToday: { total: 13900, lines: [] } };

test('purchase event: the value is the amount paid today; no readable total, no event', () => {
  assert.equal(saleValue(PLAN), 139);
  assert.equal(purchaseParams(ID, 'wayne', {}, PLAN).value, 139);
  assert.equal(purchaseParams(ID, 'wayne', {}, { ...PLAN, dueToday: { total: 0 } }).value, 0);
  for (const bad of [undefined, null, {}, { dueToday: {} }, { dueToday: { total: '13900' } }, { dueToday: { total: -1 } }, { dueToday: { total: 99.5 } }]) {
    assert.equal(purchaseParams(ID, 'wayne', {}, bad), null, JSON.stringify(bad));
  }
});

test('purchase event (GA4): exactly these keys, with the plan facts and a real item', () => {
  const e = purchaseParams(ID, 'wayne', { channel: 'google_ads', heard: 'flyer' }, PLAN);
  assert.deepEqual(Object.keys(e), KEYS);
  assert.deepEqual(e, { transaction_id: ID, value: 139, currency: 'USD', gym: 'wayne', plan_tab: 'single', plan_type: 'Just me', plan_term: '12 months',
    source_channel: 'google_ads', source_label: 'Google Ads', heard_about: 'Flyer',
    items: [{ item_id: 'single', item_name: 'Just me · 12 months', price: 139, quantity: 1 }] });
  assert.deepEqual(Object.keys(purchaseParams(ID, 'wayne', undefined, PLAN)), KEYS);
  // Each tab, from the server's tab or, without one, from who the plan is for.
  const senior2 = { name: 'Senior Couple MTM', tab: 'senior', dueToday: { total: 5000 } };
  assert.deepEqual(planFacts(senior2), { plan_tab: 'senior', plan_type: 'Senior 59+, with partner', plan_term: 'Month to month' });
  assert.equal(planTab({ name: 'Family - Paid In Full' }), 'family');
  assert.equal(planTab({ name: 'Couple MTM', tab: 'nonsense' }), 'couple');
  assert.equal(planTab({ name: 'Veteran Individual - 12 Months Term' }), 'single');
  for (const p of [PLAN, senior2, { name: 'Couple MTM' }, { name: 'Family - 12 Months Term', termMonths: 12 }]) assert.ok(PLAN_TABS.includes(planTab(p)));
  // A term with no length from ABC says no length (never "12").
  assert.equal(purchaseParams(ID, 'wayne', {}, { ...PLAN, termMonths: undefined }).items[0].item_name, 'Just me');
});

test('purchase event: source_channel, source_label and heard_about only ever take values from the fixed lists', () => {
  const channels = new Set([...CHANNELS, 'unknown']);
  const labels = new Set(Object.values(SOURCE_LABELS));
  const heard = new Set([...HEARD_OPTIONS.map((o) => o[2]), HEARD_NOT_ANSWERED]);
  // Every channel has a label, and no label is free text: no address, query string or slash.
  assert.deepEqual(Object.keys(SOURCE_LABELS).sort(), [...channels].sort());
  for (const l of [...labels, ...heard]) assert.match(l, /^[A-Za-z][A-Za-z ,.-]*$/, l);
  // Hostile and odd input: a full address, a query string, typed words, objects. Out comes a list value every time.
  const odd = ['https://evil.example/?gclid=1', 'utm_source=x&a=b', 'Other: my cousin Sam', '', null, undefined, 42, {}, 'GOOGLE_ADS', 'direct '];
  for (const ch of [...CHANNELS, ...odd]) {
    for (const hk of [...HEARD_OPTIONS.map((o) => o[0]), ...odd]) {
      const s = purchaseSource(ch, hk);
      assert.ok(channels.has(s.source_channel), String(ch));
      assert.equal(s.source_label, SOURCE_LABELS[s.source_channel]);
      assert.ok(heard.has(s.heard_about), String(hk));
    }
  }
  assert.equal(purchaseSource('https://evil.example/', 'other').source_channel, 'unknown');
  assert.equal(purchaseSource('direct', 'other').heard_about, 'Other');   // the report name, never their typed words
  assert.equal(purchaseSource('direct', '').heard_about, HEARD_NOT_ANSWERED);
  // One copy of each list: abc.js re-exports join-flow's.
  assert.equal(abc.CHANNELS, CHANNELS);
  assert.equal(abc.HEARD_OPTIONS, HEARD_OPTIONS);
  assert.equal(abc.sourceChannel({ gclid: 'x' }), 'google_ads');
});

test('ads purchase (Meta, Google Ads): value, currency and the event id only; never plan facts', () => {
  const a = adsPurchaseParams(ID, PLAN);
  assert.deepEqual(a, { value: 139, currency: 'USD', event_id: ID });
  for (const p of [{ ...PLAN, name: 'Senior Couple MTM', tab: 'senior' }, { ...PLAN, name: 'Family MTM', tab: 'family' }]) {
    assert.deepEqual(Object.keys(adsPurchaseParams(ID, p)), ['value', 'currency', 'event_id']);
    assert.equal(/senior|family|single|month|plan|couple/i.test(JSON.stringify(adsPurchaseParams(ID, p))), false);
  }
  assert.equal(adsPurchaseParams('not-an-id', PLAN), null);
  assert.equal(adsPurchaseParams(ID, { dueToday: {} }), null);
  // The page sends it only on the server's ads: true and with no opt-out in this browser, as its own event.
  const at = PAGE.indexOf('function saleEvent(');
  const body = PAGE.slice(at, PAGE.indexOf('\n  }', at));
  assert.match(body, /const optedOut = \(navigator as any\)\.globalPrivacyControl === true \|\| w\.hypeConsent\?\.\(\)\.ad_user_data === 'denied';/);
  assert.match(body, /const ads = report\.ads === true && !optedOut \? adsPurchaseParams\(id, st\.plan\) : null;/);
  // user_data (rulings 1, 2, 7): purchase then ads_purchase, sent together through the one helper, which puts
  // {user_data} before and the clear after them.
  assert.match(body, /const events: Json\[\] = \[\{ event: 'purchase', \.\.\.params \}\];\n\s+if \(ads\) events\.push\(\{ event: 'ads_purchase', \.\.\.ads \}\);/);
  assert.match(body, /const serverNo = report\.ads !== true;/);
  assert.match(body, /facts: \{ minor: serverNo, insurance: serverNo, senior: planTab\(st\.plan\) === 'senior' \},/);
  assert.match(body, /person: \{ email: m\.email, phone: m\.cellPhone, firstName: m\.firstName, lastName: m\.lastName, city: m\.city, region: m\.state, zip: m\.zipCode \},/);
  assert.match(body, /sendWithUserData\(w, \{\n\s+moment: 'sale',/);
  assert.ok(body.indexOf("'ads_purchase'") > body.indexOf("event: 'purchase'"), 'after the sandbox and once-only checks');
  assert.ok(body.indexOf("event: 'purchase'") > body.indexOf("sessionStorage.setItem(key, '1')"));
});

test('purchase event: the page sends purchaseParams as it is, once, never with the page address', () => {
  const at = PAGE.indexOf('function saleEvent(');
  const body = PAGE.slice(at, PAGE.indexOf('\n  }', at));
  // Only the channel key and the heard option key go in: never hypeSource itself, the address or the typed words.
  assert.match(body, /const source = \{ channel: sourceChannel\(\(window as any\)\.hypeSource\?\.\(\) \|\| \{\}\), heard: \(st\.heard && st\.heard\.key\) \|\| '' \};/);
  assert.match(body, /const params = purchaseParams\(id, clubInfo\(\)\.id, source, st\.plan\);\s*if \(!params\) return;/);
  assert.equal(/heard\.other|location\.|search|referrer|utm_/.test(body.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')), false);
  // Sent as it is (purchaseParams with its event name only), never through track(), which adds the page.
  assert.match(body, /\[\{ event: 'purchase', \.\.\.params \}\]/);
  assert.equal(/track\('purchase'/.test(body), false, 'sent through track(), which adds the page');
  assert.match(body, /sandboxPage \|\| st\.club === '9003'\) return;/);
  // The plan facts come only from purchaseParams (server/join-flow.mjs), never written in the page.
  const code = PAGE.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const k of ['plan_tab', 'plan_type', 'plan_term', 'item_category']) assert.equal(code.includes(k), false, k);
  // The only purchase in the page is this one.
  assert.equal((code.match(/'purchase'/g) || []).length, 1);
});
