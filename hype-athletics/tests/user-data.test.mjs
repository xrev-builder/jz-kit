// Enhanced conversions (technical reviewer's ruling A, 2026-12-19): src/lib/user-data.mjs and where the pages use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { userData, saleUserData, leadUserData, pushWithUserData, normEmail, normPhone, LEAD_KINDS } from '../src/lib/user-data.mjs';
import { purchaseParams, adsPurchaseParams } from '../server/join-flow.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const MEMBER = { firstName: ' Ana ', lastName: 'Diaz', email: ' Ana@Example.COM ', cellPhone: '(313) 555-0142', zipCode: '48127', birthday: '1990-01-01', street: '1 Main St' };

test('fields: email and phone normalized; the address set goes whole or not at all; nothing else', () => {
  assert.equal(normEmail(' A@B.CO '), 'a@b.co');
  assert.equal(normEmail('nope'), '');
  assert.equal(normPhone('1 (313) 555-0142'), '+13135550142');
  assert.equal(normPhone('555-0142'), '');
  assert.deepEqual(userData({ email: MEMBER.email, phone: MEMBER.cellPhone, firstName: MEMBER.firstName, lastName: MEMBER.lastName, zip: '48127-1234' }), {
    email: 'ana@example.com', phone_number: '+13135550142',
    address: { first_name: 'Ana', last_name: 'Diaz', postal_code: '48127', country: 'US' },
  });
  // Any part of the address set missing: no address at all.
  for (const miss of [{ firstName: '' }, { lastName: '' }, { zip: '' }, { zip: 'abc' }]) {
    const u = userData({ email: 'a@b.co', phone: '3135550142', firstName: 'A', lastName: 'B', zip: '48127', ...miss });
    assert.deepEqual(Object.keys(u), ['email', 'phone_number'], JSON.stringify(miss));
  }
  assert.equal(userData({ firstName: 'A', lastName: 'B', zip: '48127' }), null);   // no email or phone: nothing
  const keys = JSON.stringify(saleUserData({ adsOk: true, convOk: true, planTab: 'single', member: MEMBER }));
  assert.equal(/birthday|1990|Main St|street/.test(keys), false);
});

test('the sale: only with ads_purchase allowed, ads_conv_ok true and a plan that is not senior', () => {
  const ok = { adsOk: true, convOk: true, planTab: 'single', member: MEMBER };
  assert.ok(saleUserData(ok));
  for (const bad of [{ adsOk: false }, { adsOk: undefined }, { convOk: false }, { convOk: undefined }, { planTab: 'senior' }, { member: null }]) {
    assert.equal(saleUserData({ ...ok, ...bad }), null, JSON.stringify(bad));
  }
});

test('lead forms: tour and rental only (never insurance), only when ads_ok is true; no address set', () => {
  assert.deepEqual(LEAD_KINDS, ['tour', 'rental']);
  assert.deepEqual(leadUserData({ kind: 'tour', adsOk: true, email: 'a@b.co', phone: '313-555-0142' }), { email: 'a@b.co', phone_number: '+13135550142' });
  assert.deepEqual(leadUserData({ kind: 'rental', adsOk: true, email: '', phone: '3135550142' }), { phone_number: '+13135550142' });
  assert.equal(leadUserData({ kind: 'insurance', adsOk: true, email: 'a@b.co', phone: '3135550142' }), null);
  assert.equal(leadUserData({ kind: 'tour', adsOk: false, email: 'a@b.co', phone: '3135550142' }), null);
  assert.equal(leadUserData({ kind: 'tour', email: 'a@b.co', phone: '3135550142' }), null);
});

test('push order: user_data, the event, then the clear; nothing extra when there is no user_data', () => {
  const dl = [];
  pushWithUserData(dl, { email: 'a@b.co' }, { event: 'ads_purchase', value: 1 });
  assert.deepEqual(dl, [{ user_data: { email: 'a@b.co' } }, { event: 'ads_purchase', value: 1 }, { user_data: undefined }]);
  assert.ok(Object.prototype.hasOwnProperty.call(dl[2], 'user_data'));
  const none = [];
  pushWithUserData(none, null, { event: 'tour_submit' });
  assert.deepEqual(none, [{ event: 'tour_submit' }]);
});

test('never in GA4 event parameters: purchase and the lead events carry no contact field', () => {
  const plan = { dueToday: { total: 13900 }, name: 'Individual MTM', tab: 'single' };
  const id = 'a'.repeat(20);
  for (const p of [purchaseParams(id, 'dearborn-heights', {}, plan), adsPurchaseParams(id, plan)]) {
    assert.equal(/user_data|email|phone|first_name|postal/.test(JSON.stringify(p)), false);
  }
  const join = read('src/pages/join.astro');
  assert.match(join, /hypeTrack\?\.\('purchase', params, \{ meta: false \}\)/);
  assert.equal(/hypeTrack\?\.\([^)]*user_data/.test(join), false);
  // The lead form: the event object holds kind and location only; the contact details go through pushWithUserData.
  const lead = read('src/components/LeadForm.astro');
  assert.match(lead, /const event = \{ event: form\.dataset\.event \|\| 'lead_submit', kind, location: payload\.location \};/);
  assert.match(lead, /const ud = leadUserData\(\{ kind, adsOk: w\.hypeAdAnswer\?\.\(\)\.ads_ok === true, email: fd\.get\('email'\), phone: fd\.get\('phone'\) \}\);\n\s+pushWithUserData\(w\.dataLayer, ud, event\);/);
  // The insurance page's own form never uses it.
  assert.equal(read('src/pages/insurance.astro').includes('user-data'), false);
  // The page's ad answer is the Analytics one, read fresh.
  assert.match(read('src/components/Analytics.astro'), /window\.hypeAdAnswer = adAnswer;/);
});
