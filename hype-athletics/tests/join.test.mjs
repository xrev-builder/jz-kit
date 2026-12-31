// Tests for the online sign-up server code. Mocks only: fetch is replaced, so nothing reaches ABC.
// Run: npm test   (Node 18+)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  cents, normalizePlan, planFields, validateMember, normalizeTransactionId, safePayPageUrl,
  buildAgreementBody, agreementOutcome, buildProspectBody, SAMPLE, hasRecurring,
  promoState, promoOver, detroitDate, NEW_YEAR_2027, validateSecondaries, sellablePlan, planSummary, ageOn,
  sourceChannel, campaignFor, readHeard, clubAllows, allowedEntry, isInsurancePlan, ALLOWED_PLANS,
  onlineSalesperson, withServerFields, agreementSwitches, noCardPlan, feeOff, freqOff, kindOff,
  kindSwitchedOff, priceOff, priceOffLog, expectedCents, EXPECTED, PRICE_FLOOR_CENTS, CLUBS,
  OPEN_PLANS, isOpenPlan, setOpenForTests, abcGet, abcGetOnce, abcPost, CapReached, setAbcMeter, PRE_CHARGE_CODES,
  PAY_TYPE_CARD, PAY_TYPE_BANK,
} from '../server/abc.js';
import { abcField, payOf, termEndKnown, saleValue, termsVersion, adsPurchaseParams } from '../server/join-flow.mjs';
import { handleJoin, agreementBlockers, reconcileStale, meterAbc, replyRecord, maskReplyText } from '../server/join.js';
import { cleanTracking, adsEmail, adsPhone, startAttempt, purgeOldCounters, visitorKey, metaEmail, metaPhone, sendMetaPurchase, fbcFromClick, adsUploadOk, claimMetaSend, saveMetaResult, bareUrl, PLAN_CACHE_VERSION, planCacheKey, META_USER_FIELDS } from '../server/joinstore.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
// Every plan open for the tests written before OPEN_PLANS (see ALL_OPEN below); set here too, at load, so the tests
// above the hooks get it whatever order the runner starts them in.
setOpenForTests(() => true);
// The key-terms version this release's page sends with the tick (server/join-flow.mjs termsVersion).
const TV = await termsVersion();

// The built-in sample plans carry no yearly fee, and a monthly or 12-month plan with none is off outside the preview
// (fee_missing, CTO 2026-12-17). The tests give the sample MTM and 12-month plans the yearly fee ABC shows on HYPE's
// Individual MTM in the 2026-12-17 19:39 read ("Annual Fee - June 1st", $40, 06/01/2027). The built-in SAMPLE itself
// is unchanged (it is part of the plan shape hash). The fee date must stay within 12 months of the real day
// (fee_date_range), so this date needs moving forward before June 2027.
const YEARLY = { feeDueDate: '06/01/2027', feeName: 'Annual Fee - June 1st', feeAmount: '$40.00', feeApply: true, feeRecurring: true };
const withYearly = (raw) => ({ ...raw, clubFees: [YEARLY] });

const MTM = normalizePlan(withYearly(SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01));
const TERM12 = normalizePlan(withYearly(SAMPLE.detail['52148a47fd584eebb15e7406b05cacd5']));
const PIF = normalizePlan(SAMPLE.detail.ea7670c254c646068e9b641c197f3cc0);
const TX = '3ea2dc8e-9537-4c1b-a1b2-0123456789ab';
const TX32 = '3ea2dc8e95374c1ba1b20123456789ab';
const ON = { ...NEW_YEAR_2027, enabled: true, start: '2027-01-01' };   // the offer switched on, with a first day (the real one has none)
const BOTH = { ...ON, clubs: ['9554', '9553'] };  // with Wayne too (the real offer is Dearborn Heights only, 2026-12-19)
// A New Year-shaped plan as ABC shows HYPE's (2026-12-19 15:20 read): $27 Enrollment Fee + the first month at sign-up,
// 11 more months, then ABC renews it month to month.
const NY = (id, name, monthly, extra = {}) => normalizePlan({
  ...withYearly(SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01), planId: id, planName: name, agreementTerm: 'Installment', termInMonths: 12,
  downPaymentTotalAmount: (27 + Number(monthly)).toFixed(2),
  downPayments: [{ name: 'Enrollment Fee', total: '27.00', tax: '0.00' }, { name: 'First Month Dues', total: monthly, tax: '0.00' }],
  schedules: [{ profitCenter: 'Dues', scheduleAmount: monthly, numberOfPayments: '11', recurring: false, addon: false }],
  renewalInformation: { term: 'Auto Renew to Open', paymentAmount: '40.00', renewalFrequency: 'Monthly' }, ...extra });
const MEMBER = { firstName: 'Test', lastName: 'Person', email: 't@example.com', cellPhone: '3135550100' };

// ---------------------------------------------------------------- pure helpers

test('cents parses ABC money strings and never guesses', () => {
  assert.equal(cents('40.00'), 4000);
  assert.equal(cents('$1,234.50'), 123450);
  assert.equal(cents(''), null);
  assert.equal(cents('abc'), null);
});

test('normalizePlan keeps prices, splits add-ons, holds Cc fee, drops the hash', () => {
  assert.equal(MTM.dueToday.total, 13900);
  assert.deepEqual(MTM.dueToday.lines.map((l) => l.total), [9900, 4000]);
  assert.equal(MTM.addons.length, 2);
  assert.equal(MTM.addons.find((a) => a.name === 'Cc fee').held, true);
  // Locker held 2026-12-17 (Jamal: "Get rid of the locker add on for now. No lockers available. Might add later").
  assert.equal(MTM.addons.find((a) => a.name === 'Locker').held, true);
  assert.equal(MTM.addons.filter((a) => !a.held).length, 0, 'no add-on left to show, so the Add-ons group hides');
  assert.equal('planValidation' in MTM, false);
  assert.equal(JSON.stringify(MTM).includes('planValidation'), false);
  assert.equal(PIF.dueToday.total, 48900);
  assert.equal(hasRecurring(PIF), false);
  assert.equal(hasRecurring(TERM12), true);
});

test('planFields asks only for required fields and flags unknown ones', () => {
  const f = planFields([
    { fieldOptionCode: 'EMAIL', state: 'required' }, { fieldOptionCode: 'BIRTHDAY', state: 'required' },
    { fieldOptionCode: 'GENDER', state: 'shown' }, { fieldOptionCode: 'DRIVERS_LICENSE', state: 'required' },
  ]);
  assert.ok(f.required.includes('birthday'));
  assert.ok(!f.required.includes('gender'));
  assert.deepEqual(f.unknownRequired, ['DRIVERS_LICENSE']);
});

test('validateMember enforces ABC limits and formats the birthday', () => {
  const ok = validateMember({ ...MEMBER, birthday: '1990-04-02' }, ['firstName', 'lastName', 'email', 'cellPhone', 'birthday']);
  assert.equal(ok.ok, true);
  assert.equal(ok.member.birthday, '04/02/1990');
  const bad = validateMember({ firstName: '1x', lastName: 'Averyveryverylonglastname', email: 'no', cellPhone: '123' }, ['email', 'cellPhone']);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['cellPhone', 'email', 'firstName', 'lastName']);
  const future = validateMember({ ...MEMBER, birthday: '2999-01-01' }, ['birthday']);
  assert.equal(future.errors.birthday, 'birthday');
});

test('card for today, bank account for monthly dues: two Pay Page transactions', () => {
  const TX2 = '11111111-2222-3333-4444-555555555555';
  const pay = (draft) => ({ transactionId: TX, paymentType: 'Credit Card', draft });
  const b = buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: pay({ transactionId: TX2, paymentType: 'Bank Account' }) });
  // Ids go to ABC without dashes (prep/54 item 13).
  assert.equal(b.payPageBillingInfo.payPageDueTodayCreditCard.todayCreditCardTransactionId, TX32);
  assert.equal(b.payPageBillingInfo.payPageDraftBankAccount.draftAccountTransactionId, normalizeTransactionId(TX2));
  assert.equal(b.payPageBillingInfo.payPageDraftCreditCard, undefined);
  assert.throws(() => buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: pay({ transactionId: TX, paymentType: 'Bank Account' }) }), /draft_transaction/);
  assert.throws(() => buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: pay({ transactionId: TX2, paymentType: 'Credit Card' }) }), /draft_payment_type/);
});

test('emergency contact goes to ABC when given, and is checked', () => {
  const v = validateMember({ ...MEMBER, ecFirstName: 'Sam', ecLastName: 'Lee', ecPhone: '(313) 555-0100' }, ['email', 'cellPhone']);
  assert.equal(v.ok, true);
  assert.deepEqual(v.member.emergencyContact, { ecFirstName: 'Sam', ecLastName: 'Lee', ecPhone: '3135550100' });
  const b = buildAgreementBody({ plan: MTM, hash: 1, member: v.member, payment: { transactionId: TX, paymentType: 'Credit Card' } });
  assert.equal(b.agreementContactInfo.emergencyContact.ecPhone, '3135550100');
  const bad = validateMember({ ...MEMBER, ecFirstName: 'Sam', ecPhone: '123' }, ['email', 'cellPhone']);
  assert.ok(bad.errors.ecLastName && bad.errors.ecPhone);
});

test('each gym sells only the plan ids on its own list', () => {
  const shared = { planId: '52148a47fd584eebb15e7406b05cacd5', name: 'individual - 12 Month Term', term: 'Installment' };   // DH online single
  // dues: Wayne's typed Couple price ($45), which the price guard requires (CTO, 2026-12-17).
  // termMonths: ABC's length, 12 in the 2026-12-17 read of this plan (a term plan without one is taken off, kindOff).
  const wOnly = { planId: 'af7ef0b9a58e4b748e3ca99a5c948207', name: 'Wayne Only Couple - 12 Months Term', term: 'Installment', termMonths: 12, frequency: 'Monthly', dues: [{ amount: 4500 }],
    fees: [{ name: 'Annual maintenance fee', rule: 'jan1', month: 1, day: 1, amount: 4000 }] };   // the yearly fee (fee_missing)
  const wFamMtm = { planId: '20fbbad02ae748d7ad732e73c8f9e058', name: 'Family MTM' };   // $1,090 setup error
  const promo = { planId: '051ac7060ba9489b86813d991822f8b6', name: 'New Years Couple 20.26' };
  const dhSenior = { planId: '4b6afc41172043bba62f3908097a35ca', name: 'Senior - 12 Months Term' };
  assert.equal(clubAllows('9553', shared), false);
  assert.equal(clubAllows('9553', wFamMtm), false);
  assert.equal(clubAllows('9553', promo), false);
  assert.equal(clubAllows('9553', wOnly), true);
  assert.equal(clubAllows('9554', wOnly), false);
  assert.equal(clubAllows('9554', shared), true);
  assert.equal(clubAllows('9554', { planId: 'a'.repeat(32), name: 'Couple MTM' }), false);   // the name alone never counts
  assert.equal(allowedEntry('9554', dhSenior.planId).minAge, 59);
  assert.equal(sellablePlan([shared, wOnly], shared.planId, '9553', '2026-12-16'), null);
  assert.equal(sellablePlan([shared, wOnly], wOnly.planId, '9553', '2026-12-16'), wOnly);
});

test('"How did you hear about us?": only exact matches map to an ABC campaign; Other text is cleaned and capped', () => {
  assert.equal(readHeard({ key: 'flyer' }).campaignId, '730E227DC96F7F9EE05302E014ACD689');
  assert.equal(readHeard({ key: 'friend' }).campaignId, '730E227DC9707F9EE05302E014ACD689');
  assert.equal(readHeard({ key: 'instagram' }).campaignId, '');
  assert.equal(readHeard({ key: 'instagram' }).label, 'Instagram');
  // Report names exactly as prep/60 writes them
  assert.equal(readHeard({ key: 'ai' }).label, 'AI assistant');
  assert.equal(readHeard({ key: 'walkin' }).label, 'Walk-in');
  assert.equal(readHeard({ key: 'school' }).label, 'School, team or event');
  assert.equal(readHeard({ key: 'nope' }), null);
  assert.equal(readHeard(null), null);
  const o = readHeard({ key: 'other', other: '<b>My   coach</b>' + 'x'.repeat(100) });
  assert.equal(o.label, 'Other');
  assert.ok(o.other.startsWith('bMy coach/b'));
  assert.ok(o.other.length <= 60);
  assert.ok(o.text.startsWith('Other (they wrote: bMy coach/b'));
});

test('where they came from: channel and ABC campaign id, no question asked', () => {
  assert.equal(sourceChannel({ gclid: 'x' }), 'google_ads');
  assert.equal(sourceChannel({ fbclid: 'x', utm_medium: 'paid' }), 'meta_ads');
  assert.equal(sourceChannel({ fbclid: 'x' }), 'social');
  assert.equal(sourceChannel({ referrer: 'https://www.google.com/' }), 'google_search');
  assert.equal(sourceChannel({ utm_medium: 'email', utm_source: 'mailchimp' }), 'email');
  assert.equal(sourceChannel({}), 'direct');
  assert.equal(sourceChannel({ utm_source: 'flyer', utm_medium: 'print' }), 'flyer');
  assert.equal(sourceChannel({ utm_source: 'event', utm_medium: 'offline' }), 'school');
  assert.equal(sourceChannel({ utm_source: 'hype_sms', utm_medium: 'sms' }), 'text');
  assert.equal(sourceChannel({ utm_source: 'hype_email', utm_medium: 'email' }), 'email');
  assert.equal(sourceChannel({ referrer: 'https://chatgpt.com/' }), 'ai');
  assert.equal(sourceChannel({ utm_source: 'instagram', utm_medium: 'paid_social' }), 'meta_ads');
  assert.equal(sourceChannel({ utm_source: 'instagram', utm_medium: 'social' }), 'social');
  const env = { JOIN_CAMPAIGN_MAP: '{"google_ads":"G1"}', ABC_CAMPAIGN_ID: 'WEB' };
  assert.deepEqual(campaignFor({ gclid: 'x' }, env), { channel: 'google_ads', campaignId: 'G1' });
  assert.deepEqual(campaignFor({}, env), { channel: 'direct', campaignId: 'WEB' });
  assert.equal(campaignFor({ gclid: 'x' }, { JOIN_CAMPAIGN_MAP: 'not json' }).campaignId, '');
});

test('transaction ids lose their dashes and must be 32 hex characters', () => {
  assert.equal(normalizeTransactionId(TX), TX32);
  assert.equal(normalizeTransactionId('4111111111111111'), null);
  assert.equal(normalizeTransactionId(''), null);
});

test('safePayPageUrl keeps only ABC host, https and ppsId (never app_id or app_key)', () => {
  const pps = 'a'.repeat(32);
  const u = safePayPageUrl(`http://apipayservice.abcfinancial.net/ABC-API-CollectBillingPayPage.jsp?ppsId=${pps}&app_key=SECRET&app_id=ID`, 'card');
  assert.equal(u, `https://apipayservice.abcfinancial.net/ABC-API-CollectBillingPayPage.jsp?ppsId=${pps}&accountTypes=card`);
  assert.equal(safePayPageUrl('https://evil.example/ABC.jsp?ppsId=' + pps), null);
  assert.equal(safePayPageUrl('http://myserver.abcfinancial.com/myPage.jsp?app_key=1&app_id=2'), null);
});


// ---------------------------------------------------------------- agreement body

test('card sign-up with money due today and recurring dues', () => {
  const b = buildAgreementBody({ plan: MTM, hash: -102505, member: MEMBER, addons: ['Locker', 'Cc fee', 'Nope'], payment: { transactionId: TX, paymentType: 'Credit Card' } });
  assert.equal(b.planValidationHash, '-102505');
  assert.equal(b.sendAgreementEmail, 'false');   // ABC's own agreement email is off; the site emails the terms (2026-12-19)
  assert.equal(b.activePresale, 'false');
  assert.equal(b.schedules, undefined);                            // held (Locker, Cc fee) and unknown add-ons never go
  assert.deepEqual(b.payPageBillingInfo, {
    payPageDueTodayCreditCard: { todayCreditCardTransactionId: TX32 },
    payPageDraftCreditCard: { draftCreditCardTransactionId: TX32 },
  });
  assert.equal(b.agreementContactInfo.agreementAddressInfo.country, 'US');
  assert.equal('todayBillingInfo' in b || 'draftBillingInfo' in b, false);   // never typed card or bank fields
  assert.equal(Object.keys(b).at(-1), 'payPageBillingInfo');
});

test('paid in full bills only today; bank account cannot pay an amount due today', () => {
  const pif = buildAgreementBody({ plan: PIF, hash: 1, member: MEMBER, payment: { transactionId: TX, paymentType: 'Credit Card' } });
  assert.deepEqual(Object.keys(pif.payPageBillingInfo), ['payPageDueTodayCreditCard']);
  assert.throws(() => buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: { transactionId: TX, paymentType: 'Bank Account' } }), /due_today_needs_card/);
  assert.throws(() => buildAgreementBody({ plan: MTM, hash: '', member: MEMBER, payment: { transactionId: TX, paymentType: 'Credit Card' } }), /hash/);
  assert.throws(() => buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: { transactionId: 'x', paymentType: 'Credit Card' } }), /transaction/);
});

test('agreementOutcome maps ABC codes', () => {
  assert.equal(agreementOutcome({ ok: true, http: 200, body: { status: { message: 'success', messageCode: 'API-MEM-MEM-0000' }, result: { agreementNumber: '12345' } } }).state, 'created');
  assert.equal(agreementOutcome({ ok: false, http: 400, body: { status: { messageCode: 'API-MEM-MEM-0018' } } }).state, 'queued');
  assert.equal(agreementOutcome({ ok: false, http: 400, body: { status: { messageCode: 'API-MEM-DT-0020' } } }).state, 'plan_changed');
  assert.equal(agreementOutcome({ ok: false, http: 0, timedOut: true, body: null }).state, 'check');
  assert.equal(agreementOutcome({ ok: true, http: 200, body: null }).state, 'check');
  assert.equal(agreementOutcome({ ok: true, http: 200, body: { status: { messageCode: 'API-XYZ' } } }).state, 'check');
  assert.equal(agreementOutcome({ ok: false, http: 503, body: {} }).state, 'check');
});

test('agreementOutcome: ABC\'s documented "Invalid request" refusals release the lock; unknown outcomes stay check', () => {
  const o = (code, http = 400, result) => agreementOutcome({ ok: http < 300, http, body: { status: { messageCode: code }, ...(result ? { result } : {}) } });
  // A field ABC refused as sent (validation codes, CREATE-AGR p13-19): back to that field.
  assert.deepEqual(o('API-MEM-VAL-0029'), { state: 'error', code: 'API-MEM-VAL-0029', fix: 'details', field: 'firstName' });
  assert.equal(o('API-MEM-VAL-0002').field, 'addressLine1');
  assert.equal(o('API-MEM-MEM-0005').field, 'birthday');
  // Card or bank details refused: a new card step.
  assert.equal(o('API-MEM-MEM-0011').fix, 'payment');
  assert.equal(o('API-MEM-VAL-0103').fix, 'payment');
  // Refused, but nothing the person can fix (our request's shape): released, front desk.
  assert.deepEqual(o('API-MEM-MEM-0024'), { state: 'error', code: 'API-MEM-MEM-0024' });
  assert.equal(o('API-MEM-VAL-0082').state, 'error');
  // Never released: ABC's billing system messages (may be a decline), its own error, unknown codes, 5xx, time-outs.
  for (const c of ['API-MEM-DT-001', 'API-MEM-DT-0019', 'API-MEM-MEM-0001', 'API-MEM-MEM-0008', 'API-MEM-VAL-12', 'API-XYZ']) assert.equal(o(c).state, 'check', c);
  // Only validation codes printed in ABC's guide release the lock (CTO); an unseen one stays check.
  for (const c of ['API-MEM-VAL-0001', 'API-MEM-VAL-0120', 'API-MEM-VAL-0128', 'API-MEM-VAL-9999']) assert.equal(o(c).state, 'check', c);
  assert.equal(o('API-MEM-VAL-0129').state, 'error');   // zipCode, printed on p16
  assert.equal(o('API-MEM-VAL-0029', 503).state, 'error');   // the code decides: ABC refused that request as sent
  assert.equal(agreementOutcome({ ok: false, http: 0, timedOut: true, body: null }).state, 'check');
  // "Created" only with ABC's proof (audit low item 3); queued keeps ABC's ids (low item 7).
  assert.equal(o('API-MEM-MEM-0000', 200).state, 'check');
  assert.equal(agreementOutcome({ ok: true, http: 200, body: { status: { message: 'success' }, result: {} } }).state, 'check');
  assert.equal(o('API-MEM-MEM-0000', 200, { memberId: 'e'.repeat(32) }).state, 'created');
  const q = o('API-MEM-MEM-0018', 200, { memberId: 'e'.repeat(32), agreementNumber: '777' });
  assert.deepEqual([q.state, q.memberId, q.agreementNumber], ['queued', 'e'.repeat(32), '777']);
});

test('ABC formats: names, street and city match what ABC accepts; harmless marks fixed, not refused', () => {
  const ok = (f, v) => abcField(f, v);
  assert.deepEqual(ok('firstName', 'José'), { value: 'Jose', ok: true });
  assert.deepEqual(ok('lastName', 'O’Brien'), { value: "O'Brien", ok: true });
  assert.equal(ok('lastName', 'Smith-Jones').ok, true);
  assert.deepEqual(ok('lastName', 'El-Sayed Jr.'), { value: 'El-Sayed Jr', ok: true });   // periods dropped, not refused
  for (const n of ['Al-Hassan', "O'Neil", 'O’Neil', 'Abu Bakr']) assert.equal(ok('lastName', n).ok, true, n);
  assert.equal(ok('firstName', '3rd').ok, false);            // must begin with a letter
  assert.equal(ok('firstName', 'Ann!').ok, false);
  assert.equal(ok('lastName', 'Lee <b>').ok, false);
  assert.deepEqual(ok('addressLine1', '123 Main St.'), { value: '123 Main St', ok: true });
  assert.equal(ok('addressLine1', 'Apt #4 / 12 Oak').ok, true);
  assert.equal(ok('addressLine1', '12 Oak; DROP').ok, false);
  assert.equal(ok('addressLine1', "12 O'Hare Rd").ok, false);
  assert.deepEqual(ok('city', 'St. Clair Shores'), { value: 'St Clair Shores', ok: true });
  assert.equal(ok('city', 'Winston-Salem').ok, true);
  assert.equal(ok('city', 'Dearborn/Heights').ok, false);
  assert.deepEqual(ok('email', ' a@b.co '), { value: 'a@b.co', ok: true });   // no ABC format here: trimmed only
});

test('validateMember: refuses what ABC would refuse, before the card step; sends the cleaned value', () => {
  const base = { ...MEMBER, birthday: '1990-04-02', addressLine1: '23302 W. Warren Ave.', city: 'Dearborn Heights', state: 'MI', zipCode: '48127' };
  const req2 = ['firstName', 'lastName', 'email', 'cellPhone', 'address'];
  const good = validateMember(base, req2);
  assert.equal(good.ok, true);
  assert.equal(good.member.address.addressLine1, '23302 W Warren Ave');
  const bad = validateMember({ ...base, firstName: 'Ann!', addressLine1: '12 Oak; Rd', city: 'Detroit, MI' }, req2);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.firstName && bad.errors.addressLine1);
  assert.equal(bad.errors.city, undefined);   // "Detroit, MI" -> "Detroit MI": letters and spaces, accepted
});

test('buildAgreementBody: the two test-join switches change only what they name', () => {
  const pay = { transactionId: TX, paymentType: 'Credit Card' };
  const plainBody = buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: pay });
  const s = JSON.stringify(plainBody.payPageBillingInfo);
  assert.ok(s.includes(TX32) && !/[0-9a-f]{8}-[0-9a-f]{4}/.test(s));
  const dashedBody = buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: pay, ...agreementSwitches({ ABC_TX_DASHES: 'true' }) });
  const d = JSON.stringify(dashedBody.payPageBillingInfo);
  assert.ok(d.includes(`${TX32.slice(0, 8)}-${TX32.slice(8, 12)}-${TX32.slice(12, 16)}-${TX32.slice(16, 20)}-${TX32.slice(20)}`));
  assert.equal(plainBody.schedules, undefined);   // default: add-ons only, none chosen
  const withDues = buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: pay, ...agreementSwitches({ ABC_SEND_DUES_SCHEDULES: 'true' }) });
  assert.deepEqual(withDues.schedules, MTM.dues.map((x) => x.name));
  assert.deepEqual(agreementSwitches({}), { txDashes: false, sendDues: false });
});

test('New Year plans are never sold by card, on any site, inside the dates or not (pass mode: tests/new-year.test.mjs)', () => {
  const ny = NY('a'.repeat(32), 'New Year Individual', '27.00');
  const P = { ...ON, planIds: { '9554': { individual: ny.planId }, '9553': {} } };
  const plans = [MTM, ny];
  assert.equal(promoState(plans, '9554', '2027-01-05', P).offers[0].planId, ny.planId);   // matched, still not sold
  for (const opts of [{}, { preview: true }]) assert.equal(sellablePlan(plans, ny.planId, '9554', '2027-01-05', P, opts), null, JSON.stringify(opts));
  assert.equal(sellablePlan(plans, ny.planId, '9554', '2027-01-11', P), null);
  assert.equal(sellablePlan(plans, ny.planId, '9554', '2026-12-31', P), null);
  assert.equal(sellablePlan(plans, MTM.planId, '9554', '2026-12-31', P).planId, MTM.planId);
  assert.equal(sellablePlan(plans, 'b'.repeat(32), '9554', '2027-01-05', P), null);   // not loaded at all
  // A regular plan that is loaded but not on the gym's list is never sold; New Year plans pass only their own gate.
  const offList = { ...MTM, planId: 'c'.repeat(32), name: 'Couple MTM' };
  assert.equal(sellablePlan([...plans, offList], offList.planId, '9554', '2027-01-05', P), null);
  // Real site switched off (Jamal, 2026-12-19: "leave the site as is right now"): never sold, even inside the dates.
  const real = { ...NEW_YEAR_2027, enabled: false, start: '2027-01-01', planIds: P.planIds };
  assert.equal(sellablePlan(plans, ny.planId, '9554', '2027-01-05', real), null);
  assert.equal(promoState(plans, '9554', '2027-01-05', real).active, false);
  // The test site (previewSite), card mode: still never sold.
  assert.equal(sellablePlan(plans, ny.planId, '9554', '2027-01-05', real, { preview: true }), null);
  assert.equal(sellablePlan(plans, ny.planId, '9554', '2027-01-11', real, { preview: true }), null);
  assert.equal(promoState(plans, '9554', '2026-12-31', real, { preview: true }).active, false);
});

test('planSummary changes when anything on the review screen changes', () => {
  const base = planSummary(MTM);
  assert.notEqual(planSummary({ ...MTM, dues: MTM.dues.map((d) => ({ ...d, amount: d.amount + 100 })) }), base);
  assert.notEqual(planSummary({ ...MTM, fees: [{ name: 'Annual', amount: 4900, due: '', recurring: false }] }), base);
  assert.notEqual(planSummary({ ...MTM, firstDueDate: '02/01/2027' }), base);
  assert.equal(planSummary({ ...MTM }), base);
});

test('prospect body is a fixed field list with sendEmail false', () => {
  const p = buildProspectBody({ member: MEMBER, today: new Date('2027-01-02T12:00:00Z') });
  assert.deepEqual(p, { prospects: [{ prospect: { personal: { firstName: 'Test', lastName: 'Person', sendEmail: 'false', email: 't@example.com', mobilePhone: '3135550100' }, agreement: { beginDate: '2027-01-02' } } }] });
});

// ---------------------------------------------------------------- New Year offer and extra people

test('an offer\'s dates use Detroit time and include its first and last day', () => {
  assert.equal(detroitDate(new Date('2027-01-21T04:30:00Z')), '2027-01-20');   // 11:30 PM the day before in Detroit
  assert.equal(detroitDate(new Date('2027-01-21T05:30:00Z')), '2027-01-21');
  const DATED = { ...ON, end: '2027-01-20' };
  assert.equal(promoState([], '9554', '2026-12-31', ON).active, false);
  assert.equal(promoState([], '9554', '2027-01-01', ON).active, true);
  assert.equal(promoState([], '9554', '2027-01-20', DATED).active, true);
  assert.equal(promoState([], '9554', '2027-01-21', DATED).active, false);
  assert.equal(promoState([], '9554', '2027-01-21', ON).active, true);   // no last day
});

test('offer cards never fall back to a regular plan, and need exact flyer amounts', () => {
  const s = promoState([MTM, TERM12, PIF], '9554', '2027-01-05', ON);
  assert.deepEqual(s.offers.map((o) => o.planId), [null, null, null]);
  const ny = NY('f'.repeat(32), 'Individual', '27.00');
  const promo = { ...ON, planIds: { '9554': { individual: ny.planId, couple: MTM.planId }, '9553': {} } };
  const s2 = promoState([ny, MTM], '9554', '2027-01-05', promo);
  assert.equal(s2.offers[0].planId, ny.planId);      // amounts equal the flyer
  assert.equal(s2.offers[1].planId, null);           // mapped to the $40 plan: refused
});

test('offer cards switch over by name when ABC shows only some of the New Year plans', () => {
  const mk = (id, name, monthly) => NY(id.repeat(32), name, monthly, { additionalMembersAllowed: name.includes('Family') ? '4' : name.includes('Couple') ? '1' : '0' });
  // The real planIds are set for Dearborn Heights; this test is about the name fallback, so it runs with none.
  const byName = { ...BOTH, planIds: { '9554': {}, '9553': {} } };
  const couple = mk('c', 'New Year Couple 2027', '60.00');
  const wrongFamily = mk('e', 'New Year Family 2027', '109.00');   // amounts differ from the flyer
  const s = promoState([MTM, couple, wrongFamily], '9554', '2027-01-02', byName);
  assert.deepEqual(s.offers.map((o) => o.planId), [null, couple.planId, null]);
  // Wayne has its own prices: the Dearborn Heights $60 Couple plan never matches Wayne's $35 card.
  const w = promoState([couple], '9553', '2027-01-02', byName);
  assert.deepEqual(w.offers.map((o) => o.monthly), [1500, 3500, 6900]);
  assert.equal(w.offers[1].planId, null);
  const wCouple = mk('d', 'New Year Couple Wayne', '35.00');
  assert.equal(promoState([wCouple], '9553', '2027-01-02', byName).offers[1].planId, wCouple.planId);
  // "Requires a 12-month installment plan": a month-to-month plan at the right price still doesn't match.
  const mtmCouple = NY('b'.repeat(32), 'New Year Couple', '60.00', { termInMonths: 1 });
  assert.equal(promoState([mtmCouple], '9554', '2027-01-02', byName).offers[1].planId, null);
  assert.equal(s.finePrint.length, 6);   // the legal reviewer added the renewal line (2026-12-19)
  // The real offer: Dearborn Heights only; Wayne shows nothing, even switched on and inside the dates.
  assert.deepEqual(NEW_YEAR_2027.clubs, ['9554']);
  assert.deepEqual(promoState([wCouple], '9553', '2027-01-02', ON), { active: false });
});

test('extra people go in secondaryMembers, never more than the plan allows', () => {
  const fam = normalizePlan({ ...withYearly(SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01), additionalMembersAllowed: '2' });
  assert.equal(fam.additionalMembers, 2);
  const ok = validateSecondaries([{ firstName: 'Ann', lastName: 'Person' }, { firstName: '', lastName: '' }], fam);
  assert.equal(ok.ok, true);
  const b = buildAgreementBody({ plan: fam, hash: 1, member: MEMBER, secondaries: ok.members, payment: { transactionId: TX, paymentType: 'Credit Card' } });
  assert.deepEqual(b.secondaryMembers, { secondaryMemberInfo: [{ secondaryFirstName: 'Ann', secondaryLastName: 'Person' }] });
  assert.equal(Object.keys(b).at(-1), 'payPageBillingInfo');
  const three = [1, 2, 3].map(() => ({ firstName: 'A', lastName: 'B' }));
  assert.equal(validateSecondaries(three, fam).ok, false);
  assert.equal(validateSecondaries([{ firstName: 'A', lastName: 'B' }], MTM).ok, false);   // individual plan: none allowed
});

// ---------------------------------------------------------------- handler, with fetch mocked

let calls; let realFetch;
// OPEN_PLANS (technical reviewer, 2026-12-19): outside the preview only the listed plans sell. The tests written before
// that rule exercise the other guards and the sale with the sample plans, so they run with every plan open (the
// code-level test seam in server/abc.js). The not_open tests at the end of this file put the real list back and
// restore this afterwards.
const ALL_OPEN = () => true;
beforeEach(() => { calls = []; realFetch = globalThis.fetch; setOpenForTests(ALL_OPEN); });
// Unconditional (CTO): the seam is put back first, before anything else here can throw, after every test, failed or not.
afterEach(() => { setOpenForTests(ALL_OPEN); globalThis.fetch = realFetch; });
const req = (path, body) => new Request(`https://hype.test${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
const LIVE = { JOIN_ENABLED: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 'test-salt' };

// A small stand-in for Cloudflare D1: handles exactly the statements server/joinstore.js runs.
class FakeD1 {
  constructor() { this.attempts = new Map(); this.counters = new Map(); this.planCache = new Map(); this.log = []; }
  prepare(sql) {
    const db = this;
    return { bind: (...a) => ({
      async first() {
        if (/^\s*SELECT 1 FROM join_attempts/.test(sql)) {
          const [eh, club, plan, since] = a;
          return [...db.attempts.values()].some((r) => r.email_hash === eh && r.club === club && r.plan_id === plan && r.created_at > since
            && ['pending', 'created', 'queued', 'check'].includes(r.state)) ? { 1: 1 } : null;
        }
        // The conditional bump (joinstore bumpBelow, the ABC meter's read count) as SQLite does it: a new key is
        // inserted as 1; an existing key at or over the limit (a[1]) is left alone and RETURNING gives no row.
        // Logged as 'meter:<key>' (counted) or 'meter-refused:<key>'; the unconditional bump as 'bump:<key>'.
        if (/INSERT INTO join_counters/.test(sql) && /WHERE n < \?2 RETURNING n/.test(sql)) {
          if (db.counters.has(a[0]) && !(db.counters.get(a[0]) < a[1])) { db.log.push(`meter-refused:${a[0]}`); return null; }
          db.log.push(`meter:${a[0]}`); const n = (db.counters.get(a[0]) || 0) + 1; db.counters.set(a[0], n); return { n };
        }
        if (/INSERT INTO join_counters/.test(sql)) { db.log.push(`bump:${a[0]}`); const n = (db.counters.get(a[0]) || 0) + 1; db.counters.set(a[0], n); return { n }; }
        if (/FROM join_plan_cache/.test(sql)) return db.planCache.get(a[0]) || null;
        if (/^SELECT n FROM join_counters/.test(sql)) { db.log.push(`read:${a[0]}`); return db.counters.has(a[0]) ? { n: db.counters.get(a[0]) } : null; }   // readCounter
        if (/^SELECT SUM\(n\) AS n FROM join_counters WHERE k >= \?1 AND k <= \?2$/.test(sql)) {   // a visitor's last 24 hours
          let n = 0; for (const [k, v] of db.counters) if (k >= a[0] && k <= a[1]) n += v; return { n };
        }
        if (/^SELECT pass_code, club, plan_name, due_today, first_name, last_name, email, people FROM join_attempts WHERE tx = \?1 AND state = 'desk_pass'$/.test(sql)) {   // readDeskPass
          db.log.push('desk-read');
          const r = db.attempts.get(a[0]);
          return r && r.state === 'desk_pass' ? { pass_code: r.pass_code, club: r.club, plan_name: r.plan_name, due_today: r.due_today, first_name: r.first_name, last_name: r.last_name, email: r.email } : null;
        }
        if (/SELECT COUNT\(\*\) AS n FROM join_attempts/.test(sql)) {   // recentSimilar
          const [tx, since, phone, fn, ln] = a;
          const n = [...db.attempts.values()].filter((r) => r.tx !== tx && r.created_at > since
            && ((phone !== '' && r.phone === phone) || (fn !== '' && String(r.first_name).toLowerCase() === fn && String(r.last_name).toLowerCase() === ln))).length;
          return { n };
        }
        throw new Error('unexpected sql ' + sql);
      },
      async all() {
        if (/FROM join_attempts\s+WHERE state IN/.test(sql)) {   // staleAttempts
          const [cut, limit] = a;
          const results = [...db.attempts.values()].filter((r) => ['pending', 'check', 'queued'].includes(r.state) && r.created_at < cut && !r.recon_at)
            .sort((x, y) => (x.created_at < y.created_at ? -1 : 1)).slice(0, limit);
          return { results };
        }
        if (/FROM join_attempts\s+WHERE state = 'created' AND COALESCE\(confirm_sent, 0\) = 0/.test(sql)) {   // unsentConfirms
          const [max, cut, floor, limit] = a;
          const results = [...db.attempts.values()].filter((r) => r.state === 'created' && !(Number(r.confirm_sent) === 1) && !r.recon_at
            && r.confirm_text && (Number(r.confirm_tries) || 0) < max && r.created_at < cut && r.created_at > floor)
            .sort((x, y) => (x.created_at < y.created_at ? -1 : 1)).slice(0, limit);
          return { results };
        }
        throw new Error('unexpected sql ' + sql);
      },
      async run() {
        if (/^INSERT INTO join_attempts \([^)]*\) VALUES \([^)]*\) ON CONFLICT\(tx\) DO NOTHING$/.test(sql)) {   // startDeskPass
          if (db.failDesk) throw new Error('D1_ERROR: no such column: pass_code');
          const cols = /INSERT INTO join_attempts \(([^)]*)\)/.exec(sql)[1].split(',').map((c) => c.trim());
          const row = Object.fromEntries(cols.map((c, i) => [c, a[i]]));
          if (db.attempts.has(row.tx)) return { meta: { changes: 0 } };
          db.log.push('desk-insert'); db.attempts.set(row.tx, row); return { meta: { changes: 1 } };
        }
        if (/INSERT INTO join_attempts/.test(sql)) {
          // INSERT ... SELECT ?1..?n WHERE NOT EXISTS (live sign-up for ?n+1 email hash, ?n+2 club, ?n+3 plan since ?n+4)
          const cols = /INSERT INTO join_attempts \(([^)]*)\)/.exec(sql)[1].split(',').map((c) => c.trim());
          const row = Object.fromEntries(cols.map((c, i) => [c, a[i]]));
          const [eh, club, plan, since] = a.slice(cols.length);
          if (db.attempts.has(row.tx)) throw new Error('D1_ERROR: UNIQUE constraint failed: join_attempts.tx');
          if (row.draft_tx && [...db.attempts.values()].some((r) => r.draft_tx === row.draft_tx)) throw new Error('D1_ERROR: UNIQUE constraint failed: join_attempts.draft_tx');
          const recent = [...db.attempts.values()].some((r) => r.email_hash === eh && r.club === club && r.plan_id === plan && r.created_at > since
            && ['pending', 'created', 'queued', 'check'].includes(r.state));
          if (recent) return { meta: { changes: 0 } };
          db.log.push('insert');
          db.attempts.set(row.tx, row);
          return { meta: { changes: 1 } };
        }
        if (/UPDATE join_attempts SET first_name = ''/.test(sql)) {
          for (const r of db.attempts.values()) {
            if (r.created_at < a[0] && !['pending', 'check'].includes(r.state)) {
              Object.assign(r, { first_name: '', last_name: '', email: '', phone: '', email_hash: '', email_sha256: '', phone_sha256: '' });
            }
          }
          return {};
        }
        if (/^UPDATE lead_submissions SET name = NULL, phone = NULL, email = NULL, insurer = NULL, message = NULL\s+WHERE created_at < \?1/.test(sql)) {
          for (const r of (db.leads || new Map()).values()) if (r.created_at < a[0]) Object.assign(r, { name: null, phone: null, email: null, insurer: null, message: null });
          db.log.push('lead-purge'); return {};
        }
        if (/INSERT INTO join_plan_cache/.test(sql)) { db.planCache.set(a[0], { saved_at: a[1], data: a[2] }); return {}; }
        if (/DELETE FROM join_counters/.test(sql)) {
          const [ipCut, dayCut] = a;
          for (const k of [...db.counters.keys()]) {
            if ((k.startsWith('ip:') && k.slice(-13) < ipCut) || ((k.startsWith('abc:') || k.startsWith('plancache_')) && k.slice(-10) < dayCut)) db.counters.delete(k);
          }
          return {};
        }
        if (/SET meta_state = 'sending'.*meta_state IS NULL/s.test(sql)) {   // claimMetaSend
          const r = db.attempts.get(a[0]);
          if (!r || (r.meta_state !== undefined && r.meta_state !== null)) return { meta: { changes: 0 } };
          r.meta_state = 'sending'; return { meta: { changes: 1 } };
        }
        if (/UPDATE join_attempts SET meta_state/.test(sql)) {   // saveMetaResult: only over empty or 'sending'
          const r = db.attempts.get(a[0]);
          if (r && (r.meta_state === undefined || r.meta_state === null || r.meta_state === 'sending')) { r.meta_state = a[1]; return { meta: { changes: 1 } }; }
          return { meta: { changes: 0 } };
        }
        if (/UPDATE join_attempts SET note_state/.test(sql)) { const r = db.attempts.get(a[0]); if (r) r.note_state = a[1]; return {}; }
        // saveEmailResult: the staff alert's record and the member's confirmation email's record.
        if (/^UPDATE join_attempts SET alert_sent = \?2, alert_status = \?3 WHERE tx = \?1$/.test(sql)) {
          db.log.push(`email:alert:${a[1]}:${a[2]}`);
          const r = db.attempts.get(a[0]); if (r) Object.assign(r, { alert_sent: a[1], alert_status: a[2] }); return {};
        }
        if (/^UPDATE join_attempts SET confirm_sent = \?2, confirm_status = \?3, confirm_tries = COALESCE\(confirm_tries, 0\) \+ 1 WHERE tx = \?1$/.test(sql)) {
          db.log.push(`email:confirm:${a[1]}:${a[2]}`);
          const r = db.attempts.get(a[0]); if (r) Object.assign(r, { confirm_sent: a[1], confirm_status: a[2], confirm_tries: (Number(r.confirm_tries) || 0) + 1 }); return {};
        }
        if (/UPDATE join_attempts SET recon_at/.test(sql)) {   // markReconciled: once per row
          const r = db.attempts.get(a[0]);
          if (!r || r.recon_at) return { meta: { changes: 0 } };
          Object.assign(r, { recon_at: a[1], recon_result: a[2], state: a[3], updated_at: a[1] });
          if (a[4]) r.agreement_number = a[4];
          if (a[5]) r.member_id = a[5];
          return { meta: { changes: 1 } };
        }
        if (/^UPDATE join_attempts SET prospect_state = 'sending' WHERE tx = \?1 AND prospect_state IS NULL$/.test(sql)) {   // claimProspect
          const r = db.attempts.get(a[0]);
          if (!r || (r.prospect_state !== undefined && r.prospect_state !== null)) return { meta: { changes: 0 } };
          r.prospect_state = 'sending'; db.log.push('prospect-claim'); return { meta: { changes: 1 } };
        }
        if (/^UPDATE join_attempts SET prospect_state = \?2, prospect_http = \?3, prospect_id = \?4, updated_at = \?5 WHERE tx = \?1$/.test(sql)) {   // saveProspectResult
          const r = db.attempts.get(a[0]); if (r) Object.assign(r, { prospect_state: a[1], prospect_http: a[2], prospect_id: a[3] }); return { meta: { changes: r ? 1 : 0 } };
        }
        if (/^UPDATE join_attempts SET reply_code = \?2, reply_message = \?3, reply_keys = \?4, reply_http = \?5, reply_timed_out = \?6 WHERE tx = \?1$/.test(sql)) {   // saveReplyRecord
          db.log.push('reply');
          const r = db.attempts.get(a[0]); if (r) Object.assign(r, { reply_code: a[1], reply_message: a[2], reply_keys: a[3], reply_http: a[4], reply_timed_out: a[5] }); return {};
        }
        if (/UPDATE join_attempts SET state = \?2, code/.test(sql)) {   // finishAttempt
          const r = db.attempts.get(a[0]); if (r) Object.assign(r, { state: a[1], code: a[2], agreement_number: a[3], member_id: a[4] }); return {};
        }
        if (/UPDATE join_attempts/.test(sql)) { const r = db.attempts.get(a[0]); if (r) r.state = a[1]; return {}; }
        throw new Error('unexpected sql ' + sql);
      },
    }) };
  }
}
// Everything real agreements need, with the switch on.
// JOIN_MIN_AGE '16' here is only a test value; the real number is Jamal's to set.
const READY = () => ({ ...LIVE, ABC_AGREEMENTS_ENABLED: 'true', JOIN_DB: new FakeD1(), TURNSTILE_SECRET: 's', JOIN_ALERT_TO: 'staff@example.com', LEAD_RESEND_API_KEY: 'r', JOIN_MIN_AGE: '16',
  LEAD_FROM: 'HYPE <join@hypeathletics.org>' });
const MTM_ID = 'd088fd4dbd01421ab41bedb627535d01';
// ABC plan list + detail, Turnstile and Resend. `agreement` is the reply to POST /members/agreements.
const routes = (agreement, hash = 5) => [
  [/challenges\.cloudflare\.com/, { success: true }],
  [/api\.resend\.com/, { id: 'email' }],
  [/\/clubs\/plans\/d088/, { paymentPlan: { ...withYearly(SAMPLE.detail[MTM_ID]), planValidation: hash } }],
  [/\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: MTM_ID }] }],
  [/\/clubs$/, { status: { message: 'success' }, club: {} }],
  [/\/members\/agreements$/, agreement],
];
const abcPosts = () => calls.filter((c) => c.method === 'POST' && c.url.includes('/members/agreements'));
const SALE = () => ({ club: '9554', planId: MTM_ID, shownSummary: planSummary(MTM), member: { ...MEMBER, birthday: '1990-04-02' }, payment: { transactionId: TX, paymentType: 'Credit Card' }, turnstile: 't', agreed: true, termsVersion: TV });
const OK = { status: { message: 'success', messageCode: 'API-MEM-MEM-0000' }, result: { agreementNumber: '12345' } };

function mockAbc(routes) {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push({ url: u, method: init.method || 'GET', body: init.body, headers: init.headers });
    for (const [re, reply] of routes) if (re.test(u)) {
      const r = typeof reply === 'function' ? await reply(u, init) : reply;
      const http = typeof r.status === 'number' ? r.status : 200;   // ABC bodies also have a `status` object
      return new Response(JSON.stringify(typeof r.status === 'number' ? r.body : r), { status: http });
    }
    return new Response('{}', { status: 404 });
  };
}

test('API is off unless JOIN_ENABLED', async () => {
  const r = await handleJoin(req('/api/join/plans?club=9554'), {}, 'plans');
  assert.equal(r.status, 404);
});

test('plans: sample data without keys, Wayne open, no hash in the answer', async () => {
  globalThis.fetch = () => { throw new Error('no network in sample mode'); };
  const r = await handleJoin(req('/api/join/plans?club=dearborn-heights'), { JOIN_ENABLED: 'true' }, 'plans');
  const d = await r.json();
  assert.equal(d.sample, true);
  // The sample's 3 plans: pay in full is held by the price guard (no price on the site); the MTM and 12-month plans,
  // at the typed $40, carry no yearly fee in the built-in sample, so outside the test site they are off (fee_missing).
  const S_MTM = 'd088fd4dbd01421ab41bedb627535d01'; const S_TERM = '52148a47fd584eebb15e7406b05cacd5'; const S_PIF = 'ea7670c254c646068e9b641c197f3cc0';
  assert.deepEqual(d.plans.map((p) => p.planId), []);
  assert.deepEqual(d.priceOff, [{ planId: S_MTM, reasons: ['fee_missing'] }, { planId: S_TERM, reasons: ['fee_missing'] }, { planId: S_PIF, reasons: ['no_typed_price'] }]);
  // On the test site (preview flag and host) they stay listed and fee_missing is only reported.
  const pv = await (await handleJoin(new Request('https://hypeathletics.xrev.co/api/join/plans?club=dearborn-heights'), { JOIN_ENABLED: 'true', JOIN_PREVIEW: 'true' }, 'plans')).json();
  assert.deepEqual(pv.plans.map((p) => p.planId).sort(), [S_MTM, S_TERM].sort());
  assert.deepEqual(pv.priceOff, [{ planId: S_MTM, reasons: [], report: ['fee_missing'] }, { planId: S_TERM, reasons: [], report: ['fee_missing'] }, { planId: S_PIF, reasons: ['no_typed_price'] }]);
  assert.equal(JSON.stringify(d).includes('planValidation'), false);
  const w = await (await handleJoin(req('/api/join/plans?club=9553'), { JOIN_ENABLED: 'true' }, 'plans')).json();
  assert.equal(w.blocked, undefined);       // Wayne open, but it sells only its own "Wayne Only" plans
  assert.equal(w.plans.length, 0);          // the shared $40 plans are never sold at Wayne (Jamal, 2026-12-16)
  const ny = await (await handleJoin(req('/api/join/plans?club=9554'), { JOIN_ENABLED: 'true', JOIN_PREVIEW: 'true', JOIN_TEST_DATE: '2027-01-03' }, 'plans')).json();
  assert.deepEqual(ny.offer, { state: 'off' });   // not front desk pass mode: no limited offer
  const prod = await (await handleJoin(req('/api/join/plans?club=9554'), { JOIN_ENABLED: 'true', JOIN_TEST_DATE: '2027-01-03' }, 'plans')).json();
  assert.deepEqual(prod.offer, { state: 'off' });
});

test('plans: live mode sends keys only as headers to ABC', async () => {
  mockAbc([[/\/clubs\/plans\/[0-9a-f]{32}$/, { paymentPlan: { ...withYearly(SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01), planValidation: 7 } }],
    [/\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: 'd088fd4dbd01421ab41bedb627535d01' }] }],
    [/\/clubs$/, { status: { message: 'success' }, club: {} }]]);
  const env = { ...LIVE, JOIN_DB: new FakeD1() };
  const r = await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  const d = await r.json();
  assert.equal(d.plans[0].dueToday.total, 13900);
  assert.ok(calls.every((c) => c.url.startsWith('https://api.abcfinancial.com/rest/9554/') && c.headers.app_key === 'key' && !c.url.includes('key')));
  assert.equal(env.JOIN_DB.counters.get(`abc:${detroitDate()}`), calls.length);   // every ABC request counted
});

test('live keys without the database: no ABC calls at all', async () => {
  mockAbc([]);
  const r = await handleJoin(req('/api/join/plans?club=9554'), LIVE, 'plans');
  assert.equal(r.status, 503);
  assert.equal(calls.length, 0);
});

test('daily cap on ABC requests and per-visitor limit', async () => {
  mockAbc(routes(OK));
  const env = { ...LIVE, JOIN_DB: new FakeD1(), ABC_DAILY_CAP: '1' };
  assert.equal((await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).status, 503);
  const env2 = { ...LIVE, JOIN_DB: new FakeD1() };
  let last;
  for (let i = 0; i < 21; i++) last = await handleJoin(req('/api/join/paypage', { club: '9554' }), env2, 'paypage');
  assert.equal(last.status, 429);
});

test('request bodies over 20 KB are refused whatever content-length says', async () => {
  const big = { club: '9554', pad: 'x'.repeat(25000) };
  const r = await handleJoin(new Request('https://hype.test/api/join/paypage', { method: 'POST', body: JSON.stringify(big) }), { JOIN_ENABLED: 'true' }, 'paypage');
  assert.equal(r.status, 400);
});

test('write steps stay off without their switches, and never call ABC', async () => {
  mockAbc([]);
  for (const a of ['agreement', 'prospect']) {
    const r = await handleJoin(req(`/api/join/${a}`, { club: '9554' }), LIVE, a);
    assert.equal(r.status, 503, a);
  }
  assert.equal(calls.length, 0);
});

test('paypage: a plan no longer open online is refused BEFORE the card step (General Counsel); an open one gets the card step', async () => {
  mockAbc(routes(OK));
  const env = READY();
  const open = await handleJoin(req('/api/join/paypage', { club: '9554', accountTypes: 'card', planId: MTM_ID }), env, 'paypage');
  assert.equal(open.status, 200);
  assert.ok((await open.json()).url);
  const closed = await handleJoin(req('/api/join/paypage', { club: '9554', accountTypes: 'card', planId: 'f'.repeat(32) }), env, 'paypage');
  assert.equal(closed.status, 409);
  assert.equal((await closed.json()).error, 'plan_unavailable');
  assert.equal((await handleJoin(req('/api/join/paypage', { club: '9554', planId: 'x' }), env, 'paypage')).status, 400);
  // The plan list can't be read: the card step still goes ahead; the sale checks again.
  mockAbc([]);
  const down = await handleJoin(req('/api/join/paypage', { club: '9554', planId: MTM_ID }), READY(), 'paypage');
  assert.equal(down.status, 200);
  assert.equal(abcPosts().length, 0);
});

test('stop messages: "You have not been charged." only until card or bank details were submitted on ABC\'s page (General Counsel)', async () => {
  const { stopEnding, NOT_CHARGED_LINE, NOT_THROUGH_LINE } = await import('../src/lib/join-flow.mjs');
  assert.equal(stopEnding(false), 'You have not been charged.');
  assert.equal(stopEnding(undefined), NOT_CHARGED_LINE);
  assert.equal(stopEnding(true), 'Your sign-up didn’t go through.');
  assert.equal(NOT_THROUGH_LINE, 'Your sign-up didn’t go through.');
});

test('paypage: HYPE ppsId on ABC host, no ABC call, can be switched off', async () => {
  mockAbc([]);
  const r = await handleJoin(req('/api/join/paypage', { club: '9554', accountTypes: 'card' }), { JOIN_ENABLED: 'true' }, 'paypage');
  assert.equal((await r.json()).url, 'https://apipayservice.abcfinancial.net/ABC-API-CollectBillingPayPage.jsp?ppsId=62C24601C51F4F8AE0633EE114AC9C95&accountTypes=card');
  assert.equal(calls.length, 0);
  const off = await handleJoin(req('/api/join/paypage', { club: '9554' }), { JOIN_ENABLED: 'true', ABC_PAYPAGE_OFF: 'true' }, 'paypage');
  assert.equal(off.status, 503);
  const wayne = await handleJoin(req('/api/join/paypage', { club: '9553' }), { JOIN_ENABLED: 'true' }, 'paypage');
  assert.equal(wayne.status, 200);
  const nowhere = await handleJoin(req('/api/join/paypage', { club: '1234' }), { JOIN_ENABLED: 'true' }, 'paypage');
  assert.equal(nowhere.status, 400);
});

test('agreement: refused unless the database, Turnstile and staff alerts are all set', async () => {
  mockAbc(routes(OK));
  for (const drop of ['JOIN_DB', 'TURNSTILE_SECRET', 'JOIN_ALERT_TO', 'LEAD_RESEND_API_KEY', 'JOIN_MIN_AGE']) {
    const env = READY(); delete env[drop];
    const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
    assert.equal(r.status, 503, drop);
  }
  assert.equal(abcPosts().length, 0);
});

test('agreement: no transactiondetails call; the POST result confirms the sign-up, saved and alerted', async () => {
  mockAbc(routes(OK));
  const env = READY();
  const d = await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json();
  assert.equal(d.state, 'created');
  assert.equal(d.agreementNumber, '12345');
  assert.equal(calls.some((c) => c.url.includes('transactiondetails')), false);
  assert.equal(env.JOIN_DB.attempts.get(TX32).state, 'created');
  // Two emails since 2026-12-19: the member's terms email first (so the alert can say if it failed), then the alert.
  const sent = calls.filter((c) => c.url.includes('api.resend.com')).map((c) => JSON.parse(c.body));
  assert.deepEqual(sent.map((b) => b.to), [['t@example.com'], ['staff@example.com']]);
  const alert = calls.filter((c) => c.url.includes('api.resend.com'))[1];
  assert.ok(alert);
  assert.equal(JSON.stringify(JSON.parse(alert.body).to), '["staff@example.com"]');
  assert.equal(alert.body.includes(TX32), false);   // only the last 8 characters of the transaction id
  // The alert's record (CTO, 2026-12-18): sent, with Resend's status.
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.equal(row.alert_sent, 1);
  assert.equal(row.alert_status, 200);
});

test('agreement: a staff alert Resend refuses (4xx or 5xx) or never answers is recorded; the sale stays created, nothing is retried', async () => {
  for (const [label, resend, status] of [['422', { status: 422, body: { message: 'domain not verified' } }, 422], ['503', { status: 503, body: {} }, 503],
    ['no answer', () => { throw new Error('network'); }, 0]]) {
    calls = [];
    mockAbc(routes(OK).map(([re, reply]) => [re, String(re).includes('resend') ? resend : reply]));
    const env = READY();
    const logs = []; const realLog = console.log;
    console.log = (...a) => logs.push(a.join(' '));
    let d;
    try { d = await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json(); } finally { console.log = realLog; }
    assert.equal(d.state, 'created', label);
    const row = env.JOIN_DB.attempts.get(TX32);
    assert.equal(row.state, 'created', label);
    assert.equal(row.alert_sent, 0, label);
    assert.equal(row.alert_status, status, label);
    assert.equal(abcPosts().length, 1, `${label}: one ABC sale call, never a second`);
    assert.equal(calls.filter((c) => c.url.includes('api.resend.com') && JSON.parse(c.body).subject.includes('Online sign-up')).length, 1, `${label}: the alert is tried once, never retried`);
    assert.equal(calls.filter((c) => c.url.includes('api.resend.com') && JSON.parse(c.body).subject.includes('Your HYPE membership')).length, 1, `${label}: the member email is tried once, never retried`);
    const line = logs.filter((l) => l.startsWith('join-alert-failed'));
    assert.equal(line.length, 1, label);
    assert.deepEqual(JSON.parse(line[0].slice('join-alert-failed '.length)), { club: '9554', state: 'created', status }, label);
    for (const v of [MEMBER.firstName, MEMBER.lastName, MEMBER.email, MEMBER.cellPhone, TX32, 'domain not verified']) assert.equal(line[0].includes(v), false, `${label}: ${v}`);
  }
});

test('saveEmailResult: only named email records have columns; Resend status only, never a body', async () => {
  const { saveEmailResult, EMAIL_RECORDS } = await import('../server/joinstore.js');
  assert.deepEqual([...EMAIL_RECORDS], ['alert', 'confirm']);
  const db = new FakeD1(); db.attempts.set('t1', { tx: 't1', state: 'created' });
  await saveEmailResult(db, 't1', 'alert', { sent: 1, status: 202 });
  assert.deepEqual([db.attempts.get('t1').alert_sent, db.attempts.get('t1').alert_status], [1, 202]);
  await saveEmailResult(db, 't1', 'alert', { sent: 'yes', status: 'oops' });
  assert.deepEqual([db.attempts.get('t1').alert_sent, db.attempts.get('t1').alert_status], [0, 0]);
  await assert.rejects(saveEmailResult(db, 't1', 'state', { sent: 1, status: 200 }), /no email record/);
  // The columns exist in the schema and the migration adds them.
  const schema = readFileSync(new URL('../deploy/join-schema.sql', import.meta.url), 'utf8');
  assert.match(schema, /alert_sent INTEGER, alert_status INTEGER,\n  confirm_sent INTEGER, confirm_status INTEGER/);
  const migrate = readFileSync(new URL('../deploy/join-migrate.sh', import.meta.url), 'utf8');
  assert.match(migrate, /alert_sent alert_status confirm_sent confirm_status terms_version terms_label terms_agreed_at\nconfirm_text confirm_tries plan_name utm_id ad_network ad_device ad_match\nreply_code reply_message reply_keys reply_http reply_timed_out pay_type pay_account_types pay_draft_type\nprospect_state prospect_http prospect_id pass_code people"/);
  assert.match(migrate, /alert_sent\|alert_status\|confirm_sent\|confirm_status\|confirm_tries\) type="INTEGER"/);
  assert.match(schema, /terms_version TEXT, terms_label TEXT, terms_agreed_at TEXT, confirm_text TEXT, confirm_tries INTEGER,\n/);
  assert.match(schema, /\n  plan_name TEXT,\n/);
  assert.match(schema, /\n  utm_id TEXT, ad_network TEXT, ad_device TEXT, ad_match TEXT,\n/);
  assert.match(schema, /\n  reply_code TEXT, reply_message TEXT, reply_keys TEXT, reply_http INTEGER, reply_timed_out INTEGER,\n/);
  assert.match(schema, /\n  pay_type TEXT, pay_account_types TEXT,\n/);
  assert.match(schema, /\n  pay_draft_type TEXT,\n/);
  assert.match(schema, /\n  prospect_state TEXT, prospect_http INTEGER, prospect_id TEXT,\n/);
  assert.match(schema, /\n  pass_code TEXT\n\);/);
  assert.match(migrate, /reply_http\|reply_timed_out\) type="INTEGER"/);
  assert.match(migrate, /case "\$col" in prospect_http\) type="INTEGER" ;; esac/);
});

// ---- ABC's reply on a sign-up it did not create (technical reviewer, 2026-12-21, after two live "0106" replies)
const saleWithReply = async (abcReply) => {
  mockAbc(routes(abcReply));
  const env = READY();
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  let d;
  try { d = await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json(); } finally { console.log = orig; }
  return { d, env, row: env.JOIN_DB.attempts.get(TX32), lines: logs.filter((l) => l.startsWith('join-reply ')).map((l) => JSON.parse(l.slice('join-reply '.length))) };
};

test('reply record: a bare "0106" from ABC stays check, and its code, message and result keys are stored and logged once', async () => {
  const { d, row, lines, env } = await saleWithReply({ status: { messageCode: '0106' } });
  assert.equal(d.state, 'check');
  assert.equal(row.state, 'check');
  assert.equal(row.code, '0106');   // unknown codes stay 'check'; never a PRE_CHARGE code
  assert.equal(PRE_CHARGE_CODES.includes('0106'), false);
  assert.deepEqual([row.reply_code, row.reply_message, row.reply_keys, row.reply_http, row.reply_timed_out], ['0106', '', '', 200, 0]);
  assert.deepEqual(lines, [{ club: '9554', state: 'check', code: '0106', message: '', keys: '', http: 200, timedOut: 0 }]);
  assert.equal(abcPosts().length, 1);   // never retried
  assert.ok(env.JOIN_DB.log.includes('reply'));
  // With a message and result keys: the message masked, the key names only.
  const two = await saleWithReply({ status: { messageCode: '0106', message: 'Payment declined' }, result: { zeta: 'x', agreementNumber: '', memberId: '' } });
  assert.deepEqual([two.row.state, two.row.reply_code, two.row.reply_message, two.row.reply_keys], ['check', '0106', 'Payment declined', 'agreementNumber,memberId,zeta']);
});

test('reply record: an email and a 9-digit number in ABC\'s message are stored masked; ids and personal fields never', async () => {
  const MID = 'ab12cd34'.repeat(4);
  const { row, lines } = await saleWithReply({ status: { messageCode: '0106', message: `Member t@example.com agreement 123456789 failed for ${MID}, call (313) 555-0100` },
    result: { memberId: MID, agreementNumber: '123456789' } });
  assert.equal(row.state, 'check');
  assert.equal(row.reply_message, 'Member [email] agreement [number] failed for [id], call ([number]');
  assert.equal(row.reply_keys, 'agreementNumber,memberId');
  const stored = JSON.stringify([row.reply_code, row.reply_message, row.reply_keys, lines]);
  for (const bad of ['t@example.com', '123456789', MID, '555-0100', MEMBER.firstName, MEMBER.lastName, MEMBER.cellPhone, TX32]) assert.equal(stored.includes(bad), false, bad);
  // Cut to 200 after masking; masking first, so a long number is never left half visible.
  assert.equal(maskReplyText(`${'a'.repeat(195)} 1234567890123`), `${'a'.repeat(195)} [num`);
  assert.equal(maskReplyText('x'.repeat(500)).length, 200);
  assert.equal(maskReplyText('code 12345 ok'), 'code 12345 ok');   // under 6 digits stays
});

test('reply record: time-outs, HTTP errors and other non-created outcomes are recorded; a created sale stores nothing new and logs no reply line', async () => {
  assert.deepEqual(replyRecord({ ok: false, http: 0, timedOut: true, body: null }), { code: '', message: '', keys: '', http: 0, timedOut: 1 });
  assert.deepEqual(replyRecord(null), { code: '', message: '', keys: '', http: null, timedOut: 0 });
  assert.deepEqual(replyRecord({ http: 503, body: { status: { messageCode: 'X', message: 'busy' }, result: ['a'] } }), { code: 'X', message: 'busy', keys: '', http: 503, timedOut: 0 });
  assert.equal(replyRecord({ http: 200, body: { status: {}, result: { 'bad key!': 1, ok_key: 2 } } }).keys, 'ok_key');
  // HTTP 500 from ABC: check, recorded.
  const err = await saleWithReply({ status: 500, body: { status: { messageCode: 'API-ERR', message: 'Server error' } } });
  assert.deepEqual([err.row.state, err.row.reply_code, err.row.reply_message, err.row.reply_http], ['check', 'API-ERR', 'Server error', 500]);
  // Stale hash: plan_changed, recorded.
  const pc = await saleWithReply({ status: { messageCode: 'API-MEM-DT-0020', message: 'Plan validation changed' } });
  assert.deepEqual([pc.row.state, pc.row.reply_code], ['plan_changed', 'API-MEM-DT-0020']);
  // Created: no reply_* fields, no 'reply' write, no join-reply line.
  const ok = await saleWithReply(OK);
  assert.equal(ok.row.state, 'created');
  for (const k of ['reply_code', 'reply_message', 'reply_keys', 'reply_http', 'reply_timed_out']) assert.equal(k in ok.row, false, k);
  assert.equal(ok.env.JOIN_DB.log.includes('reply'), false);
  assert.deepEqual(ok.lines, []);
});

test('reply record: a database without the reply_* columns still records the outcome (its own UPDATE, after finishAttempt)', async () => {
  mockAbc(routes({ status: { messageCode: '0106' } }));
  const env = READY(); const db = env.JOIN_DB; const orig = db.prepare.bind(db);
  db.prepare = (sql) => (/reply_code/.test(sql) ? { bind: () => ({ run: async () => { throw new Error('D1_ERROR: no such column: reply_code'); } }) } : orig(sql));
  const logs = []; const o = console.log; console.log = (...a) => logs.push(a.join(' '));
  let d;
  try { d = await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json(); } finally { console.log = o; }
  assert.equal(d.state, 'check');
  assert.deepEqual([db.attempts.get(TX32).state, db.attempts.get(TX32).code], ['check', '0106']);
  assert.ok(logs.some((l) => l.startsWith('join-reply ') && l.includes('"code":"0106"')));
});

test('reply record: ABC\'s code is kept as sent when only [A-Za-z0-9._-] (up to 40), never masked; anything else is stored as \'\'', async () => {
  const six = await saleWithReply({ status: { messageCode: '123456', message: 'x' } });
  assert.deepEqual([six.row.state, six.row.reply_code, six.lines[0].code], ['check', '123456', '123456']);
  for (const bad of ['01 06', 'a@b', 'x'.repeat(41), 'API/0106']) {
    const r = await saleWithReply({ status: { messageCode: bad } });
    assert.equal(r.row.reply_code, '', bad);
    assert.equal(r.lines[0].code, '', bad);
  }
  assert.equal(replyRecord({ http: 200, body: { status: { messageCode: 'API-MEM-VAL_0109.x' } } }).code, 'API-MEM-VAL_0109.x');
  assert.equal(replyRecord({ http: 200, body: { status: { messageCode: 106 } } }).code, '106');
});

// ---- The Pay Page's paymentType and the accountTypes the page asked for (technical reviewer, 2026-12-21)
test('payment type: exactly "Credit Card" or "Bank Account" (ABC\'s Pay Page values); both, neither or any other spelling is payment_type', () => {
  assert.deepEqual([PAY_TYPE_CARD, PAY_TYPE_BANK], ['Credit Card', 'Bank Account']);
  const body = (paymentType, plan = MTM) => buildAgreementBody({ plan, hash: 1, member: MEMBER, payment: { transactionId: TX, paymentType } });
  // Card: today and the monthly draft on the one Pay Page transaction (prep/54 step 5).
  const card = body('Credit Card').payPageBillingInfo;
  assert.deepEqual(card, { payPageDueTodayCreditCard: { todayCreditCardTransactionId: TX32 }, payPageDraftCreditCard: { draftCreditCardTransactionId: TX32 } });
  // Bank: only with nothing due today (no due-today bank slot), monthly draft on the bank account.
  const noToday = { ...MTM, dueToday: { ...MTM.dueToday, total: 0 } };
  assert.deepEqual(body('Bank Account', noToday).payPageBillingInfo, { payPageDraftBankAccount: { draftAccountTransactionId: TX32 } });
  for (const bad of ['card/eft', '', 'foo', 'Credit Card / Bank Account', 'credit card', 'CREDIT CARD', 'Credit Card ', 'card', 'Bank', 'eft', undefined, null, 1]) {
    assert.throws(() => body(bad), /payment_type/, String(bad));
    assert.throws(() => body(bad, noToday), /payment_type/, String(bad));
  }
  // The second transaction (bank draft) must be exactly "Bank Account".
  const TX2 = '11111111-2222-3333-4444-555555555555';
  for (const bad of ['bank account', 'eft', 'Credit Card', '']) {
    assert.throws(() => buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, payment: { transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX2, paymentType: bad } } }), /draft_payment_type/, bad);
  }
});

test('payment type: a refused value is a 400 payment_type with no record, no lock and no ABC POST', async () => {
  for (const bad of ['card/eft', '', 'foo']) {
    calls = [];
    mockAbc(routes(OK));
    const env = READY();
    const r = await handleJoin(req('/api/join/agreement', { ...SALE(), payment: { transactionId: TX, paymentType: bad } }), env, 'agreement');
    assert.deepEqual([r.status, (await r.json()).error], [400, 'payment_type'], bad);
    assert.equal(abcPosts().length, 0, bad);
    assert.equal(calls.some((c) => c.url.startsWith('https://api.abcfinancial.com/')), false, `${bad}: no ABC call at all`);
    assert.equal(env.JOIN_DB.attempts.size, 0, bad);
    assert.equal(env.JOIN_DB.log.includes('insert'), false, bad);
  }
});

test('payment type: a refusal echoes what was received ("got", cut to 40) and logs one join-paytype-refused line; 0 POSTs, no row', async () => {
  const refused = async (payment) => {
    calls = [];
    mockAbc(routes(OK));
    const env = READY();
    const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
    let r;
    try { r = await handleJoin(req('/api/join/agreement', { ...SALE(), payment }), env, 'agreement'); } finally { console.log = orig; }
    const lines = logs.filter((l) => l.startsWith('join-paytype-refused ')).map((l) => JSON.parse(l.slice('join-paytype-refused '.length)));
    return { status: r.status, body: await r.json(), lines, env, raw: logs.filter((l) => l.startsWith('join-paytype-refused ')).join('\n') };
  };
  // ABC's own page label, not its message value: refused, and the value comes back.
  const a = await refused({ transactionId: TX, paymentType: 'Credit/Debit Card' });
  assert.deepEqual([a.status, a.body], [400, { error: 'payment_type', got: 'Credit/Debit Card' }]);
  assert.deepEqual(a.lines, [{ club: '9554', got: 'Credit/Debit Card', which: 'payment' }]);
  assert.equal(abcPosts().length, 0);
  assert.equal(a.env.JOIN_DB.attempts.size, 0);
  for (const bad of [TX, TX32, MEMBER.firstName, MEMBER.lastName, MEMBER.email, MEMBER.cellPhone]) assert.equal(a.raw.includes(bad), false, bad);
  // 60 characters: echoed and logged cut to 40.
  const long = 'Q'.repeat(60);
  const b = await refused({ transactionId: TX, paymentType: long });
  assert.deepEqual([b.status, b.body.got, b.lines[0].got], [400, 'Q'.repeat(40), 'Q'.repeat(40)]);
  // Missing: String() of what came, so a missing field reads as "undefined".
  const c = await refused({ transactionId: TX });
  assert.deepEqual([c.body.error, c.body.got], ['payment_type', 'undefined']);
  // A bad bank-draft type (the second Pay Page): its own value, which 'draft'; still no POST and no row.
  const d = await refused({ transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: '11111111-2222-3333-4444-555555555555', paymentType: 'eft' } });
  assert.deepEqual([d.status, d.body], [400, { error: 'draft_payment_type', got: 'eft' }]);
  assert.deepEqual(d.lines, [{ club: '9554', got: 'eft', which: 'draft' }]);
  assert.equal(abcPosts().length, 0);
  assert.equal(d.env.JOIN_DB.attempts.size, 0);
  // Other refusals carry no "got".
  const e = await refused({ transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX, paymentType: 'Bank Account' } });
  assert.deepEqual([e.body, e.lines], [{ error: 'draft_transaction' }, []]);
  // The page never shows "got" to the person: it reads only res.error / res.state.
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.equal(/\bres\.got\b|\.got\b/.test(page), false);
});

// ---- JOIN_CARD_DRAFT_SECOND_PASS (technical reviewer, 2026-12-21, for the live "0106" replies)
const TX2 = '11111111-2222-3333-4444-555555555555';
const TX2_32 = '11111111222233334444555555555555';
const BASE_PAY = () => ({ plan: MTM, hash: 1, member: MEMBER, payment: { transactionId: TX, paymentType: 'Credit Card' } });

test('card second pass OFF: the body is byte for byte what it was (one card transaction in both card slots); anything but boolean true is off', () => {
  assert.ok(MTM.dueToday.total > 0 && hasRecurring(MTM));
  const before = JSON.stringify(buildAgreementBody(BASE_PAY()));
  for (const off of [false, undefined, 'true', 1, null]) assert.equal(JSON.stringify(buildAgreementBody({ ...BASE_PAY(), cardSecondPass: off })), before, String(off));
  assert.equal(JSON.stringify(buildAgreementBody(BASE_PAY()).payPageBillingInfo),
    `{"payPageDueTodayCreditCard":{"todayCreditCardTransactionId":"${TX32}"},"payPageDraftCreditCard":{"draftCreditCardTransactionId":"${TX32}"}}`);
  // The bank split, unchanged; a card second pass is still refused while off.
  const bank = { ...BASE_PAY(), payment: { ...BASE_PAY().payment, draft: { transactionId: TX2, paymentType: 'Bank Account' } } };
  assert.equal(JSON.stringify(buildAgreementBody(bank).payPageBillingInfo),
    `{"payPageDueTodayCreditCard":{"todayCreditCardTransactionId":"${TX32}"},"payPageDraftBankAccount":{"draftAccountTransactionId":"${TX2_32}"}}`);
  assert.throws(() => buildAgreementBody({ ...BASE_PAY(), payment: { ...BASE_PAY().payment, draft: { transactionId: TX2, paymentType: 'Credit Card' } } }), /draft_payment_type/);
});

test('card second pass ON: today on pass 1 only, the monthly dues on the draft transaction (card or bank); missing draft, same tx, bad type refused', () => {
  const on = (payment, plan = MTM) => buildAgreementBody({ ...BASE_PAY(), plan, payment, cardSecondPass: true });
  const card = on({ transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX2, paymentType: 'Credit Card' } });
  assert.equal(JSON.stringify(card.payPageBillingInfo),
    `{"payPageDueTodayCreditCard":{"todayCreditCardTransactionId":"${TX32}"},"payPageDraftCreditCard":{"draftCreditCardTransactionId":"${TX2_32}"}}`);
  const bank = on({ transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX2, paymentType: 'Bank Account' } });
  assert.equal(JSON.stringify(bank.payPageBillingInfo),
    `{"payPageDueTodayCreditCard":{"todayCreditCardTransactionId":"${TX32}"},"payPageDraftBankAccount":{"draftAccountTransactionId":"${TX2_32}"}}`);
  // Everything else in the body is the same as off.
  const { payPageBillingInfo: _a, ...restOn } = card; const { payPageBillingInfo: _b, ...restOff } = buildAgreementBody(BASE_PAY());
  assert.equal(JSON.stringify(restOn), JSON.stringify(restOff));
  assert.throws(() => on({ transactionId: TX, paymentType: 'Credit Card' }), /draft_needed/);
  assert.throws(() => on({ transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX, paymentType: 'Credit Card' } }), /draft_transaction/);
  for (const bad of ['credit card', 'eft', '', 'Credit/Debit Card']) assert.throws(() => on({ transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX2, paymentType: bad } }), /draft_payment_type/, bad);
  // Nothing due today: one pass as before, on or off.
  const noToday = { ...MTM, dueToday: { ...MTM.dueToday, total: 0 } };
  assert.equal(JSON.stringify(on({ transactionId: TX, paymentType: 'Credit Card' }, noToday)), JSON.stringify(buildAgreementBody({ ...BASE_PAY(), plan: noToday })));
});

test('card second pass, the sale: OFF the POST body is the same bytes for every off value; ON a missing draft is 400 draft_needed with 0 POSTs and no row; ON with a card draft both ids go to ABC and pay_draft_type is kept', async () => {
  const post = async (env, body = SALE()) => {
    calls = [];
    mockAbc(routes(OK));
    const e = { ...READY(), ...env };
    const r = await handleJoin(req('/api/join/agreement', body), e, 'agreement');
    return { r, d: await r.json(), posts: abcPosts().map((c) => c.body), row: e.JOIN_DB.attempts.get(TX32), db: e.JOIN_DB };
  };
  const base = await post({});
  assert.equal(base.d.state, 'created');
  assert.equal(base.posts.length, 1);
  for (const v of ['', 'false', 'TRUE', 'yes', ' true']) {
    const o = await post({ JOIN_CARD_DRAFT_SECOND_PASS: v });
    assert.equal(o.d.state, 'created', v);
    assert.equal(o.posts[0], base.posts[0], `${v}: the POST body changed`);
    assert.equal(o.row.pay_draft_type, '', v);
  }
  // ON, no draft: refused before any record or POST.
  const ON = { JOIN_CARD_DRAFT_SECOND_PASS: 'true' };
  const miss = await post(ON);
  assert.deepEqual([miss.r.status, miss.d], [400, { error: 'draft_needed' }]);
  assert.equal(miss.posts.length, 0);
  assert.equal(miss.db.attempts.size, 0);
  // ON, same transaction twice: draft_transaction, no POST, no row.
  const same = await post(ON, { ...SALE(), payment: { transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX, paymentType: 'Credit Card' } } });
  assert.deepEqual([same.r.status, same.d.error, same.posts.length, same.db.attempts.size], [400, 'draft_transaction', 0, 0]);
  // ON, a card draft: created; ABC gets both ids, each in its own slot; the row keeps both types.
  const two = await post(ON, { ...SALE(), accountTypes: 'card', payment: { transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX2, paymentType: 'Credit Card' } } });
  assert.equal(two.d.state, 'created');
  assert.equal(two.posts.length, 1);
  assert.deepEqual(JSON.parse(two.posts[0]).payPageBillingInfo, { payPageDueTodayCreditCard: { todayCreditCardTransactionId: TX32 }, payPageDraftCreditCard: { draftCreditCardTransactionId: TX2_32 } });
  assert.deepEqual([two.row.draft_tx, two.row.pay_type, two.row.pay_draft_type, two.row.pay_account_types], [TX2_32, 'Credit Card', 'Credit Card', 'card']);
  // A bank draft keeps working, on or off; pay_draft_type 'Bank Account'. A long draft type would be refused, so the
  // cut to 40 is checked on startAttempt directly.
  const bankDraft = { ...SALE(), payment: { transactionId: TX, paymentType: 'Credit Card', draft: { transactionId: TX2, paymentType: 'Bank Account' } } };
  for (const env of [{}, ON]) {
    const b = await post(env, bankDraft);
    assert.equal(b.d.state, 'created');
    assert.deepEqual(JSON.parse(b.posts[0]).payPageBillingInfo.payPageDraftBankAccount, { draftAccountTransactionId: TX2_32 });
    assert.equal(b.row.pay_draft_type, 'Bank Account');
  }
  const db = new FakeD1();
  await startAttempt(db, { tx: 'c'.repeat(32), club: '9554', planId: 'p1', member: { ...MEMBER, email: 'q@example.com' }, payDraftType: 'D'.repeat(60) });
  assert.equal(db.attempts.get('c'.repeat(32)).pay_draft_type, 'D'.repeat(40));
  // The page is told: /plans settings.cardDraftSecondPass.
  mockAbc(routes(OK));
  assert.equal((await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json()).settings.cardDraftSecondPass, false);
  mockAbc(routes(OK));
  assert.equal((await (await handleJoin(req('/api/join/plans?club=9554'), { ...READY(), ...ON }, 'plans')).json()).settings.cardDraftSecondPass, true);
});

test('card second pass, the page: the second card pass runs only with settings.cardDraftSecondPass === true; one placeholder line, in one constant', () => {
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  const LINE = 'Part 2 of 2: Now add the card for your monthly payments. It can be the same card.';
  assert.equal(page.split(LINE).length - 1, 1, 'the wording sits in one place');
  assert.ok(page.includes(`const CARD_SECOND_PASS_LINE = '${LINE}';`));
  assert.match(page, /const cardSecond = \(\) => canSplit\(\) && st\.draftChoice !== 'bank' && Boolean\(st\.data && st\.data\.settings && st\.data\.settings\.cardDraftSecondPass === true\);/);
  assert.match(page, /const twoPasses = \(\) => canSplit\(\) && \(st\.draftChoice === 'bank' \|\| cardSecond\(\)\);/);
  // Pass 2 asks the Pay Page for a card only when the switch is on; the bank split still asks for eft.
  assert.match(page, /phase === 'draft' \? \(cardSecond\(\) \? 'card' : 'eft'\)/);
  assert.match(page, /phase === 'draft'\n\s+\? \(cardSecond\(\) \? CARD_SECOND_PASS_LINE : `Part 2 of 2: bank account for your monthly dues\. Your card was not charged yet\.`\)/);
  // The Pay Page message handler splits for both kinds of second pass, through st.firstPay and preparePay('draft').
  assert.match(page, /if \(twoPasses\(\)\) \{\n\s+if \(!st\.firstPay\) \{ st\.firstPay = got; track\('payment_part1'\); preparePay\('draft', true\); return; \}/);
  assert.equal(/draftChoice === 'bank'\) \{/.test(page), false, 'no split left that ignores the switch');
});

test('payment type: the row keeps the Pay Page paymentType as sent and the accountTypes the page asked for, even when ABC does not create it', async () => {
  // Card, accepted and created.
  mockAbc(routes(OK));
  let env = READY();
  let d = await (await handleJoin(req('/api/join/agreement', { ...SALE(), accountTypes: 'card' }), env, 'agreement')).json();
  assert.equal(d.state, 'created');
  assert.deepEqual([env.JOIN_DB.attempts.get(TX32).pay_type, env.JOIN_DB.attempts.get(TX32).pay_account_types], ['Credit Card', 'card']);
  // ABC refuses (bare 0106): the row still has both.
  calls = [];
  mockAbc(routes({ status: { messageCode: '0106' } }));
  env = READY();
  d = await (await handleJoin(req('/api/join/agreement', { ...SALE(), accountTypes: 'card,eft' }), env, 'agreement')).json();
  assert.equal(d.state, 'check');
  assert.deepEqual([env.JOIN_DB.attempts.get(TX32).pay_type, env.JOIN_DB.attempts.get(TX32).pay_account_types], ['Credit Card', 'card,eft']);
  // accountTypes the page may not ask for, or none sent: ''.
  for (const bad of [undefined, '', 'CARD', 'card;eft', 'eft,card', 'card,eft,x', ['card'], 7]) {
    calls = [];
    mockAbc(routes(OK));
    env = READY();
    await handleJoin(req('/api/join/agreement', { ...SALE(), accountTypes: bad }), env, 'agreement');
    assert.equal(env.JOIN_DB.attempts.get(TX32).pay_account_types, '', String(bad));
  }
  // startAttempt itself: paymentType kept as given, cut to 40, no other change; accountTypes checked.
  const db = new FakeD1();
  const m = { ...MEMBER, email: 'p@example.com' };
  await startAttempt(db, { tx: 'a'.repeat(32), club: '9554', planId: 'p1', member: m, payType: ` Odd ${'Z'.repeat(60)}`, payAccountTypes: 'eft' });
  assert.deepEqual([db.attempts.get('a'.repeat(32)).pay_type, db.attempts.get('a'.repeat(32)).pay_account_types], [` Odd ${'Z'.repeat(35)}`, 'eft']);
  await startAttempt(db, { tx: 'b'.repeat(32), club: '9554', planId: 'p2', member: m });
  assert.deepEqual([db.attempts.get('b'.repeat(32)).pay_type, db.attempts.get('b'.repeat(32)).pay_account_types], ['', '']);
});

test('agreement: every source field saved, hashes for Data Manager, one source note to ABC; junk dropped', async () => {
  const MID = 'f'.repeat(32);
  mockAbc([...routes({ ...OK, result: { agreementNumber: '12345', memberId: MID } }), [/\/notes$/, { status: { message: 'success' } }]]);
  const env = READY();
  const source = { utm_source: 'instagram', utm_medium: 'paid_social', utm_campaign: 'newyear_dh_202701', utm_content: 'reel1', gclid: 'G-123', referrer: 'https://www.instagram.com/', landing_page: '/membership/', first_seen: '2026-12-16T10:00:00.000Z', evil: '<script>' };
  const page = { ga_client_id: '123456789.1700000000', fbc: 'fb.1.1700000000000.AbC', fbp: 'fb.1.1700000000000.123456', consent_ad_user_data: 'granted', consent_ad_personalization: 'maybe', page_path: '/join/' };
  const sale = { ...SALE(), member: { ...MEMBER, email: 'Te.St@Gmail.com', birthday: '1990-04-02' }, source, page, heard: { key: 'instagram' } };
  const d = await (await handleJoin(req('/api/join/agreement', sale), env, 'agreement')).json();
  assert.equal(d.state, 'created');
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.equal(row.utm_source, 'instagram'); assert.equal(row.utm_campaign, 'newyear_dh_202701'); assert.equal(row.gclid, 'G-123');
  assert.equal(row.landing_page, '/membership/'); assert.equal(row.ga_client_id, '123456789.1700000000'); assert.equal(row.fbp, 'fb.1.1700000000000.123456');
  assert.equal(row.consent_ad_user_data, 'granted'); assert.equal(row.consent_ad_personalization, '');   // only granted or denied
  assert.equal(row.heard, 'Instagram'); assert.equal('evil' in row, false);
  assert.equal(row.email_sha256, createHash('sha256').update('test@gmail.com').digest('hex'));   // Gmail dots removed, lower case
  assert.equal(row.phone_sha256, createHash('sha256').update('+13135550100').digest('hex'));
  const note = calls.find((c) => c.method === 'POST' && c.url.endsWith(`/members/${MID}/notes`));
  assert.ok(note);
  const text = JSON.parse(note.body).note.text;
  assert.match(text, /Heard about us: Instagram\./);
  assert.match(text, /campaign=newyear_dh_202701/);
  assert.match(text, /Ad click id: gclid\./);
  assert.equal(text.includes('G-123'), false);   // click id by type only
  assert.equal(calls.filter((c) => c.url.includes('/notes')).length, 1);
  // CTO: staff alert first, then the note; its result saved; no agreement number in the alert.
  const alertAt = calls.findIndex((c) => c.url.includes('api.resend.com'));
  assert.ok(alertAt >= 0 && alertAt < calls.indexOf(note));
  assert.equal(calls[alertAt].body.includes('12345'), false);
  assert.equal(row.note_state, 'added');
});

test('agreement: the ABC note runs in waitUntil when the platform gives one', async () => {
  mockAbc([...routes({ ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }), [/\/notes$/, { status: { message: 'success' } }]]);
  const env = READY(); const waits = [];
  const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement', { waitUntil: (p) => waits.push(p) });
  assert.equal((await r.json()).state, 'created');
  // Three background jobs: the ABC call with its record, the member's confirmation email and the staff alert (one
  // promise; the email goes before the alert so the alert can say when it failed, ruling D), the ABC note, the Meta
  // Purchase.
  assert.equal(waits.length, 3);
  await Promise.all(waits);
  assert.equal(env.JOIN_DB.attempts.get(TX32).note_state, 'added');
  assert.deepEqual([env.JOIN_DB.attempts.get(TX32).confirm_sent, env.JOIN_DB.attempts.get(TX32).confirm_status], [1, 200]);
  assert.equal(calls.filter((c) => c.url.includes('api.resend.com') && JSON.parse(c.body).subject.includes('Your HYPE membership')).length, 1);
  assert.equal(env.JOIN_DB.attempts.get(TX32).meta_state, 'skipped:disabled');   // META_CAPI_ENABLED is off by default
});

test('agreement: a Meta failure never touches the note or the reply', async () => {
  mockAbc([...routes({ ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }), [/\/notes$/, { status: { message: 'success' } }],
    [/graph\.facebook\.com/, () => { throw new Error('network down'); }]]);
  const env = { ...READY(), META_CAPI_ENABLED: 'true', META_PIXEL_ID: '123456789012345', META_CAPI_TOKEN: 'tok' }; const waits = [];
  const sale = { ...SALE(), page: { consent_ad_user_data: 'granted', page_path: '/join/' } };
  const r = await handleJoin(req('/api/join/agreement', sale), env, 'agreement', { waitUntil: (p) => waits.push(p) });
  assert.equal((await r.json()).state, 'created');
  await Promise.all(waits);
  assert.equal(env.JOIN_DB.attempts.get(TX32).note_state, 'added');
  // The send fails (network down): it is saved as 'failed', and nothing is thrown.
  assert.equal(env.JOIN_DB.attempts.get(TX32).meta_state, 'failed');
  assert.equal(await sendMetaPurchase(env, { eventId: 'a'.repeat(20), value: 25, member: MEMBER, tracking: {} }), 'failed');
});

test('plans: the list is shared in D1 for 6 hours, without hashes', async () => {
  mockAbc(routes(OK));
  const env = READY();
  const a = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  const gets = calls.length;
  assert.ok(gets > 0 && a.plans.length > 0);
  assert.equal(env.JOIN_DB.planCache.get(planCacheKey('9554')).data.includes('planValidation'), false);
  const b = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.equal(calls.length, gets);                     // second load: no ABC calls
  assert.deepEqual(b.plans.map((p) => p.planId), a.plans.map((p) => p.planId));
  env.JOIN_DB.planCache.get(planCacheKey('9554')).saved_at = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
  await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  assert.equal(calls.length, gets);                     // 5 hours old: still served from D1
  env.JOIN_DB.planCache.get(planCacheKey('9554')).saved_at = new Date(Date.now() - 6 * 60 * 60 * 1000 - 60000).toISOString();
  await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  assert.ok(calls.length > gets);                       // older than 6 hours: read ABC again
  assert.ok([...env.JOIN_DB.counters.keys()].some((k) => k.startsWith('plancache_write:')));
});

test('plans: an edge cache that already has the list never keeps D1 from being filled (the bug on the test site)', async () => {
  const stale = { sample: false, settings: {}, plans: [{ planId: 'stale' }] };
  globalThis.caches = { default: { match: async () => new Response(JSON.stringify(stale)), put: async () => {} } };
  try {
    mockAbc(routes(OK));
    const env = READY();
    const d = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
    assert.ok(env.JOIN_DB.planCache.has(planCacheKey('9554')));
    assert.equal(d.plans.some((p) => p.planId === 'stale'), false);
  } finally { delete globalThis.caches; }
});

test('plans: the D1 cache key carries PLAN_CACHE_VERSION, so a deploy never serves plans parsed the old way', async () => {
  assert.ok(Number.isInteger(PLAN_CACHE_VERSION) && PLAN_CACHE_VERSION >= 2);
  assert.equal(planCacheKey('9554'), `9554:v${PLAN_CACHE_VERSION}`);
  mockAbc(routes(OK));
  const env = READY();
  // A row from before the version (old parsing: every plan blocked on homeNumber) is never read.
  const old = { sample: false, settings: {}, plans: [{ planId: 'old-parse', fields: { required: [], unknownRequired: ['homeNumber'] } }] };
  env.JOIN_DB.planCache.set('9554', { saved_at: new Date().toISOString(), data: JSON.stringify(old) });
  env.JOIN_DB.planCache.set(`9554:v${PLAN_CACHE_VERSION - 1}`, { saved_at: new Date().toISOString(), data: JSON.stringify(old) });
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.equal(d.plans.some((p) => p.planId === 'old-parse'), false);
  assert.ok(env.JOIN_DB.planCache.has(planCacheKey('9554')));
});

test('plans: a D1 write failure is counted with its reason, and the plans still load', async () => {
  mockAbc(routes(OK));
  const env = READY();
  const prep = env.JOIN_DB.prepare.bind(env.JOIN_DB);
  env.JOIN_DB.prepare = (sql) => (/INSERT INTO join_plan_cache/.test(sql)
    ? { bind: () => ({ run: async () => { throw new Error('D1_ERROR: no such table: join_plan_cache'); } }) } : prep(sql));
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.ok(d.plans.length > 0);
  assert.ok([...env.JOIN_DB.counters.keys()].some((k) => k.startsWith('plancache_err:write:D1_ERROR_no_such_table_join_plan_cache:')));
});

test('agreement: a waitUntil that throws never breaks the answer after a charge; the note still runs', async () => {
  mockAbc([...routes({ ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }), [/\/notes$/, { status: { message: 'success' } }]]);
  const env = READY();
  const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement', { waitUntil: () => { throw new Error('boom'); } });
  assert.equal((await r.json()).state, 'created');
  assert.equal(env.JOIN_DB.attempts.get(TX32).note_state, 'added');
});

test('agreement: the sale report has an opaque id and report names only (CTO GA4 rules)', async () => {
  mockAbc([...routes({ ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }), [/\/notes$/, { status: { message: 'success' } }]]);
  const env = { ...READY(), JOIN_EVENT_SALT: 'pepper' };
  const d = await (await handleJoin(req('/api/join/agreement', { ...SALE(), heard: { key: 'other', other: 'My cousin Sam' } }), env, 'agreement')).json();
  assert.match(d.report.eventId, /^[0-9a-f]{20}$/);
  assert.equal(d.report.heard, 'Other');
  const raw = JSON.stringify(d.report);
  for (const bad of ['12345', 'e'.repeat(32), TX32, TX32.slice(0, 20), 'Sam', MEMBER.email, MEMBER.firstName, MEMBER.cellPhone]) assert.equal(raw.includes(bad), false, bad);
  assert.equal(d.memberId, undefined);
});

// Restated by the CTO (2026-12-18), the count now at the fetch: a gate READ right before the record and lock, and
// between the lock and the POST no count except the POST's own.
test('agreement: the ABC budget gate is read before the record and lock (CTO); after it, only the POST counts', async () => {
  mockAbc(routes(OK));
  const env = READY();
  const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  assert.equal((await r.json()).state, 'created');
  // The lead rows' 1-year clear (2026-12-27) runs inside startAttempt's purge, before its insert: no ABC count, so its
  // mock entry is left out; every other entry stays.
  const log = env.JOIN_DB.log.filter((x) => x !== 'lead-purge'); const key = `abc:${detroitDate()}`;
  assert.ok(env.JOIN_DB.log.includes('lead-purge'));
  const insertAt = log.indexOf('insert');
  assert.ok(insertAt > 0);
  assert.equal(log[insertAt - 1], `read:${key}`);                              // the gate, right before the lock
  const after = log.slice(insertAt + 1).filter((x) => x.endsWith(`:${key}`));
  assert.deepEqual(after, [`bump:${key}`]);                                    // the POST's own count, nothing else
  assert.equal(abcPosts().length, 1);
  const abcFetches = calls.filter((c) => c.url.startsWith('https://api.abcfinancial.com/')).length;
  assert.equal(env.JOIN_DB.counters.get(key), abcFetches);                     // every ABC fetch counted once
});

test('agreement: the cap reached at the gate stops the sale before any record or lock, with no POST', async () => {
  mockAbc(routes(OK));
  const env = { ...READY(), ABC_DAILY_CAP: '300' };
  const key = `abc:${detroitDate()}`;
  const abcFetches = () => calls.filter((c) => c.url.startsWith('https://api.abcfinancial.com/')).length;
  await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');   // the plan list saved, so the sale reads it from D1
  // The sale's fresh plan read (a sale read: the full cap) takes the count to the cap exactly; the gate then refuses.
  env.JOIN_DB.counters.set(key, 299);
  const before = abcFetches();
  const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, 'busy');
  assert.equal(env.JOIN_DB.log.includes('insert'), false);
  assert.equal(env.JOIN_DB.attempts.size, 0);
  assert.equal(abcPosts().length, 0);
  assert.equal(abcFetches(), before + 1);                                      // the fresh plan read only
  assert.equal(env.JOIN_DB.counters.get(key), 300);
});

// ---------------------------------------------------------------- the ABC meter (CTO, 2026-12-18)
// Every real ABC fetch is counted once, in server/abc.js call(): reads held to the full cap by a conditional +1, writes
// counted and never refused there. Fakes only: no request here reaches ABC.
const AKEY = () => `abc:${detroitDate()}`;
const meterEnv = (n, extra = {}) => { const e = { ...LIVE, JOIN_DB: new FakeD1(), ABC_DAILY_CAP: '300', ...extra }; if (n !== null) e.JOIN_DB.counters.set(AKEY(), n); return e; };
// A fetch that answers from a list in order (a number is an HTTP status with an empty body; 'net' throws).
function seqFetch(seq) {
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body });
    const s = seq.length ? seq.shift() : 200;
    if (s === 'net') throw new TypeError('network');
    return new Response(JSON.stringify({ status: { message: 'success' } }), { status: s });
  };
}

test('meter: a read that fails once then succeeds counts 2 (the retry is a billed hit)', async () => {
  seqFetch([503, 200]);
  const env = meterEnv(10);
  const r = await abcGet(env, '9554', '/clubs');
  assert.equal(r.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(env.JOIN_DB.counters.get(AKEY()), 12);   // cap count +2
  // A network failure retries the same way.
  calls = []; seqFetch(['net', 200]);
  assert.equal((await abcGet(env, '9554', '/clubs')).ok, true);
  assert.equal(calls.length, 2);
  assert.equal(env.JOIN_DB.counters.get(AKEY()), 14);
});

test('meter: a read at the cap never fetches; a retry that would pass the cap is refused', async () => {
  seqFetch([]);
  const at = meterEnv(300);
  await assert.rejects(abcGet(at, '9554', '/clubs'), CapReached);
  await assert.rejects(abcGetOnce(at, '9554', '/members'), CapReached);
  assert.equal(calls.length, 0);
  assert.equal(at.JOIN_DB.counters.get(AKEY()), 300);
  assert.ok(at.JOIN_DB.log.includes(`meter-refused:${AKEY()}`));
  // One call left: the first try is counted (300) and fetched; its retry is refused, not fetched.
  seqFetch([503, 200]);
  const edge = meterEnv(299);
  await assert.rejects(abcGet(edge, '9554', '/clubs'), CapReached);
  assert.equal(calls.length, 1);
  assert.equal(edge.JOIN_DB.counters.get(AKEY()), 300);
  // A first count of the day (no row yet) is a read like any other.
  calls = []; seqFetch([200]);
  const first = meterEnv(null);
  assert.equal((await abcGet(first, '9554', '/clubs')).ok, true);
  assert.equal(first.JOIN_DB.counters.get(AKEY()), 1);
});

test('meter: only a write can push the count past the cap; a write is counted and never refused', async () => {
  seqFetch([200]);
  const env = meterEnv(300);
  const r = await abcPost(env, '9554', '/members/agreements', { x: 1 });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(env.JOIN_DB.counters.get(AKEY()), 301);
  // And a read after it still never fetches.
  await assert.rejects(abcGet(env, '9554', '/clubs'), CapReached);
  assert.equal(calls.length, 1);
  assert.equal(env.JOIN_DB.counters.get(AKEY()), 301);
});

test('meter: no POST is ever retried; a failing POST makes exactly one fetch', async () => {
  for (const fail of [500, 503, 'net']) {
    calls = []; seqFetch([fail, 200, 200]);
    const env = meterEnv(0);
    const r = await abcPost(env, '9554', '/members/agreements', { x: 1 });
    assert.equal(r.ok, false, String(fail));
    assert.equal(calls.length, 1, `${fail}: one fetch`);
    assert.equal(env.JOIN_DB.counters.get(AKEY()), 1, `${fail}: counted once`);
  }
  // A failing sale end to end: one agreement POST, no second.
  calls = [];
  mockAbc([...routes({ status: 500, body: {} })]);
  await handleJoin(req('/api/join/agreement', SALE()), READY(), 'agreement');
  assert.equal(abcPosts().length, 1);
  // In the source: only abcGet retries, and abcPost is one call().
  const src = readFileSync(new URL('../server/abc.js', import.meta.url), 'utf8');
  assert.match(src, /export function abcPost\(env, club, path, body, timeoutMs = WRITE_TIMEOUT_MS\) \{\n  return call\(env, club, path, \{ method: 'POST', body: JSON\.stringify\(body\) \}, timeoutMs\);\n\}/);
  assert.equal((src.match(/await call\(/g) || []).length, 3, 'abcGet (try and retry) and abcGetOnce');
});

test('meter: the count increment failing makes a read fail closed (no fetch) and lets a write through, logged', async () => {
  const failing = () => {
    const db = new FakeD1(); const orig = db.prepare.bind(db);
    db.prepare = (sql) => (/INSERT INTO join_counters/.test(sql) ? { bind: (...a) => (/^abc:/.test(String(a[0])) ? { first: async () => { throw new Error('D1 down'); } } : orig(sql).bind(...a)) } : orig(sql));
    return db;
  };
  seqFetch([200]);
  const env = { ...LIVE, JOIN_DB: failing() };
  await assert.rejects(abcGet(env, '9554', '/clubs'), CapReached);
  assert.equal(calls.length, 0);
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  try { assert.equal((await abcPost(env, '9554', '/members/agreements', { x: 1 })).ok, true); } finally { console.log = orig; }
  assert.equal(calls.length, 1);
  assert.deepEqual(logs, ['uncounted ABC write']);
});

test('meter: a sale after its lock goes ahead when its count fails, with "uncounted ABC write"', async () => {
  mockAbc(routes(OK));
  const env = READY(); const db = env.JOIN_DB; const orig = db.prepare.bind(db);
  // Only the write's unconditional abc count fails; the gate read and the fresh read's conditional count work.
  db.prepare = (sql) => (/INSERT INTO join_counters/.test(sql) && !/WHERE n < \?2/.test(sql)
    ? { bind: (...a) => (/^abc:/.test(String(a[0])) ? { first: async () => { throw new Error('D1 down'); } } : orig(sql).bind(...a)) } : orig(sql));
  const logs = []; const origLog = console.log; console.log = (...a) => logs.push(a.join(' '));
  let d;
  try { d = await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json(); } finally { console.log = origLog; }
  assert.equal(d.state, 'created');
  assert.equal(abcPosts().length, 1);
  assert.ok(logs.includes('uncounted ABC write'));
});

test('meter: no meter registered makes a read fail closed and lets a write through, logged', async () => {
  seqFetch([200]);
  const env = meterEnv(0);
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  setAbcMeter(null);
  try {
    await assert.rejects(abcGet(env, '9554', '/clubs'), CapReached);
    assert.equal(calls.length, 0);
    assert.equal((await abcPost(env, '9554', '/members/agreements', { x: 1 })).ok, true);
    assert.equal(calls.length, 1);
  } finally { setAbcMeter(meterAbc); console.log = orig; }
  assert.deepEqual(logs, ['uncounted ABC write']);
  assert.equal(env.JOIN_DB.counters.get(AKEY()), 0);
  // server/join.js registers its meter once, at load.
  assert.match(readFileSync(new URL('../server/join.js', import.meta.url), 'utf8'), /\nsetAbcMeter\(meterAbc\);\n/);
});

test('meter: the count failing on a plan read gives the saved list as stale (the budget answer), no ABC call', async () => {
  mockAbc(routes(OK));
  const env = READY();
  await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');     // saved
  env.JOIN_DB.planCache.get(planCacheKey('9554')).saved_at = new Date(Date.now() - 3 * 24 * 3600e3).toISOString();
  const db = env.JOIN_DB; const orig = db.prepare.bind(db);
  db.prepare = (sql) => (/WHERE n < \?2/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('D1 down'); } }) } : orig(sql));
  const before = calls.length;
  const r = await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.stale, true);
  assert.ok(d.plans.length > 0);
  assert.equal(calls.length, before);
  assert.ok([...db.counters.keys()].some((k) => k.startsWith('plancache_stale:cap:')));
});

// ---------------------------------------------------------------- x-abc-calls and /version (CTO, 2026-12-18)
const abcOnly = (list = calls) => list.filter((c) => c.url.startsWith('https://api.abcfinancial.com/'));

test('x-abc-calls: a read that fails once then succeeds shows 2, the same as the cap count', async () => {
  let n = 0;
  // (Was read through GET /api/join/terms, removed 2026-12-19; now through the plan list read.)
  mockAbc([[/\/clubs\/plans\/d088/, () => (n++ === 0 ? { status: 503, body: {} } : { paymentPlan: { ...withYearly(SAMPLE.detail[MTM_ID]), planValidation: 5 } })],
    [/\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: MTM_ID }] }], [/\/clubs$/, { status: { message: 'success' }, club: {} }]]);
  const env = { ...LIVE, JOIN_DB: new FakeD1() };
  const r = await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  assert.equal(abcOnly().filter((c) => /\/clubs\/plans\/d088/.test(c.url)).length, 2);   // the failed read and its retry
  assert.equal(r.headers.get('x-abc-calls'), String(abcOnly().length));
  assert.equal(env.JOIN_DB.counters.get(AKEY()), abcOnly().length);   // one increment feeds both
});

test('x-abc-calls: every reply carries it, the integer only; it equals the ABC fetches of that request', async () => {
  mockAbc(routes(OK));
  const env = READY();
  const replies = [
    await handleJoin(req('/api/join/plans?club=9554'), env, 'plans'),                       // reads ABC
    await handleJoin(req('/api/join/plans?club=9554'), env, 'plans'),                       // the saved list: 0
    await handleJoin(req('/api/join/plans?club=9554'), {}, 'plans'),                        // switched off: 404
    await handleJoin(req('/api/join/plans?club=nope'), env, 'plans'),                       // bad club: 400
    await handleJoin(req('/api/join/plans?club=9554'), { ...LIVE, JOIN_DB: new FakeD1(), ABC_DAILY_CAP: '1' }, 'plans'),   // busy: 503
    await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement'),                // a sale
  ];
  for (const r of replies) assert.match(r.headers.get('x-abc-calls') || '', /^\d+$/, `status ${r.status}`);
  const first = Number(replies[0].headers.get('x-abc-calls'));
  assert.ok(first > 1);
  assert.equal(replies[1].headers.get('x-abc-calls'), '0');
  assert.equal(replies[2].headers.get('x-abc-calls'), '0');
  assert.equal(replies[4].headers.get('x-abc-calls'), '0');
  assert.equal(Number(first + Number(replies[5].headers.get('x-abc-calls'))), abcOnly().length);
  assert.equal(env.JOIN_DB.counters.get(AKEY()), abcOnly().length);
  // The other headers are kept.
  assert.equal(replies[0].headers.get('cache-control'), 'no-store');
  // The header is set in exactly two places, from the tally and as the literal 0 (no other detail can reach it).
  const src = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.deepEqual(src.match(/headers\.set\('x-abc-calls', .*\);/g), ["headers.set('x-abc-calls', '0');", "headers.set('x-abc-calls', String(tally.n));"]);
});

test('x-abc-calls: two requests at once each count only their own fetches', async () => {
  // Every ABC answer waits a tick, so the two requests' fetches interleave.
  mockAbc([[/\/clubs\/plans\/[0-9a-f]{32}$/, async (u) => { await new Promise((r) => setTimeout(r, 1)); return /d088/.test(u) ? { paymentPlan: { ...withYearly(SAMPLE.detail[MTM_ID]), planValidation: 5 } } : { status: 404, body: {} }; }],
    [/\/clubs$/, async () => { await new Promise((r) => setTimeout(r, 1)); return { status: { message: 'success' }, club: {} }; }]]);
  const env = READY();
  // Wayne's plan list read (GET /api/join/terms, used here before, was removed 2026-12-19).
  const [a, b] = await Promise.all([
    handleJoin(req('/api/join/plans?club=9554'), env, 'plans'),
    handleJoin(req('/api/join/plans?club=9553'), env, 'plans'),
  ]);
  const of = (club) => abcOnly().filter((c) => c.url.includes(`/rest/${club}/`)).length;
  assert.ok(of('9554') > 1 && of('9553') >= 1);
  assert.equal(a.headers.get('x-abc-calls'), String(of('9554')));
  assert.equal(b.headers.get('x-abc-calls'), String(of('9553')));
  assert.equal(env.JOIN_DB.counters.get(AKEY()), of('9554') + of('9553'));
  // The tally lives on each request's own env copy, never on the env passed in or in module state.
  assert.equal(env.abcTally, undefined);
});

test('/version: answered before every switch, no ABC, no database, no-store, x-abc-calls 0', async () => {
  globalThis.fetch = async () => { throw new Error('no fetch for /version'); };
  const db = new Proxy({}, { get() { throw new Error('no database for /version'); } });
  const ID = 'c'.repeat(40);
  for (const env of [{}, { JOIN_BUILD_ID: ID }, { JOIN_ENABLED: 'true', JOIN_DB: db, ABC_APP_ID: 'i', ABC_APP_KEY: 'k', JOIN_BUILD_ID: ID }]) {
    const r = await handleJoin(req('/api/join/version'), env, 'version');
    assert.equal(r.status, 200);
    // termsVersion: the key-terms version this Worker accepts, for deploy-live.py --joining-on (2026-12-19).
    assert.deepEqual(await r.json(), { build: env.JOIN_BUILD_ID ? ID : '', termsVersion: TV });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-abc-calls'), '0');
  }
  // Only a full 40-character hash is answered; anything else is "" (the deploy's check then fails).
  for (const bad of ['abc1234', 'C'.repeat(40), `${ID}\n`, 'x'.repeat(40)]) {
    assert.deepEqual(await (await handleJoin(req('/api/join/version'), { JOIN_BUILD_ID: bad }, 'version')).json(), { build: '', termsVersion: TV }, JSON.stringify(bad));
  }
  const post = await handleJoin(req('/api/join/version', {}), { JOIN_BUILD_ID: ID }, 'version');
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('x-abc-calls'), '0');
  // Routed on the test site's Worker, and answered first in handleJoin.
  assert.match(readFileSync(new URL('../deploy/worker.js', import.meta.url), 'utf8'), /\\\/api\\\/join\\\/\(version\|plans\|prices\|offer\|paypage\|agreement\|prospect\)/);   // no 'terms' since 2026-12-19; offer (the home banner) since 2026-12-27
  const src = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.match(src, /export async function handleJoin\(request, env, action, ctx\) \{\n  if \(action === 'version'\) return versionReply\(request, env\);\n/);
});

test('meter: a plan read starting at cap - reserve - 1 finishes and runs into the reserve (pinned, CTO)', async () => {
  mockAbc(routes(OK));
  const env = { ...READY(), ABC_DAILY_CAP: '300', ABC_SALE_RESERVE: '200' };
  env.JOIN_DB.counters.set(AKEY(), 99);                                 // one under the step check's 100
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.equal(d.stale, undefined);                                    // a fresh read, not the saved copy
  const abcFetches = calls.filter((c) => c.url.startsWith('https://api.abcfinancial.com/')).length;
  assert.ok(abcFetches > 1);
  assert.equal(env.JOIN_DB.counters.get(AKEY()), 99 + abcFetches);    // every fetch counted
  assert.ok(env.JOIN_DB.counters.get(AKEY()) > 300 - 200, 'into the reserve');
  // At 100 the step check stops it: no ABC call.
  const env2 = { ...READY(), ABC_DAILY_CAP: '300', ABC_SALE_RESERVE: '200' };
  env2.JOIN_DB.counters.set(AKEY(), 100);
  const before = calls.length;
  assert.equal((await handleJoin(req('/api/join/plans?club=9554'), env2, 'plans')).status, 503);
  assert.equal(calls.length, before);
});

test('agreement: Senior plan refused under 59, before anything reaches ABC', async () => {
  const SENIOR = '4b6afc41172043bba62f3908097a35ca';
  // Senior's typed $29 on every dues schedule and the first-month line, so the price guard passes and the age rule decides.
  const base = withYearly(SAMPLE.detail[MTM_ID]);
  const detail = { ...base, planId: SENIOR, planName: 'Senior - 12 Months Term', agreementTerm: 'Installment', termInMonths: 12, planValidation: 5,
    downPayments: base.downPayments.map((d) => (/^first month/i.test(d.name) ? { ...d, total: '29.00' } : d)),
    schedules: base.schedules.map((s) => (s.profitCenter === 'Dues' ? { ...s, scheduleAmount: '29.00' } : s)),
    renewalInformation: { term: 'Auto Renew to Open', paymentAmount: '29.00', renewalFrequency: 'Monthly' } };
  assert.deepEqual(priceOff(normalizePlan(detail), '9554'), []);
  mockAbc([[/challenges\.cloudflare\.com/, { success: true }], [/api\.resend\.com/, { id: 'email' }],
    [/\/clubs\/plans\/4b6afc/, { paymentPlan: detail }], [/\/clubs$/, { status: { message: 'success' }, club: {} }], [/\/members\/agreements$/, OK]]);
  const sale = { ...SALE(), planId: SENIOR, shownSummary: planSummary(normalizePlan(detail)) };   // SALE's member was born 1990
  const r = await handleJoin(req('/api/join/agreement', sale), READY(), 'agreement');
  const d = await r.json();
  assert.equal(d.error, 'plan_age');
  assert.equal(d.minAge, 59);
  assert.equal(abcPosts().length, 0);
});

test('lock: a bank-draft transaction id can never be used twice', async () => {
  const db = new FakeD1();
  const m = { firstName: 'A', lastName: 'B', email: 'a@example.com', cellPhone: '3135550100' };
  const D = '9'.repeat(32);
  assert.equal((await startAttempt(db, { tx: '1'.repeat(32), draftTx: D, club: '9554', planId: 'p1', member: m })).ok, true);
  const again = await startAttempt(db, { tx: '2'.repeat(32), draftTx: D, club: '9554', planId: 'p2', member: { ...m, email: 'c@example.com' } });
  assert.deepEqual(again, { ok: false, reason: 'duplicate_tx' });
  assert.equal(db.attempts.get('1'.repeat(32)).draft_tx, D);
  assert.equal((await startAttempt(db, { tx: '3'.repeat(32), club: '9554', planId: 'p3', member: m })).ok, true);   // no draft: NULL
});

test('contacts cleared after 1 year, source data kept; newer sign-ups untouched', async () => {
  const db = new FakeD1();
  const m = { firstName: 'Old', lastName: 'Member', email: 'old@example.com', cellPhone: '3135550100' };
  const then = new Date('2025-12-01T12:00:00Z');
  await startAttempt(db, { tx: '4'.repeat(32), club: '9554', planId: 'p', member: m, tracking: { source: { utm_source: 'flyer' } }, now: then });
  db.attempts.get('4'.repeat(32)).state = 'created';
  await startAttempt(db, { tx: '7'.repeat(32), club: '9554', planId: 'r', member: { ...m, email: 'stuck@example.com' }, now: then });   // left in check
  db.attempts.get('7'.repeat(32)).state = 'check';
  await startAttempt(db, { tx: '5'.repeat(32), club: '9554', planId: 'p', member: { ...m, email: 'new@example.com' }, now: new Date('2026-11-30T12:00:00Z') });
  await startAttempt(db, { tx: '6'.repeat(32), club: '9554', planId: 'q', member: { ...m, email: 'x@example.com' }, now: new Date('2026-12-16T12:00:00Z') });
  const old = db.attempts.get('4'.repeat(32));
  assert.deepEqual([old.first_name, old.last_name, old.email, old.phone, old.email_hash, old.email_sha256, old.phone_sha256], ['', '', '', '', '', '', '']);
  assert.equal(old.utm_source, 'flyer');
  assert.equal(db.attempts.get('7'.repeat(32)).email, 'stuck@example.com');   // waiting on a staff check: kept
  assert.equal(db.attempts.get('5'.repeat(32)).email, 'new@example.com');   // under a year old
});

test('purge Worker: the weekly run clears year-old contacts', async () => {
  const { default: purgeWorker } = await import('../deploy/purge-worker.js');
  const db = new FakeD1();
  await startAttempt(db, { tx: '8'.repeat(32), club: '9554', planId: 'p', member: { firstName: 'A', lastName: 'B', email: 'a@example.com', cellPhone: '3135550100' }, now: new Date('2024-01-01T00:00:00Z') });
  db.attempts.get('8'.repeat(32)).state = 'created';
  const waits = [];
  await purgeWorker.scheduled({}, { JOIN_DB: db }, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(db.attempts.get('8'.repeat(32)).email, '');
});

test('purge Worker (live): the 15-minute cron runs the follow-up check, one sign-up per run, and never the purge', async () => {
  const { default: liveWorker, RECONCILE_CRON, RECONCILE_PER_RUN } = await import('../deploy/purge-worker.js');
  assert.equal(RECONCILE_CRON, '*/15 * * * *');
  assert.equal(RECONCILE_PER_RUN, 1);
  const env = READY();
  const old = new Date(Date.now() - 20 * 60 * 1000);
  await startAttempt(env.JOIN_DB, { tx: '1'.repeat(32), club: '9554', planId: MTM_ID, member: MEMBER, now: old });
  await startAttempt(env.JOIN_DB, { tx: '2'.repeat(32), club: '9554', planId: 'p2', member: { ...MEMBER, email: 'b@example.com' }, now: old });
  // A year-old settled row: only the weekly cron may clear it.
  await startAttempt(env.JOIN_DB, { tx: '9'.repeat(32), club: '9554', planId: 'p9', member: { ...MEMBER, email: 'y@example.com' }, now: new Date('2024-01-01T00:00:00Z') });
  env.JOIN_DB.attempts.get('9'.repeat(32)).state = 'created';
  mockAbc([[/api\.resend\.com/, { id: 'email' }], [/\/members\?/, { status: { message: 'success' }, members: [] }]]);
  const waits = [];
  await liveWorker.scheduled({ cron: '*/15 * * * *' }, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(calls.filter((c) => c.url.includes('/members?')).length, 1);   // one sign-up, one read
  assert.equal(env.JOIN_DB.attempts.get('1'.repeat(32)).recon_result, 'none');
  assert.equal(env.JOIN_DB.attempts.get('2'.repeat(32)).recon_at, undefined); // next run
  assert.equal(env.JOIN_DB.attempts.get('9'.repeat(32)).email, 'y@example.com');   // no purge on this cron
  assert.equal(calls.some((c) => c.method === 'POST' && c.url.includes('abcfinancial')), false);
  // The weekly cron: the purge, and no ABC call.
  const before = calls.length; const w2 = [];
  await liveWorker.scheduled({ cron: '0 9 * * 1' }, env, { waitUntil: (p) => w2.push(p) });
  await Promise.all(w2);
  assert.equal(env.JOIN_DB.attempts.get('9'.repeat(32)).email, '');
  assert.equal(calls.length, before);
});

test('counters: ip rows go after 2 days, daily rows after 90; others kept', async () => {
  const db = new FakeD1();
  for (const k of ['ip:aaa:plans:2026-12-13T10', 'ip:bbb:plans:2026-12-15T10', 'abc:2026-09-01', 'abc:2026-12-01',
    'plancache_write:2026-09-01', 'plancache_err:write:x:2026-12-10', 'other:2020-01-01']) db.counters.set(k, 1);
  await purgeOldCounters(db, new Date('2026-12-16T12:00:00Z'));
  assert.deepEqual([...db.counters.keys()].sort(), ['abc:2026-12-01', 'ip:bbb:plans:2026-12-15T10', 'other:2020-01-01', 'plancache_err:write:x:2026-12-10']);
});

test('visitor key: the IP is hashed with the secret salt', async () => {
  const r = new Request('https://hype.test/', { headers: { 'CF-Connecting-IP': '203.0.113.9' } });
  const now = new Date('2026-12-16T12:00:00Z');
  const a = await visitorKey(r, 'plans', now, 'salt-a'); const b = await visitorKey(r, 'plans', now, 'salt-b');
  assert.notEqual(a, b);
  assert.match(a, /^ip:[0-9a-f]{24}:plans:2026-12-16T12$/);
});

// ---------------------------------------------------------------- Meta Conversions API
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const META_ENV = { META_CAPI_ENABLED: 'true', META_PIXEL_ID: '123456789012345', META_CAPI_TOKEN: 'tok' };
const GRANTED = { consent_ad_user_data: 'granted', fbc: 'fb.1.1700000000000.AbC', fbp: 'fb.1.1700000000000.123456' };

test('Meta: normalization matches Meta docs (examples from Meta), Gmail dots kept', async () => {
  assert.equal(metaEmail(' John_Smith@gmail.com '), 'john_smith@gmail.com');
  assert.equal(await sha(metaEmail('John_Smith@gmail.com')), '62a14e44f765419d10fea99367361a727c12365e2520f32218d505ed9aa0f62f');
  assert.equal(metaPhone('(650)555-1212'), '16505551212');
  assert.equal(await sha(metaPhone('(650)555-1212')), 'e323ec626319ca94ee8bff2e4c87cf613be6ea19919ed1364124e16807ab3176');
  assert.equal(metaPhone('+1 313 555 0100'), '13135550100');
  assert.equal(metaEmail('Te.St@Gmail.com'), 'te.st@gmail.com');   // Google's rule would drop the dot; Meta's doesn't
});

test('Meta opt-out (B): denied and GPC skip, switch off skips, no secrets skip; nothing is sent', async () => {
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  const base = { eventId: 'a'.repeat(20), value: 25, member: MEMBER };
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, tracking: { ...GRANTED, consent_ad_user_data: 'denied' } }), 'skipped:denied');
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, tracking: GRANTED, gpc: true }), 'skipped:gpc');
  const { META_CAPI_ENABLED, ...off } = META_ENV;
  assert.equal(await sendMetaPurchase(off, { ...base, tracking: GRANTED }), 'skipped:disabled');
  assert.equal(await sendMetaPurchase({ ...off, META_CAPI_ENABLED: 'false' }, { ...base, tracking: GRANTED }), 'skipped:disabled');
  assert.equal(await sendMetaPurchase({ META_CAPI_ENABLED: 'true' }, { ...base, tracking: GRANTED }), 'skipped:not_configured');
  assert.equal(calls.length, 0);
});

test('Meta fields (counsel\'s PASS set): hashed email, phone, name, city, state, ZIP, country, plus fbc, fbp, IP, user agent; nothing else', async () => {
  assert.deepEqual(META_USER_FIELDS, ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country', 'fbc', 'fbp', 'client_ip_address', 'client_user_agent']);
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  // Everything the sale could hand over, including what must never go: name, address, birthday, gender, ABC's id.
  const member = { ...MEMBER, firstName: 'Mary-Jane', lastName: "O'Brien", birthday: '1990-04-05', gender: 'Female',
    address: { addressLine1: '23302 W. Warren Ave.', city: 'Dearborn Heights', state: 'MI', zipCode: '48127' } };
  assert.equal(await sendMetaPurchase(META_ENV, { eventId: 'a'.repeat(20), value: 25, member, memberId: 'E'.repeat(32), tracking: GRANTED, ip: '203.0.113.9', userAgent: 'UA/1' }), 'sent');
  const ev = JSON.parse(calls[0].body).data[0];
  const u = ev.user_data;
  assert.deepEqual(Object.keys(u).sort(), [...META_USER_FIELDS].sort());
  assert.deepEqual(u.em, [await sha(metaEmail(MEMBER.email))]);
  assert.deepEqual(u.ph, [await sha('13135550100')]);
  assert.deepEqual(u.fn, [await sha('maryjane')]);          // Meta: lower case, punctuation removed
  assert.deepEqual(u.ln, [await sha('obrien')]);
  assert.deepEqual(u.ct, [await sha('dearbornheights')]);   // Meta: no spaces
  assert.deepEqual(u.st, [await sha('mi')]);
  assert.deepEqual(u.zp, [await sha('48127')]);
  assert.deepEqual(u.country, [await sha('us')]);
  for (const k of ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country']) assert.match(u[k][0], /^[0-9a-f]{64}$/, k);
  assert.deepEqual(Object.keys(ev).sort(), ['action_source', 'custom_data', 'event_id', 'event_name', 'event_source_url', 'event_time', 'user_data']);
  assert.deepEqual(ev.custom_data, { value: 25, currency: 'USD' });
  const raw = JSON.stringify(ev).replace(/"[0-9a-f]{64}"/g, '"#"');   // the hashes out, so digits in them can't match
  // Never plain: name, address, street, birthday, gender, ABC's member id, an external_id.
  for (const bad of ['Mary', 'mary', 'Brien', 'Dearborn', 'dearborn', '48127', 'Warren', '23302', '1990', 'Female', 'e'.repeat(32), 'E'.repeat(32), '"mi"', '"us"', 'external_id', 'birthday', 'gender', '"db"', '"ge"']) {
    assert.equal(raw.includes(bad), false, bad);
  }
  // With no address, click ids, IP or browser: only what there is (country always), never a stand-in.
  calls.length = 0;
  assert.equal(await sendMetaPurchase(META_ENV, { eventId: 'b'.repeat(20), value: 25, member: MEMBER, tracking: {} }), 'sent');
  assert.deepEqual(Object.keys(JSON.parse(calls[0].body).data[0].user_data).sort(), ['country', 'em', 'fn', 'ln', 'ph']);
  // ABC's member id and any external id stay out of the code.
  const src = readFileSync(new URL('../server/joinstore.js', import.meta.url), 'utf8');
  for (const gone of ['metaExternalId', 'user.external_id']) assert.equal(src.includes(gone), false, gone);
  const js = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.equal(/sendMetaPurchase\(env, \{[^}]*memberId/.test(js), false, "ABC's member id is passed to Meta");
});

test('ad link tags (ruling 4): utm_id, ad_network, ad_device, ad_match are kept (capped at 200) and never reach Meta or the ads event', async () => {
  const TAGS = { utm_id: '21987654321', ad_network: 'g', ad_device: 'm', ad_match: 'e' };
  const t = cleanTracking({ ...TAGS, utm_source: 'google', utm_medium: 'cpc' });
  for (const [k, v] of Object.entries(TAGS)) assert.equal(t[k], v, k);
  assert.equal(cleanTracking({ utm_id: 'x'.repeat(300) }).utm_id.length, 200);
  assert.equal(cleanTracking({ ad_match: 'a\u0000b' }).ad_match.includes('\u0000'), false);
  // Meta's server event: none of them, by name or value, even when the tracking carries them.
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  assert.equal(await sendMetaPurchase(META_ENV, { eventId: 'c'.repeat(20), value: 25, member: MEMBER, tracking: { ...GRANTED, ...t } }), 'sent');
  const raw = calls[0].body;
  for (const bad of ['utm_id', 'ad_network', 'ad_device', 'ad_match', '21987654321', 'utm_']) assert.equal(raw.includes(bad), false, bad);
  // The ads purchase event: value, currency, event id only.
  assert.deepEqual(Object.keys(adsPurchaseParams('d'.repeat(20), { dueToday: { total: 2500 } })), ['value', 'currency', 'event_id']);
  // Browser, lead forms and the sign-up keep the same list.
  const lead = readFileSync(new URL('../server/lead.js', import.meta.url), 'utf8');
  const analytics = readFileSync(new URL('../src/components/Analytics.astro', import.meta.url), 'utf8');
  for (const k of Object.keys(TAGS)) {
    assert.ok(lead.includes(`'${k}'`), `lead.js ${k}`);
    assert.ok(analytics.includes(`'${k}'`), `Analytics.astro ${k}`);
  }
});

test('Meta value: the amount paid today (saleValue); an unreadable value sends nothing (skipped:no_value)', async () => {
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  for (const bad of [undefined, null, '25', NaN, Infinity, -1]) {
    assert.equal(await sendMetaPurchase(META_ENV, { eventId: 'a'.repeat(20), value: bad, member: MEMBER, tracking: {} }), 'skipped:no_value', String(bad));
  }
  assert.equal(calls.length, 0);
  assert.equal(saleValue(MTM), MTM.dueToday.total / 100);
  assert.equal(saleValue({ dueToday: { total: 0 } }), 0);
  for (const p of [null, {}, { dueToday: {} }, { dueToday: { total: '100' } }, { dueToday: { total: -5 } }, { dueToday: { total: 1.5 } }]) assert.equal(saleValue(p), null);
  const js = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.match(js, /eventId, value: saleValue\(plan\), member: v\.member, tracking: clean,/);
  assert.equal(/memberId: outcome\.memberId[^\n]*tracking: clean/.test(js), false, "ABC's member id is passed to Meta");
});

test('Meta extra fields: the same skips as before (opt-out, GPC, denied, under 18, insurance, switch off)', async () => {
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  const base = { eventId: 'a'.repeat(20), value: 25, member: { ...MEMBER, address: { city: 'Wayne', state: 'MI', zipCode: '48184' } }, memberId: 'e'.repeat(32), tracking: GRANTED };
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, optOut: true }), 'skipped:optout');
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, gpc: true }), 'skipped:gpc');
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, minor: true }), 'skipped:minor');
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, insurance: true }), 'skipped:insurance');
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, tracking: { consent_ad_user_data: 'denied' } }), 'skipped:denied');
  assert.equal(await sendMetaPurchase({ ...META_ENV, META_CAPI_ENABLED: 'false' }, base), 'skipped:disabled');
  assert.equal(calls.length, 0);
});

test('Meta opt-out (B): blank consent sends, granted sends', async () => {
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  const base = { eventId: 'a'.repeat(20), value: 25, member: MEMBER };
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, tracking: {} }), 'sent');
  assert.equal(await sendMetaPurchase(META_ENV, { ...base, tracking: { consent_ad_user_data: 'granted' } }), 'sent');
  assert.equal(calls.length, 2);
});

test('Meta: a sale sends one Purchase whose value is the amount paid today, and saves sent', async () => {
  mockAbc([...routes({ ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }), [/\/notes$/, { status: { message: 'success' } }],
    [/graph\.facebook\.com/, { events_received: 1 }]]);
  const env = { ...READY(), ...META_ENV, JOIN_EVENT_SALT: 'pepper' };
  const sale = { ...SALE(), heard: { key: 'other', other: 'My cousin Sam' }, page: { ...GRANTED, page_path: '/join/' } };
  const r = new Request('https://hype.test/api/join/agreement', { method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', 'User-Agent': 'TestAgent/1' }, body: JSON.stringify(sale) });
  const d = await (await handleJoin(r, env, 'agreement')).json();
  assert.equal(d.state, 'created');
  const sent = calls.filter((c) => c.url.includes('graph.facebook.com'));
  assert.equal(sent.length, 1);
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.equal(row.meta_state, 'sent');
  assert.ok(Number.isInteger(row.due_today));
  assert.deepEqual(JSON.parse(sent[0].body).data[0].custom_data, { value: row.due_today / 100, currency: 'USD' });
});

test('Meta: one Purchase with the GA4 id, hashed contact only; the token never in the URL', async () => {
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  const ID = 'c'.repeat(20);
  assert.equal(await sendMetaPurchase(META_ENV, { eventId: ID, value: 25, member: MEMBER, tracking: GRANTED, ip: '203.0.113.9', userAgent: 'TestAgent/1', sourceUrl: 'https://hype.test/join/' }), 'sent');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/graph\.facebook\.com\/v27\.0\/123456789012345\/events$/);
  const ev = JSON.parse(calls[0].body).data[0];
  assert.equal(ev.event_name, 'Purchase');
  assert.equal(ev.event_id, ID);                                // the page uses the same id as its GA4 transaction_id
  assert.deepEqual(ev.user_data.em, [await sha(metaEmail(MEMBER.email))]);
  assert.deepEqual(ev.user_data.ph, [await sha('13135550100')]);
  assert.equal(ev.user_data.client_ip_address, '203.0.113.9');
  assert.equal(ev.user_data.client_user_agent, 'TestAgent/1');
  assert.equal(ev.user_data.fbc, GRANTED.fbc);
  const outside = JSON.stringify({ ...ev, user_data: undefined });
  for (const bad of [MEMBER.email, MEMBER.firstName, MEMBER.lastName, MEMBER.cellPhone, 'e'.repeat(32), TX32]) assert.equal(outside.includes(bad), false, bad);
});

const SALE_WITH = (env, headers = {}, body = SALE()) => handleJoin(new Request('https://hype.test/api/join/agreement',
  { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }), env, 'agreement');
const META_ROUTES = () => [...routes({ ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }), [/\/notes$/, { status: { message: 'success' } }],
  [/graph\.facebook\.com/, { events_received: 1 }]];

test('privacy choices: the hype_dns=1 cookie skips Meta (skipped:optout) and saves opt_out = 1, ads_upload_ok = 0', async () => {
  mockAbc(META_ROUTES());
  const env = { ...READY(), ...META_ENV };
  assert.equal((await (await SALE_WITH(env, { Cookie: '_ga=GA1.1.1.2; hype_dns=1' })).json()).state, 'created');
  assert.equal(calls.filter((c) => c.url.includes('graph.facebook.com')).length, 0);
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.deepEqual([row.opt_out, row.ads_upload_ok, row.meta_state], [1, 0, 'skipped:optout']);
});

test('minors: anyone on the agreement under 18 skips Meta (skipped:minor), has_minor = 1, ads_upload_ok = 0', async () => {
  mockAbc(META_ROUTES());
  const env = { ...READY(), ...META_ENV };
  await SALE_WITH(env, {}, { ...SALE(), member: { ...MEMBER, birthday: `${new Date().getFullYear() - 17}-01-01` } });   // 17 all year
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.deepEqual([row.has_minor, row.ads_upload_ok, row.meta_state], [1, 0, 'skipped:minor']);
  assert.equal(calls.filter((c) => c.url.includes('graph.facebook.com')).length, 0);
});

test('minors: a parent buying for a child sends nothing to Meta, not even the parent\'s details', async () => {
  const fam = { ...withYearly(SAMPLE.detail[MTM_ID]), additionalMembersAllowed: '1' };
  mockAbc([[/\/clubs\/plans\/d088/, { paymentPlan: { ...fam, planValidation: 5 } }], ...META_ROUTES()]);
  const env = { ...READY(), ...META_ENV };
  const kid = { firstName: 'Kid', lastName: 'Person', birthday: `${new Date().getFullYear() - 10}-01-01` };
  const sale = { ...SALE(), shownSummary: planSummary(normalizePlan(fam)), secondaries: [kid], page: { consent_ad_user_data: 'granted' } };
  const d = await (await SALE_WITH(env, {}, sale)).json();
  assert.equal(d.state, 'created');
  assert.equal(calls.filter((c) => c.url.includes('graph.facebook.com')).length, 0);
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.deepEqual([row.has_minor, row.ads_upload_ok, row.meta_state], [1, 0, 'skipped:minor']);
});

test('Meta: a row with any saved state can never be sent again (no retry, replay or later job)', async () => {
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  const db = new FakeD1();
  await startAttempt(db, { tx: '9'.repeat(32), club: '9554', planId: 'p', member: MEMBER });
  const base = { eventId: 'a'.repeat(20), value: 25, member: MEMBER, tracking: {}, claim: () => claimMetaSend(db, '9'.repeat(32)) };
  // A skip decided at purchase time is final.
  await saveMetaResult(db, '9'.repeat(32), 'skipped:optout');
  assert.equal(await sendMetaPurchase(META_ENV, base), 'skipped:already_handled');
  assert.equal(calls.length, 0);
  await saveMetaResult(db, '9'.repeat(32), 'sent');                 // a later write can't overwrite the skip
  assert.equal(db.attempts.get('9'.repeat(32)).meta_state, 'skipped:optout');
  // A sent row is never sent twice.
  await startAttempt(db, { tx: '8'.repeat(32), club: '9554', planId: 'q', member: { ...MEMBER, email: 'b@example.com' } });
  const b2 = { ...base, claim: () => claimMetaSend(db, '8'.repeat(32)) };
  assert.equal(await sendMetaPurchase(META_ENV, b2), 'sent');
  await saveMetaResult(db, '8'.repeat(32), 'sent');
  assert.equal(await sendMetaPurchase(META_ENV, b2), 'skipped:already_handled');
  assert.equal(calls.length, 1);
});

test('click ids are kept whole up to 500 characters, dropped above, never cut', () => {
  const long = 'A'.repeat(500); const tooLong = 'A'.repeat(501);
  assert.equal(cleanTracking({ fbclid: long }).fbclid, long);
  assert.equal(cleanTracking({ gclid: tooLong }).gclid, '');
  assert.equal(cleanTracking({ fbclid: 'IwAR2F4-dbP0l7Mn1Iaw_Q' }).fbclid, 'IwAR2F4-dbP0l7Mn1Iaw_Q');   // case kept
  assert.equal(cleanTracking({ wbraid: 'has space' }).wbraid, '');
  assert.equal(cleanTracking({ utm_source: 'x'.repeat(300) }).utm_source.length, 200);   // campaign tags still capped
});

test('pixel allowlist (General Counsel P1/P2): only listed pages; unlisted pages and programs get none', async () => {
  const { pixelAllowedOn, PIXEL_PAGES } = await import('../src/lib/pixel-pages.mjs');
  assert.equal(PIXEL_PAGES.size, 23);   // 25 until the two adult league program pages were removed (2026-12-17)
  for (const p of ['/programs/mens-winter-basketball-league/', '/programs/adult-coed-volleyball-league/']) assert.equal(pixelAllowedOn(p), false, p);
  for (const p of ['/', '/membership/', '/membership', '/faq/index.html', '/programs/tae-kwon-do-adults/', '/adult-leagues/']) assert.equal(pixelAllowedOn(p), true, p);
  for (const p of ['/404.html', '/404/', '/404', '/programs/premier-spring-hs-boys-league-2027/', '/join/', '/programs/', '/programs/little-shooters-winter-2027/', '/programs/some-new-camp/', '/basketball/',
    '/s-a-f-e/', '/insurance/', '/scholarship/', '/social-services/', '/incident-report/', '/personalized-meal-plans/',
    '/events/', '/academic-assistance/', '/a-brand-new-page/', '/membership/extra/']) assert.equal(pixelAllowedOn(p), false, p);
});

test('Meta event_source_url is origin and path only, no query string or fragment (General Counsel P3)', async () => {
  assert.equal(bareUrl('https://hypeathletics.org/join/?plan=Senior&promo=X&email=a@b.c#top'), 'https://hypeathletics.org/join/');
  assert.equal(bareUrl('javascript:alert(1)'), '');
  assert.equal(bareUrl(''), '');
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  await sendMetaPurchase(META_ENV, { eventId: 'a'.repeat(20), value: 25, member: MEMBER, tracking: {}, sourceUrl: 'https://hype.test/join/?x=1#y' });
  assert.equal(JSON.parse(calls[0].body).data[0].event_source_url, 'https://hype.test/join/');
});

test('insurance plans (General Counsel P4): skipped:insurance, ads_upload_ok 0; none on the list today', async () => {
  assert.equal(await sendMetaPurchase(META_ENV, { eventId: 'a'.repeat(20), value: 25, member: MEMBER, tracking: {}, insurance: true }), 'skipped:insurance');
  assert.equal(adsUploadOk({ insurance: true }, {}), 0);
  assert.equal(isInsurancePlan('9554', { planId: 'x', name: 'SilverSneakers Monthly' }), true);
  assert.equal(isInsurancePlan('9554', { planId: 'x', name: 'Renew Active by Optum' }), true);
  assert.equal(isInsurancePlan('9554', { planId: MTM_ID, name: 'Individual MTM' }), false);
  for (const [club, plans] of Object.entries(ALLOWED_PLANS)) for (const id of Object.keys(plans)) assert.equal(Boolean(plans[id].insurance), false, `${club} ${id}`);
});

test('every form with personal fields uses method="post" (no personal data in a URL, even before the script loads)', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const files = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.(astro|html|jsx?|tsx?|mjs)$/.test(f) && files.push(p); } };
  walk(root);
  const PERSONAL = /type="(email|tel)"|autocomplete="(name|given-name|family-name|email|tel|tel-national|bday[\w-]*)"|name="(name|firstName|lastName|email|phone|cellPhone|homePhone|birthday|insurer)"|data-f=/i;
  let forms = 0; const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)) {
      forms++;
      const [, attrs, inner] = m;
      const post = /\bmethod="post"/i.test(attrs);
      const inert = /onsubmit="return false"/.test(attrs);   // filter-only forms that never submit
      // Personal fields seen in the markup, or a real form whose fields are added by script (e.g. /join/): must be POST.
      if (!post && (PERSONAL.test(inner) || !inert)) bad.push(`${f.slice(root.length)}: <form${attrs.slice(0, 60)}>`);
    }
  }
  assert.ok(forms >= 7, `found ${forms} forms`);
  assert.deepEqual(bad, []);
});

test('ads_upload_ok: 1 only with no GPC, no opt-out, no denied consent and no minor', async () => {
  assert.equal(adsUploadOk({}, {}), 1);
  assert.equal(adsUploadOk({}, { consent_ad_user_data: 'granted' }), 1);
  assert.equal(adsUploadOk({ gpc: true }, {}), 0);
  assert.equal(adsUploadOk({ optOut: true }, {}), 0);
  assert.equal(adsUploadOk({ minor: true }, {}), 0);
  assert.equal(adsUploadOk({}, { consent_ad_user_data: 'denied' }), 0);
  mockAbc(META_ROUTES());
  const env = { ...READY(), ...META_ENV };
  await SALE_WITH(env);
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.deepEqual([row.gpc, row.opt_out, row.has_minor, row.ads_upload_ok], [0, 0, 0, 1]);
});

test('Meta custom_data is exactly value and currency (no plan names or program text)', async () => {
  mockAbc([[/graph\.facebook\.com/, { events_received: 1 }]]);
  await sendMetaPurchase(META_ENV, { eventId: 'a'.repeat(20), value: 25, member: MEMBER, tracking: {} });
  const ev = JSON.parse(calls[0].body).data[0];
  assert.deepEqual(Object.keys(ev.custom_data).sort(), ['currency', 'value']);
  assert.deepEqual(Object.keys(ev).sort(), ['action_source', 'custom_data', 'event_id', 'event_name', 'event_source_url', 'event_time', 'user_data']);
});

test('Meta: the Sec-GPC header on the sale skips Meta, saves gpc = 1 and skipped:gpc', async () => {
  mockAbc([...routes({ ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }), [/\/notes$/, { status: { message: 'success' } }],
    [/graph\.facebook\.com/, { events_received: 1 }]]);
  const env = { ...READY(), ...META_ENV };
  const r = new Request('https://hype.test/api/join/agreement', { method: 'POST', headers: { 'content-type': 'application/json', 'Sec-GPC': '1' }, body: JSON.stringify(SALE()) });
  assert.equal((await (await handleJoin(r, env, 'agreement')).json()).state, 'created');
  assert.equal(calls.filter((c) => c.url.includes('graph.facebook.com')).length, 0);
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.equal(row.gpc, 1);
  assert.equal(row.meta_state, 'skipped:gpc');
});

test('sale report: ads is true only with no GPC, opt-out, denied consent, minor or insurance plan; never the reason', async () => {
  const one = async (headers = {}, body = SALE()) => {
    mockAbc(META_ROUTES());
    return (await (await SALE_WITH({ ...READY() }, headers, body)).json()).report;
  };
  const ok = await one();
  assert.equal(ok.ads, true);
  assert.deepEqual(Object.keys(ok).sort(), ['ads', 'channel', 'eventId', 'heard', 'sourceLabel']);
  assert.equal((await one({ 'Sec-GPC': '1' })).ads, false);
  assert.equal((await one({ Cookie: 'hype_dns=1' })).ads, false);
  assert.equal((await one({}, { ...SALE(), page: { consent_ad_user_data: 'denied' } })).ads, false);
  const js = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.match(js, /ads: adsUploadOk\(\{ gpc, optOut, minor, insurance \}, clean\) === 1/);
  assert.equal(adsUploadOk({ minor: true }, {}), 0);
  assert.equal(adsUploadOk({ insurance: true }, {}), 0);
});

test('Meta: the page GPC flag also counts as an opt-out; blank consent without GPC is sent', async () => {
  mockAbc([...routes({ ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }), [/\/notes$/, { status: { message: 'success' } }],
    [/graph\.facebook\.com/, { events_received: 1 }]]);
  const env = { ...READY(), ...META_ENV };
  await handleJoin(req('/api/join/agreement', { ...SALE(), page: { gpc: true } }), env, 'agreement');
  assert.equal(env.JOIN_DB.attempts.get(TX32).meta_state, 'skipped:gpc');
  const env2 = { ...READY(), ...META_ENV };
  await handleJoin(req('/api/join/agreement', SALE()), env2, 'agreement');
  assert.equal(env2.JOIN_DB.attempts.get(TX32).gpc, 0);
  assert.equal(env2.JOIN_DB.attempts.get(TX32).meta_state, 'sent');   // not an opt-out: it goes
});

test('salt: live mode or a database without JOIN_EVENT_SALT is refused; it is a sale blocker', async () => {
  const { JOIN_EVENT_SALT, ...noSalt } = LIVE;
  assert.equal((await handleJoin(req('/api/join/plans?club=9554'), noSalt, 'plans')).status, 503);
  assert.equal((await handleJoin(req('/api/join/plans?club=9554'), { JOIN_ENABLED: 'true', JOIN_DB: new FakeD1() }, 'plans')).status, 503);
  assert.equal((await handleJoin(req('/api/join/plans?club=9554'), { JOIN_ENABLED: 'true' }, 'plans')).status, 200);   // sample plans, nothing hashed
  const { JOIN_EVENT_SALT: _s, ...readyNoSalt } = READY();
  assert.ok(agreementBlockers(readyNoSalt).includes('event_salt'));
  assert.equal(agreementBlockers(READY()).includes('event_salt'), false);
});

test('Meta fbc: built from a saved fbclid when there is no _fbc cookie (Meta format, click id unchanged)', () => {
  assert.equal(fbcFromClick({ fbclid: 'IwAR2F4-dbP0l7Mn1Iaw_Q', first_seen: '2026-12-01T12:00:00.000Z' }), `fb.1.${Date.parse('2026-12-01T12:00:00.000Z')}.IwAR2F4-dbP0l7Mn1Iaw_Q`);
  assert.equal(fbcFromClick({ fbclid: 'IwAR2', first_seen: '' }), '');
  assert.equal(fbcFromClick({ fbclid: 'bad id<script>', first_seen: '2026-12-01T12:00:00Z' }), '');
  assert.equal(fbcFromClick({}), '');
});

test('ads normalization and tracking clean-up', () => {
  assert.equal(adsEmail('  A.B@GoogleMail.com '), 'ab@googlemail.com');
  assert.equal(adsEmail('a.b@hype.org'), 'a.b@hype.org');
  assert.equal(adsPhone('(313) 555-0100'), '+13135550100');
  assert.equal(adsPhone('123'), '');
  const t = cleanTracking({ utm_source: 'x'.repeat(500), referrer: 'r' }, { ga_client_id: 'GA1.1.1.2', page_path: 'javascript:alert(1)' });
  assert.equal(t.utm_source.length, 200);
  assert.equal(t.ga_client_id, '');
  assert.equal(t.page_path, '');
  assert.equal(Object.keys(t).length, 24);   // 20, plus utm_id, ad_network, ad_device, ad_match (ruling 4, 2026-12-19)
  for (const k of ['utm_id', 'ad_network', 'ad_device', 'ad_match']) assert.ok(k in t, k);
});

test('agreement: the same transaction id never reaches ABC twice', async () => {
  mockAbc(routes(OK));
  const env = READY();
  await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  const again = await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json();
  assert.equal(again.state, 'check');
  assert.equal(abcPosts().length, 1);
  // Same email, club and plan within 24 hours, new transaction id: also stopped.
  const other = { ...SALE(), payment: { transactionId: 'f'.repeat(32), paymentType: 'Credit Card' } };
  const third = await (await handleJoin(req('/api/join/agreement', other), env, 'agreement')).json();
  assert.equal(third.reason, 'recent_signup');
  assert.equal(abcPosts().length, 1);
});

test('agreement: fresh hash, one POST, never retried on time-out; result saved as check', async () => {
  mockAbc(routes(() => { throw Object.assign(new Error('timeout'), { name: 'AbortError' }); }, -42));
  const env = READY();
  const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  assert.equal((await r.json()).state, 'check');
  assert.equal(abcPosts().length, 1);
  const sent = JSON.parse(abcPosts()[0].body);
  assert.equal(sent.planValidationHash, '-42');
  assert.equal(sent.sendAgreementEmail, 'false');   // ABC's agreement email off; the site emails the terms (Jamal, 2026-12-19)
  assert.equal(env.JOIN_DB.attempts.get(TX32).state, 'check');
  assert.ok(calls.some((c) => c.url.includes('api.resend.com')));
});

test('agreement: a Locker sent from the browser never reaches ABC (held 2026-12-17, no lockers available)', async () => {
  mockAbc(routes(OK));
  const env = READY();
  await handleJoin(req('/api/join/agreement', { ...SALE(), addons: ['Locker', 'locker', ' Locker ', 'Cc fee'] }), env, 'agreement');
  assert.equal(abcPosts().length, 1);
  const sent = JSON.parse(abcPosts()[0].body);
  assert.equal(sent.schedules, undefined);
  assert.ok(!/locker/i.test(JSON.stringify(sent)), 'a locker schedule reached the agreement body');
});

test('agreement: refuses when any amount or term shown changed, before any POST (dates: next test)', async () => {
  mockAbc(routes(OK));
  const changed = await handleJoin(req('/api/join/agreement', { ...SALE(), shownSummary: planSummary({ ...MTM, totalContractValue: 1 }) }), READY(), 'agreement');
  assert.equal((await changed.json()).error, 'plan_changed');
  assert.equal(abcPosts().length, 0);
});

test('agreement: under the site minimum age (or no birthday) is refused, before any POST', async () => {
  mockAbc(routes(OK));
  const thisYear = Number(detroitDate().slice(0, 4));
  const teen = { ...SALE(), member: { ...MEMBER, birthday: `${thisYear - 10}-01-01` } };
  const r = await (await handleJoin(req('/api/join/agreement', teen), READY(), 'agreement')).json();
  assert.equal(r.error, 'too_young');
  const none = { ...SALE(), member: MEMBER };
  assert.equal((await handleJoin(req('/api/join/agreement', none), READY(), 'agreement')).status, 400);
  assert.equal(abcPosts().length, 0);
});

test('ageOn counts whole years and the plans answer carries the site age rule', async () => {
  assert.equal(ageOn('2010-06-15', '2026-06-14'), 15);
  assert.equal(ageOn('2010-06-15', '2026-06-15'), 16);
  assert.equal(ageOn('bad', '2026-06-15'), null);
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), { JOIN_ENABLED: 'true' }, 'plans')).json();
  assert.equal(d.settings.minAge, null);   // unset until Jamal decides
  const d2 = await (await handleJoin(req('/api/join/plans?club=9554'), { JOIN_ENABLED: 'true', JOIN_MIN_AGE: '18' }, 'plans')).json();
  assert.equal(d2.settings.minAge, 18);
});

// ---------------------------------------------------------------- ABC sandbox club 9003 (test site only)

const SBX_ID = '214748b78d1a4c0d91c23579e42a8a43';
// The shape of ABC's "!! test Ignite Cash Plan with Zero due" (research/abc-9003-zero-due-plan-details-2026-12-16.json).
const SBX_DETAIL = { planName: '!! test Ignite Cash Plan with Zero due', planId: SBX_ID, membershipType: 'Basic', agreementTerm: 'Cash',
  termInMonths: 5, onlineSignupAllowedPaymentMethods: 'ALL', totalContractValue: '$0.00', downPaymentTotalAmount: '$0.00',
  downPayments: [{ name: 'Enrollment Fee', subTotal: '$0.00', tax: '$0.00', total: '$0.00' }], scheduleTotalAmount: '$0.00',
  renewalInformation: { term: 'None', renewalFrequency: 'Bi-Weekly' }, agreementTerms: '', planValidation: 77 };
const SBX_ROUTES = (agreement) => [
  [/challenges\.cloudflare\.com/, { success: true }], [/api\.resend\.com/, { id: 'email' }],
  [/\/9003\/clubs\/plans\/214748/, { paymentPlan: SBX_DETAIL }], [/\/9003\/clubs$/, { status: { message: 'success' }, club: {} }],
  [/\/9003\/members\/agreements$/, agreement], [/\/notes$/, { status: { message: 'success' } }],
];
// The test site with the sandbox fully on: switch, preview flag, sandbox writes, the key. HYPE's ABC_AGREEMENTS_ENABLED off.
const SBX_KEY = 'k'.repeat(40);
const SBX_ON = () => ({ ...READY(), ABC_AGREEMENTS_ENABLED: '', JOIN_PREVIEW: 'true', JOIN_SANDBOX: 'true', JOIN_SANDBOX_WRITES: 'true', JOIN_SANDBOX_KEY: SBX_KEY });
const PREVIEW = 'https://hypeathletics.xrev.co';
const sreq = (path, body, origin = PREVIEW, key = SBX_KEY) => new Request(`${origin}${path}`, {
  ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  headers: { 'content-type': 'application/json', ...(key ? { 'x-hype-sandbox-key': key } : {}) } });
const SBX_SALE = () => ({ club: '9003', planId: SBX_ID, shownSummary: planSummary(normalizePlan(SBX_DETAIL)),
  member: { ...MEMBER, birthday: '1990-04-02' }, payment: { transactionId: '', paymentType: '' }, turnstile: 't', agreed: true, termsVersion: TV });

test('sandbox: club 9003 exists only on the test site\'s host with JOIN_SANDBOX and JOIN_PREVIEW; never otherwise', async () => {
  mockAbc(SBX_ROUTES(OK));
  const off = [[READY(), PREVIEW], [{ ...SBX_ON(), JOIN_SANDBOX: '' }, PREVIEW], [{ ...SBX_ON(), JOIN_PREVIEW: '' }, PREVIEW],
    [SBX_ON(), 'https://hypeathletics.org'], [SBX_ON(), 'https://hype.test'], [SBX_ON(), 'https://evil-hype-athletics-preview.x.workers.dev']];
  for (const [env, origin] of off) {
    assert.equal((await handleJoin(sreq('/api/join/plans?club=9003', null, origin), env, 'plans')).status, 400, origin);
    assert.equal((await handleJoin(sreq('/api/join/agreement', SBX_SALE(), origin), env, 'agreement')).status, 400, origin);
    assert.equal((await handleJoin(sreq('/api/join/plans?club=abc-sandbox', null, origin), env, 'plans')).status, 400, origin);
  }
  assert.equal(calls.filter((c) => c.url.includes('/9003/')).length, 0);
  // The workers.dev name of the preview Worker counts as the test site too.
  assert.equal((await handleJoin(sreq('/api/join/plans?club=9003', null, 'https://hype-athletics-preview.abc123.workers.dev'), SBX_ON(), 'plans')).status, 200);
  const d = await (await handleJoin(sreq('/api/join/plans?club=9003'), SBX_ON(), 'plans')).json();
  assert.deepEqual(d.plans.map((p) => [p.planId, p.noCard]), [[SBX_ID, true]]);   // the $0 Cash plan only
});

// Technical reviewer, 2026-12-19: a plan not on the gym's list never reaches the page, even when ABC's own plan list
// offers it and ABC would answer for it. ABC is never asked for its details, and /plans never returns it.
test('allow-list: a plan ABC lists but ALLOWED_PLANS does not is never read and never in the /plans reply', async () => {
  const OFF = 'f'.repeat(32);
  mockAbc([
    [/\/9003\/clubs\/plans\/(\w{32})/, (u) => ({ paymentPlan: { ...SBX_DETAIL, planId: u.match(/plans\/(\w{32})/)[1] } })],
    [/\/9003\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: SBX_ID }, { planId: OFF }] }],
    [/\/9003\/clubs$/, { status: { message: 'success' }, club: {} }],
  ]);
  const d = await (await handleJoin(sreq('/api/join/plans?club=9003'), SBX_ON(), 'plans')).json();
  const ids = d.plans.map((p) => p.planId);
  assert.ok(ids.includes(SBX_ID));
  assert.equal(ids.includes(OFF), false);
  for (const id of ids) assert.ok(allowedEntry('9003', id), `${id} is not on the list`);
  assert.equal(calls.some((c) => c.url.includes(OFF)), false, 'ABC was asked for a plan off the list');
});

test('sandbox: the $0 Cash plan is sold with no card and no billing block; no GA4 report, no Meta; a run log with no personal data', async () => {
  mockAbc(SBX_ROUTES({ ...OK, result: { agreementNumber: '9', memberId: 'e'.repeat(32) } }));
  const env = SBX_ON();
  const r = await handleJoin(sreq('/api/join/agreement', SBX_SALE()), env, 'agreement');
  const d = await r.json();
  assert.equal(d.state, 'created');
  const sent = JSON.parse(abcPosts()[0].body);
  assert.equal(sent.payPageBillingInfo, undefined);
  assert.equal(sent.agreementContactInfo.birthday, '04/02/1990');
  assert.equal(d.report, undefined);                                        // no GA4 purchase on the page
  assert.equal(calls.some((c) => c.url.includes('graph.facebook.com')), false);
  assert.deepEqual(d.sandboxLog.sent, { billing: 'none', payPageIdFormat: 'none', birthdayFormat: '99/99/9999', schedules: [] });
  assert.deepEqual([d.sandboxLog.http, d.sandboxLog.messageCode, d.sandboxLog.hasMemberId, d.sandboxLog.hasAgreementNumber], [200, 'API-MEM-MEM-0000', true, true]);
  assert.deepEqual(d.sandboxLog.resultKeys, ['agreementNumber', 'memberId']);
  const raw = JSON.stringify(d.sandboxLog);
  for (const bad of [MEMBER.email, MEMBER.firstName, MEMBER.cellPhone, '1990', 'e'.repeat(32)]) assert.equal(raw.includes(bad), false, bad);
  // Our record has a server-made key, and the staff alert went out (marked [TEST] on the test site).
  const [row] = [...env.JOIN_DB.attempts.values()];
  assert.match(row.tx, /^[0-9a-f]{32}$/);
  assert.equal(row.state, 'created');
  assert.match(JSON.parse(calls.find((c) => c.url.includes('api.resend.com')).body).subject, /^\[TEST\] /);
});

test('sandbox: no card only for a plan that bills nothing; a HYPE gym always needs the card step', async () => {
  const sbx = normalizePlan(SBX_DETAIL);
  assert.equal(noCardPlan('9003', sbx), true);
  assert.equal(noCardPlan('9554', sbx), false);                             // never at a real gym
  assert.equal(noCardPlan('9003', MTM), false);                             // money due: card step
  assert.equal(noCardPlan('9003', { ...sbx, totalContractValue: null }), false);   // unreadable is not $0
  assert.throws(() => buildAgreementBody({ plan: MTM, hash: 1, member: MEMBER, noBilling: true }), /billing_needed/);
  mockAbc(routes(OK));
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), payment: { transactionId: '', paymentType: '' } }), READY(), 'agreement');
  assert.equal(r.status, 400);
  assert.equal(abcPosts().length, 0);
});

test('sandbox: during the test HYPE\'s gyms stay closed; 9003 sells only with JOIN_SANDBOX_WRITES', async () => {
  mockAbc(routes(OK));
  // Sandbox fully on, ABC_AGREEMENTS_ENABLED off: a real Dearborn Heights sale gets 503 and no ABC write.
  const r = await handleJoin(sreq('/api/join/agreement', SALE()), SBX_ON(), 'agreement');
  assert.equal(r.status, 503);
  assert.equal(abcPosts().length, 0);
  // Sandbox on but its write switch off: 9003 gets 503 too, even with HYPE's switch on.
  mockAbc(SBX_ROUTES(OK));
  for (const env of [{ ...SBX_ON(), JOIN_SANDBOX_WRITES: '' }, { ...SBX_ON(), JOIN_SANDBOX_WRITES: '', ABC_AGREEMENTS_ENABLED: 'true' }]) {
    assert.equal((await handleJoin(sreq('/api/join/agreement', SBX_SALE()), env, 'agreement')).status, 503);
  }
  assert.equal(abcPosts().length, 0);
  // No prospects for the sandbox club.
  assert.equal((await handleJoin(sreq('/api/join/prospect', { club: '9003', member: MEMBER, turnstile: 't' }), { ...SBX_ON(), ABC_PROSPECTS_ENABLED: 'true' }, 'prospect')).status, 503);
});

test('sandbox: the live Pages function refuses 9003 with 400 even with every sandbox setting on and the test host', async () => {
  const { onRequest } = await import('../functions/api/join/[action].js');
  mockAbc(SBX_ROUTES(OK));
  const ctx = (request, action) => ({ request, env: SBX_ON(), params: { action }, waitUntil: () => {} });
  for (const origin of [PREVIEW, 'https://hypeathletics.org']) {
    for (const q of ['9003', 'abc-sandbox']) {
      assert.equal((await onRequest(ctx(sreq(`/api/join/plans?club=${q}`, null, origin), 'plans'))).status, 400, `${origin} ${q}`);
      assert.equal((await onRequest(ctx(sreq('/api/join/paypage', { club: q, planId: SBX_ID }, origin), 'paypage'))).status, 400);
      assert.equal((await onRequest(ctx(sreq('/api/join/agreement', { ...SBX_SALE(), club: q }, origin), 'agreement'))).status, 400);
    }
  }
  assert.equal(calls.filter((c) => c.url.includes('/9003/')).length, 0);
  assert.equal(abcPosts().length, 0);
});

test('plan shape: a change to plan parsing fails here until PLAN_CACHE_VERSION is bumped (CTO)', async () => {
  const { readFileSync } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const { PLAN_SHAPE_HASH } = await import('../server/joinstore.js');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const inputs = [...Object.entries(saved), ...Object.entries(SAMPLE.detail)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const shape = JSON.stringify(inputs.map(([k, v]) => [k, normalizePlan(v)]));
  const hash = createHash('sha256').update(shape).digest('hex');
  assert.equal(hash, PLAN_SHAPE_HASH, `plan shape changed: bump PLAN_CACHE_VERSION and update the hash (now ${hash}, version ${PLAN_CACHE_VERSION})`);
});

// ---------------------------------------------------------------- Sandbox stage 2 (CTO and General Counsel, 2026-12-17)

const NADIA_ID = '5a89d5418be04ad48f747e39494be8da';
// "! nadia 0409 open with dp0" as ABC sent it (research/abc-9003-zero-due-plan-details-2026-12-16.json), trimmed.
const NADIA = { planName: '! nadia 0409 open with dp0', planId: NADIA_ID, active: true, membershipType: '!ABC!', agreementTerm: 'Open',
  scheduleFrequency: 'Monthly', termInMonths: 5, firstDueDate: '01/16/2027', onlineSignupAllowedPaymentMethods: 'ALL', preferredPaymentMethod: 'Credit Card',
  totalContractValue: '$0.00', downPaymentTotalAmount: '$0.00',
  downPayments: [{ name: 'Enrollment Fee', total: '$0.00' }, { name: '1st Months Dues', total: '$0.00' }], scheduleTotalAmount: '$120.00',
  schedules: [{ profitCenter: 'Dues', scheduleDueDate: '01/16/2027', scheduleAmount: '$120.00', numberOfPayments: 'Recurring', recurring: true, addon: false, defaultChecked: true }],
  agreementTerms: 'PHA+dGVzdDwvcD4=', clubFeeTotalAmount: '$0.00',
  fieldOption: [{ fieldOptionCode: 'firstName', state: 'required' }, { fieldOptionCode: 'lastName', state: 'required' }, { fieldOptionCode: 'email', state: 'required' }],
  planValidation: 88 };
const STAGE2_ROUTES = (agreement) => [[/\/9003\/clubs\/plans\/5a89d5/, { paymentPlan: NADIA }], ...SBX_ROUTES(agreement)];

test('sandbox key gate: with the switches on and the test host, no key or a wrong key gets 404 on every route; the key opens it', async () => {
  mockAbc(STAGE2_ROUTES(OK));
  const env = SBX_ON();
  for (const key of ['', 'k'.repeat(39), 'x'.repeat(40), 'k'.repeat(41)]) {
    assert.equal((await handleJoin(sreq('/api/join/plans?club=9003', null, PREVIEW, key), env, 'plans')).status, 404, key.length);
    assert.equal((await handleJoin(sreq('/api/join/paypage', { club: '9003', planId: NADIA_ID }, PREVIEW, key), env, 'paypage')).status, 404);
    assert.equal((await handleJoin(sreq('/api/join/agreement', SBX_SALE(), PREVIEW, key), env, 'agreement')).status, 404);
  }
  // A secret shorter than 32 characters keeps the sandbox shut even when the request matches it.
  const short = { ...env, JOIN_SANDBOX_KEY: 's'.repeat(31) };
  assert.equal((await handleJoin(sreq('/api/join/plans?club=9003', null, PREVIEW, 's'.repeat(31)), short, 'plans')).status, 404);
  assert.equal((await handleJoin(sreq('/api/join/plans?club=9003', null, PREVIEW, ''), { ...env, JOIN_SANDBOX_KEY: '' }, 'plans')).status, 404);
  assert.equal(calls.filter((c) => c.url.includes('/9003/')).length, 0);
  // The right key, by header or by the page's cookie.
  assert.equal((await handleJoin(sreq('/api/join/plans?club=9003'), env, 'plans')).status, 200);
  const byCookie = new Request(`${PREVIEW}/api/join/plans?club=9003`, { headers: { cookie: `other=1; hype_sandbox_key=${SBX_KEY}` } });
  assert.equal((await handleJoin(byCookie, env, 'plans')).status, 200);
  // HYPE's gyms never need the key.
  mockAbc(routes(OK));
  assert.equal((await handleJoin(sreq('/api/join/plans?club=9554', null, PREVIEW, ''), env, 'plans')).status, 200);
});

test('sandbox stage 2: the open $0-today plan reads as month to month, no term length, card step required', async () => {
  mockAbc(STAGE2_ROUTES(OK));
  const d = await (await handleJoin(sreq('/api/join/plans?club=9003'), SBX_ON(), 'plans')).json();
  const p = d.plans.find((x) => x.planId === NADIA_ID);
  assert.ok(p);
  assert.deepEqual([p.sandboxPay, p.termMonths, p.noCard, payOf(p), termEndKnown(p)], ['mtm', null, undefined, 'mtm', true]);
  assert.deepEqual([d.feeOff, d.freqOff], [[], []]);
  // Without the override the same plan is refused: its name says neither, and ABC sends no renewal.
  const bare = normalizePlan(NADIA);
  assert.deepEqual([payOf(bare), termEndKnown(bare)], ['term', false]);
});

test('sandbox stage 2: the pay flag is ignored for HYPE\'s gyms, and a HYPE plan with no renewal is still refused', () => {
  const id = TERM12.planId;
  const before = ALLOWED_PLANS['9554'][id];
  ALLOWED_PLANS['9554'][id] = { ...before, pay: 'mtm' };
  try {
    const p = withServerFields({ ...TERM12, renewal: null, summary: 'x' }, READY(), '9554');
    assert.equal(p.sandboxPay, undefined);
    assert.equal(p.termMonths, TERM12.termMonths);
    assert.equal(p.summary, 'x');
    assert.deepEqual([payOf(p), termEndKnown(p)], ['term', false]);
  } finally { ALLOWED_PLANS['9554'][id] = before; }
});

test('sandbox stage 2: the sale sends billing from the card page and logs the id format and the card page report, no personal data', async () => {
  mockAbc(STAGE2_ROUTES({ ...OK, result: { agreementNumber: '9', memberId: 'e'.repeat(32) } }));
  const env = SBX_ON();
  const listed = (await (await handleJoin(sreq('/api/join/plans?club=9003'), env, 'plans')).json()).plans.find((x) => x.planId === NADIA_ID);
  mockAbc(STAGE2_ROUTES({ ...OK, result: { agreementNumber: '9', memberId: 'e'.repeat(32) } }));
  const sale = { club: '9003', planId: NADIA_ID, shownSummary: listed.summary, member: { ...MEMBER, birthday: '1990-04-02' },
    payment: { transactionId: TX, paymentType: 'Credit Card' }, turnstile: 't', agreed: true, termsVersion: TV,
    sandboxRun: { messages: 1, keys: ['transactionId', 'paymentType', 'bad key!', 'x'.repeat(60)] } };
  const d = await (await handleJoin(sreq('/api/join/agreement', sale), env, 'agreement')).json();
  assert.equal(d.state, 'created');
  const sent = JSON.parse(abcPosts()[0].body);
  assert.ok(sent.payPageBillingInfo);
  assert.equal(d.sandboxLog.sent.billing === 'none', false);
  assert.ok(['dashes', 'no dashes'].includes(d.sandboxLog.sent.payPageIdFormat));
  assert.deepEqual(d.sandboxLog.cardPage, { messages: 1, keys: ['paymentType', 'transactionId'] });
  const raw = JSON.stringify(d.sandboxLog);
  for (const bad of [MEMBER.email, MEMBER.firstName, TX, 'e'.repeat(32)]) assert.equal(raw.includes(bad), false, bad);
});

// ---------------------------------------------------------------- Plan kind vs ABC's term (General Counsel, 2026-12-16 23:17)

test('plan kind: a month-to-month name on a fixed-term plan is off, and a term name on an open plan is off', () => {
  // Agreeing: MTM name + Open, 12-month name + Installment, PIF name + Cash, One Month name + Cash.
  assert.deepEqual(kindOff(MTM), []);
  assert.deepEqual(kindOff(TERM12), []);
  assert.deepEqual(kindOff({ ...PIF, term: 'Cash' }), []);
  assert.deepEqual(kindOff({ ...TERM12, name: 'Individual - One Month', term: 'Cash' }), []);
  // Direction 1: named month to month, ABC gives a fixed term.
  for (const [name, term] of [['Individual MTM', 'Installment'], ['Couple Month to Month', 'Installment'], ['Individual MTM', 'Cash']]) {
    const p = { ...MTM, name, term };
    assert.deepEqual(kindOff(p), [{ kind: 'mtm', abcTerm: term }], `${name} ${term}`);
    assert.equal(sellablePlan([p], MTM_ID, '9554', '2026-12-16'), null);
  }
  // Direction 2: named as a term plan (or pay in full, or one month), ABC marks it open.
  for (const name of ['individual - 12 Month Term', 'Individual 1 Year PIF', 'Individual - One Month']) {
    const p = { ...TERM12, name, term: 'Open' };
    assert.equal(kindOff(p).length, 1, name);
    assert.equal(sellablePlan([p], TERM12.planId, '9554', '2026-12-16'), null);
  }
  // A missing or unknown ABC term is off too.
  for (const term of ['', undefined, 'open', 'Installment ']) assert.equal(kindOff({ ...TERM12, term }).length, 1, JSON.stringify(term));
});

test('plan kind: every saved real HYPE plan passes; the sandbox plans agree with ABC through the override', async () => {
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const plans = Object.values(saved).map(normalizePlan).filter(Boolean);
  assert.ok(plans.length > 0);
  for (const p of plans) assert.deepEqual(kindOff(p), [], p.name);
  for (const d of Object.values(SAMPLE.detail)) assert.deepEqual(kindOff(normalizePlan(d)), [], d.planName);
  // Stage 2: "! nadia 0409 open with dp0" is Open in ABC; the override reads it as month to month, so it agrees.
  assert.deepEqual(kindOff(withServerFields(normalizePlan(NADIA), SBX_ON(), '9003')), []);
  assert.equal(kindOff(normalizePlan(NADIA)).length, 1);   // without the override its name reads as a term plan
  assert.deepEqual(kindOff(normalizePlan(SBX_DETAIL)), []);   // stage 1: a Cash plan, a fixed term
});

test('plan kind: a disagreeing plan is hidden, named in kindOff, and refused with no ABC write', async () => {
  const fixed = { ...withYearly(SAMPLE.detail[MTM_ID]), agreementTerm: 'Installment' };
  const rts = routes(OK).map(([re, v]) => (String(re) === String(/\/clubs\/plans\/d088/) ? [re, { paymentPlan: { ...fixed, planValidation: 5 } }] : [re, v]));
  mockAbc(rts);
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.deepEqual(d.plans.map((p) => p.planId), []);
  assert.deepEqual(d.kindOff, [{ planId: MTM_ID, name: 'Individual MTM', kind: [{ kind: 'mtm', abcTerm: 'Installment' }] }]);
  mockAbc(rts);
  assert.equal((await handleJoin(req('/api/join/agreement', SALE()), READY(), 'agreement')).status, 409);
  assert.equal(abcPosts().length, 0);
});

test('sandbox stage 2 (CTO): with the sandbox on and the key, the open plan is listed (not in kindOff) and its sale reaches the POST', async () => {
  // The override must be applied before the kind rule; if it ran after, the kind rule would lock stage 2 out here.
  mockAbc(STAGE2_ROUTES({ ...OK, result: { agreementNumber: '9', memberId: 'e'.repeat(32) } }));
  const env = SBX_ON();
  const d = await (await handleJoin(sreq('/api/join/plans?club=9003'), env, 'plans')).json();
  assert.ok(d.plans.some((p) => p.planId === NADIA_ID));
  assert.equal(d.kindOff.some((x) => x.planId === NADIA_ID), false);
  const listed = d.plans.find((p) => p.planId === NADIA_ID);
  mockAbc(STAGE2_ROUTES({ ...OK, result: { agreementNumber: '9', memberId: 'e'.repeat(32) } }));
  const pp = await handleJoin(sreq('/api/join/paypage', { club: '9003', planId: NADIA_ID }), { ...env, ABC_PPS_ID: 'pps' }, 'paypage');
  assert.notEqual(pp.status, 409);
  const sale = { club: '9003', planId: NADIA_ID, shownSummary: listed.summary, member: { ...MEMBER, birthday: '1990-04-02' },
    payment: { transactionId: TX, paymentType: 'Credit Card' }, turnstile: 't', agreed: true, termsVersion: TV };
  const r = await handleJoin(sreq('/api/join/agreement', sale), env, 'agreement');
  assert.equal((await r.json()).state, 'created');
  assert.equal(abcPosts().length, 1);
});

// ---------------------------------------------------------------- One Month switch (General Counsel, 2026-12-17)

const ONE_ID = '70175f9996d440ef96e903305cc96e16';
// "Individual - One Month" as ABC's saved data shows it: Cash, 1 month, $60 today, renewal None, the $40 fee.
const ONE = { planName: 'Individual - One Month', planId: ONE_ID, membershipType: 'Individual', agreementTerm: 'Cash', termInMonths: 1,
  expirationDate: '01/16/2027', onlineSignupAllowedPaymentMethods: 'ALL', totalContractValue: '$100.00', downPaymentTotalAmount: '$60.00',
  downPayments: [{ name: 'Paid In Full Dues', total: '$60.00' }], schedules: [], renewalInformation: { term: 'None', renewalFrequency: 'Monthly' },
  clubFees: [{ feeDueDate: '01/01/2027', feeName: 'Enhancement Fee - January 1', feeAmount: '$40.00', feeApply: true, feeRecurring: true }],
  agreementTerms: '', planValidation: 5 };
const ONE_ROUTES = (detail = ONE) => [[/\/clubs\/plans\/70175f/, { paymentPlan: detail }], ...routes(OK)];
const ONE_SALE = () => ({ ...SALE(), planId: ONE_ID, shownSummary: planSummary(normalizePlan(ONE)) });

test('one month: off by default on all three routes (hidden, 409 on the card step and the sale, no POST), even with nothing else missing', async () => {
  const one = normalizePlan(ONE);
  assert.deepEqual([feeOff(one), freqOff(one), kindOff(one), one.fields.unknownRequired], [[], [], [], []]);   // nothing else holds it back
  assert.equal(sellablePlan([one], ONE_ID, '9554', '2026-12-16'), null);
  // Off for the switch's own reason (the price guard also holds it; the switch is checked first).
  assert.equal(kindSwitchedOff(one), true);
  assert.equal(kindSwitchedOff(one, { oneMonth: true }), false);
  mockAbc(ONE_ROUTES());
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.equal(d.plans.some((p) => p.planId === ONE_ID), false);
  assert.equal(d.plans.some((p) => p.planId === MTM_ID), true);   // the other plans are unaffected
  mockAbc(ONE_ROUTES());
  assert.equal((await handleJoin(req('/api/join/paypage', { club: '9554', planId: ONE_ID }), { ...READY(), ABC_PPS_ID: 'pps' }, 'paypage')).status, 409);
  mockAbc(ONE_ROUTES());
  const r = await handleJoin(req('/api/join/agreement', ONE_SALE()), READY(), 'agreement');
  assert.deepEqual([r.status, (await r.json()).error], [409, 'plan_unavailable']);
  assert.equal(abcPosts().length, 0);
});

test('one month: the switch lifts only its own lock; the price guard (fail closed), fee, frequency and kind checks still apply', async () => {
  const env = { ...READY(), JOIN_ONE_MONTH_ENABLED: 'true', ABC_PPS_ID: 'pps' };
  // Switch on: past the switch, then refused by the price check (the site prints no price for One Month).
  assert.equal(sellablePlan([normalizePlan(ONE)], ONE_ID, '9554', '2026-12-16', undefined, { oneMonth: true }), null);
  assert.deepEqual(priceOff(normalizePlan(ONE), '9554').map((x) => x.reason), ['no_typed_price']);
  mockAbc(ONE_ROUTES());
  const listed = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.equal(listed.plans.some((p) => p.planId === ONE_ID), false);
  assert.equal(listed.priceOff.some((x) => x.planId === ONE_ID), true);   // named, so it can't vanish silently
  mockAbc(ONE_ROUTES());
  assert.equal((await handleJoin(req('/api/join/paypage', { club: '9554', planId: ONE_ID }), env, 'paypage')).status, 409);
  mockAbc(ONE_ROUTES());
  const sold = await handleJoin(req('/api/join/agreement', ONE_SALE()), env, 'agreement');
  assert.deepEqual([sold.status, (await sold.json()).error], [409, 'plan_unavailable']);
  assert.equal(abcPosts().length, 0);
  // A renamed fee, or ABC marking it open: still off with the switch on.
  for (const detail of [{ ...ONE, clubFees: [{ ...ONE.clubFees[0], feeName: 'Enhancement Fee' }] }, { ...ONE, agreementTerm: 'Open' }]) {
    // A fresh plan cache for each changed detail (the env above already saved the good plan for 6 hours).
    const e2 = { ...env, JOIN_DB: new FakeD1() };
    assert.equal(sellablePlan([normalizePlan(detail)], ONE_ID, '9554', '2026-12-16', undefined, { oneMonth: true }), null);
    mockAbc(ONE_ROUTES(detail));
    const d = await (await handleJoin(req('/api/join/plans?club=9554'), e2, 'plans')).json();
    assert.equal(d.plans.some((p) => p.planId === ONE_ID), false);
    assert.equal([...d.feeOff, ...d.kindOff].some((x) => x.planId === ONE_ID), true);   // named, so it can't vanish silently
    mockAbc(ONE_ROUTES(detail));
    const r = await handleJoin(req('/api/join/agreement', { ...ONE_SALE(), shownSummary: planSummary(normalizePlan(detail)) }), e2, 'agreement');
    assert.deepEqual([r.status, (await r.json()).error], [409, 'plan_unavailable']);
    assert.equal(abcPosts().length, 0);
  }
  // One Month requiring a salesperson: the price guard refuses it first (CTO, 2026-12-17, fail closed).
  const reqSp = [{ fieldOptionCode: 'firstName', state: 'required' }, { fieldOptionCode: 'salesPersonId', state: 'required' }];
  const sp = { ...ONE, fieldOption: reqSp };
  mockAbc(ONE_ROUTES(sp));
  const r = await handleJoin(req('/api/join/agreement', { ...ONE_SALE(), shownSummary: planSummary(normalizePlan(sp)) }), { ...env, JOIN_DB: new FakeD1() }, 'agreement');
  assert.deepEqual([r.status, (await r.json()).error], [409, 'plan_unavailable']);
  assert.equal(abcPosts().length, 0);
});

test('agreement: ABC requiring a salesperson the site can\'t fill gives its own 409 needs_staff on a plan that passes the price guard, before any POST', async () => {
  // Individual MTM at the typed $40, so only the salesperson rule can refuse it.
  const sp = { ...withYearly(SAMPLE.detail[MTM_ID]), fieldOption: [{ fieldOptionCode: 'firstName', state: 'required' }, { fieldOptionCode: 'salesPersonId', state: 'required' }], planValidation: 5 };
  assert.deepEqual(priceOff(normalizePlan(sp), '9554'), []);
  mockAbc([[/\/clubs\/plans\/d088/, { paymentPlan: sp }], ...routes(OK)]);
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), shownSummary: planSummary(normalizePlan(sp)) }), READY(), 'agreement');
  assert.deepEqual([r.status, (await r.json()).error], [409, 'needs_staff']);
  assert.equal(abcPosts().length, 0);
});

test('one month wording (counsel): rows, end date, 3-day line, label; the fee row only inside the pass; no cancel wording', async () => {
  const { oneMonthTerms, offerable, CANCEL_LINE, THREE_DAY_LINE } = await import('../src/lib/join-flow.mjs');
  const one = normalizePlan(ONE);
  const dec = new Date('2026-12-16T17:00:00Z');
  const t = oneMonthTerms(one, dec);
  assert.deepEqual(t.rows, [['Today', '$60', 'one month of membership'], ['Jan 1', '$40', 'yearly fee']]);
  assert.deepEqual(t.bullets, ['Your membership ends on January 16, 2027. It does not renew, and nothing is charged after that.', THREE_DAY_LINE]);
  assert.equal(t.label, 'I am 18 or older and agree to the key terms above and the membership agreement, including the payment of $60 today and the $40 yearly fee on Jan 1.');
  assert.deepEqual([t.price, t.feeLine], ['$60 for one month', '+ $40 yearly fee Jan 1']);
  // No fee on the plan: no fee row, no bracketed words.
  const noFee = oneMonthTerms(normalizePlan({ ...ONE, clubFees: [] }), dec);
  assert.deepEqual(noFee.rows, [['Today', '$60', 'one month of membership']]);
  assert.equal(noFee.label, 'I am 18 or older and agree to the key terms above and the membership agreement, including the payment of $60 today.');
  assert.equal(noFee.feeLine, '');
  // The fee date after the pass ends (a July buyer): nothing about the fee (unruled; TODO for counsel).
  const july = oneMonthTerms(normalizePlan({ ...ONE, expirationDate: '08/10/2027' }), new Date('2027-07-10T16:00:00Z'));
  assert.deepEqual([july.rows.length, july.feeLine, /yearly fee/.test(july.label)], [1, '', false]);
  // Never the cancel line, "until you cancel" or the yearly "while you're a member" wording.
  for (const x of [t, noFee, july]) {
    const all = JSON.stringify(x);
    assert.equal(all.includes(CANCEL_LINE), false);
    assert.equal(/until you cancel|while you’re a member|each January 1/.test(all), false);
  }
  // Every other kind keeps the standard label (null here; the page then uses the HTML label, pinned elsewhere).
  for (const p of [MTM, TERM12, PIF, normalizePlan(NADIA)]) assert.equal(oneMonthTerms(p, dec), null, p.name);
  // No end date from ABC: no wording, and the plan is not offered.
  const noEnd = { ...one, expirationDate: '' };
  assert.equal(oneMonthTerms(noEnd, dec), null);
  assert.deepEqual(offerable([noEnd]).length, 0);
  assert.deepEqual(offerable([one]).map((p) => p.planId), [ONE_ID]);
});

// ---------------------------------------------------------------- Monthly only (CTO and General Counsel, 2026-12-17)

const DAY = new Date('2026-12-16T17:00:00Z');
test('monthly only: Weekly, Biweekly, empty, missing or lowercase frequency take a plan off, on the plan or its renewal', () => {
  const base = withYearly(SAMPLE.detail[MTM_ID]);
  assert.deepEqual(freqOff(normalizePlan(base)), []);
  for (const f of ['Weekly', 'Biweekly', 'Bi-Weekly', '', undefined, 'monthly', 'Monthly ']) {
    const d = { ...base }; if (f === undefined) delete d.scheduleFrequency; else d.scheduleFrequency = f;
    const p = normalizePlan(d);
    assert.deepEqual(freqOff(p), [{ field: 'scheduleFrequency', value: f || '' }], JSON.stringify(f));
    assert.equal(sellablePlan([p], MTM_ID, '9554', DAY), null);
  }
  // The renewal is checked too: a 12-month plan renewing weekly, or with no renewal frequency, is off.
  const term = withYearly(SAMPLE.detail['52148a47fd584eebb15e7406b05cacd5']);
  assert.deepEqual(freqOff(normalizePlan(term)), []);
  for (const rf of ['Weekly', 'monthly', '', undefined]) {
    const ri = { ...term.renewalInformation }; if (rf === undefined) delete ri.renewalFrequency; else ri.renewalFrequency = rf;
    assert.deepEqual(freqOff(normalizePlan({ ...term, renewalInformation: ri })), [{ field: 'renewalFrequency', value: rf || '' }], JSON.stringify(rf));
  }
  // Nothing billed repeatedly: no check (pay in full; a renewal of term exactly "None").
  assert.deepEqual(freqOff(normalizePlan(SAMPLE.detail.ea7670c254c646068e9b641c197f3cc0)), []);
  assert.deepEqual(freqOff(normalizePlan(SBX_DETAIL)), []);   // ABC's $0 Cash plan: renewal "None" + "Bi-Weekly"
  assert.deepEqual(freqOff(normalizePlan({ ...SBX_DETAIL, renewalInformation: { term: 'none', renewalFrequency: 'Bi-Weekly' } })).length, 1);
});

test('monthly only: every saved real HYPE plan passes', async () => {
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const plans = Object.values(saved).map(normalizePlan).filter(Boolean);
  assert.ok(plans.length > 0);
  for (const p of plans) assert.deepEqual(freqOff(p), [], p.name);
});

test('monthly only: a weekly plan is hidden, named in freqOff, and refused on the sale and the card step with no ABC write', async () => {
  const weekly = { ...withYearly(SAMPLE.detail[MTM_ID]), scheduleFrequency: 'Weekly' };
  const rts = routes(OK).map(([re, v]) => (String(re) === String(/\/clubs\/plans\/d088/) ? [re, { paymentPlan: { ...weekly, planValidation: 5 } }] : [re, v]));
  mockAbc(rts);
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.deepEqual(d.plans.map((p) => p.planId), []);
  assert.deepEqual(d.freqOff, [{ planId: MTM_ID, name: 'Individual MTM', freq: [{ field: 'scheduleFrequency', value: 'Weekly' }] }]);
  mockAbc(rts);
  assert.equal((await handleJoin(req('/api/join/agreement', SALE()), READY(), 'agreement')).status, 409);
  assert.equal(abcPosts().length, 0);
  mockAbc(rts);
  assert.equal((await handleJoin(req('/api/join/paypage', { club: '9554', planId: MTM_ID }), { ...READY(), ABC_PPS_ID: 'p' }, 'paypage')).status, 409);
});

// ---------------------------------------------------------------- Yearly fee date: counsel's exact-name list (2026-12-16)

const abcFee = (feeName, feeDueDate = '01/01/2027') => ({ feeDueDate, feeName, feeAmount: '$40.00', feeApply: true, feeRecurring: true });
const withFee = (fee) => ({ ...withYearly(SAMPLE.detail[MTM_ID]), clubFees: [fee] });

test('fee rule: only the exact ABC names pass; a trailing space, a shortened name, a case change or an unknown name take the plan off', () => {
  const jan = normalizePlan(withFee(abcFee('Enhancement Fee - January 1')));
  assert.deepEqual(feeOff(jan), []);
  assert.deepEqual([jan.fees[0].rule, jan.fees[0].dayLabel, jan.fees[0].due, jan.fees[0].amount], ['jan1', 'January 1', 'Due January 1', 4000]);
  const pif = normalizePlan(withFee(abcFee('PIF ANNUAL FEE', '12/17/2026')));
  assert.deepEqual(feeOff(pif), []);
  assert.equal(pif.fees[0].rule, 'anniversary');
  for (const name of ['Enhancement Fee - January 1 ', 'Enhancement Fee', 'enhancement fee - january 1', 'Annual Maintenance Fee', 'Annual Fee', 'PIF Annual Fee']) {
    const p = normalizePlan(withFee(abcFee(name)));
    assert.deepEqual(feeOff(p), [{ name, reason: 'fee_name' }], JSON.stringify(name));
    assert.equal(sellablePlan([p], MTM_ID, '9554', new Date('2026-12-16T17:00:00Z')), null);
  }
  // ABC's own date field must agree with the list: an Enhancement fee dated June 1 is off too.
  assert.deepEqual(feeOff(normalizePlan(withFee(abcFee('Enhancement Fee - January 1', '06/01/2027')))), [{ name: 'Enhancement Fee - January 1', reason: 'fee_date' }]);
  // No date from ABC, or an unreadable one: off too, for both listed names (counsel: the date rests on ABC's field).
  for (const name of ['Enhancement Fee - January 1', 'PIF ANNUAL FEE']) {
    for (const due of ['', '1/1/2027', 'January 1']) {
      const p = normalizePlan(withFee(abcFee(name, due)));
      assert.deepEqual(feeOff(p), [{ name, reason: 'fee_date' }], `${name} ${JSON.stringify(due)}`);
      assert.equal(sellablePlan([p], MTM_ID, '9554', new Date('2026-12-16T17:00:00Z')), null);
    }
    const { feeDueDate, ...noField } = abcFee(name);
    assert.deepEqual(feeOff(normalizePlan(withFee(noField))), [{ name, reason: 'fee_date' }]);
  }
  // No ABC fee: no fee line, still sellable.
  const none = normalizePlan({ ...withYearly(SAMPLE.detail[MTM_ID]), clubFees: [] });
  assert.deepEqual([feeOff(none), none.fees], [[], []]);
});

test('fee rule: every saved real ABC plan passes, so no plan drops off the page, except Wayne PIF on its unreadable locker line', async () => {
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const plans = Object.values(saved).map(normalizePlan).filter(Boolean);
  assert.ok(plans.length > 0);
  // The one exception is the lockers rule (its own test, "lockers (CTO and Jamal …)"): Wayne Only Individual - PIF
  // carries a "Lockers Paid In Full" line with no amount, so it is off. No fee name or date takes any plan off.
  for (const p of plans) {
    const expected = p.name === 'Wayne Only Individual - PIF' ? [{ name: 'Lockers Paid In Full', reason: 'locker_line' }] : [];
    assert.deepEqual(feeOff(p), expected, p.name);
  }
});

test('fee rule: a renamed fee in ABC hides the plan, is named in feeOff, and the sale is refused with no ABC write', async () => {
  const renamed = { ...withYearly(SAMPLE.detail[MTM_ID]), clubFees: [abcFee('Enhancement Fee - January 1 ')] };
  const rts = routes(OK).map(([re, v]) => (String(re) === String(/\/clubs\/plans\/d088/) ? [re, { paymentPlan: { ...renamed, planValidation: 5 } }] : [re, v]));
  mockAbc(rts);
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.deepEqual(d.plans.map((p) => p.planId), []);
  assert.deepEqual(d.feeOff, [{ planId: MTM_ID, name: 'Individual MTM', fees: [{ name: 'Enhancement Fee - January 1 ', reason: 'fee_name' }] }]);
  mockAbc(rts);
  const r = await handleJoin(req('/api/join/agreement', SALE()), READY(), 'agreement');
  assert.equal(r.status, 409);
  assert.equal(abcPosts().length, 0);
  // With the exact name, the same plan is listed and feeOff is empty.
  mockAbc(routes(OK).map(([re, v]) => (String(re) === String(/\/clubs\/plans\/d088/) ? [re, { paymentPlan: { ...withFee(abcFee('Enhancement Fee - January 1')), planValidation: 5 } }] : [re, v])));
  const ok = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.deepEqual([ok.plans.map((p) => p.planId), ok.feeOff], [[MTM_ID], []]);
});

// ---------------------------------------------------------------- ABC wiring audit fixes (2026-12-16)

// Staff alerts only (subject "Online sign-up: <state>"), not the member's confirmation email.
const alerts = () => calls.filter((c) => c.url.includes('api.resend.com') && JSON.parse(c.body).subject.includes('Online sign-up')).map((c) => JSON.parse(c.body).text);

test('audit 1: the visitor leaves mid-call; the ABC call, our record and the staff alert still finish under waitUntil', async () => {
  const ac = new AbortController();
  let release;
  const abcReplied = new Promise((r) => { release = r; });
  mockAbc([...routes(async () => { ac.abort(); await abcReplied; return { ...OK, result: { agreementNumber: '12345', memberId: 'e'.repeat(32) } }; }),
    [/\/notes$/, { status: { message: 'success' } }]]);
  const env = READY(); const waits = [];
  const request = new Request('https://hype.test/api/join/agreement', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(SALE()), signal: ac.signal });
  const answer = handleJoin(request, env, 'agreement', { waitUntil: (p) => waits.push(p) });   // nobody reads it
  while (!waits.length) await new Promise((r) => setTimeout(r, 1));
  assert.equal(ac.signal.aborted, true);                   // the person is gone while ABC is still working
  assert.equal(env.JOIN_DB.attempts.get(TX32).state, 'pending');
  release();
  await waits[0];                                         // only the work handed to waitUntil
  assert.equal(env.JOIN_DB.attempts.get(TX32).state, 'created');
  assert.equal(env.JOIN_DB.attempts.get(TX32).agreement_number, '12345');
  assert.equal(alerts().length, 1);
  await answer;
});

test('audit 1: the agreement call gives up after 25 seconds, inside waitUntil\'s 30, and the result is check', async () => {
  const { AGREEMENT_TIMEOUT_MS } = await import('../server/join.js');
  assert.equal(AGREEMENT_TIMEOUT_MS, 25000);
  mockAbc(routes((u, init) => new Promise((_, no) => init.signal.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' }))))));
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms === 25000 ? 0 : ms, ...a);   // no real 25 s wait
  try {
    const env = READY();
    const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
    assert.equal(r.status, 202);
    assert.equal((await r.json()).state, 'check');
    assert.equal(env.JOIN_DB.attempts.get(TX32).state, 'check');
    assert.equal(alerts().length, 1);
  } finally { globalThis.setTimeout = realSetTimeout; }
});

test('audit 3: a refusal ABC documents as "Invalid request" frees the lock; the same person retries with a new card step', async () => {
  let reply = { status: 400, body: { status: { messageCode: 'API-MEM-VAL-0029', message: 'Invalid value for field firstName' } } };
  mockAbc(routes(() => reply));
  const env = READY();
  const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  assert.equal(r.status, 422);
  const d = await r.json();
  assert.deepEqual([d.state, d.fix, d.field], ['error', 'details', 'firstName']);
  // The lock is released, so a person sees it (CTO): one staff alert with ABC's code.
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0], /ABC refused an online sign-up as sent/);
  assert.match(alerts()[0], /API-MEM-VAL-0029/);
  // Same card step again: refused, it was used (tx is unique).
  assert.equal((await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json()).state, 'check');
  // A new card step: the lock is free, the sale goes through.
  reply = OK;
  const again = { ...SALE(), payment: { transactionId: 'a'.repeat(32), paymentType: 'Credit Card' } };
  assert.equal((await (await handleJoin(req('/api/join/agreement', again), env, 'agreement')).json()).state, 'created');
  assert.equal(abcPosts().length, 2);
});

// ---- JOIN_REFUSED_TO_PROSPECT (2026-12-27): a prospect in ABC after a DEFINITE refusal, once per sale; off by default.
const REFUSED = (code = 'API-MEM-MEM-0002', extra = {}) => ({ status: 400, body: { status: { messageCode: code, message: 'Invalid request' }, ...extra } });
const PROSPECT_ID = 'f'.repeat(32);
const prospectRun = async (env, agreementReply, prospectReply = { status: { message: 'success' }, result: { prospectId: PROSPECT_ID } }) => {
  calls = [];
  mockAbc([[/\/prospects$/, prospectReply], ...routes(agreementReply)]);
  const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  const abc = calls.filter((c) => c.url.startsWith('https://api.abcfinancial.com/'));
  return { status: r.status, d: await r.json(), abc, prospects: abc.filter((c) => c.method === 'POST' && /\/prospects$/.test(c.url)), row: env.JOIN_DB.attempts.get(TX32), alert: alerts()[0] || '' };
};

test('refused to prospect, OFF: the sale\'s ABC requests and its answer are byte for byte as before; no prospect, no prospect_state, no alert line', async () => {
  const base = await prospectRun(READY(), REFUSED());
  assert.equal(base.d.state, 'error');
  assert.equal(base.prospects.length, 0);
  const shape = (o) => JSON.stringify([o.status, o.d, o.abc.map((c) => [c.method, c.url, c.body ?? null])]);
  for (const v of ['', 'false', 'TRUE', 'yes', ' true']) {
    const o = await prospectRun({ ...READY(), JOIN_REFUSED_TO_PROSPECT: v }, REFUSED());
    assert.equal(shape(o), shape(base), v);
    assert.equal(o.row.prospect_state, undefined, v);
    assert.equal(/In ABC as a prospect/.test(o.alert), false, v);
  }
  // A created sale, off: unchanged too.
  const ok = await prospectRun(READY(), OK);
  assert.equal(ok.d.state, 'created'); assert.equal(ok.prospects.length, 0);
});

test('refused to prospect, ON: one POST /prospects on a definite refusal with only the prospect fields; the row and the alert say so; the visitor\'s answer is unchanged', async () => {
  const { buildProspectBody, PROSPECT_ON_REFUSAL } = await import('../server/abc.js');
  const off = await prospectRun(READY(), REFUSED());
  for (const code of Object.keys(PROSPECT_ON_REFUSAL)) {
    const env = { ...READY(), JOIN_REFUSED_TO_PROSPECT: 'true' };
    const o = await prospectRun(env, REFUSED(code));
    assert.equal(o.status, 422, code);
    assert.deepEqual(o.d, { ...off.d, code }, `${code}: the visitor's answer changed`);
    assert.equal(o.prospects.length, 1, code);
    const body = JSON.parse(o.prospects[0].body);
    assert.deepEqual(Object.keys(body), ['prospects']);
    const p = body.prospects[0].prospect;
    assert.deepEqual(Object.keys(p.personal).sort(), ['email', 'firstName', 'lastName', 'mobilePhone', 'sendEmail']);
    assert.equal(p.personal.sendEmail, 'false');
    assert.deepEqual([p.personal.firstName, p.personal.lastName, p.personal.email], [MEMBER.firstName, MEMBER.lastName, MEMBER.email]);
    // Exactly what the prospect endpoint's builder makes for this person: no card data, no Pay Page id.
    assert.deepEqual(body, buildProspectBody({ member: { ...MEMBER, ...p.personal, cellPhone: p.personal.mobilePhone }, campaignId: p.agreement.campaignId, today: new Date(p.agreement.beginDate + 'T12:00:00Z') }));
    assert.equal('campaignId' in p, false, 'ABC\'s spec has campaignId under agreement only (2026-12-28)');
    for (const bad of [TX, TX32, 'payPage', 'transaction', 'creditCard', 'birthday']) assert.equal(o.prospects[0].body.includes(bad), false, `${code}: ${bad}`);
    assert.deepEqual([o.row.state, o.row.prospect_state, o.row.prospect_http, o.row.prospect_id], ['error', 'added', 200, PROSPECT_ID], code);
    assert.match(o.alert, /In ABC as a prospect: yes\. Check ABC for any charge before contacting the person\./);
  }
});

test('refused to prospect, ON: none for created, queued, plan_changed, fixable codes, unknown codes (the bare "0106"), 5xx, an unreadable reply, or a refusal carrying ids', async () => {
  const none = [
    ['created', OK],
    ['queued', { status: { messageCode: 'API-MEM-MEM-0018', message: 'queued' }, result: { memberId: 'e'.repeat(32) } }],
    ['plan_changed', REFUSED('API-MEM-DT-0020')],
    ['fix details', REFUSED('API-MEM-VAL-0029')],
    ['fix payment VAL-0106', REFUSED('API-MEM-VAL-0106')],
    ['fix payment MEM-0009', REFUSED('API-MEM-MEM-0009')],
    ['bare 0106', REFUSED('0106')],
    ['DataTrak', REFUSED('API-MEM-DT-001')],
    ['5xx no code', { status: 502, body: {} }],
    ['refusal with a member id', REFUSED('API-MEM-MEM-0002', { result: { memberId: 'e'.repeat(32) } })],
    ['refusal with an agreement number', REFUSED('API-MEM-MEM-0002', { result: { agreementNumber: '123' } })],
  ];
  for (const [label, reply] of none) {
    const o = await prospectRun({ ...READY(), JOIN_REFUSED_TO_PROSPECT: 'true' }, reply);
    assert.equal(o.prospects.length, 0, label);
    assert.equal(o.row.prospect_state, undefined, label);
    assert.equal(/In ABC as a prospect/.test(o.alert), false, label);
  }
  // Unreadable reply (not JSON) and a time-out, read by definiteRefusal itself.
  const { definiteRefusal } = await import('../server/abc.js');
  const body = { status: { messageCode: 'API-MEM-MEM-0002' } };
  assert.equal(definiteRefusal({ ok: false, http: 400, body }), true);
  for (const [label, r] of [['timeout', { timedOut: true, http: 0, body }], ['no answer', { ok: false, http: 0, body }], ['unreadable', { ok: false, http: 400, body: null }],
    ['text body', { ok: false, http: 400, body: 'oops' }], ['null', null], ['200 refusal with ids', { ok: true, http: 200, body: { ...body, result: { memberId: 'x' } } }]]) {
    assert.equal(definiteRefusal(r), false, label);
  }
  // The list: every code is one ABC documents as refused before anything is made, none is fixable on the page, none is
  // a 'check' code; the bare 0106 is not on it.
  const { PROSPECT_ON_REFUSAL, PRE_CHARGE_CODES, agreementOutcome } = await import('../server/abc.js');
  for (const [code, src] of Object.entries(PROSPECT_ON_REFUSAL)) {
    assert.ok(PRE_CHARGE_CODES.includes(code), code);
    assert.match(src, /^create-agreement guide p(9|10|11|12): /, code);
    assert.deepEqual(agreementOutcome({ ok: false, http: 400, body: { status: { messageCode: code } } }), { state: 'error', code }, code);
  }
  assert.equal(['0106', 'API-MEM-VAL-0106'].some((c) => c in PROSPECT_ON_REFUSAL), false);
});

test('refused to prospect, ON: a failed or unanswered prospect POST never changes the sale; once per sale; the ABC cap stops it with no POST', async () => {
  const off = await prospectRun(READY(), REFUSED());
  for (const [label, reply, state, http] of [['502', { status: 502, body: {} }, 'failed', 502], ['400', { status: 400, body: { status: { messageCode: 'X' } } }, 'failed', 400]]) {
    const o = await prospectRun({ ...READY(), JOIN_REFUSED_TO_PROSPECT: 'true' }, REFUSED(), reply);
    assert.equal(o.status, off.status, label); assert.deepEqual(o.d, off.d, label);
    assert.equal(o.prospects.length, 1, label);
    assert.deepEqual([o.row.state, o.row.prospect_state, o.row.prospect_http, o.row.prospect_id], ['error', state, http, ''], label);
    assert.match(o.alert, /In ABC as a prospect: no\. Check ABC for any charge before contacting the person\./, label);
  }
  // A prospect POST that throws (network): failed, the sale's answer as before.
  {
    const env = { ...READY(), JOIN_REFUSED_TO_PROSPECT: 'true' };
    const o = await prospectRun(env, REFUSED(), () => { throw new Error('network'); });
    assert.deepEqual(o.d, off.d);
    assert.equal(o.row.prospect_state === 'failed' || o.row.prospect_state === 'timeout', true, o.row.prospect_state);
  }
  // Once per sale: the claim moves prospect_state from NULL only once.
  const { claimProspect } = await import('../server/joinstore.js');
  const db = new FakeD1(); db.attempts.set('t1', { tx: 't1', state: 'error' });
  assert.equal(await claimProspect(db, 't1'), true);
  assert.equal(await claimProspect(db, 't1'), false);
  db.attempts.get('t1').prospect_state = 'added';
  assert.equal(await claimProspect(db, 't1'), false);
  assert.equal(await claimProspect(db, 'nope'), false);
  // The daily cap: reached during the sale, so the prospect gate stops before any POST; prospect_state 'cap'.
  const env = { ...READY(), JOIN_REFUSED_TO_PROSPECT: 'true', ABC_DAILY_CAP: '300' };
  const capped = await prospectRun(env, () => { env.JOIN_DB.counters.set(`abc:${detroitDate()}`, 300); return REFUSED(); });
  assert.deepEqual(capped.d, off.d);
  assert.equal(capped.prospects.length, 0);
  assert.equal(capped.row.prospect_state, 'cap');
  assert.match(capped.alert, /In ABC as a prospect: no\./);
  // The prospect POST is counted like every ABC call (the meter counts each fetch).
  const env2 = { ...READY(), JOIN_REFUSED_TO_PROSPECT: 'true' };
  const counted = await prospectRun(env2, REFUSED());
  assert.equal(env2.JOIN_DB.counters.get(`abc:${detroitDate()}`), counted.abc.length);
  // Sandbox clubs: only with JOIN_SANDBOX_WRITES (the source line).
  const src = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.match(src, /if \(refusedToProspect\(env\) && outcome\.state === 'error' && definiteRefusal\(r\) && \(!CLUBS\[club\]\.sandbox \|\| sandboxWritesOn\(env\)\)\) \{/);
});

// ---- The front desk pass (Jamal, 2026-12-27): sign-ups without a card; release --joining-prospects.
const DESK = (extra = {}) => ({ ...READY(), ABC_AGREEMENTS_ENABLED: '', ABC_PROSPECTS_ENABLED: 'true', ABC_PAYPAGE_OFF: 'true', ...extra });
const DESK_ID = 'ab'.repeat(16);
const DESK_PID = 'c'.repeat(32);
const deskBody = (extra = {}) => ({ club: '9554', requestId: DESK_ID, planId: MTM_ID, shownSummary: planSummary(MTM), member: { ...MEMBER, birthday: '1990-04-02' }, turnstile: 't', ...extra });
const deskRoutes = ({ prospect = { status: { message: 'success' }, result: { prospectId: DESK_PID } }, note = { status: { message: 'success' } } } = {}) =>
  [[/\/prospects\/[0-9a-f]{32}\/notes$/, note], [/\/prospects$/, prospect], ...routes(OK)];
const deskRun = async (env, body = deskBody(), r = deskRoutes()) => {
  calls = []; mockAbc(r);
  const res = await handleJoin(req('/api/join/prospect', body), env, 'prospect');
  const abc = calls.filter((c) => c.url.startsWith('https://api.abcfinancial.com/'));
  return { status: res.status, d: await res.json(), abc, posts: abc.filter((c) => c.method === 'POST'), alert: alerts()[0] || '', mail: calls.filter((c) => c.url.includes('api.resend.com')).map((c) => JSON.parse(c.body)), row: env.JOIN_DB.attempts.get(String(body.requestId)) };
};

test('front desk pass: off unless ABC_PROSPECTS_ENABLED and ABC_PAYPAGE_OFF with agreements off (or the test site switch); no ABC call when off', async () => {
  for (const [label, env] of [['card checkout', READY()], ['prospects without paypage off', { ...READY(), ABC_AGREEMENTS_ENABLED: '', ABC_PROSPECTS_ENABLED: 'true' }],
    ['agreements on too', DESK({ ABC_AGREEMENTS_ENABLED: 'true' })], ['preview switch without JOIN_PREVIEW', { ...READY(), JOIN_DESK_PASS_PREVIEW: 'true' }]]) {
    const o = await deskRun(env);
    assert.equal(o.status, 503, label); assert.equal(o.d.error, 'not_enabled', label);
    assert.equal(o.abc.length, 0, label); assert.equal(o.mail.length, 0, label);
  }
  // The plans reply tells the page.
  mockAbc(routes(OK));
  assert.equal((await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json()).settings.deskPass, false);
  assert.equal((await (await handleJoin(req('/api/join/plans?club=9554'), DESK(), 'plans')).json()).settings.deskPass, true);
  // In this mode no card path can open: the agreement and the Pay Page both answer 503 with no ABC write.
  const env = DESK(); calls = []; mockAbc(routes(OK));
  const ag = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  assert.deepEqual([ag.status, (await ag.json()).error], [503, 'not_enabled']);
  const pp = await handleJoin(req('/api/join/paypage', { club: '9554' }), env, 'paypage');
  assert.deepEqual([pp.status, (await pp.json()).error], [503, 'paypage_not_ready']);
  assert.equal(calls.filter((c) => c.method === 'POST' && c.url.startsWith('https://api.abcfinancial.com/')).length, 0);
});

test('front desk pass: the pass, the row, one ABC prospect plus one note with the code, and the staff alert in the passed words', async () => {
  const { PASS_CODE_RE } = await import('../server/joinstore.js');
  const { planTitle, money } = await import('../server/join-flow.mjs');
  const env = DESK();
  mockAbc(routes(OK));
  const listed = (await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json()).plans.find((p) => p.planId === MTM_ID);
  const o = await deskRun(env);
  assert.equal(o.status, 200);
  assert.equal(o.d.state, 'pass');
  const p = o.d.pass;
  assert.match(p.code, PASS_CODE_RE);
  // The name and email are on the pass (Jamal, 2026-12-27); the phone never is.
  assert.deepEqual(p, { code: p.code, firstName: 'Test', lastName: 'Person', email: MEMBER.email, club: '9554', clubName: 'Dearborn Heights', plan: planTitle(listed), dueToday: listed.dueToday.total });
  assert.equal(JSON.stringify(o.d).includes(MEMBER.cellPhone), false, 'no phone in the reply');
  assert.equal(JSON.stringify({ ...o.d, pass: { ...p, email: '' } }).includes(MEMBER.email), false, 'the email only in pass.email');
  // The row: plain, frozen plan and amount, the code.
  assert.deepEqual([o.row.state, o.row.pass_code, o.row.plan_id, o.row.plan_name, o.row.due_today, o.row.email, o.row.phone],
    ['desk_pass', p.code, MTM_ID, planTitle(listed), listed.dueToday.total, MEMBER.email, MEMBER.cellPhone]);
  // ABC: no agreement, one prospect (the fixed prospect fields), one note on that prospect with the code.
  assert.equal(o.posts.length, 2);
  assert.match(o.posts[0].url, /\/9554\/prospects$/);
  assert.deepEqual(Object.keys(JSON.parse(o.posts[0].body).prospects[0].prospect.personal).sort(), ['email', 'firstName', 'lastName', 'mobilePhone', 'sendEmail']);
  assert.match(o.posts[1].url, new RegExp(`/9554/prospects/${DESK_PID}/notes$`));
  // No code anywhere a person reads (Jamal, 2026-12-27): the ABC note, the staff email's subject and body.
  assert.deepEqual(JSON.parse(o.posts[1].body), { note: { text: `Signed up online. Plan: ${planTitle(listed)}. Due at sign-up, as shown online: ${money(listed.dueToday.total)}. Nothing was charged online.` } });
  for (const post of o.posts) assert.equal(post.body.includes(p.code), false, 'no code to ABC');
  assert.equal(o.abc.some((c) => c.url.includes('/members/agreements')), false);
  assert.deepEqual([o.row.prospect_state, o.row.prospect_id, o.row.note_state, o.row.alert_sent], ['noted', DESK_PID, 'added', 1]);
  // The staff alert: one, to JOIN_ALERT_TO, reply_to the person, the passed wording.
  assert.equal(o.mail.length, 1);
  const m = o.mail[0];
  assert.deepEqual(m.to, ['staff@example.com']);
  assert.equal(m.reply_to, MEMBER.email);
  assert.equal(m.subject, 'Online sign-up: Test Person, HYPE Dearborn Heights');
  const lines = m.text.split('\n');
  assert.deepEqual(lines.slice(0, 7), [
    'Someone asked to join online and will pay at the front desk. Nobody has been charged. Please call them.',
    'Name: Test Person', `Email: ${MEMBER.email}`, `Mobile: ${MEMBER.cellPhone}`,
    'Gym: HYPE Dearborn Heights', `Plan: ${planTitle(listed)}`, `Due at sign-up, as shown to them: ${money(listed.dueToday.total)}`]);
  assert.match(lines[7], /^Submitted: [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s?[AP]M$/);
  assert.deepEqual(lines.slice(8), ['In ABC as a prospect: yes, the plan and amount are in the prospect\'s notes', 'Reply to this email to write to them.']);
  assert.equal(`${m.subject}\n${m.text}\n${m.html}`.includes(p.code), false, 'no code in the staff email');
  assert.equal(/\bcode\b/i.test(`${m.subject}\n${m.text}`), false);
});

test('front desk pass: a double click (same request id) gets the same pass with no second ABC call, alert or Turnstile check', async () => {
  const env = DESK();
  const first = await deskRun(env);
  const again = await deskRun(env);
  assert.equal(again.status, 200);
  assert.deepEqual(again.d.pass, first.d.pass);   // the replay's name and email come from the saved row
  assert.deepEqual([again.d.pass.lastName, again.d.pass.email], ['Person', MEMBER.email]);
  assert.equal(first.d.ads, true); assert.equal(again.d.ads, undefined, 'a repeat carries no ads flag, so the page sends no second event');
  assert.equal(again.abc.length, 0); assert.equal(again.mail.length, 0);
  assert.equal(calls.filter((c) => c.url.includes('challenges.cloudflare.com')).length, 0, 'the replay made no Turnstile call');   // calls: the replay's own
  // ads: true only for an adult by the date of birth given, on a plan that is not an insurance plan.
  const adult = await deskRun(DESK(), deskBody({ member: { ...MEMBER, birthday: '1990-04-02' } }));
  assert.equal(adult.d.ads, true);
  const minor = await deskRun(DESK(), deskBody({ member: { ...MEMBER, birthday: `${new Date().getFullYear() - 17}-01-01` } }));
  assert.equal(minor.status, 200); assert.equal(minor.d.ads, false);
  // A new request id is a new pass.
  const other = await deskRun(env, deskBody({ requestId: 'cd'.repeat(16) }));
  assert.notEqual(other.d.pass.code, first.d.pass.code);
  // A request id that isn't 32 hex is refused before anything.
  const bad = await deskRun(DESK(), deskBody({ requestId: 'x' }));
  assert.equal(bad.status, 400); assert.equal(bad.abc.length, 0);
});

test('front desk pass, Meta: one CompleteRegistration per new pass, hashed, no value, never Purchase; off with the switch; every opt-out and any doubt about age skips it; a failure never touches the pass', async () => {
  const { META_PASS_FIELDS } = await import('../server/joinstore.js');
  const M = (extra = {}) => DESK({ ...META_ENV, ...extra });
  const PAGE_DATA = { fbc: GRANTED.fbc, fbp: GRANTED.fbp, consent_ad_user_data: 'granted', page_path: '/join/', gpc: false };
  const adult = (extra = {}) => deskBody({ member: { ...MEMBER, birthday: '1990-04-02' }, others: 0, page: PAGE_DATA, ...extra });
  const graph = () => calls.filter((c) => c.url.includes('graph.facebook.com'));
  const withMeta = (reply = { events_received: 1 }) => [[/graph\.facebook\.com/, reply], ...deskRoutes()];

  const env = M();
  const o = await deskRun(env, adult(), withMeta());
  assert.equal(o.d.state, 'pass');
  assert.equal(graph().length, 1);
  const sent = JSON.parse(graph()[0].body);
  const ev = sent.data[0];
  assert.equal(sent.data.length, 1);
  assert.equal(ev.event_name, 'CompleteRegistration');
  assert.deepEqual(Object.keys(ev).sort(), ['action_source', 'event_id', 'event_name', 'event_source_url', 'event_time', 'user_data'], 'no custom_data: no value');
  for (const k of Object.keys(ev.user_data)) assert.ok(META_PASS_FIELDS.includes(k), k);
  assert.deepEqual([ev.user_data.em, ev.user_data.ph, ev.user_data.fn, ev.user_data.ln], [[await sha(MEMBER.email)], [await sha('13135550100')], [await sha('test')], [await sha('person')]]);
  assert.deepEqual([ev.user_data.fbc, ev.user_data.fbp], [GRANTED.fbc, GRANTED.fbp]);
  assert.match(ev.event_id, /^[0-9a-f]{20}$/);
  assert.match(ev.event_source_url, /^https:\/\/[^?#]+\/join\/$/);
  const raw = JSON.stringify(ev);
  for (const no of [MEMBER.email, MEMBER.cellPhone, 'Person', DESK_ID, o.d.pass.code, o.d.pass.plan, 'value', 'Purchase', 'country']) assert.equal(raw.includes(no), false, no);
  assert.equal(o.row.meta_state, 'sent');
  // The same request again: the same pass, no second event. A new pass is a new event id.
  assert.equal((await deskRun(env, adult(), withMeta())).d.state, 'pass');
  assert.equal(graph().length, 0);
  await deskRun(env, adult({ requestId: 'cd'.repeat(16) }), withMeta());
  assert.notEqual(JSON.parse(graph()[0].body).data[0].event_id, ev.event_id);

  // Off (as on the live site), an opt-out, or any doubt about age: nothing is sent, the pass is given, the row says why.
  const skip = async (label, want, e, b, headers) => {
    calls = []; mockAbc(withMeta());
    const r = new Request('https://hype.test/api/join/prospect', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) });
    const res = await handleJoin(r, e, 'prospect');
    assert.equal((await res.json()).state, 'pass', label);
    assert.equal(graph().length, 0, label);
    assert.equal(e.JOIN_DB.attempts.get(DESK_ID).meta_state, want, label);
  };
  await skip('switch off', 'skipped:disabled', M({ META_CAPI_ENABLED: 'false' }), adult());
  await skip('no keys', 'skipped:not_configured', M({ META_CAPI_TOKEN: '' }), adult());
  await skip('GPC from the page', 'skipped:gpc', M(), adult({ page: { ...PAGE_DATA, gpc: true } }));
  await skip('GPC header', 'skipped:gpc', M(), adult(), { 'Sec-GPC': '1' });
  await skip('the privacy choices cookie', 'skipped:optout', M(), adult(), { Cookie: '_ga=GA1.1.1.2; hype_dns=1' });
  await skip('said no', 'skipped:denied', M(), adult({ page: { ...PAGE_DATA, consent_ad_user_data: 'denied' } }));
  await skip('under 18', 'skipped:minor', M(), adult({ member: { ...MEMBER, birthday: `${new Date().getFullYear() - 17}-01-01` } }));

  // Meta refuses or the network fails: the pass, the staff alert and the row stand.
  for (const [reply, want] of [[{ status: 400, body: {} }, 'rejected:400'], [() => { throw new Error('network'); }, 'failed']]) {
    const f = await deskRun(M(), adult(), withMeta(reply));
    assert.deepEqual([f.d.state, f.mail.length, f.row.meta_state], ['pass', 1, want]);
  }
  // The row did not save: nothing to claim, nothing sent.
  const unsaved = M(); unsaved.JOIN_DB.failDesk = true;
  assert.equal((await deskRun(unsaved, adult(), withMeta())).d.state, 'pass');
  assert.equal(graph().length, 0);
  const js = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.match(js, /minor: buyerMinorOrUnknown\(age\), insurance: isInsurancePlan\(club, listed\),/);
  // Jamal, 2026-12-31: the age of the person signing up decides, known and 18 or over. Nobody else on the plan is ever in
  // the event, so a Family sign-up counts.
  const { buyerMinorOrUnknown } = await import('../server/join.js');
  for (const [age, none] of [[36, false], [18, false], [17, true], [0, true], [null, true], [undefined, true], ['36', true]]) assert.equal(buyerMinorOrUnknown(age), none, String(age));
  // The reply gives the page the server event's own id (Meta counts the two as one), only when ads is true.
  const idEnv = M(); const withId = await deskRun(idEnv, adult(), withMeta());
  assert.equal(withId.d.ads, true); assert.equal(withId.d.eventId, JSON.parse(graph()[0].body).data[0].event_id);
  // Any opt-out: no id for the page either, so browser and server always agree.
  for (const page of [{ ...PAGE_DATA, gpc: true }, { ...PAGE_DATA, consent_ad_user_data: 'denied' }]) assert.equal('eventId' in (await deskRun(M(), adult({ page }), withMeta())).d, false);
  // The hidden box filled in (a bot): refused; no row, ABC call, email or Meta event.
  const botEnv = M(); const bot = await deskRun(botEnv, adult({ trap: 'http://spam.example' }), withMeta());
  assert.deepEqual([bot.status, bot.abc.length, bot.mail.length, graph().length, botEnv.JOIN_DB.attempts.size], [403, 0, 0, 0, 0]);
  // No date of birth on a plan that asks for one (2026-12-31): refused, nothing saved or sent.
  const noAgeEnv = M(); const noAge = await deskRun(noAgeEnv, adult({ member: MEMBER }), withMeta());
  assert.deepEqual([noAge.status, noAge.d.fields, noAge.abc.filter((c) => c.method === 'POST').length, noAge.mail.length, graph().length, noAgeEnv.JOIN_DB.attempts.size], [400, { birthday: 'birthday' }, 0, 0, 0, 0]);
  for (const member of [{ cellPhone: '1111111111' }, { email: 'sam@gmail.con' }]) assert.equal((await deskRun(M(), adult({ member: { ...MEMBER, birthday: '1990-04-02', ...member } }), withMeta())).status, 400);
  // The page sends the answers and a count; no pixel code in the page itself (Tag Manager holds it).
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.match(page, /page: pageData\(\), others: \(st\.secondaries \|\| \[\]\)\.length,/);
  assert.equal(/fbq\(|connect\.facebook\.net/.test(page), false);
});

test('front desk pass email (DESK_PASS_EMAIL): off unless exactly "true"; on, one per new pass, saved on the row; never on a replay or an unsaved row; a failure never touches the pass', async () => {
  const toPerson = (o) => o.mail.filter((m) => m.subject === 'Your HYPE front desk pass');
  for (const v of [undefined, '', 'false', 'TRUE', '1']) {
    const o = await deskRun(DESK(v === undefined ? {} : { DESK_PASS_EMAIL: v }));
    assert.deepEqual([o.d.state, o.mail.length, toPerson(o).length, o.row.confirm_sent], ['pass', 1, 0, undefined], String(v));
  }
  const env = DESK({ DESK_PASS_EMAIL: 'true' });
  const o = await deskRun(env);
  assert.equal(o.d.state, 'pass');
  assert.equal(o.mail.length, 2, 'the staff alert and the person\'s copy');
  const [m] = toPerson(o);
  assert.deepEqual([m.to, m.from, m.reply_to], [[MEMBER.email], env.LEAD_FROM, 'info@hypeathletics.org']);
  for (const s of ['Hi Test,', 'Name: Test Person', 'Gym: HYPE Dearborn Heights', `Plan: ${o.d.pass.plan}`, 'Nothing has been charged.']) assert.ok(m.text.includes(s), s);
  assert.equal(`${m.subject}${m.text}${m.html}`.includes(o.d.pass.code), false, 'no code');
  assert.deepEqual([o.row.confirm_sent, o.row.confirm_status, o.row.alert_sent], [1, 200, 1]);
  // The pass screen's line only when the email service accepted it (legal, 2026-12-27).
  assert.equal(o.d.emailed, true);
  assert.equal('emailed' in (await deskRun(DESK())).d, false, 'switch off: no word of it');
  // The same request again: the same pass, no email.
  const same = await deskRun(env);
  assert.deepEqual([same.d.state, same.mail.length, 'emailed' in same.d], ['pass', 0, false]);
  // No answer in time: the pass is given without the line, and the email's result is still saved when it comes.
  const { setPassEmailWaitForTests, PASS_EMAIL_WAIT_MS } = await import('../server/join.js');
  assert.equal(PASS_EMAIL_WAIT_MS, 2500);
  setPassEmailWaitForTests(20);
  try {
    const slowEnv = DESK({ DESK_PASS_EMAIL: 'true' }); const later = [];
    let answer; const held = new Promise((r) => { answer = r; });
    mockAbc([[/api\.resend\.com/, async () => { await held; return { status: 200, body: {} }; }], ...deskRoutes()]);
    const r = await handleJoin(req('/api/join/prospect', deskBody()), slowEnv, 'prospect', { waitUntil: (p) => later.push(p) });
    const d = await r.json();
    assert.deepEqual([r.status, d.state, 'emailed' in d], [200, 'pass', false]);
    answer(); await Promise.all(later);
    assert.equal(slowEnv.JOIN_DB.attempts.get(DESK_ID).confirm_sent, 1);
  } finally { setPassEmailWaitForTests(0); }
  // Resend refuses everything: the pass stands and the row says so.
  const bad = await deskRun(DESK({ DESK_PASS_EMAIL: 'true' }), deskBody(), [[/api\.resend\.com/, { status: 500, body: {} }], ...deskRoutes()]);
  assert.deepEqual([bad.status, bad.d.state, bad.row.confirm_sent, bad.row.confirm_status, 'emailed' in bad.d], [200, 'pass', 0, 500, false]);
  // The row did not save: staff still get the alert, the person gets no email.
  const unsaved = DESK({ DESK_PASS_EMAIL: 'true' }); unsaved.JOIN_DB.failDesk = true;
  const u = await deskRun(unsaved);
  assert.deepEqual([u.d.state, u.mail.length, toPerson(u).length], ['pass', 1, 0]);
  // The follow-up that retries a sale's confirmation never picks up a pass (it takes state 'created' only).
  assert.match(readFileSync(new URL('../server/joinstore.js', import.meta.url), 'utf8'), /WHERE state = 'created' AND COALESCE\(confirm_sent, 0\) = 0/);
});

test('prospect date: the Detroit day, never tomorrow for an evening sign-up; ABC\'s memberId is read as the id', async () => {
  const { buildProspectBody, prospectOutcome } = await import('../server/abc.js');
  const real = Date;
  try {
    globalThis.Date = class extends real { constructor(...a) { super(...(a.length ? a : ['2027-01-01T01:30:00Z'])); } };   // 8:30 PM on Dec 31 in Detroit
    assert.equal(buildProspectBody({ member: MEMBER }).prospects[0].prospect.agreement.beginDate, '2026-12-31');
  } finally { globalThis.Date = real; }
  assert.deepEqual(prospectOutcome({ ok: true, http: 200, body: { status: { message: 'success' }, result: { memberId: DESK_PID } } }), { state: 'added', http: 200, id: DESK_PID });
  assert.equal(prospectOutcome(null).state, 'failed');
});

test('front desk pass: ABC failing, not answering, the note failing, or the cap never stop the pass; the alert says which', async () => {
  const cases = [
    ['prospect 502', { prospect: { status: 502, body: {} } }, 1, 'failed', 'no, ABC did not take it: add them by hand'],
    ['note 500', { note: { status: 500, body: {} } }, 2, 'added', 'yes, but the note with the plan and amount did not save'],
    // ABC's own words decide, not the HTTP status (CTO, 2026-12-28).
    ['200 with an error', { prospect: { status: { message: 'Invalid request', messageCode: '0100' }, result: { memberId: DESK_PID } } }, 1, 'failed', 'no, ABC did not take it: add them by hand'],
    ['200 with no id', { prospect: { status: { message: 'success' }, result: {} } }, 1, 'no_id', 'unknown, ABC gave no record number: check ABC before adding them'],
    ['200 with a bad id', { prospect: { status: { message: 'success' }, result: { memberId: '123' } } }, 1, 'no_id', 'unknown, ABC gave no record number: check ABC before adding them'],
    ['the note: 200 with an error', { note: { status: { message: 'Invalid request' } } }, 2, 'added', 'yes, but the note with the plan and amount did not save'],
  ];
  for (const [label, r, posts, state, line] of cases) {
    const env = DESK();
    const o = await deskRun(env, deskBody(), deskRoutes(r));
    assert.equal(o.status, 200, label); assert.equal(o.d.state, 'pass', label);
    assert.equal(o.posts.length, posts, label);
    assert.equal(o.row.prospect_state, state, label);
    assert.match(o.alert, new RegExp(`In ABC as a prospect: ${line.replace(/[()]/g, '\\$&')}`), label);
  }
  // A thrown prospect POST (network).
  {
    const env = DESK();
    const o = await deskRun(env, deskBody(), deskRoutes({ prospect: () => { throw new Error('network'); } }));
    assert.equal(o.d.state, 'pass');
    assert.ok(['failed', 'timeout'].includes(o.row.prospect_state), o.row.prospect_state);
  }
  // The day's cap reached: no prospect POST, the pass and the alert still go.
  // (The plan list is read first, so it is saved; then the counter is put at the cap.)
  const env = DESK({ ABC_DAILY_CAP: '300' });
  mockAbc(routes(OK));
  await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  env.JOIN_DB.counters.set(`abc:${detroitDate()}`, 300);
  const capped = await deskRun(env);
  assert.equal(capped.d.state, 'pass');
  assert.equal(capped.posts.length, 0);
  assert.equal(capped.row.prospect_state, 'cap');
  assert.match(capped.alert, /In ABC as a prospect: no, ABC did not take it: add them by hand/);
});

test('front desk pass: the test site shows it with no ABC write; a changed plan or a failed save; the row is purged with the rest', async () => {
  // Test site: JOIN_PREVIEW and JOIN_DESK_PASS_PREVIEW, ABC_PROSPECTS_ENABLED never needed; ABC is never written.
  const t = await deskRun({ ...READY(), JOIN_PREVIEW: 'true', JOIN_DESK_PASS_PREVIEW: 'true' });
  assert.equal(t.d.state, 'pass');
  assert.equal(t.posts.length, 0);
  assert.equal(t.mail[0].subject, '[TEST] Online sign-up: Test Person, HYPE Dearborn Heights');   // no code (Jamal, 2026-12-27)
  assert.match(t.alert, /In ABC as a prospect: not tried \(test site\)/);
  // Even with ABC_PROSPECTS_ENABLED on the test site, no ABC write.
  const t2 = await deskRun({ ...DESK(), JOIN_PREVIEW: 'true' });
  assert.equal(t2.posts.length, 0);
  // The plan's summary changed since the page showed it: 409, nothing saved or sent.
  const ch = await deskRun(DESK(), deskBody({ shownSummary: 'old' }));
  assert.deepEqual([ch.status, ch.d.error, ch.posts.length, ch.mail.length, ch.row], [409, 'plan_changed', 0, 0, undefined]);
  const gone = await deskRun(DESK(), deskBody({ planId: 'f'.repeat(32) }));
  assert.deepEqual([gone.status, gone.d.error], [409, 'plan_unavailable']);
  // The database refuses the row (e.g. before the migration): the person still gets the pass, staff still get the alert.
  const env = DESK(); env.JOIN_DB.failDesk = true;
  const f = await deskRun(env);
  assert.equal(f.d.state, 'pass'); assert.equal(f.mail.length, 1); assert.equal(f.row, undefined);
  // Purge: a desk_pass row's contact fields go after a year like every other settled row.
  const { purgeOldContacts } = await import('../server/joinstore.js');
  const db = new FakeD1(); db.attempts.set('p1', { tx: 'p1', state: 'desk_pass', created_at: '2020-01-01T00:00:00.000Z', first_name: 'A', last_name: 'B', email: 'a@b.co', phone: '1', email_hash: 'h' });
  await purgeOldContacts(db);
  assert.deepEqual([db.attempts.get('p1').first_name, db.attempts.get('p1').email], ['', '']);
});

// ---- CTO review of 4706005 (2026-12-27): limits, a failed save, harmless release probes, the request id kept private.
test('front desk pass: 60 requests an hour per visitor, replays included, counted before the pass is looked up', async () => {
  const { visitorKey } = await import('../server/joinstore.js');
  const env = DESK();
  const first = await deskRun(env);
  assert.equal(first.status, 200);
  // The visitor's prospect counter at the limit: even a replay of a saved pass is refused, so the lookup never ran.
  const key = await visitorKey(req('/api/join/prospect', deskBody()), 'prospect', new Date(), env.JOIN_EVENT_SALT);
  assert.equal(env.JOIN_DB.counters.get(key), 1, 'every request is counted, under the salted visitor key');
  env.JOIN_DB.counters.set(key, 60);
  const reads = env.JOIN_DB.log.length;
  const over = await deskRun(env);
  assert.deepEqual([over.status, over.d.error, over.abc.length, over.mail.length], [429, 'slow_down', 0, 0]);
  assert.equal(env.JOIN_DB.log.slice(reads).some((l) => !l.startsWith('bump:')), false, 'nothing but the counter is touched');
  assert.equal(calls.filter((c) => c.url.includes('challenges.cloudflare.com')).length, 0);
  // The limit in the source: 60, in the shared table that runs before route().
  const src = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.match(src, /const VISITOR_LIMITS = \{ plans: 60, terms: 60, paypage: 20, agreement: 5, prospect: 60 \};/);
});

test('front desk pass: new passes capped per visitor at 10 an hour and 20 in 24 hours; a replay is not a new pass', async () => {
  const { visitorKey } = await import('../server/joinstore.js');
  const { PASS_PER_HOUR, PASS_PER_DAY } = await import('../server/join.js');
  assert.deepEqual([PASS_PER_HOUR, PASS_PER_DAY], [10, 20]);
  const id = (i) => i.toString(16).padStart(32, '0');
  const env = DESK();
  for (let i = 1; i <= 10; i++) assert.equal((await deskRun(env, deskBody({ requestId: id(i) }))).status, 200, `pass ${i}`);
  const eleventh = await deskRun(env, deskBody({ requestId: id(11) }));
  assert.deepEqual([eleventh.status, eleventh.d.error, eleventh.posts.length, eleventh.mail.length, eleventh.row], [429, 'slow_down', 0, 0, undefined]);
  // A replay of an earlier pass still answers with that pass.
  const replay = await deskRun(env, deskBody({ requestId: id(3) }));
  assert.equal(replay.status, 200); assert.equal(replay.d.state, 'pass');
  // 24 hours: 20 new passes in the earlier hours refuse a new one now; the same count 25 hours ago does not.
  const now = Date.now();
  const r = req('/api/join/prospect', deskBody());
  const day = DESK();
  day.JOIN_DB.counters.set(await visitorKey(r, 'pass', new Date(now - 5 * 3600e3), day.JOIN_EVENT_SALT), 20);
  assert.equal((await deskRun(day)).status, 429);
  const old = DESK();
  old.JOIN_DB.counters.set(await visitorKey(r, 'pass', new Date(now - 25 * 3600e3), old.JOIN_EVENT_SALT), 20);
  assert.equal((await deskRun(old)).status, 200);
});

test('front desk pass: the row not saved, the pass shows only if staff got the email or ABC took the prospect; else 503', async () => {
  const mailDown = [/api\.resend\.com/, { status: 500, body: {} }];
  const cases = [
    ['email ok, ABC down', deskRoutes({ prospect: { status: 502, body: {} } }), 200],
    ['email down, ABC took it', [mailDown, ...deskRoutes()], 200],
    ['email down, ABC down', [mailDown, ...deskRoutes({ prospect: { status: 502, body: {} } })], 503],
  ];
  for (const [label, r, status] of cases) {
    const env = DESK(); env.JOIN_DB.failDesk = true;
    let handed = 0;
    calls = []; mockAbc(r);
    const res = await handleJoin(req('/api/join/prospect', deskBody()), env, 'prospect', { waitUntil: () => { handed++; } });
    const d = await res.json();
    assert.equal(res.status, status, label);
    assert.equal(handed, 0, `${label}: ABC and the email ran before the answer`);
    assert.equal(calls.filter((c) => c.url.includes('api.resend.com')).length, 1, label);
    if (status === 200) assert.equal(d.state, 'pass', label);
    else assert.deepEqual(d, { error: 'not_saved' }, label);
  }
  // Saved: unchanged, the work goes to waitUntil after the reply.
  const env = DESK(); let handed = 0; const later = [];
  calls = []; mockAbc(deskRoutes());
  const ok = await handleJoin(req('/api/join/prospect', deskBody()), env, 'prospect', { waitUntil: (p) => { handed++; later.push(p); } });
  assert.equal(ok.status, 200); assert.equal(handed, 1);
  await Promise.all(later);   // finished here, or its email lands in a later test's calls
});

test('release probes in front desk pass mode: agreement and Pay Page answer 503 with no row, lock, Turnstile or ABC call', async () => {
  const env = DESK();
  for (const [action, error] of [['agreement', 'not_enabled'], ['paypage', 'paypage_not_ready']]) {
    calls = []; mockAbc(deskRoutes());
    const res = await handleJoin(req(`/api/join/${action}`, { club: '9554' }), env, action);
    assert.deepEqual([res.status, (await res.json()).error], [503, error], action);
    assert.equal(calls.length, 0, `${action}: no fetch at all (no ABC, no Turnstile)`);
    assert.equal(res.headers.get('x-abc-calls'), '0');
  }
  assert.equal(env.JOIN_DB.attempts.size, 0, 'no row');
  assert.equal(env.JOIN_DB.counters.size, 0, 'no counter or lock');
  // The switch checks are the first thing after the configuration checks, before the visitor counter.
  const src = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  const top = src.slice(src.indexOf('async function handleJoinCounted('), src.indexOf('if (env.JOIN_DB && VISITOR_LIMITS[action])'));
  assert.ok(top.includes("if (action === 'paypage' && on(env, 'ABC_PAYPAGE_OFF')) return json(503, { error: 'paypage_not_ready' });"));
  assert.ok(top.includes("if (action === 'agreement' && !on(env, 'ABC_AGREEMENTS_ENABLED') && !sandboxWritesOn(env)) return json(503, { error: 'not_enabled' });"));
});

test('front desk pass: the request id never appears in a URL, an outside call, an analytics event or a log line', async () => {
  const logged = [];
  const orig = console.log;
  console.log = (...a) => { logged.push(a.map(String).join(' ')); };
  let o;
  try { o = await deskRun(DESK()); } finally { console.log = orig; }
  assert.equal(o.status, 200);
  assert.equal(logged.some((l) => l.includes(DESK_ID)), false, logged.join('\n'));
  // Nor the name or email the pass now shows (2026-12-27).
  assert.equal(logged.some((l) => l.includes(MEMBER.email) || l.includes('Person')), false, logged.join('\n'));
  for (const c of calls) {
    assert.equal(c.url.includes(DESK_ID), false, c.url);
    assert.equal(String(c.body || '').includes(DESK_ID), false, c.url);
  }
  assert.equal(JSON.stringify(o.d).includes(DESK_ID), false, 'not in the reply either');
  // The page: the id goes only in the POST body to /api/join/prospect; never in a URL, a track() call or the event.
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.equal(page.split('st.deskRequest').length - 1, 3, 'made once, sent once (the check and the set in submitDesk, the body)');
  assert.ok(page.includes("r = await fetch('/api/join/prospect', { method: 'POST',"));
  const ev = page.slice(page.indexOf('function passEvent('), page.indexOf('\n  }\n', page.indexOf('function passEvent(')));
  assert.equal(/deskRequest|requestId/.test(ev), false);
  assert.equal(/track\([^)]*(deskRequest|requestId)/.test(page), false);
});

test('front desk pass screen: no code (Jamal, 2026-12-27); the name is the big line, then email, gym, plan, due, the screenshot line', () => {
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.match(page, /<p class="pass-name" data-pass-name><\/p>\n\s+<p class="pass-email" data-pass-email><\/p>\n\s+<p data-pass-gym><\/p>\n\s+<p><span class="muted">Plan:<\/span> <span data-pass-plan><\/span><\/p>\n\s+<p><span class="muted">Due at sign-up:<\/span> <b data-pass-due><\/b><\/p>\n\s+<p class="small" data-pass-shot>Take a screenshot so you have it at the desk\.<\/p>\n\s+<p class="small" data-pass-emailed hidden>We also emailed this to you\.<\/p>/);
  // Shown only when the server says the email was accepted.
  assert.ok(page.includes("showPass(res.pass, res.emailed === true);") && page.includes("$('[data-pass-emailed]').hidden = !emailed;"));
  assert.equal(/data-pass-code|pass-code|p\.code\)|textContent = p\.code/.test(page), false, 'the code is never put on the page');
  const sp = page.slice(page.indexOf('function showPass('), page.indexOf('\n  }\n', page.indexOf('function showPass(')));
  assert.equal(sp.includes('code'), false);
  assert.ok(page.includes('.join-page .pass-name { margin: 0; font-size: clamp(1.8rem, 8vw, 2.8rem); font-weight: 700; line-height: 1.15; }'));
});

test('CTO, 2026-12-27: nothing in server/ reads lead_submissions; only the insert, the send result, a tour\'s ABC prospect (claim and result) and the purge touch it', async () => {
  const dir = new URL('../server/', import.meta.url);
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(dir).filter((f) => /\.(m?js)$/.test(f));
  assert.ok(files.includes('lead.js') && files.includes('joinstore.js'));
  const uses = [];
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/[^\n]*lead_submissions[^\n]*/g)) if (!/^\s*\/\//.test(m[0])) uses.push(`${f}: ${m[0].trim()}`);
  }
  for (const u of uses) {
    assert.equal(/SELECT|FROM lead_submissions|RETURNING/i.test(u), false, u);
    assert.ok(/INSERT INTO lead_submissions \(\$\{cols\.join|UPDATE lead_submissions SET send_status = \?2, send_http = \?3, sent_at = \?4 WHERE id = \?1|UPDATE lead_submissions SET prospect_state = 'sending' WHERE id = \?1 AND prospect_state IS NULL|UPDATE lead_submissions SET prospect_state = \?2, prospect_http = \?3, prospect_id = \?4 WHERE id = \?1|UPDATE lead_submissions SET name = NULL, phone = NULL, email = NULL, insurer = NULL, message = NULL/.test(u), u);
  }
  assert.equal(uses.length, 5, uses.join('\n'));
});

test('audit 3: an unknown outcome keeps the lock for 24 hours', async () => {
  mockAbc(routes({ status: 400, body: { status: { messageCode: 'API-MEM-DT-001', message: 'Card declined' } } }));
  const env = READY();
  assert.equal((await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json()).state, 'check');
  const again = { ...SALE(), payment: { transactionId: 'b'.repeat(32), paymentType: 'Credit Card' } };
  const d = await (await handleJoin(req('/api/join/agreement', again), env, 'agreement')).json();
  assert.deepEqual([d.state, d.reason], ['check', 'recent_signup']);
  assert.equal(abcPosts().length, 1);
});

test('audit 5: a second sign-up with another email is allowed, and the staff alert flags the same mobile', async () => {
  mockAbc(routes({ ...OK, result: { agreementNumber: '1', memberId: 'e'.repeat(32) } }));
  const env = READY();
  await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  const second = { ...SALE(), member: { ...SALE().member, email: 'other@example.com' }, payment: { transactionId: 'c'.repeat(32), paymentType: 'Credit Card' } };
  assert.equal((await (await handleJoin(req('/api/join/agreement', second), env, 'agreement')).json()).state, 'created');
  const [first, flagged] = alerts();
  assert.equal(/same mobile or name/.test(first), false);
  assert.match(flagged, /1 other online sign-up with the same mobile or name in the last 24 hours/);
});

test('audit 8 (CTO): a due date that moved at midnight is a changed plan (dates are disclosed terms); so is an amount', async () => {
  mockAbc(routes({ ...OK, result: { agreementNumber: '1', memberId: 'e'.repeat(32) } }));
  const plan = normalizePlan(withYearly(SAMPLE.detail[MTM_ID]));
  const yesterday = JSON.parse(planSummary(plan));
  yesterday[10] = '01/01/2020';                                  // the first due date the page showed yesterday
  const env = READY();
  const moved = await handleJoin(req('/api/join/agreement', { ...SALE(), shownSummary: JSON.stringify(yesterday) }), env, 'agreement');
  assert.equal((await moved.json()).error, 'plan_changed');
  assert.equal(abcPosts().length, 0);
  const cheaper = JSON.parse(planSummary(plan)); cheaper[1] = 1;
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), shownSummary: JSON.stringify(cheaper), payment: { transactionId: 'd'.repeat(32), paymentType: 'Credit Card' } }), READY(), 'agreement');
  assert.equal((await r.json()).error, 'plan_changed');
});

test('audit 7: the saved plan list is served for viewing when the cap is reached or ABC is down; sales still refuse', async () => {
  mockAbc(routes(OK));
  const env = { ...READY(), ABC_DAILY_CAP: '1500' };
  await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');        // saved
  env.JOIN_DB.planCache.get(planCacheKey('9554')).saved_at = new Date(Date.now() - 3 * 24 * 3600e3).toISOString();   // days old
  // Above 1300 calls today: no refresh, the saved list (the last 200 are kept for sales).
  env.JOIN_DB.counters.set(`abc:${detroitDate()}`, 1300);
  const before = calls.length;
  const a = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.equal(calls.length, before);
  assert.equal(a.stale, true);
  assert.ok(a.plans.length > 0);
  // ABC down: the saved list too.
  env.JOIN_DB.counters.set(`abc:${detroitDate()}`, 0);
  mockAbc([]);
  const b = await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  assert.equal(b.status, 200);
  assert.equal((await b.json()).stale, true);
  // A sale needs ABC's fresh plan and hash: refused, nothing sent.
  mockAbc([[/challenges\.cloudflare\.com/, { success: true }]]);
  const s = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
  assert.equal(s.status, 502);
  assert.equal(abcPosts().length, 0);
  // Cap reached with nothing saved: busy, as before.
  const fresh = { ...READY(), ABC_DAILY_CAP: '1500' };
  fresh.JOIN_DB.counters.set(`abc:${detroitDate()}`, 1500);
  assert.equal((await handleJoin(req('/api/join/plans?club=9554'), fresh, 'plans')).status, 503);
});

test('audit 2: the follow-up check looks each stale sign-up up once (one GET), marks it, alerts staff, never re-sends', async () => {
  const env = READY();
  const m = { firstName: 'Ana', lastName: 'Lee', email: 'ana@example.com', cellPhone: '3135550100' };
  const old = new Date(Date.now() - 20 * 60 * 1000);
  await startAttempt(env.JOIN_DB, { tx: '1'.repeat(32), club: '9554', planId: MTM_ID, member: m, now: old });                       // pending
  await startAttempt(env.JOIN_DB, { tx: '2'.repeat(32), club: '9554', planId: 'p2', member: { ...m, email: 'bo@example.com', lastName: 'Bo' }, now: old });
  env.JOIN_DB.attempts.get('2'.repeat(32)).state = 'check';
  await startAttempt(env.JOIN_DB, { tx: '3'.repeat(32), club: '9554', planId: 'p3', member: { ...m, email: 'new@example.com' } });      // 0 minutes: too new
  mockAbc([[/api\.resend\.com/, { id: 'email' }],
    [/\/members\?createdTimestampRange=/, { status: { message: 'success' }, members: [
      { memberId: 'f'.repeat(32), personal: { firstName: 'ANA', lastName: 'LEE', email: 'Ana@Example.com' }, agreement: { agreementNumber: '555' } },
      { memberId: '0'.repeat(32), personal: { firstName: 'X', lastName: 'Y', email: 'x@example.com' }, agreement: {} }] }]]);
  // One sign-up per run (CTO, until the Workers plan is known): oldest first, the next one on the next run.
  assert.deepEqual(await reconcileStale(env), { checked: 1 });
  assert.equal(env.JOIN_DB.attempts.get('2'.repeat(32)).recon_at, undefined);
  assert.deepEqual(await reconcileStale(env), { checked: 1 });
  const found = env.JOIN_DB.attempts.get('1'.repeat(32));
  assert.deepEqual([found.state, found.recon_result, found.agreement_number, found.member_id], ['created', 'found', '555', 'f'.repeat(32)]);
  const none = env.JOIN_DB.attempts.get('2'.repeat(32));
  assert.deepEqual([none.state, none.recon_result], ['check', 'none']);   // not found: still locked, staff decide
  assert.equal(env.JOIN_DB.attempts.get('3'.repeat(32)).recon_at, undefined);
  const gets = calls.filter((c) => c.url.includes('/members?'));
  assert.equal(gets.length, 2);
  assert.ok(gets.every((c) => c.method === 'GET'));
  assert.equal(calls.some((c) => c.method === 'POST' && c.url.includes('abcfinancial')), false);
  assert.equal(alerts().length, 2);
  assert.match(alerts()[0], /IS in ABC/);
  assert.match(alerts()[1], /Not found by the website's automatic check\. It may still exist \(for example, a returning member\)\. Check ABC by the member's name before anyone tries again\./);
  // Next run: nothing left to look up; no second alert.
  assert.deepEqual(await reconcileStale(env), { checked: 0 });
  assert.equal(alerts().length, 2);
});

test('audit 2: ABC unreadable or a full page without a match is "unknown", never "none"; a queued sign-up stays queued', async () => {
  const env = READY();
  const m = { firstName: 'Ana', lastName: 'Lee', email: 'ana@example.com', cellPhone: '3135550100' };
  const old = new Date(Date.now() - 20 * 60 * 1000);
  await startAttempt(env.JOIN_DB, { tx: '1'.repeat(32), club: '9554', planId: MTM_ID, member: m, now: old });
  await startAttempt(env.JOIN_DB, { tx: '2'.repeat(32), club: '9554', planId: 'p2', member: { ...m, email: 'q@example.com' }, now: old });
  env.JOIN_DB.attempts.get('2'.repeat(32)).state = 'queued';
  let n = 0;
  mockAbc([[/api\.resend\.com/, { id: 'email' }],
    [/\/members\?/, () => (n++ === 0 ? { status: 500, body: {} }
      : { status: { message: 'success' }, members: Array.from({ length: 200 }, (_, i) => ({ memberId: String(i), personal: { email: `z${i}@example.com` } })) })]]);
  await reconcileStale(env, new Date(), 5);                       // a larger limit, once the plan allows it
  assert.equal(n, 2);                                             // one read each: the 500 was not retried
  const a = env.JOIN_DB.attempts.get('1'.repeat(32)); const q = env.JOIN_DB.attempts.get('2'.repeat(32));
  assert.deepEqual([a.state, a.recon_result], ['check', 'unknown']);
  assert.deepEqual([q.state, q.recon_result], ['queued', 'unknown']);
  assert.match(alerts()[0], /could not check/);
});

test('audit 2: the follow-up check stops at the daily cap and tries again next run', async () => {
  const env = { ...READY(), ABC_DAILY_CAP: '10' };
  env.JOIN_DB.counters.set(`abc:${detroitDate()}`, 10);
  await startAttempt(env.JOIN_DB, { tx: '1'.repeat(32), club: '9554', planId: MTM_ID, member: MEMBER, now: new Date(Date.now() - 20 * 60 * 1000) });
  mockAbc([]);
  assert.deepEqual(await reconcileStale(env), { checked: 0 });
  assert.equal(calls.length, 0);
  assert.equal(env.JOIN_DB.attempts.get('1'.repeat(32)).recon_at, undefined);
});

test('agreement: a plan outside the club online list is refused, before any POST', async () => {
  mockAbc(routes(OK));
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), planId: 'c'.repeat(32) }), READY(), 'agreement');
  assert.equal((await r.json()).error, 'plan_unavailable');
  assert.equal(abcPosts().length, 0);
});

// ---- Simpler /join/ step 1 (Jamal, 2026-12-16): src/lib/join-flow.mjs, the same code the page runs.
// Plan names as in ABC (the comments beside ALLOWED_PLANS in server/abc.js); tabs from ALLOWED_PLANS itself.
const FLOW_NAMES = {
  '9554': {
    d088fd4dbd01421ab41bedb627535d01: 'Individual MTM', '52148a47fd584eebb15e7406b05cacd5': 'individual - 12 Month Term',
    ea7670c254c646068e9b641c197f3cc0: 'Individual 1 Year PIF', '47ef7942120d4c12812bfcfdcb4afb63': 'Veteran Individual - 12 Months Term',
    '70175f9996d440ef96e903305cc96e16': 'Individual - One Month', acaeec54d3f5499e94a9fcc34f45cbc6: 'Individual +1 - 12 Month Term',
    a72f7d392e0a43fd804ad7dd49b76b53: 'Individual +1 MTM', '3eda6abe0f4c4b20b252079abf52cada': 'Individual +1 - Paid In Full',
    '4b6afc41172043bba62f3908097a35ca': 'Senior - 12 Months Term', '29181d62d3da4e20bd8c3ca1b9f12dc6': 'Senior MTM',
    '510e63b5c47d4d31b992ed3bb484a437': 'Senior - Paid In Full', f3cbe1005c3c405eb6b2f0794b501e29: 'Senior Couple - 12 Months Term',
    '67b9788f0dc844bc92d2ec3aba3feea4': 'Senior Couple MTM', '7fefbf1a84f64bcabb6454b939f865d5': 'Senior Couple - Paid In Full',
    '29174b883efe4ceb8a7e1c5a10f37c18': 'Couple - 12 Months Term', d8351cb661544f1d828c695b55cc5ab9: 'Couple MTM',
    '0c15892cb5754468abb81c794eef58d4': 'Couple - Paid In Full', '5be264942bb1471c8dbb35f548b82790': 'Family - 12 Months Term',
    '92aa717568f0424cb62070335daf0a14': 'Family MTM', '83d30f303d4e48979f7416035c95b87a': 'Family - Paid In Full',
  },
  '9553': {
    '93e8f8d6052c42bc9c45f8cd637407df': 'Wayne Only Individual - 12 Month Term', dbfe1592a94946ac9d1409cc9528ee27: 'Wayne Only Individual - MTM',
    d678bbe4525c438d84f1841fd2b48f1c: 'Wayne Only Individual - PIF', af7ef0b9a58e4b748e3ca99a5c948207: 'Wayne Only Couple - 12 Months Term',
    '94dc5725d95247d091682782050089f1': 'Wayne Only Family - 12 Months Term', c39dee8a27a3438abee810b7b06bf67a: 'Wayne Only Senior - 12 Months Term',
  },
};
const flowPlans = (club) => Object.entries(ALLOWED_PLANS[club]).map(([planId, e]) => ({ planId, tab: e.tab, minAge: e.minAge, name: FLOW_NAMES[club][planId] }));

test('join flow: every allowed plan has a name in the test list', () => {
  for (const club of ['9554', '9553']) for (const p of flowPlans(club)) assert.ok(p.name, `${club} ${p.planId}`);
});

test('join flow: Me + 1 is never offered (no chip, never a card or another way to pay)', async () => {
  const { whoChoices, offerFor, WHO, whoOf } = await import('../src/lib/join-flow.mjs');
  assert.ok(!WHO.some(([k, label]) => k === 'plus1' || /\+\s*1/.test(label)));
  for (const club of ['9554', '9553']) {
    const plans = flowPlans(club);
    const { chips } = whoChoices(plans);
    assert.ok(!chips.includes('plus1'));
    for (const who of [...chips, 'senior2']) for (const pay of ['term', 'mtm', 'pif', 'onemonth']) {
      const { main, others } = offerFor(plans, who, pay);
      for (const p of [main, ...others.map((o) => o.plan)].filter(Boolean)) assert.ok(!/\+\s*1/.test(p.name), `${club} ${who} ${pay}: ${p.name}`);
    }
  }
  // The 3 Individual +1 ids left ALLOWED_PLANS (CTO, 2026-12-17; Jamal chose "Show only Couple", 2026-12-16).
  assert.equal(flowPlans('9554').filter((p) => whoOf(p) === 'plus1').length, 0);
  for (const id of ['acaeec54d3f5499e94a9fcc34f45cbc6', 'a72f7d392e0a43fd804ad7dd49b76b53', '3eda6abe0f4c4b20b252079abf52cada']) assert.equal(allowedEntry('9554', id), null, id);
});

test('join flow: chips per gym; the Senior partner switch shows only where both senior groups are sold', async () => {
  const { whoChoices } = await import('../src/lib/join-flow.mjs');
  assert.deepEqual(whoChoices(flowPlans('9554')), { chips: ['me', 'couple', 'family', 'senior'], partnerSwitch: true, seniorCoupleOnly: false });
  assert.deepEqual(whoChoices(flowPlans('9553')), { chips: ['me', 'couple', 'family', 'senior'], partnerSwitch: false, seniorCoupleOnly: false });
});

test('join flow: Senior with partner maps to the Senior Couple plans; Just me to the Senior plans', async () => {
  const { offerFor, groupKey } = await import('../src/lib/join-flow.mjs');
  const plans = flowPlans('9554');
  assert.equal(groupKey('senior', true), 'senior2');
  assert.equal(groupKey('senior', false), 'senior');
  assert.equal(groupKey('couple', true), 'couple');   // the switch only means something under Senior
  const withPartner = offerFor(plans, groupKey('senior', true));
  assert.equal(withPartner.main.name, 'Senior Couple - 12 Months Term');
  assert.deepEqual(withPartner.others.map((o) => o.plan.name), ['Senior Couple MTM', 'Senior Couple - Paid In Full']);
  const justMe = offerFor(plans, groupKey('senior', false));
  assert.equal(justMe.main.name, 'Senior - 12 Months Term');
  assert.ok([justMe.main, ...justMe.others.map((o) => o.plan)].every((p) => !/couple/i.test(p.name) && p.minAge === 59));
});

test('join flow: the 12-month membership is the default card; other ways to pay are the rest, in order', async () => {
  const { offerFor, payOf } = await import('../src/lib/join-flow.mjs');
  const dh = flowPlans('9554');
  for (const [who, name] of [['me', 'individual - 12 Month Term'], ['couple', 'Couple - 12 Months Term'], ['family', 'Family - 12 Months Term']]) {
    const { main } = offerFor(dh, who);
    assert.equal(main.name, name); assert.equal(payOf(main), 'term');
  }
  assert.deepEqual(offerFor(dh, 'me').others.map((o) => o.pay), ['mtm', 'pif', 'onemonth']);
  assert.equal(offerFor(dh, 'me', 'mtm').main.name, 'Individual MTM');
  assert.equal(offerFor(dh, 'me', 'onemonth').main.name, 'Individual - One Month');
  assert.equal(offerFor(dh, 'me', 'pif').main.name, 'Individual 1 Year PIF');
  assert.equal(offerFor(flowPlans('9553'), 'me').main.name, 'Wayne Only Individual - 12 Month Term');
  assert.equal(offerFor(flowPlans('9553'), 'senior').others.length, 0);
  // A group without a 12-month plan still shows one card (the next way to pay); no plans means no card.
  assert.equal(offerFor([{ name: 'Couple MTM', tab: 'couple' }], 'couple').main.name, 'Couple MTM');
  assert.equal(offerFor([], 'couple').main, null);
});

// Saved ABC plan details (GET /clubs/plans/{planId}, 2026-12-16; plan setup only, no member data).
test('join flow: the default card is a valid pick for DH Couple 12M and Wayne Family 12M (saved ABC plans)', async () => {
  const { readFileSync } = await import('node:fs');
  const { offerFor, joinable, whoOf } = await import('../src/lib/join-flow.mjs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const asServed = (club) => Object.entries(saved).filter(([k]) => k.startsWith(club + ' ')).map(([, raw]) => normalizePlan(raw))
    .filter((p) => allowedEntry(club, p.planId)).map((p) => ({ ...p, tab: allowedEntry(club, p.planId).tab }));
  for (const [club, who, name] of [['9554', 'couple', 'Couple - 12 Months Term'], ['9553', 'family', 'Wayne Only Family - 12 Months Term'],
    ['9553', 'me', 'Wayne Only Individual - 12 Month Term'], ['9553', 'couple', 'Wayne Only Couple - 12 Months Term'], ['9554', 'family', 'Family - 12 Months Term']]) {
    const plans = asServed(club).filter(joinable);
    const { main } = offerFor(plans, who);
    assert.equal(main && main.name, name, `${club} ${who}`);
    assert.deepEqual(main.fields.unknownRequired, [], `${club} ${name}`);
    assert.ok(main.fields.required.includes('homePhone'), 'ABC requires homeNumber: asked as the second phone');
    assert.equal(whoOf(main), who);
  }
  // DH Individual 12 Month Term (saved separately; ABC sends no fieldOption and no clubFees for it).
  const dh = JSON.parse(readFileSync(new URL('./fixtures/abc-dh-plans-52148a47-29174b88-2026-12-16.json', import.meta.url), 'utf8'));
  const dhPlans = Object.values(dh).map((r) => normalizePlan(r.paymentPlan)).map((p) => ({ ...p, tab: allowedEntry('9554', p.planId).tab }));
  const ind = offerFor(dhPlans.filter(joinable), 'me').main;
  assert.equal(ind && ind.planId, '52148a47fd584eebb15e7406b05cacd5');
  assert.deepEqual(ind.fields.unknownRequired, []);
  assert.equal(offerFor(dhPlans.filter(joinable), 'couple').main.planId, '29174b883efe4ceb8a7e1c5a10f37c18');
  // ABC's "homeNumber" (required on every saved plan) is the second phone. The only field still out of reach is
  // salesPersonId, which ABC requires on some paid-in-full plans; those are left out of the flow.
  for (const raw of Object.values(saved)) {
    const f = normalizePlan(raw).fields;
    assert.ok(f.unknownRequired.every((c) => c === 'salesPersonId'), `${raw.planName}: ${f.unknownRequired}`);
  }
  assert.equal(planFields([{ fieldOptionCode: 'homeNumber', state: 'required' }]).unknownRequired.length, 0);
  assert.equal(planFields([{ fieldOptionCode: 'emergencyContactNumber', state: 'required' }]).required.includes('emergencyContact'), true);
});

test('join flow: pay-in-full saving and month-to-month extra come only from ABC numbers, and only when real', async () => {
  const { payCompare, monthlyOf } = await import('../src/lib/join-flow.mjs');
  const mk = (name, today, monthly, total, fee = 4000, termMonths = 12) => ({ name, tab: 'couple', termMonths, dueToday: { total: today },
    dues: monthly ? [{ amount: monthly, payments: /mtm/i.test(name) ? 'Recurring' : '11' }] : [], fees: fee ? [{ amount: fee }] : [], totalContractValue: total });
  const plans = [mk('Couple - 12 Months Term', 11800, 6900, 91700), mk('Couple MTM', 16800, 6900, 20800), mk('Couple - Paid In Full', 73900, null, 77900)];
  assert.deepEqual(payCompare(plans, 'couple'), { pif: 13800, mtmToday: 5000 });            // same monthly: no "more a month"
  assert.equal(monthlyOf(plans[2]), null);
  // Paid in full costing MORE (Wayne Individual in the 2026-12-16 pull): no saving is shown.
  assert.equal(payCompare([mk('Couple - 12 Months Term', 7400, 2500, 38900), mk('Couple - Paid In Full', 38900, null, 42900)], 'couple').pif, undefined);
  // A missing total: no saving claimed.
  assert.equal(payCompare([mk('Couple - 12 Months Term', 1, 1, null), mk('Couple - Paid In Full', 1, null, 1)], 'couple').pif, undefined);
  // Month to month dearer per month too.
  assert.deepEqual(payCompare([mk('Couple - 12 Months Term', 100, 4000, 1), mk('Couple MTM', 150, 4500, 1)], 'couple'), { mtmToday: 50, mtmMonthly: 500 });
  // No 12-month plan: nothing to compare against.
  assert.deepEqual(payCompare([mk('Couple MTM', 1, 1, 1)], 'couple'), {});
  // Like for like only (General Counsel, 2026-12-16): same months, same fees, and each ABC total adds up from its lines.
  const T = mk('Couple - 12 Months Term', 11800, 6900, 91700); const P = mk('Couple - Paid In Full', 73900, null, 77900);
  assert.equal(payCompare([T, P], 'couple').pif, 13800);                                                              // 118 + 11×69 + 40 vs 739 + 40
  assert.equal(payCompare([T, mk('Couple - Paid In Full', 77900, null, 77900, 0)], 'couple').pif, undefined);           // PIF without the $40 fee
  assert.equal(payCompare([T, mk('Couple - Paid In Full', 73900, null, 77900, 4000, 6)], 'couple').pif, undefined);     // 6 months vs 12
  assert.equal(payCompare([mk('Couple - 12 Months Term', 11800, 6900, 99900), P], 'couple').pif, undefined);           // ABC total doesn't add up
  assert.equal(payCompare([{ ...T, dues: [{ amount: 6900, payments: 'Recurring' }] }, P], 'couple').pif, undefined);   // open-ended dues: no fixed total
  // The saved ABC plans (DH Couple): the saving is exactly the difference of ABC's own totals.
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const dh = ['9554 Couple - 12 Months Term', '9554 Couple MTM', '9554 Couple - Paid In Full'].map((k) => ({ ...normalizePlan(saved[k]), tab: 'couple' }));
  const c = payCompare(dh, 'couple');
  const [t, m, f] = dh;
  if (t.totalContractValue > f.totalContractValue) assert.equal(c.pif, t.totalContractValue - f.totalContractValue); else assert.equal(c.pif, undefined);
  const extraToday = m.dueToday.total - t.dueToday.total;
  assert.equal(c.mtmToday, extraToday > 0 ? extraToday : undefined);
});

test('online salesperson: unset hides the paid-in-full plans that need one; set (per gym) offers them and sends the id', async () => {
  const { readFileSync } = await import('node:fs');
  const { joinable, offerFor, payCompare } = await import('../src/lib/join-flow.mjs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const raw = saved['9554 Couple - Paid In Full'];
  const pif = normalizePlan(raw);
  assert.deepEqual(pif.fields.unknownRequired, ['salesPersonId']);
  const GUID = 'ab'.repeat(16);
  // Unset, empty, broken JSON, a bad id or another gym's id: nothing changes.
  for (const env of [{}, { JOIN_SALESPERSON_MAP: '' }, { JOIN_SALESPERSON_MAP: '{bad' }, { JOIN_SALESPERSON_MAP: '{"9554":"Jim"}' }, { JOIN_SALESPERSON_MAP: `{"9553":"${GUID}"}` }]) {
    assert.equal(onlineSalesperson(env, '9554'), '');
    assert.equal(withServerFields(pif, env, '9554'), pif);
    assert.equal(joinable(withServerFields(pif, env, '9554')), false);
  }
  const env = { JOIN_SALESPERSON_MAP: `{"9554":"${GUID}"}` };
  assert.equal(onlineSalesperson(env, '9554'), GUID);
  const filled = withServerFields(pif, env, '9554');
  assert.deepEqual(filled.fields.unknownRequired, []);
  assert.deepEqual(pif.fields.unknownRequired, ['salesPersonId']);   // the original is not changed
  assert.equal(joinable(filled), true);
  // With it set, DH Couple offers Pay in full, and the saving is ABC's own difference.
  const couple = ['9554 Couple - 12 Months Term', '9554 Couple MTM', '9554 Couple - Paid In Full'].map((k) => ({ ...withServerFields(normalizePlan(saved[k]), env, '9554'), tab: 'couple' }));
  const { main, others } = offerFor(couple.filter(joinable), 'couple');
  assert.ok(others.some((o) => o.pay === 'pif'));
  const c = payCompare(couple.filter(joinable), 'couple');
  if (main.totalContractValue > couple[2].totalContractValue) assert.equal(c.pif, main.totalContractValue - couple[2].totalContractValue);
  // The agreement body carries it.
  const body = buildAgreementBody({ plan: filled, hash: 'h', member: { firstName: 'A', lastName: 'B', email: 'a@b.co', cellPhone: '3135550100' },
    payment: { transactionId: TX32, paymentType: 'Credit Card' }, salesPersonId: GUID });
  assert.equal(buildAgreementBody({ plan: filled, hash: 'h', member: MEMBER, payment: { transactionId: TX32, paymentType: 'Credit Card' } }).salesPersonId, undefined);
  assert.equal(body.salesPersonId, GUID);
});

test('pay in full (counsel round 2): no fee override, "Includes your $40 yearly fee." with no next date; plain line names with amounts; own consent label', async () => {
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  // ABC's PIF ANNUAL FEE is left as ABC sends it (no rename); the 12-month plan's yearly fee is due January 1 (ABC's date).
  const pifFee = normalizePlan(saved['9554 Couple - Paid In Full']).fees.find((f) => f.amount > 0);
  assert.equal(pifFee.name, 'PIF ANNUAL FEE');
  assert.equal(pifFee.abcName, undefined);
  assert.equal(normalizePlan(saved['9554 Couple - 12 Months Term']).fees.find((f) => f.amount > 0).due, 'Due January 1');
  const src = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  // The key terms box lives in server/join-flow.mjs since 2026-12-19 (keyTerms: the page and the member email share it).
  const flow = readFileSync(new URL('../server/join-flow.mjs', import.meta.url), 'utf8');
  assert.match(flow, /`Includes your \$\{money\(todayFeeLine\(p\)\.total\)\} yearly fee\.`/);
  assert.ok(!/next due \$\{day\}/.test(src), 'no next-fee date for pay in full');
  // Behavior, from the shared module the page imports: pay in full with the fee in today's payment shows no fee lines;
  // other plans show ABC's fee, the yearly one due January 1.
  const { shownFees, feeInToday } = await import('../src/lib/join-flow.mjs');
  const wayPif = normalizePlan(saved['9553 Wayne Only Individual - PIF']);
  assert.equal(feeInToday(wayPif), true);
  assert.deepEqual(shownFees(wayPif), []);
  const term = normalizePlan(saved['9554 Couple - 12 Months Term']);
  assert.equal(feeInToday(term), false);
  const fees = shownFees(term).filter((f) => f.amount > 0);
  assert.equal(fees.length, 1); assert.equal(fees[0].amount, 4000); assert.equal(fees[0].due, 'Due January 1');
  // A fee that isn't the yearly fee keeps ABC's own date.
  assert.deepEqual(shownFees({ dueToday: { lines: [] }, fees: [{ name: 'Key card', amount: 500, due: '01/20/2027' }] }), [{ name: 'Key card', amount: 500, due: '01/20/2027' }]);
  // ABC's length only, never a guessed 12 (technical reviewer, 2026-12-19).
  assert.match(flow, /&& termKnown\(p\)\) return `for \$\{monthsWord\(p\.termMonths\)\}`;/);
  assert.match(flow, /return 'first month';/);
  assert.match(flow, /return 'yearly fee';/);
  assert.match(flow, /`\$\{money\(l\.total\)\} \$\{plainLine\(l\.name, p\)\}`/);
  assert.match(flow, /parts\.join\(', '\)/);
  assert.match(src, /return keyTerms\(p, \{ groupPlans: groupPlans \|\| \[\], chosen, testSite: preview, deskPass: deskMode\(\) \}\);/);
  assert.ok(!src.includes('First monthly payment on'));
  // Consent label: R5 (pay in full) withdrawn in counsel round 3; every plan uses R6, fixed in the HTML. The one
  // exception (counsel, 2026-12-17): a One Month pass swaps in its own label from server/join-flow.mjs, and back to
  // the HTML label (AGREE_DEFAULT, read from that HTML) for anything else. That is the only assignment to the label.
  assert.ok(!src.includes('including the payment of'));   // the pass wording lives in join-flow.mjs, not the page
  const labelSets = src.match(/data-agree-text\]'\)\.textContent\s*=[^;]*;/g) || [];
  assert.deepEqual(labelSets, ["data-agree-text]').textContent = agreeLabel(p);"]);
  assert.match(src, /const agreeLabel = \(p: Json\) => \{ const om = oneMonthTerms\(p\); return om \? om\.label : AGREE_DEFAULT; \};/);
  assert.match(src, /const AGREE_DEFAULT = root\.querySelector\('\[data-agree-text\]'\)\?\.textContent \|\| '';/);
  assert.ok(!/data-agree-text\]'\)\.(innerHTML|innerText)|data-agree-text[^\n]*\.append/.test(src));
  // Since 2026-12-19 the standard label is counsel's sign-in-store AGREE_LINE (server/join-flow.mjs), placed in the HTML.
  assert.ok(src.includes('<span data-agree-text>{AGREE_LINE}</span>'));
  // A pay-in-full plan carrying a second yearly fee (in today's payment AND as a club fee): no saving claimed.
  const { payCompare } = await import('../src/lib/join-flow.mjs');
  const T = { name: 'Individual - 12 Months Term', tab: 'single', termMonths: 12, dueToday: { total: 8900, lines: [] }, dues: [{ amount: 4000, payments: '11' }], fees: [{ amount: 4000 }], totalContractValue: 56900 };
  const P = { name: 'Individual PIF', tab: 'single', termMonths: 12, dueToday: { total: 48900, lines: [{ name: 'Enrollment Fee', total: 4900 }, { name: 'Paid In Full Dues', total: 40000 }, { name: 'PIF Annual Fee', total: 4000 }] }, dues: [], fees: [{ amount: 4000 }], totalContractValue: 52900 };
  assert.equal(payCompare([T, P], 'me').pif, undefined);
  assert.equal(payCompare([T, { ...P, fees: [] , totalContractValue: 48900 }], 'me').pif, 8000);   // one fee each: like for like
});

test('sign-in-store gate (ruling A): no tick, or another key-terms version, is 409 terms_changed before any ABC call; JOIN_AGREEMENT_URL is not read', async () => {
  for (const body of [{ ...SALE(), agreed: false }, { ...SALE(), agreed: 'true' }, { ...SALE(), agreed: undefined },
    { ...SALE(), termsVersion: '' }, { ...SALE(), termsVersion: 'f'.repeat(64) }, { ...SALE(), termsVersion: undefined }]) {
    mockAbc(routes(OK));
    const r = await handleJoin(req('/api/join/agreement', body), READY(), 'agreement');
    assert.equal(r.status, 409, JSON.stringify([body.agreed, body.termsVersion]));
    assert.equal((await r.json()).error, 'terms_changed');
    assert.equal(abcOnly().length, 0);   // not even a read
    assert.equal(r.headers.get('x-abc-calls'), '0');
  }
  // The tick and this release's version: the sale goes ahead, whatever JOIN_AGREEMENT_URL says (no longer read).
  for (const url of [undefined, '', 'https://example.com/agreement']) {
    mockAbc(routes(OK));
    const env = { ...READY(), ...(url === undefined ? {} : { JOIN_AGREEMENT_URL: url }) };
    assert.equal((await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json()).state, 'created', String(url));
  }
  // No agreement link and no cancel-email setting reach the page.
  mockAbc(routes(OK));
  const s = (await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json()).settings;
  assert.equal('agreementUrl' in s, false); assert.equal('cancelEmail' in s, false);
  const src = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.equal(/env\.JOIN_AGREEMENT_URL|launchTermsReady|action === 'terms'/.test(src), false);
});

test('sign-in-store gate: the sale stores the terms version, its label and when they agreed (ruling C)', async () => {
  mockAbc(routes(OK));
  const env = READY();
  const before = new Date().toISOString();
  assert.equal((await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json()).state, 'created');
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.equal(row.terms_version, TV);
  assert.match(TV, /^[0-9a-f]{64}$/);
  assert.equal(row.terms_label, 'sign-in-store v1');
  assert.ok(row.terms_agreed_at >= before && row.terms_agreed_at <= new Date().toISOString());
  assert.ok(row.confirm_text.startsWith('Key terms\n'));
});

test('member email sender (ruling D): outside the test site a sale needs the Resend key and an @hypeathletics.org LEAD_FROM; 503 before any ABC call', async () => {
  const { memberEmailReady } = await import('../server/join.js');
  for (const from of [undefined, '', 'HYPE Website <onboarding@resend.dev>', 'join@hypeathletics.org.evil.com', 'join@xrev.co', 'a@b@hypeathletics.org']) {
    mockAbc(routes(OK));
    const env = { ...READY(), LEAD_FROM: from };
    const r = await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement');
    assert.equal(r.status, 503, String(from)); assert.equal((await r.json()).error, 'not_enabled');
    assert.equal(abcOnly().length, 0, String(from));
  }
  for (const from of ['join@hypeathletics.org', 'HYPE Athletics <join@hypeathletics.org>']) assert.equal(memberEmailReady({ LEAD_RESEND_API_KEY: 'r', LEAD_FROM: from }, false), true, from);
  assert.equal(memberEmailReady({ LEAD_FROM: 'join@hypeathletics.org' }, false), false);   // no key
  assert.equal(memberEmailReady({ LEAD_RESEND_API_KEY: 'r' }, true), true);                // the test site keeps its sender
  // No production fallback sender: sendMemberConfirm sends nothing without LEAD_FROM outside the test site.
  const { sendMemberConfirm } = await import('../server/joinstore.js');
  mockAbc(routes(OK));
  assert.deepEqual(await sendMemberConfirm({ LEAD_RESEND_API_KEY: 'r' }, { to: 'a@b.co', text: 'x' }), { sent: 0, status: 0 });
  assert.equal(calls.length, 0);
});

test('member email retry (ruling D): a failed send is recorded, retried by the follow-up up to 3 tries in all, then staff are told once', async () => {
  const { retryMemberConfirms } = await import('../server/join.js');
  const { CONFIRM_TRIES, CONFIRM_RETRY_LINE, CONFIRM_FAILED_LINE } = await import('../server/joinstore.js');
  assert.equal(CONFIRM_TRIES, 3);
  // The sale: Resend refuses the member email (500), accepts the staff alert, which says the email did not go.
  let resend = 0;
  mockAbc([...routes(OK).filter(([re]) => !re.test('https://api.resend.com/emails')),
    [/api\.resend\.com/, (u, init) => (JSON.parse(init.body).subject.includes('Your HYPE membership') ? (resend += 1, { status: 500, body: {} }) : { id: 'ok' })]]);
  const env = READY();
  assert.equal((await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json()).state, 'created');
  const row = env.JOIN_DB.attempts.get(TX32);
  assert.deepEqual([row.confirm_sent, row.confirm_status, row.confirm_tries], [0, 500, 1]);
  const alert = calls.find((c) => c.url.includes('api.resend.com') && JSON.parse(c.body).subject.includes('Online sign-up: created'));
  assert.ok(JSON.parse(alert.body).text.includes(CONFIRM_RETRY_LINE));
  // Too soon (under 10 minutes): nothing. Then two retries, the last one failing: one confirm_failed alert to staff.
  const t0 = new Date(row.created_at).getTime();
  assert.deepEqual(await retryMemberConfirms(env, new Date(t0 + 60e3)), { tried: 0 });
  calls = [];
  assert.deepEqual(await retryMemberConfirms(env, new Date(t0 + 15 * 60e3)), { tried: 1 });
  assert.equal(row.confirm_tries, 2);
  assert.equal(calls.filter((c) => JSON.parse(c.body).subject.includes('confirm_failed')).length, 0);
  assert.deepEqual(await retryMemberConfirms(env, new Date(t0 + 30 * 60e3)), { tried: 1 });
  assert.equal(row.confirm_tries, 3);
  const failed = calls.filter((c) => c.url.includes('api.resend.com') && JSON.parse(c.body).subject.includes('confirm_failed'));
  assert.equal(failed.length, 1);
  assert.ok(JSON.parse(failed[0].body).text.startsWith(CONFIRM_FAILED_LINE));
  // The plan's name for the front desk, kept on the row at the sale (plan_name), never the bare id.
  assert.equal(row.plan_name, MTM.name);
  assert.ok(JSON.parse(failed[0].body).text.includes(`\nPlan: ${MTM.name}\n`));
  assert.equal(JSON.parse(failed[0].body).text.includes(`Plan: ${MTM_ID}`), false);
  // The retry sends the kept text word for word, to the member only.
  const sends = calls.filter((c) => c.url.includes('api.resend.com') && JSON.parse(c.body).subject.includes('Your HYPE membership'));
  for (const s of sends) { assert.equal(JSON.parse(s.body).text, row.confirm_text); assert.deepEqual(JSON.parse(s.body).to, [row.email]); }
  // Spent: never tried again, never alerted again; no ABC call in any retry.
  calls = [];
  assert.deepEqual(await retryMemberConfirms(env, new Date(t0 + 45 * 60e3)), { tried: 0 });
  assert.equal(calls.length, 0);
  assert.equal(resend, 3);
});

test('email timeout (technical reviewer): a hanging member email is cut off and the staff alert for the sale still goes', async () => {
  const { setEmailTimeoutForTests, EMAIL_TIMEOUT_MS, alertStaff, CONFIRM_RETRY_LINE } = await import('../server/joinstore.js');
  assert.ok(EMAIL_TIMEOUT_MS <= 8000);
  setEmailTimeoutForTests(30);
  try {
    const hang = (u, init) => new Promise((_, no) => init.signal.addEventListener('abort', () => no(new Error('aborted'))));
    mockAbc([...routes(OK).filter(([re]) => !re.test('https://api.resend.com/emails')),
      [/api\.resend\.com/, (u, init) => (JSON.parse(init.body).subject.includes('Your HYPE membership') ? hang(u, init) : { id: 'ok' })]]);
    const env = READY();
    const t0 = Date.now();
    assert.equal((await (await handleJoin(req('/api/join/agreement', SALE()), env, 'agreement')).json()).state, 'created');
    assert.ok(Date.now() - t0 < 5000);
    const row = env.JOIN_DB.attempts.get(TX32);
    assert.deepEqual([row.confirm_sent, row.confirm_status, row.alert_sent], [0, 0, 1]);
    const alert = calls.find((c) => c.url.includes('api.resend.com') && JSON.parse(c.body).subject.includes('Online sign-up: created'));
    assert.ok(JSON.parse(alert.body).text.includes(CONFIRM_RETRY_LINE));
    // The staff alert is cut off the same way: a hanging Resend answers { sent: 0, status: 0 }, it never hangs the sale.
    mockAbc([[/api\.resend\.com/, hang]]);
    assert.deepEqual(await alertStaff({ LEAD_RESEND_API_KEY: 'r', JOIN_ALERT_TO: 'staff@example.com' },
      { state: 'check', club: '9554', clubName: 'Dearborn Heights', planName: 'P', member: MEMBER, tx: TX32 }), { sent: 0, status: 0 });
    // The seam can only shorten it.
    for (const bad of [null, 0, -1, 9000, 1.5, '30']) { setEmailTimeoutForTests(bad); }
  } finally { setEmailTimeoutForTests(null); }
  const src = readFileSync(new URL('../server/joinstore.js', import.meta.url), 'utf8');
  assert.equal((src.match(/fetch\('https:\/\/api\.resend\.com\/emails'/g) || []).length, 1);   // the one call, inside resendPost
  assert.match(src, /signal: ctl\.signal,/);
});

test('lead_submissions 1-year clear (2026-12-27): name, phone, email, insurer and message go after 365 days; the rest stays; a missing table never stops the join purge', async () => {
  const { purgeOldContacts } = await import('../server/joinstore.js');
  const db = new FakeD1();
  const now = new Date('2027-12-28T12:00:00Z');
  const base = { kind: 'insurance', location: 'wayne', name: 'P', phone: '3135550100', email: 'p@example.com', insurer: 'Plan', message: 'Hi', utm_source: 'google', send_status: 'sent', send_http: 200 };
  db.leads = new Map([['old', { ...base, id: 'old', created_at: '2026-12-27T12:00:00.000Z' }], ['new', { ...base, id: 'new', created_at: '2026-12-29T12:00:00.000Z' }]]);
  await purgeOldContacts(db, now);
  assert.deepEqual(['name', 'phone', 'email', 'insurer', 'message'].map((k) => db.leads.get('old')[k]), [null, null, null, null, null]);
  assert.deepEqual([db.leads.get('old').kind, db.leads.get('old').location, db.leads.get('old').utm_source, db.leads.get('old').send_status, db.leads.get('old').send_http], ['insurance', 'wayne', 'google', 'sent', 200]);
  assert.deepEqual(['name', 'phone', 'email', 'insurer', 'message'].map((k) => db.leads.get('new')[k]), ['P', '3135550100', 'p@example.com', 'Plan', 'Hi']);
  // The same 365 days as the join rows.
  const src = readFileSync(new URL('../server/joinstore.js', import.meta.url), 'utf8');
  assert.match(src, /const cutoff = new Date\(now\.getTime\(\) - KEEP_CONTACT_DAYS \* DAY_MS\)/);
  assert.match(src, /UPDATE lead_submissions SET name = NULL[\s\S]*?\.bind\(cutoff\)\.run\(\)/);
  // A database without the table (not yet migrated): logged, the join purge and the counters purge already ran.
  const db2 = new FakeD1(); const prep = db2.prepare.bind(db2);
  db2.prepare = (sql) => (/lead_submissions/.test(sql) ? { bind: () => ({ run: async () => { throw new Error('D1_ERROR: no such table: lead_submissions'); } }) } : prep(sql));
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  try { await purgeOldContacts(db2, now); } finally { console.log = orig; }
  assert.ok(logs.some((l) => l.startsWith('lead-store-error') && l.includes('"step":"purge"')));
});

test('staff alert reply_to (CTO, 2026-12-27): the member\'s valid email, else info@hypeathletics.org; never empty', async () => {
  const { alertStaff, replyToFor, REPLY_FALLBACK } = await import('../server/joinstore.js');
  assert.equal(REPLY_FALLBACK, 'info@hypeathletics.org');
  const send = async (member) => {
    calls = [];
    mockAbc([[/api\.resend\.com/, () => ({ id: 'ok' })]]);
    await alertStaff({ LEAD_RESEND_API_KEY: 'r', JOIN_ALERT_TO: 'staff@example.com', LEAD_FROM: 'HYPE Athletics Website <hype@xrev.co>' },
      { state: 'created', club: '9554', clubName: 'Dearborn Heights', planName: 'P', member, tx: TX32 });
    const b = JSON.parse(calls.find((c) => c.url.includes('api.resend.com')).body);
    assert.equal(b.from, 'HYPE Athletics Website <hype@xrev.co>');
    return b.reply_to;
  };
  assert.equal(await send({ ...MEMBER, email: 'member@example.com' }), 'member@example.com');
  for (const email of [undefined, '', '   ', 'nope', 'a b@example.com', 'x@y', 'a@b.com, c@d.com', `${'a'.repeat(250)}@b.com`]) {
    assert.equal(await send({ ...MEMBER, email }), 'info@hypeathletics.org', String(email));
  }
  assert.equal(replyToFor(undefined), 'info@hypeathletics.org');
  assert.equal(replyToFor(' member@example.com '), 'member@example.com');
});

test('member email retry (technical reviewer): when the result cannot be saved, the run stops; nothing is sent twice in one run', async () => {
  const { retryMemberConfirms } = await import('../server/join.js');
  const env = READY();
  const t = new Date('2026-12-19T15:00:00Z');
  const base = { created_at: t.toISOString(), confirm_text: 'Key terms\n- x', email: 'm@example.com', club: '9554', plan_id: MTM_ID, plan_name: 'Individual MTM', state: 'created', confirm_sent: 0, confirm_tries: 1 };
  env.JOIN_DB.attempts.set('a', { ...base, tx: 'a' });
  env.JOIN_DB.attempts.set('b', { ...base, tx: 'b', email: 'n@example.com' });
  const realPrepare = env.JOIN_DB.prepare.bind(env.JOIN_DB);
  env.JOIN_DB.prepare = (sql) => (/^UPDATE join_attempts SET confirm_sent/.test(sql)
    ? { bind() { return this; }, async run() { throw new Error('D1 down'); }, async first() { throw new Error('D1 down'); } } : realPrepare(sql));
  mockAbc(routes(OK));
  assert.deepEqual(await retryMemberConfirms(env, new Date(t.getTime() + 20 * 60e3), 5), { tried: 0 });
  const sends = calls.filter((c) => c.url.includes('api.resend.com'));
  assert.equal(sends.length, 1);   // the first row's send went out; the run stopped before the second
  assert.equal(sends.some((c) => JSON.parse(c.body).subject.includes('confirm_failed')), false);
});

test('member email retry: a retry that succeeds stops the retries; rows not created, or found by the lookup, are never sent', async () => {
  const { retryMemberConfirms } = await import('../server/join.js');
  const env = READY();
  const t = new Date('2026-12-19T15:00:00Z');
  const base = { created_at: t.toISOString(), confirm_text: 'Key terms\n- x', email: 'm@example.com', club: '9554', plan_id: MTM_ID };
  env.JOIN_DB.attempts.set('a', { ...base, tx: 'a', state: 'created', confirm_sent: 0, confirm_tries: 1 });
  env.JOIN_DB.attempts.set('b', { ...base, tx: 'b', state: 'check', confirm_sent: 0, confirm_tries: 1 });
  env.JOIN_DB.attempts.set('c', { ...base, tx: 'c', state: 'created', recon_at: t.toISOString() });
  env.JOIN_DB.attempts.set('d', { ...base, tx: 'd', state: 'created', confirm_sent: 1, confirm_tries: 1 });
  mockAbc(routes(OK));
  assert.deepEqual(await retryMemberConfirms(env, new Date(t.getTime() + 20 * 60e3), 5), { tried: 1 });
  assert.deepEqual([env.JOIN_DB.attempts.get('a').confirm_sent, env.JOIN_DB.attempts.get('a').confirm_tries], [1, 2]);
  assert.deepEqual(await retryMemberConfirms(env, new Date(t.getTime() + 40 * 60e3), 5), { tried: 0 });
  assert.equal(abcOnly().length, 0);
});

test('counsel final wording: cancel line on every plan; yearly fee each January 1; 3-day and 50% lines; pay in full renewal', async () => {
  const { CANCEL_LINE, THREE_DAY_LINE, feeShort, shownFees, earlyEndLine, pifEndLine, money } = await import('../src/lib/join-flow.mjs');
  assert.equal(CANCEL_LINE, 'To cancel, give 30 days’ written notice to the club, or fill out the cancellation form at the front desk.');
  assert.equal(THREE_DAY_LINE, 'You can cancel within 3 business days of signing for a full refund.');
  assert.equal(money(4000), '$40'); assert.equal(money(4050), '$40.50'); assert.equal(money(null), '');
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  // 12-month and month to month: ABC's $40, due January 1, in counsel's words.
  for (const k of ['9554 Couple - 12 Months Term']) {
    const p = normalizePlan(saved[k]);
    assert.equal(feeShort(p), '$40 yearly fee each January 1, while you’re a member', k);
    assert.equal(shownFees(p).find((f) => f.amount > 0).due, 'Due January 1', k);
  }
  // The 50% line: 12-month plans billed monthly only.
  const term = { ...normalizePlan(withYearly(SAMPLE.detail['52148a47fd584eebb15e7406b05cacd5'])), tab: 'single' };
  const mtm = { ...normalizePlan(withYearly(SAMPLE.detail[MTM_ID])), tab: 'single' };
  const pif = { ...normalizePlan(SAMPLE.detail.ea7670c254c646068e9b641c197f3cc0), tab: 'single' };
  assert.equal(earlyEndLine(term), 'Ending the 12 months early costs 50% of your remaining dues.');
  assert.equal(earlyEndLine(mtm), ''); assert.equal(earlyEndLine(pif), '');
  // Pay in full's renewal line (shown only when pay in full is switched on).
  assert.equal(pifEndLine([mtm, pif], pif), 'After 12 months, it continues month to month at $40 a month on the same card, until you cancel. No refund after the 3-day cancel period.');
  assert.equal(pifEndLine([pif], pif), '');
});

test('pay in full is off online (JOIN_PIF_ENABLED): off, refused for the switch; on, the price guard still refuses it before any POST', async () => {
  const { pifRenewalMonthly, offerable } = await import('../src/lib/join-flow.mjs');
  const mtm = { ...normalizePlan(withYearly(SAMPLE.detail[MTM_ID])), tab: 'single' };
  const pif = { ...normalizePlan(SAMPLE.detail.ea7670c254c646068e9b641c197f3cc0), tab: 'single' };
  const term = { ...normalizePlan(withYearly(SAMPLE.detail['52148a47fd584eebb15e7406b05cacd5'])), tab: 'single' };
  // Off (the default): never offered, even with its month-to-month price known.
  assert.deepEqual(offerable([mtm, pif, term]).map((p) => p.planId).sort(), [mtm, term].map((p) => p.planId).sort());
  assert.deepEqual(offerable([mtm, pif, term], { pif: 'true' }).map((p) => p.planId).sort(), [mtm, term].map((p) => p.planId).sort());
  // On: offered only with its group's month-to-month price.
  assert.equal(pifRenewalMonthly([mtm, pif, term], pif), 4000);   // DH Just me MTM: $40
  assert.deepEqual(offerable([mtm, pif, term], { pif: true }).map((p) => p.planId).sort(), [mtm, pif, term].map((p) => p.planId).sort());
  assert.equal(pifRenewalMonthly([pif, term], pif), null);
  assert.deepEqual(offerable([pif, term], { pif: true }).map((p) => p.planId), [term.planId]);
  // The server. ABC's list here holds the pay-in-full plan AND its group's MTM (routes() lists only the MTM), so the
  // plan is listed and its renewal price known: only the switch decides.
  const PIF_ID = pif.planId;
  const pifRoutes = () => [
    [/challenges\.cloudflare\.com/, { success: true }],
    [/api\.resend\.com/, { id: 'email' }],
    [/\/clubs\/plans\/d088/, { paymentPlan: { ...withYearly(SAMPLE.detail[MTM_ID]), planValidation: 5 } }],
    [/\/clubs\/plans\/ea76/, { paymentPlan: { ...SAMPLE.detail[PIF_ID], planValidation: 5 } }],
    [/\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: MTM_ID }, { planId: PIF_ID }] }],
    [/\/clubs$/, { status: { message: 'success' }, club: {} }],
    [/\/members\/agreements$/, OK],
  ];
  // Price guard (CTO, 2026-12-17, fail closed): the site prints no price for pay in full, so the server leaves it out
  // of /plans with or without the switch, and names it in priceOff.
  mockAbc(pifRoutes());
  const listed = (await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json());
  assert.deepEqual(listed.plans.map((p) => p.planId), [MTM_ID]);
  assert.deepEqual(listed.priceOff, [{ planId: PIF_ID, reasons: ['no_typed_price'] }]);
  assert.equal(listed.settings.pifEnabled, false);   // the page is told it's off
  // Off: refused for the switch's own reason (needs_staff), before anything reaches ABC.
  const sale = { ...SALE(), planId: PIF_ID, shownSummary: planSummary(normalizePlan(SAMPLE.detail[PIF_ID])) };
  mockAbc(pifRoutes());
  const r = await handleJoin(req('/api/join/agreement', sale), READY(), 'agreement');
  assert.equal(r.status, 409); assert.equal((await r.json()).error, 'needs_staff');
  assert.equal(abcPosts().length, 0);
  // On: past the switch, then refused by the price check (plan_unavailable), with 0 POSTs.
  mockAbc(pifRoutes());
  const onR = await handleJoin(req('/api/join/agreement', sale), { ...READY(), JOIN_PIF_ENABLED: 'true' }, 'agreement');
  assert.deepEqual([onR.status, (await onR.json()).error], [409, 'plan_unavailable']);
  assert.equal(abcPosts().length, 0);
  mockAbc(pifRoutes());
  const onList = await (await handleJoin(req('/api/join/plans?club=9554'), { ...READY(), JOIN_PIF_ENABLED: 'true' }, 'plans')).json();
  assert.equal(onList.settings.pifEnabled, true);
  assert.equal(onList.plans.some((p) => p.planId === PIF_ID), false);
  // Another group's MTM doesn't count.
  assert.equal(pifRenewalMonthly([{ ...mtm, name: 'Couple MTM', tab: 'couple' }, pif], pif), null);
  // Saved ABC plans: Wayne Just me PIF renews at Wayne's Individual MTM price.
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const w = ['9553 Wayne Only Individual - PIF', '9553 Wayne Only Individual - MTM'].map((k) => ({ ...normalizePlan(saved[k]), tab: 'single' }));
  assert.equal(pifRenewalMonthly(w, w[0]), w[1].dues.find((d) => d.amount > 0).amount);
});

test('lockers (CTO and Jamal, 2026-12-17, no lockers available): a locker line due today above $0 or unreadable takes the plan off before any POST; $0.00 is left alone', async () => {
  const { lockerOff } = await import('../server/abc.js');
  // The saved ABC plans: the $0.00 "Lockers Paid In Full" lines pass; Wayne's PIF, whose line has no amount, is off.
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const withLine = Object.entries(saved).filter(([, raw]) => (raw.downPayments || []).some((d) => /locker/i.test(d.name || '')));
  assert.ok(withLine.length >= 3, 'the saved plans carry locker lines');
  for (const [k, raw] of withLine) {
    const p = normalizePlan(raw);
    const zero = p.dueToday.lines.some((l) => /locker/i.test(l.name) && l.total === 0);
    assert.equal(lockerOff(p).length === 0, zero, k);
  }
  assert.deepEqual(lockerOff(normalizePlan(saved['9553 Wayne Only Individual - PIF'])), [{ name: 'Lockers Paid In Full', reason: 'locker_line' }]);
  // A plan without any locker line is untouched.
  assert.deepEqual(lockerOff(normalizePlan(withYearly(SAMPLE.detail[MTM_ID]))), []);
  // Above $0, the server: pay in full switched ON, the plan is left out of /plans (named in feeOff) and the sale is
  // refused before anything reaches ABC.
  const PIF_ID = 'ea7670c254c646068e9b641c197f3cc0';
  const raw = SAMPLE.detail[PIF_ID];
  const locker = { ...raw, downPaymentTotalAmount: '549.00', downPayments: [...raw.downPayments, { name: 'Lockers Paid In Full', total: '$60.00' }] };
  assert.equal(lockerOff(normalizePlan(locker))[0].reason, 'locker_line');
  assert.equal(feeOff(normalizePlan(locker)).some((x) => x.reason === 'locker_line'), true);
  const lockerRoutes = () => [
    [/challenges\.cloudflare\.com/, { success: true }],
    [/api\.resend\.com/, { id: 'email' }],
    [/\/clubs\/plans\/d088/, { paymentPlan: { ...withYearly(SAMPLE.detail[MTM_ID]), planValidation: 5 } }],
    [/\/clubs\/plans\/ea76/, { paymentPlan: { ...locker, planValidation: 5 } }],
    [/\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: MTM_ID }, { planId: PIF_ID }] }],
    [/\/clubs$/, { status: { message: 'success' }, club: {} }],
    [/\/members\/agreements$/, OK],
  ];
  const ON = () => ({ ...READY(), JOIN_PIF_ENABLED: 'true' });
  mockAbc(lockerRoutes());
  const listed = await (await handleJoin(req('/api/join/plans?club=9554'), ON(), 'plans')).json();
  assert.equal(listed.plans.some((p) => p.planId === PIF_ID), false, 'a plan charging for a locker is listed');
  assert.equal(listed.feeOff.some((x) => x.planId === PIF_ID), true, 'named, so it cannot vanish silently');
  mockAbc(lockerRoutes());
  const sale = { ...SALE(), planId: PIF_ID, shownSummary: planSummary(normalizePlan(locker)) };
  const r = await handleJoin(req('/api/join/agreement', sale), ON(), 'agreement');
  assert.equal(r.status, 409);
  assert.notEqual((await r.json()).state, 'created');
  assert.equal(abcPosts().length, 0);
});

test('meta-test route removed (CTO, after the one test send): no synthetic Purchase can be sent, whatever the env or key', async () => {
  const KEY = 'aaaaaaaaaaaaaaaa0123456789abcdef0123456789abcdef0123456789abcdef';
  const ENV = { ...LIVE, PREVIEW_ENV: 'true', META_TEST_EVENT_CODE: 'TEST54916', META_TEST_KEY: KEY, META_PIXEL_ID: '123456789012', META_CAPI_TOKEN: 'tok', META_CAPI_ENABLED: 'false', JOIN_DB: new FakeD1() };
  mockAbc([[/graph\.facebook\.com/, { status: 200, body: { events_received: 1 } }]]);
  const r = await handleJoin(new Request('https://hype.test/api/join/meta-test', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Meta-Test': KEY }, body: '{}' }), ENV, 'meta-test');
  assert.notEqual(r.status, 200);
  assert.equal('result' in (await r.json().catch(() => ({}))), false);
  assert.equal(calls.filter((c) => c.url.includes('graph.facebook.com')).length, 0);
  const store = await import('../server/joinstore.js');
  assert.equal(store.sendMetaTestPurchase, undefined);
});

test('next payments in date order (counsel C1): the yearly fee first when its January 1 comes before the first monthly due date', async () => {
  const { nextPaymentLine, thenRows, nextPayments, shownFees, plusRow } = await import('../src/lib/join-flow.mjs');
  const plan = (firstDue) => ({ dueToday: { total: 11800, lines: [] }, dues: [{ amount: 6900, firstDue }],
    fees: [{ name: 'Annual maintenance fee', abcName: 'Enhancement Fee - January 1', amount: 4000, due: 'Due January 1', rule: 'jan1', month: 1, day: 1, dayLabel: 'January 1' }] });
  // Dec 16 join, first monthly payment Jan 16: the fee on Jan 1 comes first.
  const dec = new Date('2026-12-16T17:00:00Z');
  assert.equal(nextPaymentLine(plan('01/16/2027'), dec), 'Next payments: $40 yearly fee on Jan 1, then $69 on Jan 16 and every month after.');
  assert.deepEqual(thenRows(plan('01/16/2027'), dec), [['Jan 1', '$40 yearly fee, then each January 1 while you’re a member'], ['Then', '$69 a month from Jan 16']]);
  assert.equal(plusRow(plan('01/16/2027'), dec), null);   // the $40 shows once: no Plus row
  // Nov 1 join, first due Dec 1: the monthly payment comes first; the monthly line only, and the Plus row as before.
  const nov = new Date('2026-11-01T16:00:00Z');
  assert.equal(nextPaymentLine(plan('12/01/2026'), nov), 'Next payment: $69 on Dec 1, then every month.');
  assert.deepEqual(thenRows(plan('12/01/2026'), nov), [['Then', '$69 a month from Dec 1']]);
  assert.deepEqual(plusRow(plan('12/01/2026'), nov), ['Plus', '$40 yearly fee each January 1, while you’re a member']);
  assert.equal(plusRow({ ...plan('12/01/2026'), fees: [] }, nov), null);
  // A first due date of Jan 1 itself: not before, so the monthly line only.
  assert.equal(nextPayments(plan('01/01/2027'), dec).fee, null);
  // Detroit time: 8 pm Dec 31 in Detroit is already Jan 1 in UTC, and the next January 1 is still tomorrow.
  assert.equal(nextPaymentLine(plan('01/16/2027'), new Date('2027-01-01T01:00:00Z')).startsWith('Next payments: $40 yearly fee on Jan 1'), true);
  // No yearly fee (none on the plan): the monthly line only. No monthly dues or no date: nothing.
  assert.equal(nextPaymentLine({ ...plan('01/16/2027'), fees: [] }, dec), 'Next payment: $69 on Jan 16, then every month.');
  assert.equal(nextPaymentLine({ ...plan('01/16/2027'), dues: [] }, dec), '');
  assert.equal(nextPaymentLine(plan(''), dec), '');
  assert.deepEqual(thenRows(plan(''), dec), []);
  // A real ABC plan (saved DH Couple 12-month): its yearly fee is the one recognised (marked by server/abc.js).
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const term = normalizePlan(saved['9554 Couple - 12 Months Term']);
  assert.ok(shownFees(term).find((f) => f.amount > 0).abcName);
  const real = nextPayments({ ...term, dues: [{ amount: 6900, firstDue: '01/16/2027' }] }, dec);
  assert.deepEqual(real.fee, { amount: 4000, on: 'Jan 1', day: 'January 1' });
});

test('yearly fee date is ABC\'s own whatever the join month (no join-month switch in the site; January 1 here, June 1 only from ABC\'s own fee)', async () => {
  const mod = await import('../src/lib/join-flow.mjs');
  assert.equal(mod.YEARLY_FEE_DAY, undefined);   // no fixed date (counsel, 2026-12-16): it comes from the plan's own fee
  assert.equal(mod.yearlyFeeDay, undefined);
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(new URL('./fixtures/abc-inclub-plans-2026-12-16.json', import.meta.url), 'utf8'));
  const term = normalizePlan(saved['9554 Couple - 12 Months Term']);
  assert.equal(term.fees.find((f) => f.amount > 0).due, 'Due January 1');   // server/abc.js, before the page touches it
  assert.equal(mod.shownFees(term).find((f) => f.amount > 0).due, 'Due January 1');
});

test('the checkbox gates payment: main button and sticky bar both go through the same submit check (R7)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  const start = src.indexOf("form.addEventListener('submit'");
  const handler = src.slice(start, src.indexOf('// ------------------------------------------------------------ 3 · pay', start));
  const agree = handler.indexOf("if (agreeNeeded() && !($('[data-agree]') as HTMLInputElement).checked)");
  assert.ok(agree > 0, 'the submit handler checks the box');
  assert.ok(agree < handler.indexOf('preparePay()'), 'and refuses before the payment step is prepared');
  assert.ok(/<button class="btn btn-primary btn-lg" type="submit" data-primary="details">/.test(src), 'the main button submits the form');
  assert.match(src, /else if \(st\.step === 'details'\) \(\$\('\[data-details\]'\) as HTMLFormElement\)\.requestSubmit\(\);/, 'the sticky bar submits the same form');
  assert.ok(!/<input[^>]*data-agree[^>]*\bchecked\b/.test(src), 'never pre-ticked');
});

test('a 12-month plan with no ABC renewal amount is not sold online (page and server)', async () => {
  const { joinable, termEndKnown } = await import('../src/lib/join-flow.mjs');
  const term = normalizePlan(withYearly(SAMPLE.detail['52148a47fd584eebb15e7406b05cacd5']));
  assert.equal(termEndKnown(term), true); assert.equal(joinable(term), true);
  const bare = { ...term, renewal: null };
  assert.equal(termEndKnown(bare), false); assert.equal(joinable(bare), false);
  assert.equal(termEndKnown({ ...term, renewal: { term: 'None', amount: null } }), false);
  // Month to month and pay in full don't need one (pay in full says it ends unless renewed).
  assert.equal(termEndKnown(normalizePlan(withYearly(SAMPLE.detail[MTM_ID]))), true);
  assert.equal(termEndKnown(normalizePlan(SAMPLE.detail.ea7670c254c646068e9b641c197f3cc0)), true);
  // The server refuses one too, before anything reaches ABC.
  const ID = '4b6afc41172043bba62f3908097a35ca';
  const detail = { ...withYearly(SAMPLE.detail['52148a47fd584eebb15e7406b05cacd5']), planId: ID, planName: 'Senior - 12 Months Term', planValidation: 5, renewalInformation: undefined };
  mockAbc([[/challenges\.cloudflare\.com/, { success: true }], [/\/clubs\/plans\/4b6afc/, { paymentPlan: detail }], [/\/clubs$/, { status: { message: 'success' }, club: {} }], [/\/members\/agreements$/, OK]]);
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), planId: ID, shownSummary: planSummary(normalizePlan(detail)) }), READY(), 'agreement');
  assert.equal(r.status, 409);
  assert.equal(abcPosts().length, 0);
});

test('one phone: when ABC requires homeNumber, the mobile number fills it (homePhone is ABC\'s primary phone)', () => {
  const need = ['firstName', 'lastName', 'email', 'cellPhone', 'homePhone'];
  const v = validateMember({ ...MEMBER, cellPhone: '(313) 555-0100' }, need);
  assert.equal(v.ok, true);
  assert.equal(v.member.homePhone, '3135550100');
  // A second number typed in is kept; a plan that doesn't need it gets none filled in.
  assert.equal(validateMember({ ...MEMBER, cellPhone: '3135550100', homePhone: '7345550199' }, need).member.homePhone, '7345550199');
  assert.equal(validateMember({ ...MEMBER, cellPhone: '3135550100' }, ['cellPhone']).member.homePhone, '');
  // No mobile number: still an error, never a made-up number.
  assert.equal(validateMember({ ...MEMBER, cellPhone: '' }, need).errors.homePhone, 'phone');
});

test('join page copy (prep/64): ID name line, trust line, key terms, steps named, no pressure words', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.ok(!src.includes('exactly as it appears on the card'));
  assert.match(src, /Your name as it appears on your photo ID\./);
  assert.match(src, /Next you’ll pay on HYPE’s payment page, run by ABC Financial\. You’ll review and confirm your payment there before you’re charged\./);
  assert.ok(!/secure ABC/.test(src));
  // General Counsel, 2026-12-16: the consent label word for word, never pre-ticked; "until you cancel" on ongoing
  // charges. (The fee and cancel wording is tested through join-flow.mjs, in 'counsel final wording' below.)
  // Since 2026-12-17 (counsel) the box also starts disabled until the agreement loads, with its reason linked.
  // Since 2026-12-19 (counsel, sign the agreement in store): AGREE_LINE, the sign-in-store line under it linked, and no
  // lock (the agreement panel is gone; the box is tickable from the start).
  assert.ok(src.includes('<input type="checkbox" data-agree aria-describedby="j-sign-in-store" /> <span data-agree-text>{AGREE_LINE}</span>'));
  const agreeTags = src.match(/<input[^>]*\bdata-agree\b[^>]*>/g) || [];
  assert.equal(agreeTags.length, 1);
  assert.doesNotMatch(agreeTags[0], /\bchecked\b/);   // never pre-ticked
  // The key terms box is built by keyTerms in server/join-flow.mjs since 2026-12-19 (shared with the member email).
  const flow = readFileSync(new URL('../server/join-flow.mjs', import.meta.url), 'utf8');
  assert.match(src, /a month until you cancel\./);
  assert.match(flow, /a month, until you cancel\./);
  assert.ok(!src.includes('unless you renew') && !flow.includes('unless you renew'));
  // Key terms open with three dated rows (2026-12-16 redesign): today's amount with ABC's own lines, then the next payments.
  assert.match(flow, /\[\['Today', money\(p\.dueToday\.total\), parts\.join\(', '\)\]\]/);
  assert.match(flow, /yearly fee each \$\{n\.fee\.day\}, while you’re a member/);
  assert.match(src, /Next: your info/);
  assert.match(src, /data-keyterms/);
  assert.match(src, /<span>Membership<\/span>.*<span>Your info<\/span>.*<span>Payment<\/span>/);
  assert.match(src, /data-f="homePhone" data-never/);
  for (const w of [/most (chosen|popular)/i, /best value/i, /limited time/i, /only \d+ left/i, /hurry/i, /cancel any ?time/i, /no contract/i]) assert.ok(!w.test(src), `no ${w}`);
  // Add-ons are never pre-ticked.
  assert.ok(!/data-addon[^>]*checked/.test(src));
});

test('join page: step 1 runs on join-flow.mjs; details form stays POST; /join/ stays off the pixel list', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const { pixelAllowedOn } = await import('../src/lib/pixel-pages.mjs');
  const src = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.match(src, /from '\.\.\/lib\/join-flow\.mjs'/);
  assert.match(src, /<form class="form" data-details(?: data-user-data="helper")? method="post"/);
  assert.ok(!/data-kind(?![-\w])/.test(src),'old Single/Couple/Family/Senior tabs are gone');
  assert.equal(pixelAllowedOn('/join/'), false);
  assert.equal(existsSync(new URL('../src/pages/join-simple-preview.astro', import.meta.url)), false);
});

// ---------------------------------------------------------------- /api/join/prices (in-page join tools, CTO 2026-12-17)

// The checkout's plan card, worked out exactly as src/pages/join.astro renderPlans/offerCard do.
async function checkoutCards(plansReply) {
  const { offerable, offerFor, cardPrice, groupKey } = await import('../src/lib/join-flow.mjs');
  // As join.astro: every listed plan (a limited offer's plans are left out).
  const plans = offerable(plansReply.plans, { pif: Boolean(plansReply.settings && plansReply.settings.pifEnabled === true) });
  const out = {};
  for (const [who, partner, key] of [['me', false, 'me'], ['couple', false, 'couple'], ['family', false, 'family'], ['senior', false, 'senior'], ['senior', true, 'senior2']]) {
    const main = offerFor(plans, groupKey(who, partner), 'term').main;
    if (main) { const c = cardPrice(main); out[key] = { price: c.text, per: c.per }; }
  }
  return out;
}
const countingDb = (db) => { let n = 0; const prepare = db.prepare.bind(db); db.prepare = (sql) => { n++; return prepare(sql); }; return { db, reads: () => n }; };

test('prices: an empty answer (no saved list yet, as after a cache-version bump) is edge-cached 30 seconds, not 300 (CTO)', async () => {
  const puts = [];
  globalThis.caches = { default: { match: async () => undefined, put: async (k, res) => { puts.push(res.headers.get('cache-control')); } } };
  try {
    const r = await handleJoin(req('/api/join/prices?club=9554'), READY(), 'prices');   // live, empty database
    assert.deepEqual((await r.json()).prices, []);
    assert.match(r.headers.get('cache-control'), /max-age=30$/);
    assert.deepEqual(puts, ['public, max-age=30']);
  } finally { delete globalThis.caches; }
});

test('prices: the picker quotes the same text the checkout card shows, June 1 yearly fee included (live host, stubbed ABC read)', async () => {
  const { checkPrices, offerable, offerFor, feeParts, feeSentence } = await import('../src/lib/join-flow.mjs');
  // CTO, 2026-12-17: on the live host with no preview flag. The built-in sample carries no yearly fee (it feeds the
  // plan-shape hash; changing it would bump the cache version), so outside the test site it quotes nothing...
  for (const club of ['9554', '9553']) {
    const s = await (await handleJoin(req(`/api/join/prices?club=${club}`), { JOIN_ENABLED: 'true' }, 'prices')).json();
    assert.deepEqual(s.prices, [], `${club}: outside the test site the fee-less sample quotes nothing`);
  }
  assert.equal(calls.length, 0);
  // ...and the comparison runs on ABC's own bodies from the 2026-12-17 19:39 read (real line names "Enrollment Fee" and
  // "First Month Dues"), read through the stubbed ABC with keys, saved to D1 by /plans, then quoted by /prices.
  // The Individual MTM carries the June 1 fee in that read; the 12-month plan is given the same fee with withYearly.
  const termId = '52148a47fd584eebb15e7406b05cacd5';
  const read = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8')).results;
  const mtmBody = read[`9554/${MTM_ID}`].body.paymentPlan;
  assert.ok((mtmBody.clubFees || []).some((f) => f.feeName === 'Annual Fee - June 1st'), 'the read MTM has the June 1 fee');
  mockAbc([
    [/\/clubs\/plans\/d088/, { paymentPlan: { ...mtmBody, planValidation: 5 } }],
    [/\/clubs\/plans\/5214/, { paymentPlan: { ...withYearly(read[`9554/${termId}`].body.paymentPlan), planValidation: 5 } }],
    [/\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: MTM_ID }, { planId: termId }] }],
    [/\/clubs$/, { status: { message: 'success' }, club: {} }],
  ]);
  const env = READY();
  const plans = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.deepEqual(plans.priceOff, []);
  const r = await handleJoin(req('/api/join/prices?club=9554'), env, 'prices');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /max-age=300$/);
  const shown = checkPrices(await r.json());
  assert.ok(shown);
  const card = await checkoutCards(plans);
  assert.ok(Object.keys(card).length > 0, 'nothing to compare');
  assert.deepEqual(Object.keys(shown).sort(), Object.keys(card).sort());
  for (const k of Object.keys(card)) assert.deepEqual({ price: shown[k].price, per: shown[k].per }, card[k], k);
  // The June row: the fee sentence next to the picker's price is the one the checkout card's own plan gives, and it
  // names ABC's $40 yearly fee.
  const ok = offerable(plans.plans, { pif: false });
  for (const k of Object.keys(card)) {
    const fp = feeParts(offerFor(ok, k, 'term').main);
    assert.equal(fp.yearly, 4000, k);
    assert.equal(shown[k].fees, feeSentence(fp.enroll, fp.yearly), k);
    assert.match(shown[k].fees, /\$40 yearly fee/, k);
  }
});

test('prices: live reads only the plan list the checkout saved in D1, never ABC; none saved, older than 24 hours or no readable save time: no prices', async () => {
  mockAbc(routes(OK));
  const env = READY();
  // Nothing saved yet: no prices, and no ABC call.
  const cold = await (await handleJoin(req('/api/join/prices?club=9554'), env, 'prices')).json();
  assert.deepEqual(cold, { club: '9554', prices: [] });
  assert.equal(calls.length, 0);
  // /join/ loads the plans (that is the ABC read), then the price feed quotes them with no further call.
  const plans = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  const gets = calls.length;
  const warm = await (await handleJoin(req('/api/join/prices?club=9554'), env, 'prices')).json();
  assert.equal(calls.length, gets);
  assert.ok(warm.prices.length > 0);
  const card = await checkoutCards(plans);
  for (const row of warm.prices) assert.equal(row.price, card[row.key].price, row.key);
  // 23 hours old: still quoted. Past 24 hours, or no readable save time: nothing (never ABC, never a typed-in number).
  const row = env.JOIN_DB.planCache.get(planCacheKey('9554'));
  const quoted = async () => (await (await handleJoin(req('/api/join/prices?club=9554'), env, 'prices')).json()).prices.length > 0;
  row.saved_at = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString();
  assert.equal(await quoted(), true);
  row.saved_at = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  assert.equal(await quoted(), false);
  for (const bad of ['', 'not a date', null, undefined]) { row.saved_at = bad; assert.equal(await quoted(), false, String(bad)); }
  row.saved_at = new Date(Date.now() + 60 * 60 * 1000).toISOString();   // a save time in the future is not trusted either
  assert.equal(await quoted(), false);
  row.saved_at = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString();
  assert.equal(calls.length, gets);
  // A page view writes nothing: no counter bumped, no plan cache written.
  const before = JSON.stringify([...env.JOIN_DB.counters]); const saved = row.saved_at;
  await handleJoin(req('/api/join/prices?club=9554'), env, 'prices');
  assert.equal(JSON.stringify([...env.JOIN_DB.counters]), before);
  assert.equal(env.JOIN_DB.planCache.get(planCacheKey('9554')).saved_at, saved);
});

test('prices: exactly club 9554 or 9553, GET only; the sandbox, names and anything else get 400 with no D1 read', async () => {
  mockAbc(routes(OK));
  const env = READY(); const c = countingDb(env.JOIN_DB);
  for (const q of ['club=9003', 'club=sandbox', 'club=dearborn-heights', 'club=wayne', 'club=95540', 'club=%209554', '', 'club=9554&club=9553', 'club=']) {
    const r = await handleJoin(req(`/api/join/prices?${q}`), env, 'prices');
    assert.equal(r.status, 400, q);
  }
  assert.equal(c.reads(), 0);
  assert.equal(calls.length, 0);
  const post = await handleJoin(new Request('https://hype.test/api/join/prices?club=9554', { method: 'POST', body: '{}' }), env, 'prices');
  assert.equal(post.status, 405);
  // Junk in the address still answers for the one gym (one edge-cache entry per gym).
  const puts = [];
  globalThis.caches = { default: { match: async () => undefined, put: async (k) => { puts.push(k.url); } } };
  try {
    await handleJoin(req('/api/join/prices?club=9554&x=1'), env, 'prices');
    await handleJoin(req('/api/join/prices?club=9554&y=2'), env, 'prices');
  } finally { delete globalThis.caches; }
  assert.deepEqual([...new Set(puts)], ['https://join-cache.internal/prices/hype.test/9554']);
});

test('prices: a reply of the wrong shape shows no price at all (checkPrices)', async () => {
  const { checkPrices, money } = await import('../src/lib/join-flow.mjs');
  const ok = { key: 'me', cents: 2500, price: '$25', per: '/month', term: '12 months', enroll: 4900, yearly: 4000, extra: 0 };
  const T = 'Full terms on the next screen, before you pay.';
  assert.deepEqual(checkPrices({ club: '9553', prices: [ok] }), { me: { price: '$25', per: '/month', term: '12 months', fees: `+ $49 enrollment fee and $40 yearly fee. ${T}`, covers: '' } });
  // Fees through the page's check: a doubtful amount is "unreadable" (no amounts), never a guess and never "none".
  const fees = (e, y) => checkPrices({ prices: [{ ...ok, enroll: e, yearly: y }] }).me.fees;
  assert.equal(fees(2500, 0), `+ $25 enrollment fee. ${T}`);
  assert.equal(fees(0, 4000), `+ $40 yearly fee. ${T}`);
  assert.equal(fees(0, 0), T);
  for (const [e, y] of [[null, 4000], [4900, null], [4900.5, 4000], ['4900', 4000], [4900, -1], [4900, 10000000], [undefined, undefined], [-1, 4000]])
    assert.equal(fees(e, y), `Plus an enrollment fee and a yearly fee. ${T}`, `${e} ${y}`);
  assert.equal(fees(null, 0), `Plus an enrollment fee. ${T}`);
  assert.equal(fees(0, 'x'), `Plus a yearly fee. ${T}`);
  // Family: who it covers from ABC's count, or nothing. Exactly 5 more: counsel's short rule line (ruling 4,
  // 2026-12-17); another count (Wayne's Family reads 6 in ABC): the old line.
  const fam = (x) => checkPrices({ prices: [{ ...ok, key: 'family', extra: x }] }).family.covers;
  assert.equal(fam(5), '2 adults + up to 4 kids under 18, same address');
  assert.equal(fam(6), 'You and up to 6 more (7 people)');
  assert.equal(fam(4), 'You and up to 4 more (5 people)');
  for (const x of [null, 0, -1, 2.5, '5', 99]) assert.equal(fam(x), '', String(x));
  assert.equal(checkPrices({ prices: [{ ...ok, key: 'couple', extra: 1 }] }).couple.covers, '');
  assert.deepEqual(checkPrices({ club: '9553', prices: [] }), {});
  const bad = [
    null, 'x', [], { prices: 'x' }, { club: '9553', prices: [ok], extra: 1 },
    { prices: [{ ...ok, key: 'senior3' }] }, { prices: [{ ...ok, key: '__proto__' }] }, { prices: [ok, ok] },
    { prices: [{ ...ok, cents: 25.5 }] }, { prices: [{ ...ok, cents: 0 }] }, { prices: [{ ...ok, cents: -2500 }] }, { prices: [{ ...ok, cents: 10000000 }] },
    { prices: [{ ...ok, price: '$26' }] }, { prices: [{ ...ok, price: '<b>$25</b>' }] }, { prices: [{ ...ok, cents: '2500' }] },
    { prices: [{ ...ok, per: '/week' }] }, { prices: [{ ...ok, term: '<script>' }] }, { prices: [{ ...ok, html: '<img>' }] },
    { prices: Array.from({ length: 6 }, () => ok) },
  ];
  for (const b of bad) assert.equal(checkPrices(b), null, JSON.stringify(b));
  assert.equal(money(2500), '$25');
});

test('prices: the fees and Family count come from the same ABC plan as the price (feeParts, per plan, never typed)', async () => {
  const { feeParts, priceRows } = await import('../src/lib/join-flow.mjs');
  const base = { name: 'Family - 12 Months Term', tab: 'family', termMonths: 12, additionalMembers: 5,
    dueToday: { total: 15800, lines: [{ name: 'Enrollment Fee', total: 4900 }, { name: 'First Month Dues', total: 10900 }] },
    dues: [{ amount: 10900, recurring: true }], fees: [{ name: 'Annual maintenance fee', amount: 4000, rule: 'jan1', dayLabel: 'January 1' }] };
  assert.deepEqual(feeParts(base), { enroll: 4900, yearly: 4000, unknown: [] });
  const senior = { ...base, dueToday: { total: 4500, lines: [{ name: 'Enrollment Fee', total: 2500 }, { name: 'First Month Dues', total: 2000 }] } };
  assert.equal(feeParts(senior).enroll, 2500);
  assert.deepEqual(feeParts({ ...base, fees: [] }), { enroll: 4900, yearly: 0, unknown: [] });                     // no yearly fee
  assert.equal(feeParts({ ...base, fees: [{ name: 'Annual maintenance fee', amount: 0 }] }).yearly, 0); // a $0 fee is none
  // No enrollment line in readable lines: none (0). Lines missing or the amount unreadable: unknown (null).
  assert.equal(feeParts({ ...base, dueToday: { total: 10900, lines: [{ name: 'First Month Dues', total: 10900 }] } }).enroll, 0);
  assert.equal(feeParts({ ...base, dueToday: { total: 10900, lines: [{ name: 'Enrollment Fee', total: 0 }] } }).enroll, 0);
  assert.equal(feeParts({ ...base, dueToday: { total: 10900 } }).enroll, null);
  assert.equal(feeParts({ ...base, dueToday: { total: 10900, lines: [{ name: 'Enrollment Fee', total: null }] } }).enroll, null);
  assert.equal(feeParts({ ...base, fees: [{ name: 'Annual maintenance fee', amount: null, rule: 'jan1' }] }).yearly, null);
  assert.equal(feeParts({ ...base, fees: undefined }).yearly, null);
  // Pay in full with the yearly fee already in today's payment: that line is the yearly fee.
  const pif = { ...base, dueToday: { total: 140000, lines: [{ name: 'Enrollment Fee', total: 4900 }, { name: 'PIF Annual Fee', total: 4000 }] }, fees: [] };
  assert.deepEqual(feeParts(pif), { enroll: 4900, yearly: 4000, unknown: [] });
  // priceRows carries them, with ABC's additionalMembers, and never the unknown-name list.
  const rows = priceRows([{ ...base, fields: { unknownRequired: [] }, renewal: { amount: 10900 } }]);
  assert.deepEqual(rows.map((r) => [r.key, r.enroll, r.yearly, r.extra]), [['family', 4900, 4000, 5]]);
  assert.equal('unknown' in rows[0], false);
});

test('prices: "no enrollment fee" only from known due-today line names; an unknown name means no amount (counsel, CTO)', async () => {
  const { feeParts, feeSentence, checkPrices, priceRows } = await import('../src/lib/join-flow.mjs');
  const T = 'Full terms on the next screen, before you pay.';
  const plan = (lines, fees = [{ name: 'Annual maintenance fee', amount: 4000, rule: 'jan1', dayLabel: 'January 1' }]) => ({ name: 'Individual - 12 Months Term', tab: 'single', termMonths: 12,
    dueToday: { total: lines.reduce((s, l) => s + l.total, 0), lines }, dues: [{ amount: 4000, recurring: true }], fees, fields: { unknownRequired: [] }, renewal: { amount: 4000 } });
  // Today's line names, as ABC sends them (tests/fixtures): amounts named, sentence (a).
  for (const lines of [
    [{ name: 'Enrollment Fee', total: 4900 }, { name: 'First Month Dues', total: 4000 }],
    [{ name: 'Enrollment Fee', total: 4900 }, { name: 'Paid In Full Dues', total: 48000 }, { name: 'PIF Annual Fee', total: 4000 }, { name: 'Lockers Paid In Full', total: 6000 }],
  ]) {
    const f = feeParts(plan(lines));
    assert.deepEqual([f.enroll, f.unknown], [4900, []]);
    assert.equal(feeSentence(f.enroll, f.yearly), `+ $49 enrollment fee and $40 yearly fee. ${T}`);
  }
  // Known lines only and no enrollment line: none (0).
  assert.equal(feeParts(plan([{ name: 'First Month Dues', total: 4000 }])).enroll, 0);
  // An unknown line name, with no enrollment line: unreadable, never "none"; the fallback sentence (e) or (f).
  const odd = feeParts(plan([{ name: 'Startup Fee', total: 2500 }, { name: 'First Month Dues', total: 4000 }]));
  assert.deepEqual([odd.enroll, odd.unknown], [null, ['Startup Fee']]);
  assert.equal(feeSentence(odd.enroll, odd.yearly), `Plus an enrollment fee and a yearly fee. ${T}`);
  const oddNoYearly = feeParts(plan([{ name: 'Startup Fee', total: 2500 }, { name: 'First Month Dues', total: 4000 }], []));
  assert.equal(feeSentence(oddNoYearly.enroll, oddNoYearly.yearly), `Plus an enrollment fee. ${T}`);
  // A near-miss of a known name is unknown too (exact list).
  assert.deepEqual(feeParts(plan([{ name: 'first month dues', total: 4000 }])).unknown, ['first month dues']);
  // Through the reply and the page check: the name never appears, the sentence has no amount.
  const rows = priceRows([plan([{ name: 'Startup Fee', total: 2500 }, { name: 'First Month Dues', total: 4000 }])]);
  assert.equal(JSON.stringify(rows).includes('Startup'), false);
  assert.equal(checkPrices({ prices: rows }).me.fees, `Plus an enrollment fee and a yearly fee. ${T}`);
});

test('prices: every fee sentence the picker can show names only fees the plan is not known to lack (CTO, for counsel)', async () => {
  const { feeSentence } = await import('../src/lib/join-flow.mjs');
  const T = 'Full terms on the next screen, before you pay.';
  // [enroll, yearly] in cents; 0 = the plan has none; null = can't be read.
  const cases = [
    [[4900, 4000], `+ $49 enrollment fee and $40 yearly fee. ${T}`],
    [[4900, 0], `+ $49 enrollment fee. ${T}`],
    [[0, 4000], `+ $40 yearly fee. ${T}`],
    [[0, 0], T],
    [[null, null], `Plus an enrollment fee and a yearly fee. ${T}`],
    [[null, 4000], `Plus an enrollment fee and a yearly fee. ${T}`],
    [[4900, null], `Plus an enrollment fee and a yearly fee. ${T}`],
    [[null, 0], `Plus an enrollment fee. ${T}`],
    [[0, null], `Plus a yearly fee. ${T}`],
    [[4950, 4000], `+ $49.50 enrollment fee and $40 yearly fee. ${T}`],
  ];
  for (const [[e, y], want] of cases) assert.equal(feeSentence(e, y), want, `${e} ${y}`);
});

test('prices: a saved list older than a rules change never quotes a plan the current rules do not allow (CTO)', async () => {
  mockAbc(routes(OK));
  const env = READY();
  await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  const prices = async () => (await (await handleJoin(req('/api/join/prices?club=9554'), env, 'prices')).json()).prices;
  assert.ok((await prices()).length > 0);
  // The same saved list, but every plan id is one ALLOWED_PLANS doesn't list (as if a deploy took them off).
  const row = env.JOIN_DB.planCache.get(planCacheKey('9554'));
  const saved = JSON.parse(row.data);
  row.data = JSON.stringify({ ...saved, plans: saved.plans.map((p, i) => ({ ...p, planId: String(i).padStart(32, 'f') })) });
  assert.deepEqual(await prices(), []);
});

test('plans: a saved list from before a withdrawal (Veteran row cached) never names it: 0 occurrences of its id in the /plans reply (technical reviewer, 2026-12-20)', async () => {
  const VET = '47ef7942120d4c12812bfcfdcb4afb63';
  mockAbc(guardRoutes(TERM_RAW));
  const env = READY();
  const first = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.ok(first.plans.length > 0);
  // The saved row as the live one was before 91926a4: the Veteran plan in it, as ABC sent it.
  const row = env.JOIN_DB.planCache.get(planCacheKey('9554'));
  const saved = JSON.parse(row.data);
  row.data = JSON.stringify({ ...saved, plans: [...saved.plans, { ...normalizePlan(VET_RAW), tab: 'single', minAge: null }] });
  assert.ok(row.data.includes(VET));
  const calls0 = calls.length;
  const txt = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).text();
  assert.equal(calls.length, calls0, 'served from the saved list');
  assert.equal(txt.split(VET).length - 1, 0, 'the withdrawn id is in the reply');
  assert.doesNotMatch(txt, /veteran/i);
  // The plans still on the list are all there.
  assert.deepEqual(JSON.parse(txt).plans.map((p) => p.planId).sort(), first.plans.map((p) => p.planId).sort());
});

test('prices: the edge-cache key carries the host, so a test-site answer is never served on the live site (CTO)', async () => {
  const env = { JOIN_ENABLED: 'true' }; const puts = [];
  globalThis.caches = { default: { match: async () => undefined, put: async (k) => { puts.push(k.url); } } };
  try {
    await handleJoin(new Request('https://hypeathletics.xrev.co/api/join/prices?club=9553'), env, 'prices');
    await handleJoin(new Request('https://hypeathletics.org/api/join/prices?club=9553'), env, 'prices');
  } finally { delete globalThis.caches; }
  assert.deepEqual(puts, ['https://join-cache.internal/prices/hypeathletics.xrev.co/9553', 'https://join-cache.internal/prices/hypeathletics.org/9553']);
});

test('prices: firstDues is the recurring monthly schedule, not the down payment, and the card and picker share it', async () => {
  const { firstDues, cardPrice, termText } = await import('../src/lib/join-flow.mjs');
  const p = { name: 'Wayne Only Individual - 12 Month Term', termMonths: 12, dueToday: { total: 7400 }, dues: [{ amount: 0 }, { amount: 2500, recurring: true }] };
  assert.equal(firstDues(p).amount, 2500);
  assert.deepEqual(cardPrice(p), { cents: 2500, text: '$25', per: '/month' });
  assert.equal(termText(p), '12 months');
  assert.equal(termText({ ...p, name: 'Individual - MTM' }), '');
  assert.deepEqual(cardPrice({ name: 'X - Paid In Full', dueToday: { total: 30000 }, dues: [] }), { cents: 30000, text: '$300', per: 'once' });
});

test('?who preselection (CTO): only WHO keys are taken, unknown values ignored, partner only with senior and only "1"', async () => {
  const { whoFromQuery } = await import('../src/lib/join-flow.mjs');
  const q = (s) => whoFromQuery(new URLSearchParams(s));
  assert.deepEqual(q('club=wayne&who=couple'), { who: 'couple', partner: false });
  assert.deepEqual(q('who=me'), { who: 'me', partner: false });
  assert.deepEqual(q('who=family&partner=1'), { who: 'family', partner: false });
  assert.deepEqual(q('who=senior'), { who: 'senior', partner: false });
  assert.deepEqual(q('who=senior&partner=1'), { who: 'senior', partner: true });
  assert.deepEqual(q('who=senior&partner=true'), { who: 'senior', partner: false });
  for (const bad of ['', 'who=', 'who=senior2', 'who=veteran', 'who=plus1', 'who=COUPLE', 'who=couple%3Cscript%3E', 'who=__proto__', 'who=constructor'])
    assert.equal(q(bad), null, bad);
  assert.equal(whoFromQuery(null), null);
});

// ---------------------------------------------------------------- Price guard (CTO, 2026-12-17)
// After HYPE's 12-month Individual plan (52148a47) read $0.10 in ABC: a regular plan is offered online only while
// ABC's dues equal the site's typed price. The sample data stays at the typed prices; the $0.10 plan is built here.

const TERM_ID = '52148a47fd584eebb15e7406b05cacd5';
const VET_ID = '47ef7942120d4c12812bfcfdcb4afb63';
// A plan's ABC detail with its monthly dues and its first-month line set to `amount` (ABC's text, e.g. '0.10').
const priced = (raw, amount, extra = {}) => ({ ...raw, ...extra,
  downPayments: raw.downPayments.map((d) => (/^first month/i.test(d.name) ? { ...d, total: amount } : d)),
  schedules: raw.schedules.map((s) => (s.profitCenter === 'Dues' ? { ...s, scheduleAmount: amount } : s)) });
const TERM_RAW = withYearly(SAMPLE.detail[TERM_ID]);
const VET_RAW = priced(TERM_RAW, '32.00', { planId: VET_ID, planName: 'Veteran Individual - 12 Months Term' });
const guardRoutes = (termRaw) => [
  [/challenges\.cloudflare\.com/, { success: true }],
  [/api\.resend\.com/, { id: 'email' }],
  [/\/clubs\/plans\/d088/, { paymentPlan: { ...withYearly(SAMPLE.detail[MTM_ID]), planValidation: 5 } }],
  [/\/clubs\/plans\/5214/, { paymentPlan: { ...termRaw, planValidation: 5 } }],
  [/\/clubs\/plans\/47ef/, { paymentPlan: { ...VET_RAW, planValidation: 5 } }],
  [/\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: MTM_ID }, { planId: TERM_ID }, { planId: VET_ID }] }],
  [/\/clubs$/, { status: { message: 'success' }, club: {} }],
  [/\/members\/agreements$/, OK],
];

test('price guard: every ALLOWED_PLANS id outside the sandbox has an EXPECTED entry, and EXPECTED names nothing off the list', () => {
  for (const club of Object.keys(ALLOWED_PLANS)) {
    if (CLUBS[club].sandbox) continue;
    for (const id of Object.keys(ALLOWED_PLANS[club])) assert.ok(EXPECTED[club] && EXPECTED[club][id], `${club} ${id} has no expected price`);
    for (const id of Object.keys(EXPECTED[club])) assert.ok(allowedEntry(club, id), `${club} ${id} is guarded but not on the list`);
  }
  assert.equal(EXPECTED['9003'], undefined);   // the sandbox skips the typed check
});

test('price guard: every pay-in-full and One Month id in ALLOWED_PLANS has a fail-closed EXPECTED entry (6 pay in full, 1 One Month)', () => {
  const kinds = { pif: [], onemonth: [] };
  for (const club of ['9554', '9553']) for (const p of flowPlans(club)) {
    const k = payOf(p);
    if (k in kinds) {
      kinds[k].push(p.planId);
      assert.equal(typeof EXPECTED[club][p.planId].none, 'string', `${club} ${p.name}`);
      assert.equal(expectedCents(club, p.planId), null);
    }
  }
  assert.equal(kinds.pif.length, 6);
  assert.equal(kinds.onemonth.length, 1);
});

test('price guard: tier plans read the site\'s one typed copy (Couple is Adult Couple); Veteran is withdrawn, so no guard price', async () => {
  const { MEMBERSHIP_TIERS } = await import('../src/data/membership-tiers.mjs');
  const eft = (gym, name) => MEMBERSHIP_TIERS[gym].find((t) => t.name === name).eft * 100;
  assert.equal(expectedCents('9554', TERM_ID), eft('dearborn-heights', 'Individual'));
  assert.equal(expectedCents('9554', MTM_ID), eft('dearborn-heights', 'Individual'));
  assert.equal(expectedCents('9554', '29174b883efe4ceb8a7e1c5a10f37c18'), eft('dearborn-heights', 'Adult Couple'));
  assert.equal(expectedCents('9554', 'd8351cb661544f1d828c695b55cc5ab9'), eft('dearborn-heights', 'Adult Couple'));
  assert.equal(expectedCents('9553', 'af7ef0b9a58e4b748e3ca99a5c948207'), eft('wayne', 'Adult Couple'));
  assert.equal(expectedCents('9553', 'c39dee8a27a3438abee810b7b06bf67a'), eft('wayne', 'Senior (59+)'));
  assert.equal(expectedCents('9554', VET_ID), null);   // withdrawn (Jamal, 2026-12-20): off EXPECTED with ALLOWED_PLANS
  assert.equal(MEMBERSHIP_TIERS['dearborn-heights'].some((t) => /veteran/i.test(t.name)), false);   // not in the public table
  // Every tier named in EXPECTED exists in the typed table at that gym, with a price.
  for (const club of ['9554', '9553']) for (const [id, e] of Object.entries(EXPECTED[club])) if (e.tier) assert.ok(Number.isInteger(expectedCents(club, id)), `${club} ${id}`);
});

test('price guard: exact match only; a different monthly or first-month amount, or no dues, is off', () => {
  assert.deepEqual(priceOff(TERM12, '9554'), []);
  assert.deepEqual(priceOff(MTM, '9554'), []);
  assert.deepEqual(priceOff(normalizePlan(priced(TERM_RAW, '0.10')), '9554').map((x) => x.reason), ['monthly', 'first_month', 'floor']);
  assert.deepEqual(priceOff(normalizePlan(priced(TERM_RAW, '41.00')), '9554').map((x) => x.reason), ['monthly', 'first_month']);
  // Dues right, the first month's line wrong: off.
  const firstOnly = { ...TERM_RAW, downPayments: TERM_RAW.downPayments.map((d) => (d.name === 'First month' ? { ...d, total: '0.10' } : d)) };
  assert.deepEqual(priceOff(normalizePlan(firstOnly), '9554').map((x) => x.reason), ['first_month']);
  // ABC's real line name on both gyms' MTM and 12-month plans is "First Month Dues".
  const abcName = { ...TERM_RAW, downPayments: [{ name: 'Enrollment Fee', total: '49.00' }, { name: 'First Month Dues', total: '0.10' }] };
  assert.deepEqual(priceOff(normalizePlan(abcName), '9554').map((x) => x.reason), ['first_month']);
  assert.deepEqual(priceOff(normalizePlan({ ...TERM_RAW, schedules: [] }), '9554').map((x) => x.reason), ['no_dues']);
  // An id with no entry is off, and the log carries ids and numbers only.
  assert.deepEqual(priceOff({ ...TERM12, planId: 'c'.repeat(32) }, '9554').map((x) => x.reason), ['no_expected']);
  const log = priceOffLog(normalizePlan(priced(TERM_RAW, '0.10')), '9554');
  assert.deepEqual(log, { planId: TERM_ID, reasons: ['monthly', 'first_month', 'floor'], abc: { first: 10, monthly: [10], terms: false }, typed: 4000 });   // terms: ABC's own agreement text, information only (2026-12-17)
});

test('price guard: New Year plans skip the typed check but keep the $5 floor; the sandbox skips both', () => {
  const ny = (amount) => normalizePlan({ ...withYearly(SAMPLE.detail[MTM_ID]), planId: 'a'.repeat(32), planName: 'New Year Individual', agreementTerm: 'Installment', termInMonths: 12,
    schedules: [{ profitCenter: 'Dues', scheduleAmount: amount, recurring: true, addon: false }] });
  assert.deepEqual(priceOff(ny('27.00'), '9554'), []);
  assert.deepEqual(priceOff(ny('5.00'), '9554'), []);
  assert.equal(PRICE_FLOOR_CENTS, 500);
  assert.deepEqual(priceOff(ny('4.99'), '9554').map((x) => x.reason), ['floor']);
  assert.equal(sellablePlan([MTM, ny('4.99')], 'a'.repeat(32), '9554', '2027-01-05', ON), null);
  // Sandbox: no typed price, $120 dues, still no price reason (club 9003 is test-site only: see the sandbox tests
  // "club 9003 exists only on the test site's host" and "the live Pages function refuses 9003").
  assert.deepEqual(priceOff(normalizePlan(NADIA), '9003'), []);
});

test('price guard: with 52148a47 at $0.10 in ABC, /plans and /prices drop it, the pay page and the sale refuse it with 0 POSTs; MTM stays; Veteran (withdrawn) is never listed', async () => {
  const cheap = priced(TERM_RAW, '0.10');
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  let d;
  try {
    mockAbc(guardRoutes(cheap));
    d = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  } finally { console.log = orig; }
  assert.deepEqual(d.plans.map((p) => p.planId).sort(), [MTM_ID]);
  assert.deepEqual(d.priceOff, [{ planId: TERM_ID, reasons: ['monthly', 'first_month', 'floor'] }]);
  const line = logs.find((l) => l.startsWith('join-price-off'));
  assert.ok(line, 'logged');
  assert.match(line, /"typed":4000/); assert.match(line, /"first":10/);
  assert.doesNotMatch(line, /@|Test|Person|3135550100/);   // no person in the log
  // /prices reads the same guard.
  const env = READY();
  mockAbc(guardRoutes(cheap));
  await handleJoin(req('/api/join/plans?club=9554'), env, 'plans');
  mockAbc(guardRoutes(cheap));
  const prices = await (await handleJoin(req('/api/join/prices?club=9554'), env, 'prices')).json();
  assert.ok(Array.isArray(prices.prices));
  assert.equal(prices.prices.some((x) => x.cents < PRICE_FLOOR_CENTS || /0\.10/.test(x.price)), false);   // the $0.10 plan is never quoted
  mockAbc(guardRoutes(cheap));
  assert.equal((await handleJoin(req('/api/join/paypage', { club: '9554', planId: TERM_ID }), { ...READY(), ABC_PPS_ID: 'pps' }, 'paypage')).status, 409);
  mockAbc(guardRoutes(cheap));
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), planId: TERM_ID, shownSummary: planSummary(normalizePlan(cheap)) }), READY(), 'agreement');
  assert.deepEqual([r.status, (await r.json()).error], [409, 'plan_unavailable']);
  assert.equal(abcPosts().length, 0);
  // At the typed $40 the same plan is listed again.
  mockAbc(guardRoutes(TERM_RAW));
  const ok = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.deepEqual(ok.plans.map((p) => p.planId).sort(), [MTM_ID, TERM_ID].sort());
  assert.deepEqual(ok.priceOff, []);
});

test('withdrawn (Jamal, 2026-12-20): Veteran, listed by ABC at its old $32, is never read, listed or quoted, and its sale gets plan_unavailable with 0 POSTs, every plan open', async () => {
  // Every plan open (ALL_OPEN) and ABC still answering for 47ef: only WITHDRAWN_PLANS keeps it off.
  const env = READY();
  mockAbc(guardRoutes(TERM_RAW));
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.deepEqual(d.plans.map((p) => p.planId).sort(), [MTM_ID, TERM_ID].sort());
  assert.equal(JSON.stringify(d).includes(VET_ID), false);
  mockAbc(guardRoutes(TERM_RAW));
  const prices = await (await handleJoin(req('/api/join/prices?club=9554'), env, 'prices')).json();
  assert.ok(Array.isArray(prices.prices));
  assert.equal(JSON.stringify(prices).includes(VET_ID) || /veteran/i.test(JSON.stringify(prices)), false);
  assert.equal(prices.prices.some((x) => x.cents === 3200), false);   // no $32 row
  mockAbc(guardRoutes(TERM_RAW));
  assert.equal((await handleJoin(req('/api/join/paypage', { club: '9554', planId: VET_ID }), { ...env, ABC_PPS_ID: 'pps' }, 'paypage')).status, 409);
  mockAbc(guardRoutes(TERM_RAW));
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), planId: VET_ID, shownSummary: planSummary(normalizePlan(VET_RAW)) }), env, 'agreement');
  const body = await r.json();
  assert.deepEqual([r.status, body.error, 'plan' in body], [409, 'plan_unavailable', false]);
  assert.equal(abcPosts().length, 0);
  // The same answer as an id that was never on the list.
  mockAbc(guardRoutes(TERM_RAW));
  const never = await handleJoin(req('/api/join/agreement', { ...SALE(), planId: 'c'.repeat(32), shownSummary: planSummary(MTM) }), env, 'agreement');
  assert.deepEqual([never.status, (await never.json()).error], [409, 'plan_unavailable']);
  assert.equal(calls.some((c) => c.url.includes(VET_ID)), false, 'ABC was asked for the withdrawn plan');
});

test('price guard, layer 2: shown $89 today and $40 a month, a fresh ABC read of $0.10 gives plan_unavailable with no plan in the reply, 0 POSTs', async () => {
  const env = READY();
  // The saved list (6 hours) holds the $40 plan, as the page showed it.
  mockAbc(guardRoutes(TERM_RAW));
  const listed = await (await handleJoin(req('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.ok(listed.plans.some((p) => p.planId === TERM_ID));
  assert.deepEqual([TERM12.dueToday.total, TERM12.dues[0].amount], [8900, 4000]);
  // Then ABC changes the price; the sale's fresh read sees $0.10.
  mockAbc(guardRoutes(priced(TERM_RAW, '0.10')));
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), planId: TERM_ID, shownSummary: planSummary(TERM12) }), env, 'agreement');
  const body = await r.json();
  assert.deepEqual([r.status, body.error], [409, 'plan_unavailable']);
  assert.equal('plan' in body, false);   // the changed price is never put in front of the person
  assert.equal(abcPosts().length, 0);
});

// ---------------------------------------------------------------- June 1 yearly fee (HYPE, CTO and counsel, 2026-12-17)

const JUNE = 'Annual Fee - June 1st';
const JUNE_LINE = '$40 yearly fee, first charged June 1, 2027, then once a year while you’re a member';   // counsel, exact
const preq = (path, body) => new Request(`https://hypeathletics.xrev.co${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});

test('yearly fee: "Annual Fee - June 1st" is accepted with ABC\'s own date and year; a wrong date is fee_date; an unknown name is still fee_name', async () => {
  const { feeShort, nextPayments, thenRows, plusRow } = await import('../src/lib/join-flow.mjs');
  const june = normalizePlan(withFee(abcFee(JUNE, '06/01/2027')));
  assert.deepEqual(feeOff(june), []);
  const f = june.fees[0];
  assert.deepEqual([f.name, f.abcName, f.rule, f.month, f.day, f.year, f.dateLabel, f.due, f.amount],
    ['Annual maintenance fee', JUNE, 'first', 6, 1, 2027, 'June 1, 2027', 'Due June 1, 2027', 4000]);
  assert.equal(feeShort(june), JUNE_LINE);
  // The year is ABC's, never fixed.
  assert.equal(feeShort(normalizePlan(withFee(abcFee(JUNE, '06/01/2028')))), '$40 yearly fee, first charged June 1, 2028, then once a year while you’re a member');
  // January 1 plans keep their line.
  assert.equal(feeShort(normalizePlan(withFee(abcFee('Enhancement Fee - January 1')))), '$40 yearly fee each January 1, while you’re a member');
  // The June fee after the first monthly payment: the card's Plus row carries counsel's line.
  const dec = new Date('2026-12-17T17:00:00Z');
  assert.equal(nextPayments(june, dec).fee, null);
  assert.deepEqual(plusRow(june, dec), ['Plus', JUNE_LINE]);
  // Before it (a first monthly payment after June 1): a dated row with the same words, never "each June 1".
  const late = { ...june, dues: june.dues.map((d) => ({ ...d, firstDue: '07/01/2027' })) };
  assert.deepEqual(nextPayments(late, dec).fee, { amount: 4000, on: 'Jun 1', day: 'June 1', when: 'first charged June 1, 2027, then once a year while you’re a member' });
  assert.deepEqual(thenRows(late, dec)[0], ['Jun 1', JUNE_LINE]);
  assert.equal(thenRows(late, dec).some(([, t]) => /each June 1/.test(t)), false);
  // A wrong date for the June name, or missing: fee_date. A near miss of the name: fee_name.
  for (const due of ['01/01/2027', '06/02/2027', '', '6/1/2027']) assert.deepEqual(feeOff(normalizePlan(withFee(abcFee(JUNE, due)))), [{ name: JUNE, reason: 'fee_date' }], due);
  for (const name of ['Annual Fee - June 1', 'Annual Fee - June 1st ', 'annual fee - june 1st', 'Annual Fee']) {
    assert.deepEqual(feeOff(normalizePlan(withFee(abcFee(name, '06/01/2027')))), [{ name, reason: 'fee_name' }], name);
  }
});

test('yearly fee date range (counsel): a fee date already past, or more than 12 months after the sign-up day, takes the plan off; exactly in range passes', async () => {
  const { feeDateRangeOff, feeDateRangeOffRaw } = await import('../server/abc.js');
  const june = normalizePlan(withFee(abcFee(JUNE, '06/01/2027')));
  const off = (today) => priceOff(june, '9554', undefined, { today }).map((x) => x.reason);
  assert.deepEqual(off('2026-12-17'), []);
  assert.deepEqual(off('2027-06-01'), []);                    // due today: in range
  assert.deepEqual(off('2027-06-02'), ['fee_date_range']);     // past
  assert.deepEqual(off('2026-06-01'), []);                    // exactly 12 months out: in range
  assert.deepEqual(off('2026-05-31'), ['fee_date_range']);     // more than 12 months out
  assert.equal(feeDateRangeOff(june, '2027-06-02'), true);
  // Pay in full's anniversary fee, from ABC's date as sent (12/18/2026 in the 19:39 read): in range today.
  assert.equal(feeDateRangeOff(normalizePlan(withFee(abcFee('PIF ANNUAL FEE', '12/18/2026'))), '2026-12-17'), false);
  assert.equal(feeDateRangeOff(normalizePlan(withFee(abcFee('PIF ANNUAL FEE', '12/16/2026'))), '2026-12-17'), true);
  // January 1 (its year isn't kept in the saved plan shape): checked on ABC's raw plan, used by the sale's fresh read.
  assert.equal(feeDateRangeOffRaw(withFee(abcFee('Enhancement Fee - January 1', '01/01/2027')), '2026-12-17'), false);
  assert.equal(feeDateRangeOffRaw(withFee(abcFee('Enhancement Fee - January 1', '01/01/2026')), '2026-12-17'), true);
  assert.equal(feeDateRangeOffRaw(withFee(abcFee('Enhancement Fee - January 1', '01/01/2028')), '2026-12-17'), true);
  assert.equal(feeDateRangeOffRaw(withFee(abcFee('Enhancement Fee - January 1', '')), '2026-12-17'), true);
});

test('yearly fee date range on the sale: a January 1 fee dated in the past is refused on the fresh read, 0 POSTs', async () => {
  // A date a year back from the real day, so the test never goes stale.
  const y = Number(detroitDate().slice(0, 4)) - 1;
  const stale = { ...withFee(abcFee('Enhancement Fee - January 1', `01/01/${y}`)), planValidation: 5 };
  mockAbc([[/\/clubs\/plans\/d088/, { paymentPlan: stale }], ...routes(OK)]);
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), shownSummary: planSummary(normalizePlan(stale)) }), READY(), 'agreement');
  const body = await r.json();
  assert.deepEqual([r.status, body.error, 'plan' in body], [409, 'plan_unavailable', false]);
  assert.equal(abcPosts().length, 0);
});

test('fee_missing on live: a plan expected to carry the yearly fee and showing none is plan_unavailable at /plans, the pay page and the fresh read, 0 POSTs, even with every preview setting set', async () => {
  const noFee = { ...SAMPLE.detail[MTM_ID], planValidation: 5 };   // the built-in sample: no clubFees
  assert.deepEqual(priceOff(normalizePlan(noFee), '9554').map((x) => x.reason), ['fee_missing']);
  const rts = () => [[/\/clubs\/plans\/d088/, { paymentPlan: noFee }], ...routes(OK)];
  const env = () => ({ ...READY(), JOIN_PREVIEW: 'true', JOIN_SANDBOX: 'true', JOIN_SANDBOX_WRITES: 'true', JOIN_TEST_DATE: '2027-01-03', ABC_PPS_ID: 'pps' });
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  let d;
  try { mockAbc(rts()); d = await (await handleJoin(req('/api/join/plans?club=9554'), env(), 'plans')).json(); } finally { console.log = orig; }
  assert.deepEqual(d.plans.map((p) => p.planId), []);
  assert.deepEqual(d.priceOff, [{ planId: MTM_ID, reasons: ['fee_missing'] }]);
  assert.ok(logs.some((l) => l.startsWith('join-price-off') && l.includes('fee_missing')));
  mockAbc(rts());
  assert.equal((await handleJoin(req('/api/join/paypage', { club: '9554', planId: MTM_ID }), env(), 'paypage')).status, 409);
  mockAbc(rts());
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), shownSummary: planSummary(normalizePlan(noFee)) }), env(), 'agreement');
  assert.deepEqual([r.status, (await r.json()).error], [409, 'plan_unavailable']);
  assert.equal(abcPosts().length, 0);
  // The fresh read itself: the saved list still has the fee, ABC's fresh plan has none.
  const e = env();
  mockAbc(routes(OK));
  await handleJoin(req('/api/join/plans?club=9554'), e, 'plans');
  mockAbc(rts());
  const fresh = await handleJoin(req('/api/join/agreement', SALE()), e, 'agreement');
  assert.deepEqual([fresh.status, (await fresh.json()).error], [409, 'plan_unavailable']);
  assert.equal(abcPosts().length, 0);
});

test('fee_missing on the test site (preview flag and host): the plan stays listed and the pay page opens; fee_missing is reported, not enforced', async () => {
  const noFee = { ...SAMPLE.detail[MTM_ID], planValidation: 5 };
  const rts = () => [[/\/clubs\/plans\/d088/, { paymentPlan: noFee }], ...routes(OK)];
  const env = { ...READY(), JOIN_PREVIEW: 'true', ABC_PPS_ID: 'pps' };
  mockAbc(rts());
  const d = await (await handleJoin(preq('/api/join/plans?club=9554'), env, 'plans')).json();
  assert.deepEqual(d.plans.map((p) => p.planId), [MTM_ID]);
  assert.deepEqual(d.priceOff, [{ planId: MTM_ID, reasons: [], report: ['fee_missing'] }]);
  mockAbc(rts());
  assert.notEqual((await handleJoin(preq('/api/join/paypage', { club: '9554', planId: MTM_ID }), env, 'paypage')).status, 409);
  // The flag alone (live host) is not the preview: enforced.
  mockAbc(rts());
  assert.deepEqual((await (await handleJoin(req('/api/join/plans?club=9554'), { ...env, JOIN_DB: new FakeD1() }, 'plans')).json()).plans, []);
  // The host alone (no flag) is not the preview either.
  mockAbc(rts());
  assert.deepEqual((await (await handleJoin(preq('/api/join/plans?club=9554'), { ...READY() }, 'plans')).json()).plans, []);
});

test('fee_missing on the sale: the fresh read enforces it on every host, the test site included; a 9554 plan with no yearly fee is refused with the write switches on, 0 POSTs', async () => {
  const noFee = { ...SAMPLE.detail[MTM_ID], planValidation: 5 };
  const rts = () => [[/\/clubs\/plans\/d088/, { paymentPlan: noFee }], ...routes(OK)];
  const env = { ...READY(), JOIN_PREVIEW: 'true', ABC_AGREEMENTS_ENABLED: 'true', JOIN_SANDBOX_WRITES: 'true' };
  // Listed on the test site (reported only)...
  mockAbc(rts());
  assert.deepEqual((await (await handleJoin(preq('/api/join/plans?club=9554'), env, 'plans')).json()).plans.map((p) => p.planId), [MTM_ID]);
  // ...but never sold, and the refusal is the fresh-read guard's (its log line says at 'sale' and fee_missing).
  mockAbc(rts());
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  let r;
  try { r = await handleJoin(preq('/api/join/agreement', { ...SALE(), shownSummary: planSummary(normalizePlan(noFee)) }), env, 'agreement'); } finally { console.log = orig; }
  const body = await r.json();
  assert.deepEqual([r.status, body.error, 'plan' in body], [409, 'plan_unavailable', false]);
  assert.equal(abcPosts().length, 0);
  const sale = logs.filter((l) => l.startsWith('join-price-off ')).map((l) => JSON.parse(l.slice('join-price-off '.length))).filter((x) => x.at === 'sale');
  assert.equal(sale.length, 1);
  assert.deepEqual([sale[0].club, sale[0].off[0].planId], ['9554', MTM_ID]);
  assert.ok(sale[0].off[0].reasons.includes('fee_missing'));
});

test('ABC read 2026-12-17 19:39: exactly these six plans are missing the yearly fee (fee_missing); every fee date is in range', async () => {
  const { readFileSync } = await import('node:fs');
  const { feeDateRangeOffRaw } = await import('../server/abc.js');
  const read = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8'));
  const missing = []; let checked = 0;
  for (const [key, v] of Object.entries(read.results)) {
    const [club, id] = key.split('/'); const raw = v.body.paymentPlan;
    const p = normalizePlan(raw);
    // Veteran (47ef7942) is withdrawn (Jamal, 2026-12-20): off EXPECTED with ALLOWED_PLANS; it was the 16th checked.
    assert.equal(Boolean(EXPECTED[club][id]), Boolean(allowedEntry(club, id)), key);
    if (EXPECTED[club][id] && EXPECTED[club][id].yearly) {
      checked++;
      if (priceOffLog(p, club, { today: '2026-12-17' }).reasons.includes('fee_missing')) missing.push(`${club} ${id}`);
    }
    assert.equal(feeDateRangeOffRaw(raw, '2026-12-17'), false, `${key} fee date out of range`);
    // No fee name or date in the read takes a plan off (the June 1 name is known); only Wayne PIF's locker line does.
    assert.deepEqual(feeOff(p).filter((x) => x.reason !== 'locker_line'), [], key);
  }
  assert.equal(checked, 15);   // the monthly and 12-month plans on both gyms' lists (16 before Veteran was withdrawn)
  // When HYPE finishes its ABC edits, a new read flips these off this list.
  assert.deepEqual(missing.sort(), [
    '9554 29174b883efe4ceb8a7e1c5a10f37c18',   // Couple - 12 Months Term
    '9554 29181d62d3da4e20bd8c3ca1b9f12dc6',   // Senior MTM
    '9554 52148a47fd584eebb15e7406b05cacd5',   // individual - 12 Month Term
    '9554 5be264942bb1471c8dbb35f548b82790',   // Family - 12 Months Term
    '9554 67b9788f0dc844bc92d2ec3aba3feea4',   // Senior Couple MTM
    '9554 d8351cb661544f1d828c695b55cc5ab9',   // Couple MTM
  ]);
});

// ---------------------------------------------------------------- Checkout wording HYPE asked for (2026-12-17 meeting)
// Counsel's exact strings, every amount from ABC's lines. Built on the 19:39 ABC read, as ABC sends it.
const READ_1939 = () => JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8'));
// Only plans still on the gym's list, as the server hands them to the page (a withdrawn plan, e.g. Veteran, is not).
const plans1939 = (club) => Object.entries(READ_1939().results).filter(([k]) => k.startsWith(club + '/') && allowedEntry(club, k.split('/')[1])).map(([, v]) => normalizePlan(v.body.paymentPlan));

test('wording: due today in ABC parts, "Due today: $49 enrollment fee + $40 first month = $89", only from known lines that add up', async () => {
  const { dueTodayLine, todayParts, whoOf } = await import('../src/lib/join-flow.mjs');
  const dh = plans1939('9554');
  const term = dh.find((p) => whoOf(p) === 'me' && payOf(p) === 'term');
  const mtm = dh.find((p) => whoOf(p) === 'me' && payOf(p) === 'mtm');
  assert.equal(dueTodayLine(term), 'Due today: $49 enrollment fee + $40 first month = $89');
  assert.equal(dueTodayLine(mtm), 'Due today: $99 enrollment fee + $40 first month = $139');
  // Every 12-month and MTM plan in the read: either counsel's shape with ABC's own total, or nothing.
  for (const p of [...dh, ...plans1939('9553')].filter((x) => ['term', 'mtm'].includes(payOf(x)))) {
    const s = dueTodayLine(p);
    if (s) assert.match(s, /^Due today: \$\d+ enrollment fee \+ \$\d+ first month = \$\d+$/, p.name);
    if (s) assert.ok(s.endsWith(`= $${p.dueToday.total / 100}`), p.name);
  }
  // Not a guess: a line it doesn't know, parts that don't add up, an unreadable amount, or a single part give nothing.
  const lines = term.dueToday.lines;
  const variant = (ls, total = term.dueToday.total) => ({ ...term, dueToday: { ...term.dueToday, lines: ls, total } });
  assert.equal(dueTodayLine(variant([...lines, { name: 'Lockers', total: 500 }], 9400)), '');
  assert.equal(dueTodayLine(variant(lines, 9000)), '');
  assert.equal(dueTodayLine(variant(lines.map((l, i) => (i ? { ...l, total: null } : l)))), '');
  assert.equal(dueTodayLine(variant(lines.filter((l) => /first month/i.test(l.name)), 4000)), '');
  assert.equal(dueTodayLine(variant(lines.map((l) => (/first month/i.test(l.name) ? { ...l, name: 'First month' } : l)))), '');   // ABC's exact name only
  assert.equal(todayParts(null), null);
  // The built-in sample uses generic line names: no breakdown there (the plain Today row stays).
  assert.equal(dueTodayLine(TERM12), '');
});

test('wording: month to month, "$99 enrollment fee instead of $49 ($50 more to start)", from both plans\' ABC lines, or nothing', async () => {
  const { mtmStartLine, payCompare, whoOf } = await import('../src/lib/join-flow.mjs');
  const dh = plans1939('9554');
  const of = (who, pay) => dh.find((p) => whoOf(p) === who && payOf(p) === pay);
  const mtm = of('me', 'mtm'); const term = of('me', 'term');
  assert.equal(mtmStartLine(mtm, term), 'Month to month: $99 enrollment fee instead of $49 ($50 more to start). No cancellation fee. Billed every month until you cancel.');
  // The same difference the switch shows as "$50 more to start".
  assert.equal(payCompare(dh, 'me').mtmToday, 5000);
  // Every group with both plans in the read: counsel's shape, and the difference is exactly today's difference.
  for (const club of ['9554', '9553']) {
    const ps = plans1939(club);
    for (const who of ['me', 'couple', 'family', 'senior', 'senior2']) {
      const m = ps.find((p) => whoOf(p) === who && payOf(p) === 'mtm'); const t = ps.find((p) => whoOf(p) === who && payOf(p) === 'term');
      const s = mtmStartLine(m, t);
      if (!s) continue;
      const [, a, b, d] = s.match(/^Month to month: \$(\d+) enrollment fee instead of \$(\d+) \(\$(\d+) more to start\)\. No cancellation fee\. Billed every month until you cancel\.$/);
      assert.equal(Number(a) - Number(b), Number(d), `${club} ${who}`);
      assert.equal((m.dueToday.total - t.dueToday.total) / 100, Number(d), `${club} ${who}`);
    }
  }
  // Nothing when: no 12-month plan, an unreadable enrollment line, MTM's fee not higher, or today's totals differ by
  // something other than the enrollment fees (the first month differs too).
  assert.equal(mtmStartLine(mtm, undefined), '');
  const unknownLine = { ...mtm, dueToday: { ...mtm.dueToday, lines: [...mtm.dueToday.lines, { name: 'Something new', total: 100 }], total: mtm.dueToday.total + 100 } };
  assert.equal(mtmStartLine(unknownLine, term), '');
  assert.equal(mtmStartLine(term, mtm), '');
  const firstMonthUp = { ...mtm, dueToday: { ...mtm.dueToday, lines: mtm.dueToday.lines.map((l) => (/first month/i.test(l.name) ? { ...l, total: l.total + 300 } : l)), total: mtm.dueToday.total + 300 } };
  assert.equal(mtmStartLine(firstMonthUp, term), '');
  // The cancel line stays as it is, next to it (one way to cancel).
  const { CANCEL_LINE } = await import('../src/lib/join-flow.mjs');
  assert.equal(CANCEL_LINE, 'To cancel, give 30 days’ written notice to the club, or fill out the cancellation form at the front desk.');
});

test('wording: Family, counsel\'s line only when ABC allows 6 people in all (5 more); never on other plans', async () => {
  const { familyRuleLine, FAMILY_RULE_LINE, whoOf } = await import('../src/lib/join-flow.mjs');
  assert.equal(FAMILY_RULE_LINE, 'For 2 adults and up to 4 kids under 18 who live at the same address. Another adult at the same address is $10 a month more. Add them at the front desk.');
  const dh = plans1939('9554'); const wy = plans1939('9553');
  const fam = (ps, pay) => ps.find((p) => whoOf(p) === 'family' && payOf(p) === pay);
  assert.equal(familyRuleLine(fam(dh, 'term')), FAMILY_RULE_LINE);   // ABC: 5 more
  assert.equal(familyRuleLine(fam(dh, 'mtm')), FAMILY_RULE_LINE);    // ABC: 5 more
  // The Wayne 12-month Family plan allows 6 more in ABC (7 people): the rule and the plan disagree, nothing is said.
  assert.equal(fam(wy, 'term').additionalMembers, 6);
  assert.equal(familyRuleLine(fam(wy, 'term')), '');
  for (const p of [...dh, ...wy].filter((x) => whoOf(x) !== 'family')) assert.equal(familyRuleLine({ ...p, additionalMembers: 5 }), '', p.name);
  assert.equal(familyRuleLine(null), '');
});

test('wording: Family step 2 people note, counsel\'s line only when ABC allows exactly 5 more; otherwise the old line', async () => {
  const { peopleNote, whoOf } = await import('../src/lib/join-flow.mjs');
  const NEW = 'Add the people who live with you: 1 more adult and up to 4 kids under 18. Adults’ names must match their photo ID.';
  const dh = plans1939('9554'); const wy = plans1939('9553');
  const famDh = dh.find((p) => whoOf(p) === 'family' && payOf(p) === 'term');
  const famWy = wy.find((p) => whoOf(p) === 'family' && payOf(p) === 'term');
  assert.equal(famDh.additionalMembers, 5);
  assert.equal(peopleNote(famDh), NEW);
  assert.equal(famWy.additionalMembers, 6);
  assert.equal(peopleNote(famWy), 'Up to 6 more people on this plan. Adults’ names must match their photo ID.');
  // A non-family plan with 5 more keeps the old line.
  const couple = dh.find((p) => whoOf(p) === 'couple' && payOf(p) === 'term');
  assert.equal(peopleNote({ ...couple, additionalMembers: 5 }), 'Up to 5 more people on this plan. Adults’ names must match their photo ID.');
  assert.equal(peopleNote({ ...couple, additionalMembers: 1 }), 'Up to 1 more person on this plan. Adults’ names must match their photo ID.');
});

// ---------------------------------------------------------------- The online agreement read is gone (2026-12-19)
test('terms: GET /api/join/terms and the page\'s agreement read are removed; /terms answers no terms and reads nothing', async () => {
  globalThis.fetch = async () => { throw new Error('no ABC read for /terms'); };
  const r = await handleJoin(req(`/api/join/terms?club=9554&plan=${MTM_ID}`), READY(), 'terms');
  assert.ok([400, 404].includes(r.status), String(r.status));   // a GET has no body: 400 input; never a 200
  assert.equal('html' in (await r.json()), false);
  assert.equal(r.headers.get('x-abc-calls'), '0');
  const flow = await import('../src/lib/join-flow.mjs');
  for (const gone of ['readTerms', 'agreeReady', 'AGREE_WHY_LINE', 'TERMS_GUARD_LINE', 'errorAfterTerms', 'TERMS_FAILED_LINE']) assert.equal(gone in flow, false, gone);
  const abc = await import('../server/abc.js');
  for (const gone of ['decodeTerms', 'COVERED_PLANS', 'covered', 'setCoveredForTests']) assert.equal(gone in abc, false, gone);
});

// ---------------------------------------------------------------- OPEN_PLANS (technical reviewer, 2026-12-19, ruling B)
// These run with the REAL list; the seam is put back for the other tests after each. TERM_ID (DH individual - 12 Month
// Term) is one of the six plans with no yearly fee in ABC, so it is not on the list; MTM_ID (Individual MTM) is.
const REAL_OPEN = () => setOpenForTests(null);

test('not_open seam: setOpenForTests(null), or anything that is not a function, puts the real list back', () => {
  setOpenForTests(() => true);
  assert.deepEqual(priceOff(TERM12, '9554'), []);
  setOpenForTests(null);
  assert.deepEqual(priceOff(TERM12, '9554').map((x) => x.reason), ['not_open']);
  for (const notFn of [undefined, true, 'all', {}, 1]) {
    setOpenForTests(() => true);
    setOpenForTests(notFn);
    assert.deepEqual(priceOff(TERM12, '9554').map((x) => x.reason), ['not_open'], String(notFn));
  }
  // A seam that answers anything but exactly true does not open.
  setOpenForTests(() => 'yes');
  assert.deepEqual(priceOff(TERM12, '9554').map((x) => x.reason), ['not_open']);
});

test('not_open: off outside the preview, reported on it; the sandbox is exempt; ABC\'s own text is logged as information only', () => {
  REAL_OPEN();
  assert.deepEqual(priceOff(TERM12, '9554'), [{ reason: 'not_open' }]);
  assert.deepEqual(priceOff(TERM12, '9554', undefined, { preview: true }), []);
  const log = priceOffLog(TERM12, '9554', { preview: true });
  assert.deepEqual([log.reasons, log.report], [[], ['not_open']]);
  assert.equal(log.abc.terms, false);   // the sample carries no ABC agreement text
  assert.deepEqual(priceOff(normalizePlan(NADIA), '9003'), []);   // sandbox club: no guard
  assert.equal(sellablePlan([TERM12], TERM12.planId, '9554', '2026-12-17'), null);
  assert.equal(sellablePlan([TERM12], TERM12.planId, '9554', '2026-12-17', undefined, { preview: true }).planId, TERM12.planId);
});

test('not_open: the 19:39 read of 23 plans: exactly the OPEN_PLANS ids pass this check; every other plan is not_open', () => {
  REAL_OPEN();
  const read = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8')).results;
  const all = Object.entries(read).map(([k, v]) => [k, normalizePlan(v.body.paymentPlan)]);
  assert.equal(all.length, 23);
  for (const [k, p] of all) {
    const club = k.split('/')[0];
    const log = priceOffLog(p, club, { today: '2026-12-17' });
    assert.equal(log.reasons.includes('not_open'), !isOpenPlan(club, p.planId), k);
  }
});

test('not_open, live: /plans, /paypage and the sale all refuse a plan not on the list with every preview setting on but a live host; 0 POSTs', async () => {
  REAL_OPEN();
  const env = () => ({ ...READY(), JOIN_PREVIEW: 'true', ABC_AGREEMENTS_ENABLED: 'true', JOIN_SANDBOX_WRITES: 'true', ABC_PPS_ID: 'pps' });
  mockAbc(guardRoutes(TERM_RAW));
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), env(), 'plans')).json();
  assert.equal(d.plans.some((p) => p.planId === TERM_ID), false);
  assert.ok(d.priceOff.find((x) => x.planId === TERM_ID).reasons.includes('not_open'));
  mockAbc(guardRoutes(TERM_RAW));
  assert.equal((await handleJoin(req('/api/join/paypage', { club: '9554', planId: TERM_ID }), env(), 'paypage')).status, 409);
  mockAbc(guardRoutes(TERM_RAW));
  const r = await handleJoin(req('/api/join/agreement', { ...SALE(), planId: TERM_ID, shownSummary: planSummary(TERM12) }), env(), 'agreement');
  const body = await r.json();
  assert.deepEqual([r.status, body.error, 'plan' in body], [409, 'plan_unavailable', false]);
  assert.equal(abcPosts().length, 0);
});

test('not_open, preview: listed and reported; the sale is still refused by the fresh read with the write switches on, logged as the sale, 0 POSTs', async () => {
  REAL_OPEN();
  const env = () => ({ ...READY(), JOIN_PREVIEW: 'true', ABC_AGREEMENTS_ENABLED: 'true', JOIN_SANDBOX_WRITES: 'true' });
  mockAbc(guardRoutes(TERM_RAW));
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  let d, r;
  try {
    d = await (await handleJoin(preq('/api/join/plans?club=9554'), env(), 'plans')).json();
    mockAbc(guardRoutes(TERM_RAW));
    r = await handleJoin(preq('/api/join/agreement', { ...SALE(), planId: TERM_ID, shownSummary: planSummary(TERM12) }), env(), 'agreement');
  } finally { console.log = orig; }
  assert.ok(d.plans.some((p) => p.planId === TERM_ID));
  assert.deepEqual(d.priceOff.find((x) => x.planId === TERM_ID), { planId: TERM_ID, reasons: [], report: ['not_open'] });
  const body = await r.json();
  assert.deepEqual([r.status, body.error, 'plan' in body], [409, 'plan_unavailable', false]);
  assert.equal(abcPosts().length, 0);
  const sale = logs.filter((l) => l.startsWith('join-price-off ')).map((l) => JSON.parse(l.slice('join-price-off '.length))).filter((x) => x.at === 'sale');
  assert.equal(sale.length, 1);
  assert.deepEqual([sale[0].off[0].planId, sale[0].off[0].reasons], [TERM_ID, ['not_open']]);
});

test('not_open: a plan on the real list sells on live (the other checks still apply); the same plan taken off the list does not', async () => {
  REAL_OPEN();
  assert.equal(isOpenPlan('9554', MTM_ID), true);
  mockAbc(routes(OK));
  const on = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.ok(on.plans.some((p) => p.planId === MTM_ID));
  mockAbc(routes(OK));
  assert.equal((await (await handleJoin(req('/api/join/agreement', SALE()), READY(), 'agreement')).json()).state, 'created');
  setOpenForTests((club, planId) => planId !== MTM_ID);
  mockAbc(routes(OK));
  const off = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.equal(off.plans.some((p) => p.planId === MTM_ID), false);
  assert.ok(off.priceOff.find((x) => x.planId === MTM_ID).reasons.includes('not_open'));
  REAL_OPEN();
});

// ---------------------------------------------------------------- Family rule enforced (CTO, 2026-12-17)
// Exactly-5 Family plan: at most 1 extra person aged 18 or over on the sign-up day. Test people are made up.
// Counsel and CTO, 2026-12-17: the sentence where it is a stop (the information sentence in FAMILY_RULE_LINE is unchanged).
const FAMILY_ADULT = 'Online, this plan covers 1 more adult. Remove the extra adult to continue, then add them at the front desk for $10 a month more.';
const famPlan = (extra = 5) => ({ ...withYearly(SAMPLE.detail[MTM_ID]), planName: 'Family MTM', additionalMembersAllowed: String(extra) });
const someone = (first, birthday) => ({ firstName: first, lastName: 'Person', birthday });

test('family rule: 1 adult and 4 kids pass; 2 extra adults are refused; a kid who turns 18 by the sign-up day counts as an adult; other plans and counts unchanged', async () => {
  const { familyAdultsOff, familyAdultTip, FAMILY_ADULT_STOP_LINE, FAMILY_RULE_LINE, ageOn: flowAgeOn } = await import('../src/lib/join-flow.mjs');
  assert.equal(FAMILY_ADULT_STOP_LINE, FAMILY_ADULT);
  assert.ok(FAMILY_RULE_LINE.endsWith('Another adult at the same address is $10 a month more. Add them at the front desk.'));   // information, unchanged
  // The row that tips it over, in page order (blank rows count as rows, not adults): the second adult's row.
  assert.equal(familyAdultTip(normalizePlan(famPlan()), ['2012-03-01', '1991-05-05', '', '1993-07-07', '1990-01-01'], '2026-12-17'), 3);
  assert.equal(familyAdultTip(normalizePlan(famPlan()), ['1991-05-05', '2012-03-01'], '2026-12-17'), -1);
  assert.equal(familyAdultTip(normalizePlan(famPlan(6)), ['1991-05-05', '1993-07-07'], '2026-12-17'), -1);
  assert.equal(ageOn, flowAgeOn);   // one age rule for the page and the server
  const day = '2026-12-17';
  const fam = normalizePlan(famPlan());
  const kids = ['2012-03-01', '2014-06-15', '2016-09-30', '2019-01-02'];
  assert.equal(familyAdultsOff(fam, ['1991-05-05', ...kids], day), false);
  assert.equal(familyAdultsOff(fam, ['1991-05-05', '1993-07-07'], day), true);
  // Turns 18 on the sign-up day: an adult. The day after: still a kid.
  assert.equal(familyAdultsOff(fam, ['1991-05-05', '2008-12-17'], day), true);
  assert.equal(familyAdultsOff(fam, ['1991-05-05', '2008-12-18'], day), false);
  // Other plans and counts: never off here.
  assert.equal(familyAdultsOff(normalizePlan(famPlan(6)), ['1991-05-05', '1993-07-07'], day), false);
  assert.equal(familyAdultsOff(normalizePlan({ ...famPlan(), planName: 'Couple MTM' }), ['1991-05-05', '1993-07-07'], day), false);
  // validateSecondaries, with the sign-up day.
  const people = [someone('Ann', '1991-05-05'), ...kids.map((b, i) => someone(`Kid${'abcd'[i]}`, b))];
  assert.equal(validateSecondaries(people, fam, 0, day).ok, true);
  assert.deepEqual(validateSecondaries([someone('Ann', '1991-05-05'), someone('Bea', '1993-07-07')], fam, 0, day).errors, { secondary: 'extra_adult' });
  assert.equal(validateSecondaries([someone('Ann', '1991-05-05'), someone('Bea', '1993-07-07')], normalizePlan(famPlan(6)), 0, day).ok, true);
});

test('family rule, sale: 2 extra adults on the exactly-5 Family plan get 400 extra_adult with counsel\'s sentence and 0 POSTs; 1 adult and 4 kids go through', async () => {
  const raw = famPlan();
  const rts = () => [[/\/clubs\/plans\/d088/, { paymentPlan: { ...raw, planValidation: 5 } }], ...routes(OK)];
  const sale = (secondaries) => ({ ...SALE(), shownSummary: planSummary(normalizePlan(raw)), secondaries });
  const y = new Date().getFullYear();
  mockAbc(rts());
  const r = await handleJoin(req('/api/join/agreement', sale([someone('Ann', `${y - 35}-01-01`), someone('Bea', `${y - 30}-01-01`)])), READY(), 'agreement');
  assert.deepEqual([r.status, await r.json()], [400, { error: 'extra_adult', message: FAMILY_ADULT }]);
  assert.equal(abcPosts().length, 0);
  mockAbc(rts());
  const kids = [`${y - 6}-01-01`, `${y - 9}-01-01`, `${y - 12}-01-01`, `${y - 15}-01-01`].map((b, i) => someone(`Kid${'abcd'[i]}`, b));
  const ok = await handleJoin(req('/api/join/agreement', sale([someone('Ann', `${y - 35}-01-01`), ...kids])), READY(), 'agreement');
  assert.notEqual((await ok.json()).error, 'extra_adult');
  assert.equal(abcPosts().length, 1);
});

// ---------------------------------------------------------------- New Year plans read (commit A, 2026-12-19)
test('New Year reads: the three plans are read with ignorePlanAvailabilityWindow (ABC starts them 2027-01-01), only while the offer is on and not over; card mode never lists one', async () => {
  const ny = JSON.parse(readFileSync(new URL('./fixtures/abc-new-year-2027-plans-2026-12-19.json', import.meta.url), 'utf8')).details;
  const ids = Object.values(NEW_YEAR_2027.planIds['9554']);
  assert.equal(ids.length, 3);
  const nyRoutes = () => [...ids.map((id) => [new RegExp(`/clubs/plans/${id}`), ny[`9554/${id}`].body]), ...routes(OK)];
  // Test Worker, test host, card mode: read, never listed, and the reply says the offer is off.
  mockAbc(nyRoutes());
  const env = { ...READY(), JOIN_PREVIEW: 'true', JOIN_TEST_DATE: '2027-01-05' };
  const d = await (await handleJoin(preq('/api/join/plans?club=9554'), env, 'plans')).json();
  const reads = calls.filter((c) => c.method === 'GET' && /\/clubs\/plans\/[0-9a-f]{32}/.test(c.url));
  for (const id of ids) assert.deepEqual(reads.filter((c) => c.url.includes(id)).map((c) => c.url.endsWith(`/clubs/plans/${id}?ignorePlanAvailabilityWindow=true`)), [true], id);
  assert.equal(reads.filter((c) => !ids.some((id) => c.url.includes(id))).some((c) => c.url.includes('ignorePlanAvailabilityWindow')), false);
  assert.deepEqual(d.offer, { state: 'off' });
  for (const id of ids) assert.equal(d.plans.some((p) => p.planId === id), false, id);
  // Real site: every read is billed, so none unless the offer is switched on and not over.
  calls = [];
  mockAbc(nyRoutes());
  const live = await (await handleJoin(req('/api/join/plans?club=9554'), { ...READY(), JOIN_TEST_DATE: '2027-01-05' }, 'plans')).json();
  const offerDay = NEW_YEAR_2027.enabled && !promoOver(NEW_YEAR_2027, detroitDate());
  assert.equal(calls.some((c) => ids.some((id) => c.url.includes(id))), offerDay);
  assert.equal(calls.some((c) => c.url.includes('ignorePlanAvailabilityWindow')), offerDay);
  assert.deepEqual(live.offer, { state: 'off' });
  for (const id of ids) assert.equal(live.plans.some((p) => p.planId === id), false, 'card mode never lists one');
});


// ---- Plans as ABC has them, front desk pass mode only (Jamal, 2026-12-27: "Whatever's in ABC is in ABC").
test('front desk pass mode: a plan with no yearly fee in ABC is listed and accepted (fee_missing only reported); card mode on the same data keeps it off', async () => {
  const noFee = { ...SAMPLE.detail[MTM_ID], planValidation: 5 };   // the built-in sample: no clubFees
  const rts = () => [[/\/clubs\/plans\/d088/, { paymentPlan: noFee }], ...routes(OK)];
  // Pass mode, the live host: listed, reported.
  mockAbc(rts());
  const d = await (await handleJoin(req('/api/join/plans?club=9554'), DESK(), 'plans')).json();
  assert.equal(d.settings.deskPass, true);
  assert.deepEqual(d.plans.map((p) => p.planId), [MTM_ID]);
  assert.deepEqual(d.priceOff, [{ planId: MTM_ID, reasons: [], report: ['fee_missing'] }]);
  // ...and the pass for it is given.
  const o = await deskRun(DESK(), deskBody({ shownSummary: planSummary(normalizePlan(noFee)) }), [[/\/clubs\/plans\/d088/, { paymentPlan: noFee }], ...deskRoutes()]);
  assert.deepEqual([o.status, o.d.state], [200, 'pass']);
  // Card mode, the same ABC data: off, as before.
  mockAbc(rts());
  const card = await (await handleJoin(req('/api/join/plans?club=9554'), READY(), 'plans')).json();
  assert.deepEqual([card.settings.deskPass, card.plans.map((p) => p.planId)], [false, []]);
  assert.deepEqual(card.priceOff, [{ planId: MTM_ID, reasons: ['fee_missing'] }]);
});

test('front desk pass mode: which plans each gym shows, on the ABC read of 2026-12-17 19:39 with the real open list; card mode unchanged', async () => {
  const { DESK_OPEN_PLANS } = await import('../server/abc.js');
  REAL_OPEN();
  try {
    const read = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8'));
    const byClub = {};
    for (const [key, v] of Object.entries(read.results)) { const [club] = key.split('/'); (byClub[club] ||= []).push(normalizePlan(v.body.paymentPlan)); }
    const shown = (club, deskPass) => byClub[club].filter((p) => sellablePlan(byClub[club], p.planId, club, '2026-12-17', undefined, { deskPass, feeToday: '2026-12-17' })).map((p) => p.planId).sort();
    // Card mode: as live today (OPEN_PLANS, the yearly fee required).
    assert.deepEqual(shown('9554', false), [
      '4b6afc41172043bba62f3908097a35ca',   // Senior - 12 Months Term
      '92aa717568f0424cb62070335daf0a14',   // Family MTM
      'd088fd4dbd01421ab41bedb627535d01',   // Individual MTM
      'f3cbe1005c3c405eb6b2f0794b501e29',   // Senior Couple - 12 Months Term
    ]);
    // Pass mode: those plus the six with no yearly fee in ABC. Never One Month, Pay in full or Veteran.
    assert.deepEqual(shown('9554', true), [
      '29174b883efe4ceb8a7e1c5a10f37c18',   // Couple - 12 Months Term
      '29181d62d3da4e20bd8c3ca1b9f12dc6',   // Senior MTM
      '4b6afc41172043bba62f3908097a35ca',   // Senior - 12 Months Term
      '52148a47fd584eebb15e7406b05cacd5',   // individual - 12 Month Term
      '5be264942bb1471c8dbb35f548b82790',   // Family - 12 Months Term
      '67b9788f0dc844bc92d2ec3aba3feea4',   // Senior Couple MTM
      '92aa717568f0424cb62070335daf0a14',   // Family MTM
      'd088fd4dbd01421ab41bedb627535d01',   // Individual MTM
      'd8351cb661544f1d828c695b55cc5ab9',   // Couple MTM
      'f3cbe1005c3c405eb6b2f0794b501e29',   // Senior Couple - 12 Months Term
    ]);
    // Wayne: the same in both modes (none of its open plans lacks the fee); Wayne Only Family stays out until its rule is settled.
    const wayne = [
      '93e8f8d6052c42bc9c45f8cd637407df',   // Wayne Only Individual - 12 Month Term
      'af7ef0b9a58e4b748e3ca99a5c948207',   // Wayne Only Couple - 12 Months Term
      'c39dee8a27a3438abee810b7b06bf67a',   // Wayne Only Senior - 12 Months Term
      'dbfe1592a94946ac9d1409cc9528ee27',   // Wayne Only Individual - MTM
    ];
    assert.deepEqual(shown('9553', false), wayne);
    assert.deepEqual(shown('9553', true), wayne);
    // The pass-mode list is exactly the six left out only for the missing fee, all on ALLOWED_PLANS, none on OPEN_PLANS.
    assert.deepEqual(Object.keys(DESK_OPEN_PLANS), ['9554']);
    for (const id of Object.keys(DESK_OPEN_PLANS['9554'])) {
      assert.ok(allowedEntry('9554', id), id); assert.equal(isOpenPlan('9554', id), false, id);
      assert.ok(EXPECTED['9554'][id].yearly, id);
    }
    // Who reads the pass-mode list, by name: /plans, /prospect, and limitedOffer (the New Year offer, 2026-12-27), which
    // only /offer and /plans call. The card step and the agreement read neither, nor anything else of the offer's.
    const src = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
    const part = (from, to) => { const i = src.indexOf(from); const j = src.indexOf(to, i); assert.ok(i > 0 && j > i, `${from} ... ${to}`); return src.slice(i, j); };
    const count = (s, w) => s.split(w).length - 1;
    const DESK_CALL = 'deskSwitches(env, request)'; const OFFER_CALL = 'await limitedOffer(';
    const offerFn = part('async function limitedOffer(', '\n}\n');
    const offerStep = part("if (action === 'offer') {", "if (action === 'prices') {");
    const plansStep = part("if (action === 'plans') {", "if (action === 'paypage') {");
    const cardSteps = part("if (action === 'paypage') {", "if (action === 'prospect') {");
    const prospectStep = part("if (action === 'prospect') {", "return json(404, { error: 'not_found' });");
    assert.deepEqual([offerFn, plansStep, prospectStep].map((s) => count(s, DESK_CALL)), [1, 1, 1]);
    assert.equal(count(src, DESK_CALL), 3, 'and nowhere else');
    assert.deepEqual([offerStep, plansStep].map((s) => count(s, OFFER_CALL)), [1, 1]);
    assert.equal(count(src, OFFER_CALL), 2, 'and nowhere else');
    assert.ok(cardSteps.includes("if (action === 'agreement') {"), 'both card steps are in this part');
    assert.equal(/deskSwitches|limitedOffer|promoSellable|startOfferPass|deskPass:/.test(cardSteps), false);
  } finally { setOpenForTests(ALL_OPEN); }
});
