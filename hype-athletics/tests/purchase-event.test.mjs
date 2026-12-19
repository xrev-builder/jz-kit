// The GA4 purchase event on /join/ (technical reviewer, 2026-12-19): no plan facts in the data layer, one fixed
// 'membership' item, and a fixed value (SIGNUP_CONVERSION_VALUE) that is not set yet, so no purchase event is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { purchaseParams, SIGNUP_CONVERSION_VALUE } from '../server/join-flow.mjs';

const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
const ID = 'a'.repeat(20);

test('purchase event: the value is not set, so there is no event', () => {
  assert.equal(SIGNUP_CONVERSION_VALUE, null);
  assert.equal(purchaseParams(ID, 'dearborn-heights'), null);
  for (const bad of [undefined, null, '50', NaN, Infinity, -1]) assert.equal(purchaseParams(ID, 'wayne', bad), null, String(bad));
});

test('purchase event: once a value is set, the keys are exactly transaction_id, value, currency, gym, items', () => {
  const e = purchaseParams(ID, 'wayne', 50);
  assert.deepEqual(Object.keys(e), ['transaction_id', 'value', 'currency', 'gym', 'items']);
  assert.deepEqual(e, { transaction_id: ID, value: 50, currency: 'USD', gym: 'wayne', items: [{ item_id: 'membership', item_name: 'Membership', quantity: 1 }] });
  assert.equal(/plan_|senior|insurance|month|single|couple|family/i.test(JSON.stringify(e)), false);
});

test('purchase event: the page sends purchaseParams as it is, once, never with plan facts or the page address', () => {
  const at = PAGE.indexOf('function saleEvent(');
  const body = PAGE.slice(at, PAGE.indexOf('\n  }', at));
  assert.match(body, /const params = purchaseParams\(id, clubInfo\(\)\.id\);\s*if \(!params\) return;/);
  assert.match(body, /hypeTrack\?\.\('purchase', params, \{ meta: false \}\)/);
  assert.equal(/track\('purchase'/.test(body), false, 'sent through track(), which adds the page');
  assert.match(body, /sandboxPage \|\| st\.club === '9003'\) return;/);
  // No plan facts anywhere the page sends to the data layer.
  const code = PAGE.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const k of ['plan_tab', 'plan_type', 'plan_term', 'item_category', 'typeOf(', 'kindOf(']) assert.equal(code.includes(k), false, k);
  // The only purchase in the page is this one.
  assert.equal((code.match(/'purchase'/g) || []).length, 1);
});
