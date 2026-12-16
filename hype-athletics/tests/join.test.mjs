// Tests for the online sign-up server code. Mocks only: fetch is replaced, so nothing reaches ABC.
// Run: npm test   (Node 18+)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  cents, normalizePlan, planFields, validateMember, normalizeTransactionId, safePayPageUrl,
  buildAgreementBody, agreementOutcome, buildProspectBody, decodeTerms, SAMPLE, hasRecurring,
  promoState, detroitDate, NEW_YEAR_2027, validateSecondaries,
} from '../server/abc.js';
import { handleJoin } from '../server/join.js';

const MTM = normalizePlan(SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01);
const TERM12 = normalizePlan(SAMPLE.detail['52148a47fd584eebb15e7406b05cacd5']);
const PIF = normalizePlan(SAMPLE.detail.ea7670c254c646068e9b641c197f3cc0);
const TX = '3ea2dc8e-9537-4c1b-a1b2-0123456789ab';
const TX32 = '3ea2dc8e95374c1ba1b20123456789ab';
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
  assert.equal(MTM.addons.find((a) => a.name === 'Locker').held, false);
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

test('decodeTerms reads base64 UTF-8 HTML', () => {
  const b64 = Buffer.from('<p>Terms – ok</p>', 'utf8').toString('base64');
  assert.equal(decodeTerms(b64), '<p>Terms – ok</p>');
  assert.equal(decodeTerms('!!!'), '');
});

// ---------------------------------------------------------------- agreement body

test('card sign-up with money due today and recurring dues', () => {
  const b = buildAgreementBody({ plan: MTM, hash: -102505, member: MEMBER, addons: ['Locker', 'Cc fee', 'Nope'], payment: { transactionId: TX, paymentType: 'Credit Card' } });
  assert.equal(b.planValidationHash, '-102505');
  assert.equal(b.sendAgreementEmail, 'false');
  assert.equal(b.activePresale, 'false');
  assert.deepEqual(b.schedules, ['Locker']);                       // held and unknown add-ons never go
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
  assert.equal(agreementOutcome({ ok: false, http: 400, body: { status: { messageCode: 'API-MEM-VAL-0001' } } }).state, 'error');
});

test('prospect body is a fixed field list with sendEmail false', () => {
  const p = buildProspectBody({ member: MEMBER, today: new Date('2027-01-02T12:00:00Z') });
  assert.deepEqual(p, { prospects: [{ prospect: { personal: { firstName: 'Test', lastName: 'Person', sendEmail: 'false', email: 't@example.com', mobilePhone: '3135550100' }, agreement: { beginDate: '2027-01-02' } } }] });
});

// ---------------------------------------------------------------- New Year offer and extra people

test('New Year dates use Detroit time and include Jan 1 to Jan 10', () => {
  assert.equal(detroitDate(new Date('2027-01-11T04:30:00Z')), '2027-01-10');   // 11:30 PM Jan 10 in Detroit
  assert.equal(detroitDate(new Date('2027-01-11T05:30:00Z')), '2027-01-11');
  assert.equal(promoState([], '9554', '2026-12-31').active, false);
  assert.equal(promoState([], '9554', '2027-01-01').active, true);
  assert.equal(promoState([], '9554', '2027-01-10').active, true);
  assert.equal(promoState([], '9554', '2027-01-11').active, false);
});

test('offer cards never fall back to a regular plan, and need exact flyer amounts', () => {
  const s = promoState([MTM, TERM12, PIF], '9554', '2027-01-05');
  assert.deepEqual(s.offers.map((o) => o.planId), [null, null, null]);
  const ny = normalizePlan({ ...SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01, planId: 'f'.repeat(32), downPaymentTotalAmount: '27.00',
    schedules: [{ profitCenter: 'Dues', scheduleAmount: '27.00', recurring: true, addon: false }] });
  const promo = { ...NEW_YEAR_2027, planIds: { individual: ny.planId, couple: MTM.planId } };
  const s2 = promoState([ny, MTM], '9554', '2027-01-05', promo);
  assert.equal(s2.offers[0].planId, ny.planId);      // amounts equal the flyer
  assert.equal(s2.offers[1].planId, null);           // mapped to the $40 plan: refused
});

test('offer cards switch over by name when ABC shows only some of the New Year plans', () => {
  const mk = (id, name, monthly) => normalizePlan({ ...SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01, planId: id.repeat(32), planName: name,
    downPaymentTotalAmount: '27.00', additionalMembersAllowed: name.includes('Family') ? '4' : name.includes('Couple') ? '1' : '0',
    schedules: [{ profitCenter: 'Dues', scheduleAmount: monthly, recurring: true, addon: false }] });
  const couple = mk('c', 'New Year Couple 2027', '60.00');
  const wrongFamily = mk('e', 'New Year Family 2027', '109.00');   // amounts differ from the flyer
  const s = promoState([MTM, couple, wrongFamily], '9554', '2027-01-02');
  assert.deepEqual(s.offers.map((o) => o.planId), [null, couple.planId, null]);
});

test('extra people go in secondaryMembers, never more than the plan allows', () => {
  const fam = normalizePlan({ ...SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01, additionalMembersAllowed: '2' });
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
beforeEach(() => { calls = []; realFetch = globalThis.fetch; });
afterEach(() => { globalThis.fetch = realFetch; });
const req = (path, body) => new Request(`https://hype.test${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
const LIVE = { JOIN_ENABLED: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key' };
function mockAbc(routes) {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push({ url: u, method: init.method || 'GET', body: init.body, headers: init.headers });
    for (const [re, reply] of routes) if (re.test(u)) {
      const r = typeof reply === 'function' ? reply(u, init) : reply;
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

test('plans: sample data without keys, Wayne blocked, no hash in the answer', async () => {
  globalThis.fetch = () => { throw new Error('no network in sample mode'); };
  const r = await handleJoin(req('/api/join/plans?club=dearborn-heights'), { JOIN_ENABLED: 'true' }, 'plans');
  const d = await r.json();
  assert.equal(d.sample, true);
  assert.equal(d.plans.length, 3);
  assert.equal(JSON.stringify(d).includes('planValidation'), false);
  const w = await (await handleJoin(req('/api/join/plans?club=9553'), { JOIN_ENABLED: 'true' }, 'plans')).json();
  assert.equal(w.blocked, 'price_check');
  const ny = await (await handleJoin(req('/api/join/plans?club=9554'), { JOIN_ENABLED: 'true', JOIN_TEST_DATE: '2027-01-03' }, 'plans')).json();
  assert.equal(ny.promo.active, true);
  assert.equal(ny.promo.offers.every((o) => o.planId === null), true);
});

test('plans: live mode sends keys only as headers to ABC', async () => {
  mockAbc([[/\/clubs\/plans\/[0-9a-f]{32}$/, { paymentPlan: { ...SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01, planValidation: 7 } }],
    [/\/clubs\/plans$/, { status: { message: 'success' }, plans: [{ planId: 'd088fd4dbd01421ab41bedb627535d01' }] }],
    [/\/clubs$/, { status: { message: 'success' }, club: {} }]]);
  const r = await handleJoin(req('/api/join/plans?club=9554'), LIVE, 'plans');
  const d = await r.json();
  assert.equal(d.plans[0].dueToday.total, 13900);
  assert.ok(calls.every((c) => c.url.startsWith('https://api.abcfinancial.com/rest/9554/') && c.headers.app_key === 'key' && !c.url.includes('key')));
});

test('write steps stay off without their switches, and never call ABC', async () => {
  mockAbc([]);
  for (const a of ['agreement', 'prospect']) {
    const r = await handleJoin(req(`/api/join/${a}`, { club: '9554' }), LIVE, a);
    assert.equal(r.status, 503, a);
  }
  assert.equal(calls.length, 0);
});

test('paypage: HYPE ppsId on ABC host, no ABC call, can be switched off', async () => {
  mockAbc([]);
  const r = await handleJoin(req('/api/join/paypage', { club: '9554', accountTypes: 'card' }), { JOIN_ENABLED: 'true' }, 'paypage');
  assert.equal((await r.json()).url, 'https://apipayservice.abcfinancial.net/ABC-API-CollectBillingPayPage.jsp?ppsId=62C24601C51F4F8AE0633EE114AC9C95&accountTypes=card');
  assert.equal(calls.length, 0);
  const off = await handleJoin(req('/api/join/paypage', { club: '9554' }), { JOIN_ENABLED: 'true', ABC_PAYPAGE_OFF: 'true' }, 'paypage');
  assert.equal(off.status, 503);
  const wayne = await handleJoin(req('/api/join/paypage', { club: '9553' }), { JOIN_ENABLED: 'true' }, 'paypage');
  assert.equal(wayne.status, 400);
});

test('agreement: no transactiondetails call; the POST result confirms the sign-up', async () => {
  const env = { ...LIVE, ABC_AGREEMENTS_ENABLED: 'true' };
  mockAbc([
    [/\/clubs\/plans\/d088/, { paymentPlan: { ...SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01, planValidation: 5 } }],
    [/\/members\/agreements$/, { status: { message: 'success', messageCode: 'API-MEM-MEM-0000' }, result: { agreementNumber: '12345' } }],
  ]);
  const body = { club: '9554', planId: 'd088fd4dbd01421ab41bedb627535d01', shownDueToday: 13900, member: MEMBER, payment: { transactionId: TX, paymentType: 'Credit Card' } };
  const d = await (await handleJoin(req('/api/join/agreement', body), env, 'agreement')).json();
  assert.equal(d.state, 'created');
  assert.equal(d.agreementNumber, '12345');
  assert.equal(calls.some((c) => c.url.includes('transactiondetails')), false);
});

test('agreement: fresh hash, one POST, never retried on time-out', async () => {
  const env = { ...LIVE, ABC_AGREEMENTS_ENABLED: 'true' };
  mockAbc([
    [/\/clubs\/plans\/d088/, { paymentPlan: { ...SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01, planValidation: -42 } }],
    [/\/members\/agreements$/, () => { throw Object.assign(new Error('timeout'), { name: 'AbortError' }); }],
  ]);
  const body = { club: '9554', planId: 'd088fd4dbd01421ab41bedb627535d01', shownDueToday: 13900, member: MEMBER, payment: { transactionId: TX, paymentType: 'Credit Card' } };
  const r = await handleJoin(req('/api/join/agreement', body), env, 'agreement');
  assert.equal((await r.json()).state, 'check');
  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1);
  const sent = JSON.parse(posts[0].body);
  assert.equal(sent.planValidationHash, '-42');
  assert.equal(sent.sendAgreementEmail, 'false');
});

test('agreement: refuses when the price changed, before any POST', async () => {
  const env = { ...LIVE, ABC_AGREEMENTS_ENABLED: 'true' };
  mockAbc([[/\/clubs\/plans\/d088/, { paymentPlan: { ...SAMPLE.detail.d088fd4dbd01421ab41bedb627535d01, planValidation: 1 } }]]);
  const base = { club: '9554', planId: 'd088fd4dbd01421ab41bedb627535d01', member: MEMBER, payment: { transactionId: TX, paymentType: 'Credit Card' } };
  const changed = await handleJoin(req('/api/join/agreement', { ...base, shownDueToday: 9900 }), env, 'agreement');
  assert.equal((await changed.json()).error, 'plan_changed');
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0);
});
