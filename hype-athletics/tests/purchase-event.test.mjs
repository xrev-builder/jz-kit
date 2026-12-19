// The GA4 purchase event on /join/. Value: the amount paid today (Jamal, 2026-12-19, via the Chief of Staff).
// Source fields (technical reviewer, 2026-12-19): source_channel, source_label, heard_about, each from a fixed list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { purchaseParams, purchaseSource, saleValue, CHANNELS, HEARD_OPTIONS, SOURCE_LABELS, HEARD_NOT_ANSWERED } from '../server/join-flow.mjs';
import * as abc from '../server/abc.js';

const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
const ID = 'a'.repeat(20);
const KEYS = ['transaction_id', 'value', 'currency', 'gym', 'source_channel', 'source_label', 'heard_about', 'items'];

const PLAN = { planId: 'p'.repeat(32), name: 'individual - 12 Month Term', tab: 'single', termMonths: 12, dueToday: { total: 13900, lines: [] } };

test('purchase event: the value is the amount paid today; no readable total, no event', () => {
  assert.equal(saleValue(PLAN), 139);
  assert.equal(purchaseParams(ID, 'wayne', {}, PLAN).value, 139);
  assert.equal(purchaseParams(ID, 'wayne', {}, { ...PLAN, dueToday: { total: 0 } }).value, 0);
  for (const bad of [undefined, null, {}, { dueToday: {} }, { dueToday: { total: '13900' } }, { dueToday: { total: -1 } }, { dueToday: { total: 99.5 } }]) {
    assert.equal(purchaseParams(ID, 'wayne', {}, bad), null, JSON.stringify(bad));
  }
});

test('purchase event: the keys are exactly the reviewer\'s eight', () => {
  const e = purchaseParams(ID, 'wayne', { channel: 'google_ads', heard: 'flyer' }, PLAN);
  assert.deepEqual(Object.keys(e), KEYS);
  assert.deepEqual(e, { transaction_id: ID, value: 139, currency: 'USD', gym: 'wayne', source_channel: 'google_ads', source_label: 'Google Ads',
    heard_about: 'Flyer', items: [{ item_id: 'membership', item_name: 'Membership', quantity: 1 }] });
  assert.deepEqual(Object.keys(purchaseParams(ID, 'wayne', undefined, PLAN)), KEYS);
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

test('purchase event: the page sends purchaseParams as it is, once, never with plan facts or the page address', () => {
  const at = PAGE.indexOf('function saleEvent(');
  const body = PAGE.slice(at, PAGE.indexOf('\n  }', at));
  // Only the channel key and the heard option key go in: never hypeSource itself, the address or the typed words.
  assert.match(body, /const source = \{ channel: sourceChannel\(\(window as any\)\.hypeSource\?\.\(\) \|\| \{\}\), heard: \(st\.heard && st\.heard\.key\) \|\| '' \};/);
  assert.match(body, /const params = purchaseParams\(id, clubInfo\(\)\.id, source, st\.plan\);\s*if \(!params\) return;/);
  assert.equal(/heard\.other|location\.|search|referrer|utm_/.test(body.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')), false);
  assert.match(body, /hypeTrack\?\.\('purchase', params, \{ meta: false \}\)/);
  assert.equal(/track\('purchase'/.test(body), false, 'sent through track(), which adds the page');
  assert.match(body, /sandboxPage \|\| st\.club === '9003'\) return;/);
  // No plan facts anywhere the page sends to the data layer.
  const code = PAGE.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const k of ['plan_tab', 'plan_type', 'plan_term', 'item_category', 'typeOf(', 'kindOf(']) assert.equal(code.includes(k), false, k);
  // The only purchase in the page is this one.
  assert.equal((code.match(/'purchase'/g) || []).length, 1);
});
