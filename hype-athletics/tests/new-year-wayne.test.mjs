// The New Year offer at HYPE Wayne (Chief of Staff, 2026-12-28): the same offer with Wayne's own prices, its own 100, its own
// switch and its own go, beside Dearborn Heights', which must not change (its own tests: new-year, offer-100,
// new-year-banner). Checked against HYPE's three Wayne plans as ABC showed them on 2026-12-28 14:20.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePlan, promoState, promoSellable, promoFor, promoOn, sellablePlan, isPromoPlan, offerWords, priceOff, feeOff, freqOff, kindOff,
  NEW_YEAR_2027 as DH, NEW_YEAR_WAYNE_2027 as W, NEW_YEAR_OFFERS } from '../server/abc.js';
import { keyTerms, keyTermsText, money, planTitle } from '../server/join-flow.mjs';
import { planCacheKey, offerCountLine, PLAN_CACHE_VERSION, GYM_LIST_EDITION } from '../server/joinstore.js';
import { handleJoin } from '../server/join.js';
import { NEW_YEAR_BANNER, NEW_YEAR_WAYNE_BANNER as B } from '../src/data/new-year-banner.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const KEYS = ['individual', 'couple', 'family'];
const IDS = { individual: '6352cdaca0284796a90aa8330df2881e', couple: '051ac7060ba9489b86813d991822f8b6', family: 'd5179f18e153428faddff850616d11bf' };
const READ = Object.fromEntries(KEYS.map((k) => [k, JSON.parse(read(`tests/fixtures/abc-wayne-new-year-2027-${k}-2026-12-28.json`)).reply]));
const PLANS = KEYS.map((k) => normalizePlan(READ[k].paymentPlan));
const OLD = JSON.parse(read('tests/fixtures/abc-new-year-2027-plans-2026-12-19.json')).details;   // Dearborn Heights' three, and Wayne's three as they were last year
const DAY = '2026-12-28';
const desk = { deskPass: true, feeToday: DAY };
const ON = { ...W, enabled: true };
const OFF = { ...W, enabled: false };

test('each gym has its own offer: its own id, name, switch, go and count', () => {
  assert.deepEqual(NEW_YEAR_OFFERS, [DH, W]);
  assert.deepEqual([DH.id, DH.clubs, W.id, W.clubs], ['ny2027', ['9554'], 'ny2027-wayne', ['9553']]);
  assert.deepEqual([promoFor('9554'), promoFor('9553'), promoFor(9553)].map((o) => o.id), ['ny2027', 'ny2027-wayne', 'ny2027-wayne']);
  assert.equal(promoFor('9003').clubs.includes('9003'), false, 'the sandbox has none');
  assert.deepEqual([DH.gym, W.gym], ['HYPE Dearborn Heights', 'HYPE Wayne']);
  // Real site: Wayne only with its own go, and its banner with it. (A release with a go still pending: build-join-links.)
  assert.equal(B.realSiteEnabled, W.enabled);
  assert.ok(String(W.go || '').trim());
  assert.equal(W.previewEnabled, true);
  assert.deepEqual([W.start, W.end, W.limit, W.releaseDays, W.startWhen, W.termMonths], [null, null, 100, 0, 'january1', 12]);
  // Switched one at a time.
  assert.deepEqual([promoOn(OFF), promoOn(OFF, { preview: true }), promoOn(ON)], [false, true, true]);
  // Nothing that can change is read from the other offer.
  const src = read('server/abc.js');
  const own = src.slice(src.indexOf('export const NEW_YEAR_WAYNE_2027 = {'), src.indexOf('export const NEW_YEAR_OFFERS'));
  assert.deepEqual([...new Set(own.match(/NEW_YEAR_2027\.\w+/g))].sort(), ['NEW_YEAR_2027.offers', 'NEW_YEAR_2027.title']);
  assert.equal(own.includes('...NEW_YEAR_2027'), false);
});

test('Wayne\'s three plans, as read: $27 enrollment plus the first month, 12 months, the June 1 fee, then ABC renews at $25 / $45 / $79', () => {
  assert.deepEqual(W.planIds, { '9553': IDS });
  assert.deepEqual(PLANS.map((p) => p.planId), Object.values(IDS));
  assert.deepEqual(PLANS.map((p) => p.dueToday.lines.map((l) => [l.name, l.total])),
    [1500, 3500, 6900].map((m) => [['Enrollment Fee', 2700], ['First Month Dues', m]]));
  assert.deepEqual(PLANS.map((p) => [p.dueToday.total, p.dues[0].amount, p.dues[0].payments, p.termMonths]), [[4200, 1500, '11', 12], [6200, 3500, '11', 12], [9600, 6900, '11', 12]]);
  assert.deepEqual(PLANS.map((p) => [p.renewal.term, p.renewal.amount, p.renewal.frequency]), [2500, 4500, 7900].map((a) => ['Auto Renew to Open', a, 'Monthly']));
  assert.deepEqual(W.offers['9553'].map((o) => [o.key, o.down, o.monthly]), [['individual', 2700, 1500], ['couple', 2700, 3500], ['family', 2700, 6900]]);
  for (const p of PLANS) {
    assert.ok(p.fees.some((f) => f.abcName === 'Annual Fee - June 1st' && f.amount === 4000 && f.month === 6 && f.day === 1 && f.year === 2027 && !f.off), p.name);
    assert.deepEqual([feeOff(p), freqOff(p), kindOff(p), p.fields.unknownRequired], [[], [], [], []], p.name);
    assert.equal(p.addons.every((a) => a.held), true, `${p.name}: the locker add-on stays held`);
  }
});

test('front desk pass mode: each plan matches its card and can be picked at Wayne only; Family with the site\'s 5 more people; never by card, never switched off', () => {
  assert.deepEqual(promoSellable(PLANS, '9553', DAY, ON, desk).map((o) => [o.key, o.planId]), Object.entries(IDS));
  for (const [key, name] of [['individual', 'Individual'], ['couple', 'Couple'], ['family', 'Family']]) {
    const p = sellablePlan(PLANS, IDS[key], '9553', DAY, ON, desk);
    assert.deepEqual([p.planId, p.offerKey, planTitle(p)], [IDS[key], key, `${name}, New Year special`]);
    assert.equal(p.additionalMembers, { individual: 0, couple: 1, family: 5 }[key], key);
    assert.equal(sellablePlan(PLANS, IDS[key], '9553', DAY, ON, { feeToday: DAY }), null, 'card mode');
    assert.equal(sellablePlan(PLANS, IDS[key], '9553', DAY, OFF, desk), null, 'switched off');
    assert.equal(sellablePlan(PLANS, IDS[key], '9554', DAY, ON, desk), null, 'at the other gym');
    assert.equal(sellablePlan(PLANS, IDS[key], '9554', DAY, undefined, { ...desk, preview: true }), null, 'at the other gym, with its own offer');
    assert.deepEqual(priceOff(PLANS[KEYS.indexOf(key)], '9553', ON).map((x) => x.reason), ['not_open'], 'card mode says why');
  }
  // With no offer named, each gym's calls use that gym's own.
  assert.deepEqual(promoState(PLANS, '9553', DAY, undefined, { preview: true }).offers.map((o) => o.planId), Object.values(IDS));
  // Known as New Year plans by id, whatever ABC calls them, so none can slip in among the regular cards.
  for (const id of Object.values(IDS)) assert.equal(isPromoPlan({ planId: id, name: 'Renamed' }), true);
});

test('the ids are last year\'s plans renamed: last year\'s amounts, or any change since the read, take the card off', () => {
  const before = Object.values(IDS).map((id) => normalizePlan(OLD[`9553/${id}`].body.paymentPlan));
  assert.ok(before.every((p) => /20\.26/.test(p.name)));
  assert.deepEqual(promoState(before, '9553', DAY, ON).offers.map((o) => o.planId), [null, null, null]);
  assert.deepEqual(promoSellable(before, '9553', DAY, ON, desk), []);
  const base = READ.couple.paymentPlan;
  for (const change of [{ schedules: [{ ...base.schedules[0], scheduleAmount: '$36.00' }] }, { downPaymentTotalAmount: '$61.00' }, { termInMonths: 6 }, { renewalInformation: undefined }]) {
    const s = promoState([PLANS[0], normalizePlan({ ...base, ...change }), PLANS[2]], '9553', DAY, ON);
    assert.deepEqual(s.offers.map((o) => o.planId), [IDS.individual, null, IDS.family], JSON.stringify(change));
  }
});

// ---------------------------------------------------------------- the words (copy auditor and legal, 2026-12-28)
const amounts = (s) => (s.match(/\$\d+/g) || []).map((x) => Number(x.slice(1)) * 100);
test('Wayne\'s plans work at Wayne only, and the page says so beside the prices (legal, 2026-12-28); Dearborn Heights\' say no such thing', async () => {
  const page = read('src/pages/join.astro');
  for (const p of PLANS) assert.equal(p.membershipType, 'Wayne Only', p.name);
  assert.deepEqual([W.access, DH.access], ['Access to HYPE Wayne only.', undefined]);
  const env = ENV(new Db());
  assert.equal((await get(env, 'plans?club=9553')).offer.accessLine, W.access);
  assert.equal('accessLine' in (await get(env, 'plans?club=9554')).offer, false);
  // In the big price's own lines, which show whenever the offer is open; never in the folded terms.
  assert.ok(page.includes("$('[data-ny-gym]').textContent = w.accessLine || `HYPE ${clubInfo().name}`;"));
  assert.match(page, /<div class="ny-hero" data-ny-hero hidden>\n[^\n]*\n[^\n]*<span class="ny-gym" data-ny-gym><\/span><\/p>\n\s+<\/div>/);
});

test('/join/: "Next: your info" is hidden until a plan is picked, decided in one place', () => {
  const page = read('src/pages/join.astro');
  assert.match(page, /<div class="actions" hidden>\n\s+<span><\/span>\n\s+<button type="button" class="btn btn-primary btn-lg" data-primary="plan">/);
  assert.match(page, /const p = st\.plan;[\s\S]{0,900}\(\$\('\[data-primary="plan"\]'\)\.closest\('\.actions'\) as HTMLElement\)\.hidden = !p;/);
  assert.equal(/closest\('\.actions'\) as HTMLElement\)\.hidden = (false|!main);/.test(page), false, 'nothing else shows it');
});

test('the words: the same at both gyms but for the amounts and the gym\'s name; every amount is ABC\'s', () => {
  const w = offerWords(W); const dh = offerWords();
  for (const k of ['tag', 'line', 'fee', 'startsOn', 'pay', 'ended', 'closed']) assert.equal(w[k], dh[k], k);
  assert.deepEqual([w.full, w.duplicate], ['The first 100 spots at HYPE Wayne are gone.', 'This email or phone number already has one of the 100 spots at HYPE Wayne. Please call the front desk to change it.']);
  assert.deepEqual([dh.full, dh.duplicate], ['The first 100 spots at HYPE Dearborn Heights are gone.', 'This email or phone number already has one of the 100 spots at HYPE Dearborn Heights. Please call the front desk to change it.']);
  assert.equal(offerWords({ ...W, releaseDays: 7 }).full, 'All 100 spots at HYPE Wayne are taken right now.');
  assert.equal(W.finePrint[0], `First ${W.limit} HYPE Wayne memberships signed up online, all plans combined, while they last.`);
  assert.deepEqual(W.finePrint.filter((_, i) => i !== 0 && i !== 2), DH.finePrint.filter((_, i) => i !== 0 && i !== 2));
  assert.deepEqual(amounts(W.finePrint[2]), PLANS.map((p) => p.renewal.amount));
  assert.equal(W.finePrint[2].replace(/\$\d+/g, '$'), DH.finePrint[2].replace(/\$\d+/g, '$'));
  const cut = /const m = (\/.*?\/)\.exec\(line/.exec(read('src/pages/join.astro'))[1].slice(1, -1);
  W.offers['9553'].forEach((o, i) => {
    assert.deepEqual(amounts(o.priceLine), [2700, PLANS[i].dues[0].amount, PLANS[i].dueToday.total], o.priceLine);
    assert.equal(o.priceLine.replace(/\$\d+/g, '$'), DH.offers['9554'][i].priceLine.replace(/\$\d+/g, '$'));
    assert.match(o.priceLine, new RegExp(cut), 'the page cuts it into its card');
  });
  assert.equal(/Dearborn|only 100 memberships|January 10|\$(40|60|69|99|109) ?\/ ?(month|\$)/.test(JSON.stringify([W.finePrint, w])), false);
  for (const [i, after] of [2500, 4500, 7900].entries()) {
    const text = keyTermsText(keyTerms(PLANS[i], { testSite: true, now: new Date('2026-12-28T17:00:00Z') }));
    assert.ok(text.includes(`Month to month after that, at ${money(after)} a month, until you cancel.`), text);
  }
});

test('the home card: the pinned words, ABC\'s amounts, Wayne\'s address and phone; its script finds its own card and asks about Wayne', async () => {
  const WORDS = read('tests/fixtures/new-year-2027-wayne-home-banner-wording.txt').split('\n').filter((l) => /^".*"$/.test(l)).map((l) => l.slice(1, -1));
  assert.equal(WORDS.length, 11);
  assert.deepEqual([B.eyebrow, B.heading, B.line, ...B.items, B.small, B.terms, B.after, B.footer, B.button.label], WORDS);
  assert.deepEqual([B.eyebrow, B.line, B.terms, B.after, B.showUntil], [offerWords(W).tag, `${W.gym}. ${offerWords(W).line}. Sign up online.`, W.finePrint[0], W.finePrint[2], W.end]);
  assert.deepEqual([B.heading, B.small, B.fold], [NEW_YEAR_BANNER.heading, NEW_YEAR_BANNER.small, NEW_YEAR_BANNER.fold]);
  KEYS.forEach((k, i) => {
    assert.deepEqual(B.typed[k], { enrollment: PLANS[i].dueToday.lines[0].total, monthly: PLANS[i].dues[0].amount, after: PLANS[i].renewal.amount }, k);
    assert.deepEqual(amounts(B.items[i]), [B.typed[k].enrollment, B.typed[k].monthly]);
  });
  assert.equal(B.footer.split(B.phone).length, 2);
  const site = read('src/data/site.ts');
  assert.ok(site.includes("street: '4635 Howe Rd.'") && site.includes("phone: '(734) 721-7400'"), 'as the gym\'s own page has them');
  const vm = await import('node:vm');
  const c = read('src/components/NewYearBanner.astro');
  const row = /\{ B: NEW_YEAR_WAYNE_BANNER, gym: 'wayne', id: 'ny-banner-wayne-h', href: `\$\{joinHref\('wayne'\)\}&offer=new-year`, find: '([^']+)', ask: '([^']+)' \}/.exec(c);
  assert.deepEqual(row.slice(1), ['[data-ny-banner][data-gym="wayne"]', '/api/join/offer?club=9553']);
  const js = vm.runInNewContext(c.match(/\nconst js = \(find: string, ask: string\) => (`[\s\S]*?`);\n/)[1], { find: row[1], ask: row[2] });
  const found = []; const asked = []; const line = { textContent: B.line }; const parts = [{ hidden: false }];
  const el = { hidden: true, dataset: {}, querySelector: () => line, querySelectorAll: () => parts };
  vm.runInNewContext(js, { document: { querySelector: (s) => { found.push(s); return el; } }, location: { search: '' }, URLSearchParams, Date,
    fetch: async (u) => { asked.push(u); return { ok: true, json: async () => ({ state: 'full', message: offerWords(W).full }) }; } });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([found, asked, el.hidden, line.textContent, parts[0].hidden], [[row[1]], [row[2]], false, 'The first 100 spots at HYPE Wayne are gone.', true]);
});

test('the count alerts always name the gym; Wayne\'s saved plan list is read again, Dearborn Heights\' is not', () => {
  assert.deepEqual([80, 100, 81].map((n) => offerCountLine(n, 100, W.gym)), ['Get ready to pause the HYPE Wayne ads', 'Pause the HYPE Wayne New Year ads and switch that offer off', '']);
  assert.deepEqual([80, 100].map((n) => offerCountLine(n, 100, 'HYPE Dearborn Heights')), ['Get ready to pause the HYPE Dearborn Heights ads', 'Pause the HYPE Dearborn Heights New Year ads and switch that offer off']);
  assert.equal(planCacheKey('9554'), `9554:v${PLAN_CACHE_VERSION}`);
  assert.equal(planCacheKey('9553'), `9553:v${PLAN_CACHE_VERSION}${GYM_LIST_EDITION['9553']}`);
  // A list saved on the real site while Wayne was off has none of the three plans: switching it on needs a new edition.
  if (W.enabled) assert.notEqual(GYM_LIST_EDITION['9553'], 'b', 'move GYM_LIST_EDITION to the next letter in the release that switches Wayne on');
});

// ---------------------------------------------------------------- both gyms through the endpoints
// A small stand-in database with each offer's slots apart, as offer_slots has them (the real SQL: tests/offer-100.test.mjs).
class Db {
  constructor(taken = {}) {
    this.slots = Object.entries(taken).flatMap(([offer, n]) => Array.from({ length: n }, (_, i) => ({ offer, tx: `t${i}`, eh: `e${i}`, ph: `p${i}` })));
    this.rows = new Map(); this.cache = new Map();
  }
  of(offer) { return this.slots.filter((s) => s.offer === offer); }
  prepare(sql) {
    const db = this;
    return { bind: (...a) => ({ sql, a,
      async first() {
        if (/offer_slots/.test(sql)) {
          if (/COUNT/.test(sql)) return { n: db.of(a[0]).length };
          return db.of(a[0]).some((s) => s.eh === a[1] || s.ph === a[2]) ? { n: 1 } : null;
        }
        if (/FROM join_attempts WHERE tx/.test(sql)) return db.rows.get(a[0]) || null;
        if (/join_plan_cache/.test(sql)) return db.cache.get(a[0]) || null;
        if (/join_counters/.test(sql)) return /^\s*SELECT/.test(sql) ? { n: 0 } : { n: 1 };
        return null;
      },
      async run() { if (/INSERT INTO join_plan_cache/.test(sql)) db.cache.set(a[0], { saved_at: a[1], data: a[2] }); return { meta: { changes: 1 } }; } }) };
  }
  async batch([claim, save]) {
    const [offer, tx, eh, ph, , , limit] = claim.a; const mine = this.of(offer);
    if (mine.length >= limit || mine.some((s) => s.tx === tx || s.eh === eh || s.ph === ph)) return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }];
    this.slots.push({ offer, tx, eh, ph });
    const cols = /INSERT INTO join_attempts \(([^)]*)\)/.exec(save.sql)[1].split(', ');
    this.rows.set(tx, Object.fromEntries(cols.map((c, i) => [c, save.a[i]])));
    return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
  }
}
let real; let log; let calls;
beforeEach(() => {
  real = globalThis.fetch; log = console.log; console.log = () => {}; calls = [];
  // Both gyms' regular plans too (read 2026-12-17), so a gym whose offer is off still has a plan list.
  const byId = Object.fromEntries(Object.entries(JSON.parse(read('tests/fixtures/abc-allowed-plans-2026-12-17T1939.json')).results).map(([k, v]) => [k, v.body]));
  for (const k of KEYS) byId[`9553/${IDS[k]}`] = READ[k];
  for (const id of Object.values(DH.planIds['9554'])) byId[`9554/${id}`] = OLD[`9554/${id}`].body;
  globalThis.fetch = async (u, init = {}) => {
    const url = String(u); calls.push({ url, body: init.body });
    const j = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
    if (url.includes('challenges.cloudflare.com')) return j({ success: true });
    if (url.includes('api.resend.com')) return j({ id: 'x' });
    const plan = /\/(955\d)\/clubs\/plans\/([0-9a-f]{32})/.exec(url);
    if (plan && byId[`${plan[1]}/${plan[2]}`]) return j(byId[`${plan[1]}/${plan[2]}`]);
    if (/\/clubs$/.test(url)) return j({ status: { message: 'success' }, club: {} });
    return j({}, 404);
  };
});
afterEach(() => { globalThis.fetch = real; console.log = log; });
const TEST_HOST = 'https://hypeathletics.xrev.co'; const LIVE_HOST = 'https://hypeathletics.org';
const ENV = (db, { live = false, ...extra } = {}) => ({ JOIN_ENABLED: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 's', JOIN_DB: db, TURNSTILE_SECRET: 's', JOIN_ALERT_TO: 'staff@example.com',
  LEAD_RESEND_API_KEY: 'r', LEAD_FROM: 'HYPE <join@hypeathletics.org>', ABC_PROSPECTS_ENABLED: 'true', ABC_PAYPAGE_OFF: 'true', ...(live ? {} : { JOIN_PREVIEW: 'true', JOIN_TEST_DATE: DAY }), ...extra });
const hostOf = (env) => (env.JOIN_PREVIEW ? TEST_HOST : LIVE_HOST);
const ask = (env, path) => handleJoin(new Request(`${hostOf(env)}/api/join/${path}`), env, path.split('?')[0]);
const get = async (env, path) => (await ask(env, path)).json();
const mails = () => calls.filter((c) => c.url.includes('api.resend.com')).map((c) => JSON.parse(c.body));
let nth = 0;
async function pass(env, club, { key = 'individual', person = 1, plan = null, body = {} } = {}) {
  const p = plan || (await get(env, `plans?club=${club}`)).plans.find((x) => x.offerKey === key);
  calls = [];
  const r = await handleJoin(new Request(`${hostOf(env)}/api/join/prospect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ club, requestId: (++nth).toString(16).padStart(32, '0'), planId: p.planId, shownSummary: p.summary,
    member: { firstName: 'Mary', lastName: 'Jones', email: `m${person}@example.com`, cellPhone: `313200${String(1000 + person)}`, age: 36 }, turnstile: 't', ...body }) }), env, 'prospect');
  return { status: r.status, d: await r.json() };
}

test('test site: each gym\'s plans reply has its own offer, prices and terms', async () => {
  const env = ENV(new Db());
  const w = (await get(env, 'plans?club=9553')); const dh = (await get(env, 'plans?club=9554'));
  assert.deepEqual([w.offer.state, w.offer.finePrint, w.offer.offers.map((o) => [o.key, o.planId, o.priceLine])], ['open', W.finePrint, W.offers['9553'].map((o) => [o.key, IDS[o.key], o.priceLine])]);
  assert.deepEqual([dh.offer.state, dh.offer.finePrint, dh.offer.offers.map((o) => [o.key, o.planId, o.priceLine])], ['open', DH.finePrint, DH.offers['9554'].map((o) => [o.key, DH.planIds['9554'][o.key], o.priceLine])]);
  assert.deepEqual([w, dh].map((d) => [d.offer.title, d.offer.tag, d.offer.line, d.offer.feeLine, d.offer.payLine])[0], [dh.offer.title, dh.offer.tag, dh.offer.line, dh.offer.feeLine, dh.offer.payLine]);
  assert.equal(w.plans.find((p) => p.offerKey === 'family').additionalMembers, 5);
  // ABC is asked for each gym's own New Year plans only.
  const asked = calls.filter((c) => c.url.includes('ignorePlanAvailabilityWindow')).map((c) => /\/(955\d)\/clubs\/plans\/([0-9a-f]{32})/.exec(c.url).slice(1, 3).join('/')).sort();
  assert.deepEqual(asked, [...Object.values(IDS).map((id) => `9553/${id}`), ...Object.values(DH.planIds['9554']).map((id) => `9554/${id}`)].sort());
});

test('a pass at Wayne takes one of Wayne\'s spots only, with Wayne\'s name and amount in the staff and customer emails', async () => {
  const db = new Db({ ny2027: 40 }); const env = ENV(db, { DESK_PASS_EMAIL: 'true' });
  const one = await pass(env, '9553');
  assert.deepEqual([one.status, one.d.pass.plan, one.d.pass.dueToday], [200, 'Individual, New Year special', 4200]);
  assert.deepEqual([db.of('ny2027').length, db.of('ny2027-wayne').length], [40, 1]);
  const staff = mails().find((m) => m.to[0] === 'staff@example.com'); const mine = mails().find((m) => m.to[0] === 'm1@example.com');
  assert.ok(staff.text.includes('\nGym: HYPE Wayne\n') && staff.text.includes('\nNew Year spot 1 of 100\n'), staff.text);
  assert.ok(mine.text.includes(offerWords(W).pay) && mine.text.includes('Wayne') && !mine.text.includes('Dearborn'), mine.text);
  const two = { firstName: 'Ann', lastName: 'Jones', age: 35 };
  assert.equal((await pass(env, '9553', { key: 'couple', person: 2, body: { secondaries: [two] } })).d.pass.dueToday, 6200);
  assert.equal((await pass(env, '9553', { key: 'family', person: 3, body: { secondaries: [two, { firstName: 'Sam', lastName: 'Jones', age: 9 }], household: true } })).d.pass.dueToday, 9600);
  assert.deepEqual([db.of('ny2027').length, db.of('ny2027-wayne').length], [40, 3]);
});

test('one gym full, the other open, both ways: the page, the home card and the pass each speak for their own gym', async () => {
  const gyms = { '9553': W, '9554': DH };
  for (const [full, open] of [['9553', '9554'], ['9554', '9553']]) {
    const fresh = ENV(new Db());
    const late = (await get(fresh, `plans?club=${full}`)).plans.find((p) => p.offerKey === 'individual');   // a page open since before
    const db = new Db({ [gyms[full].id]: 100 }); const env = ENV(db);
    const f = await get(env, `plans?club=${full}`); const o = await get(env, `plans?club=${open}`);
    const gone = offerWords(gyms[full]).full;
    assert.deepEqual([f.offer.state, f.offer.message, f.plans.some((p) => p.offerKey)], ['full', gone, false], full);
    assert.deepEqual([o.offer.state, o.plans.filter((p) => p.offerKey).length], ['open', 3], open);
    const path = (club) => (club === '9554' ? 'offer' : 'offer?club=9553');
    assert.deepEqual([await get(env, path(full)), await get(env, path(open))], [{ state: 'full', message: gone }, { state: 'open' }]);
    const no = await pass(env, full, { plan: late });
    assert.deepEqual([no.status, no.d, mails().length], [409, { error: 'offer', code: 'full', message: gone }, 0], full);
    assert.equal((await pass(env, open)).status, 200, open);
    assert.deepEqual([db.of(gyms[full].id).length, db.of(gyms[open].id).length], [100, 1]);
  }
});

test('one spot per person at each gym: a second one at the same gym is refused in that gym\'s words; the other gym counts apart', async () => {
  const db = new Db(); const env = ENV(db);
  for (const [club, offer] of [['9553', W], ['9554', DH]]) {
    assert.equal((await pass(env, club)).status, 200, club);
    const twice = await pass(env, club);
    assert.deepEqual([twice.status, twice.d.code, twice.d.message], [409, 'duplicate', offerWords(offer).duplicate], club);
  }
  assert.deepEqual([db.of('ny2027').length, db.of('ny2027-wayne').length], [1, 1]);
});

test('the 80 and 100 alerts count each gym alone and say which', async () => {
  for (const [club, id, other, at80, at100, taken] of [
    ['9553', 'ny2027-wayne', 'ny2027', 'Get ready to pause the HYPE Wayne ads', 'Pause the HYPE Wayne New Year ads and switch that offer off', ' at HYPE Wayne'],
    ['9554', 'ny2027', 'ny2027-wayne', 'Get ready to pause the HYPE Dearborn Heights ads', 'Pause the HYPE Dearborn Heights New Year ads and switch that offer off', ' at HYPE Dearborn Heights'],
  ]) {
    for (const [n, line] of [[79, at80], [99, at100], [50, '']]) {
      assert.equal((await pass(ENV(new Db({ [id]: n, [other]: 79 })), club)).status, 200);
      const counts = mails().filter((m) => /New Year spots/.test(m.text));
      assert.deepEqual(counts.map((m) => [m.subject, m.text]), line ? [[`[TEST] ${line}`, `${line}\n${n + 1} of 100 New Year spots${taken} are taken.`]] : [], `${club} ${n}`);
    }
  }
});

test('the real site: either gym switched on alone; the other shows nothing, costs no ABC read and takes no pass', async () => {
  const was = [DH.enabled, W.enabled];
  try {
    for (const [on, off, onClub, offClub] of [[DH, W, '9554', '9553'], [W, DH, '9553', '9554']]) {
      const plan = (await get(ENV(new Db()), `plans?club=${offClub}`)).plans.find((p) => p.offerKey === 'individual');   // from the test site
      on.enabled = true; off.enabled = false;
      const db = new Db(); const env = ENV(db, { live: true });
      const a = await get(env, `plans?club=${onClub}`);
      assert.deepEqual([a.offer.state, a.plans.filter((p) => p.offerKey).length], ['open', 3], onClub);
      calls = [];
      const b = await get(env, `plans?club=${offClub}`);
      assert.deepEqual([b.offer, b.plans.some((p) => p.offerKey), b.plans.length > 0], [{ state: 'off' }, false, true], `${offClub}: the regular plans only`);
      assert.equal(calls.some((c) => Object.values(off.planIds[offClub]).some((id) => c.url.includes(id))), false, `${offClub}: no billed read`);
      assert.deepEqual([await get(env, `offer?club=${onClub}`), await get(env, `offer?club=${offClub}`)], [{ state: 'open' }, { state: 'off' }]);
      assert.equal((await pass(env, offClub, { plan })).d.error, 'plan_unavailable', offClub);
      assert.equal(db.slots.length, 0);
      assert.equal((await pass(env, onClub)).status, 200, onClub);
      assert.deepEqual([db.of(on.id).length, db.of(off.id).length], [1, 0]);
    }
  } finally { [DH.enabled, W.enabled] = was; }
});

test('/offer: no club is Dearborn Heights, as before; Wayne by its number; anything else is refused', async () => {
  const env = ENV(new Db({ 'ny2027-wayne': 100 }));
  await get(env, 'plans?club=9554'); await get(env, 'plans?club=9553');   // saves both lists
  calls = [];
  assert.deepEqual([await get(env, 'offer'), await get(env, 'offer?club=9554'), (await get(env, 'offer?club=9553')).state], [{ state: 'open' }, { state: 'open' }, 'full']);
  assert.equal(calls.length, 0, 'never ABC');
  for (const q of ['club=9003', 'club=wayne', 'club=', 'club=9554&club=9553']) assert.equal((await ask(env, `offer?${q}`)).status, 400, q);
  // Each gym has its own edge copy, so one gym's answer is never shown for the other.
  assert.ok(read('server/join.js').includes("`https://join-cache.internal/offer/${host}${club === NEW_YEAR_2027.clubs[0] ? '' : `/${club}`}`"));
});
