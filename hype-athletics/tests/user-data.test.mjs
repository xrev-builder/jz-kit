// user_data, the one name for email and phone (technical reviewer's rulings A, 1, 2, 7; 2026-12-19):
// src/lib/user-data.mjs and where the pages use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { userData, refusal, sendWithUserData, normEmail, normPhone, LEAD_KINDS, MOMENTS, FACTS } from '../src/lib/user-data.mjs';
import { NEVER_AD_PAGES } from '../src/lib/pixel-pages.mjs';
import { purchaseParams, adsPurchaseParams } from '../server/join-flow.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PERSON = { email: ' Ana@Example.COM ', phone: '(313) 555-0142', firstName: ' Ana ', lastName: 'Diaz', city: 'Dearborn Heights', region: 'mi', zip: '48127-1234', street: '1 Main St', birthday: '1990-01-01' };
const NO = { minor: false, insurance: false, senior: false };
// A fake page window: everything allowed unless a test changes it.
const page = ({ gpc = false, optOut = false, path = '/join/', answer = { ads_page: false, ads_ok: true, ads_conv_ok: true } } = {}) => ({
  dataLayer: [],
  navigator: { globalPrivacyControl: gpc },
  hypeConsent: () => (optOut ? { ad_user_data: 'denied', ad_personalization: 'denied' } : {}),
  hypeAdAnswer: () => answer,
  location: { pathname: path },
});

test('fields: email and phone normalized; the address set (with city and region) whole or none; never the street', () => {
  assert.equal(normEmail(' A@B.CO '), 'a@b.co');
  assert.equal(normEmail('nope'), '');
  assert.equal(normPhone('1 (313) 555-0142'), '+13135550142');
  assert.equal(normPhone('555-0142'), '');
  assert.deepEqual(userData(PERSON), {
    email: 'ana@example.com', phone_number: '+13135550142',
    address: { first_name: 'Ana', last_name: 'Diaz', city: 'Dearborn Heights', region: 'MI', postal_code: '48127', country: 'US' },
  });
  for (const miss of [{ firstName: '' }, { lastName: '' }, { city: '' }, { region: '' }, { region: 'Michigan' }, { zip: '' }, { zip: 'abc' }]) {
    assert.deepEqual(Object.keys(userData({ ...PERSON, ...miss })), ['email', 'phone_number'], JSON.stringify(miss));
  }
  assert.equal(userData({ firstName: 'A', lastName: 'B', city: 'C', region: 'MI', zip: '48127' }), null);   // no email or phone
  assert.equal(/street|Main St|birthday|1990/.test(JSON.stringify(userData(PERSON))), false);
});

test('the helper refuses by itself: GPC, opt-out, never-ad page, the page ad answer, each fact true or not given', () => {
  assert.deepEqual(MOMENTS, { sale: 'ads_conv_ok', lead: 'ads_ok' });
  assert.deepEqual(FACTS, ['minor', 'insurance', 'senior']);
  assert.equal(refusal(page(), 'sale', NO), '');
  assert.equal(refusal(page({ path: '/' }), 'lead', NO), '');
  assert.equal(refusal(page({ gpc: true }), 'sale', NO), 'gpc');
  assert.equal(refusal(page({ optOut: true }), 'sale', NO), 'optout');
  for (const p of NEVER_AD_PAGES) assert.equal(refusal(page({ path: p }), 'lead', NO), 'never_ad_page', p);
  assert.equal(refusal(page({ answer: { ads_ok: true, ads_conv_ok: false } }), 'sale', NO), 'ad_answer');
  assert.equal(refusal(page({ answer: { ads_ok: false, ads_conv_ok: true } }), 'lead', NO), 'ad_answer');
  assert.equal(refusal({ ...page(), hypeAdAnswer: undefined }, 'lead', NO), 'ad_answer');   // no Analytics: no
  for (const f of FACTS) {
    assert.equal(refusal(page(), 'sale', { ...NO, [f]: true }), f);
    assert.equal(refusal(page(), 'sale', { ...NO, [f]: undefined }), `${f}_unknown`);
    assert.equal(refusal(page(), 'sale', { ...NO, [f]: 'no' }), `${f}_unknown`);
  }
  assert.equal(refusal(page(), 'sale', undefined), 'minor_unknown');
  assert.equal(refusal(page(), 'checkout', NO), 'moment');
});

test('push order: {user_data}, the events, the clear; refused or no contact: the events alone', () => {
  const w = page();
  const purchase = { event: 'purchase', value: 1 }; const ads = { event: 'ads_purchase', value: 1 };
  assert.equal(sendWithUserData(w, { moment: 'sale', facts: NO, person: PERSON, events: [purchase, ads] }), true);
  assert.deepEqual(w.dataLayer.map((x) => Object.keys(x)[0] === 'user_data' ? (x.user_data ? 'user_data' : 'clear') : x.event), ['user_data', 'purchase', 'ads_purchase', 'clear']);
  assert.ok(Object.prototype.hasOwnProperty.call(w.dataLayer[3], 'user_data') && w.dataLayer[3].user_data === undefined);
  for (const [why, win, facts] of [['gpc', page({ gpc: true }), NO], ['minor', page(), { ...NO, minor: true }], ['answer', page({ answer: {} }), NO]]) {
    assert.equal(sendWithUserData(win, { moment: 'sale', facts, person: PERSON, events: [purchase] }), false, why);
    assert.deepEqual(win.dataLayer, [purchase], why);
  }
  const w2 = page();
  assert.equal(sendWithUserData(w2, { moment: 'lead', facts: NO, person: { email: '', phone: '12' }, events: [{ event: 'tour_submit' }] }), false);
  assert.deepEqual(w2.dataLayer, [{ event: 'tour_submit' }]);
  assert.equal(sendWithUserData({}, { moment: 'lead', facts: NO, person: PERSON, events: [] }), false);   // no data layer
});

test('only the helper pushes user_data: no other user_data key in src/ (comments aside)', () => {
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
  const root = new URL('../', import.meta.url).pathname;
  const hits = [];
  for (const f of files(join(root, 'src'))) {
    if (!/\.(astro|ts|mjs|js)$/.test(f)) continue;
    const code = readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|<!--)/.test(l)).join('\n');
    if (/(?<![\w$])user_data\s*:/.test(code)) hits.push(f.slice(root.length));
  }
  assert.deepEqual(hits, ['src/lib/user-data.mjs']);
});

test('the pages: the sale and the lead forms send through the helper; GA4 parameters never carry contact fields', () => {
  const plan = { dueToday: { total: 13900 }, name: 'Individual MTM', tab: 'single' };
  const id = 'a'.repeat(20);
  for (const p of [purchaseParams(id, 'dearborn-heights', {}, plan), adsPurchaseParams(id, plan)]) {
    assert.equal(/user_data|email|phone|first_name|postal|city|region/.test(JSON.stringify(p)), false);
  }
  const lead = read('src/components/LeadForm.astro');
  assert.match(lead, /const event = \{ event: form\.dataset\.event \|\| 'lead_submit', kind, location: payload\.location \};/);
  assert.match(lead, /sendWithUserData\(window, \{\n\s+moment: 'lead',\n\s+facts: \{ minor: false, insurance: !LEAD_KINDS\.includes\(kind\), senior: false \},\n\s+person: \{ email: fd\.get\('email'\), phone: fd\.get\('phone'\) \},\n\s+events: \[event\],/);
  assert.deepEqual(LEAD_KINDS, ['tour', 'rental']);
  assert.match(lead, /data-user-data=\{kind === 'insurance' \? 'skip:insurance' : 'helper'\}/);
  assert.match(read('src/pages/join.astro'), /import \{ sendWithUserData \} from '\.\.\/lib\/user-data\.mjs';/);
  assert.equal(read('src/pages/insurance.astro').includes('user-data.mjs'), false);
  // The day pass (technical reviewer's ruling): a lead, minor false only because the 18+ box is required by the form
  // and by the server.
  const dp = read('src/components/DayPass.astro');
  assert.match(dp, /sendWithUserData\(window, \{\n\s+moment: 'lead',\n\s+facts: \{ minor: false, insurance: false, senior: false \},\n\s+person: \{ email: state\.email, phone: state\.phone \},\n\s+events: \[\{ event: 'daypass_verified', location: data\.location, page: location\.pathname \}\],/);
  assert.match(dp, /<input type="checkbox" name="adult" required \/>/);
  assert.match(read('server/daypass.js'), /if \(b\.adult !== true\) errors\.adult = /);
  assert.equal(/track\('daypass_verified'/.test(dp), false);
  assert.match(read('src/components/Analytics.astro'), /window\.hypeAdAnswer = adAnswer;/);
});
