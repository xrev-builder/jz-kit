// Front-desk state (CTO, 2026-12-17): when /api/join/prices has no prices for a gym, for any reason (empty, a 502, a
// timeout, a reply that fails its check), the membership picker and /join/ show counsel's words, the gym's phone
// (tel:), address and hours, and nothing that sells online. The cards are built by src/lib/front-desk.mjs; the pages
// only decide when (this file pins both). The DOM itself is checked by the CoS screenshots (live mode, 0 plans).
// The built-page check at the end runs only after a build (HYPE_BUILD=preview|live, as tests/build-join-links.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  frontDeskOn, frontDeskCard, frontDeskBoth, kindAtDeskCard, hoursToday, hoursLine, telHref, detroitDay,
  readPlansReply, attempts, PLANS_TIMEOUT_MS, TRY_AGAIN, PLANS_SLOW_MS, slowLine, slowLineText, liveAfterPlans,
  FRONT_DESK_TITLE, FRONT_DESK_LINE, CALL_TO_JOIN, frontDeskGymTitle, kindAtDeskTitle, callPhone, HOURS_TODAY_LABEL, HOURS_WEEK_LABEL,
} from '../src/lib/front-desk.mjs';
import { checkPrices } from '../server/join-flow.mjs';
import { handleJoin } from '../server/join.js';
import { readShipped } from './built-page.mjs';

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
// Noon in Detroit (EST, UTC-5) on a December 2026 day, whatever time zone the test runs in.
const detroitNoon = (day) => new Date(Date.UTC(2026, 11, day, 17, 0));
const MONDAY = detroitNoon(21);

// Counsel's must-not list for this state, as text checks on everything the state renders.
const MUST_NOT = [/\$/, /due today/i, /join online/i, /sign up online/i, /coming soon/i, /\bsoon\b/i, /enrollment/i, /yearly fee/i, /\bfees?\b/i,
  /\bABC\b/, /agreement/i, /pending/i, /\bdown\b/i, /unavailable/i, /promo/i, /offer/i, /New Year/i, /href="\/join/];
const clean = (html, what) => { for (const re of MUST_NOT) assert.ok(!re.test(html), `${what}: must not match ${re}`); };

test('front desk: counsel\'s exact words', () => {
  assert.equal(FRONT_DESK_TITLE, 'Join at the front desk');
  assert.equal(frontDeskGymTitle('Dearborn Heights'), 'Join at HYPE Dearborn Heights');
  assert.equal(FRONT_DESK_LINE, 'Visit or call our front desk to join.');
  assert.equal(callPhone('(313) 436-0043'), 'Call (313) 436-0043');
  assert.equal(CALL_TO_JOIN, 'Call to join');
  assert.equal(kindAtDeskTitle('Couple', 'Wayne'), 'Couple memberships at HYPE Wayne are sold at the front desk');
  assert.ok(!/today/i.test(FRONT_DESK_LINE), 'no "today" in the line (the gym may be closed)');
  // Hours labels (counsel, 2026-12-17): "usual", never a claim that the gym is open today.
  assert.equal(HOURS_TODAY_LABEL, 'Today’s usual hours');   // the site's curly apostrophe
  assert.ok(!/open today/i.test(read('../src/lib/front-desk.mjs').replace(/\/\/.*$/gm, '')));
  assert.equal(HOURS_WEEK_LABEL, 'Hours');
});

test('front desk: on whenever there are no prices, for any reason', () => {
  assert.equal(frontDeskOn(null), true);                                         // a 502, a timeout, unreadable
  assert.equal(frontDeskOn(checkPrices(null)), true);
  assert.equal(frontDeskOn(checkPrices({ club: '9554', prices: [] })), true);   // empty list (no agreement, stale list)
  assert.equal(frontDeskOn(checkPrices({ prices: [{ key: 'me', cents: 'x' }] })), true);   // a reply that fails its check
  assert.equal(frontDeskOn(checkPrices({ club: '9554', prices: [{ key: 'me', cents: 4000, price: '$40', per: '/month', term: '' }] })), false);
});

test('front desk: the page reader gives null (front-desk state) on a 502 or a timeout, not only on an empty list', () => {
  const src = read('../src/lib/join-prices.ts');
  assert.match(src, /\.then\(\(r\) => \(r\.ok \? r\.json\(\) : null\)\)/);          // a 502: null
  assert.match(src, /\.catch\(\(\) => null\)/);                                     // network failure or abort: null
  assert.match(src, /export const PRICES_TIMEOUT_MS = 8000;/);
  assert.match(src, /setTimeout\(\(\) => ctl\?\.abort\(\), PRICES_TIMEOUT_MS\)/);   // timeout: aborted
  assert.match(src, /Promise\.race\(\[read, late\]\)/);                            // and never left hanging
});

test('front desk: /api/join/prices with no saved list gives the front-desk state for both gyms, no ABC call', async () => {
  // This null database stand-in is safe ONLY because /prices never reads ABC (CTO, 2026-12-18). Do not copy it into a
  // test that does: the ABC meter's count (joinstore bumpBelow) reads "no row" as refused, so every ABC read would fail
  // closed. Answer an INSERT INTO join_counters with { n: 1 } there (as tests/build-no-agreement.test.mjs does).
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

test('front desk: tel: links are digits only (from site.ts), the button shows the number as printed', () => {
  assert.equal(DH.phoneHref, '+13134360043');
  assert.equal(WAYNE.phoneHref, '+17347217400');
  for (const g of [DH, WAYNE]) assert.match(telHref(g), /^tel:\+\d{11}$/, g.id);
  assert.equal(telHref({ phoneHref: '+1 (313) 436-0043' }), 'tel:+13134360043');
  for (const g of [DH, WAYNE]) {
    for (const html of [frontDeskCard(g, { date: MONDAY }), frontDeskCard(g, { date: MONDAY, place: 'join' }), kindAtDeskCard('Couple', g)]) {
      const tels = [...html.matchAll(/href="tel:([^"]*)"/g)].map((m) => m[1]);
      assert.ok(tels.length >= 1, `${g.id}: a tel: link`);
      for (const t of tels) assert.equal(t, g.phoneHref, `${g.id}: tel digits`);
    }
    assert.ok(frontDeskCard(g, { place: 'join' }).includes(`>Call ${g.phone}</a>`), `${g.id}: button text as printed`);
  }
});

test('front desk: the membership card has counsel\'s line, phone, address, map link and hours; nothing on the must-not list', () => {
  for (const g of [DH, WAYNE]) {
    const html = frontDeskCard(g, { date: MONDAY });
    assert.ok(html.includes(`>${FRONT_DESK_TITLE}<`) && html.includes(`>${FRONT_DESK_LINE}<`), g.id);
    assert.ok(html.includes(g.phone) && html.includes(g.street) && html.includes(g.zip), `${g.id}: phone and address`);
    assert.ok(html.includes(`href="${g.mapsUrl.replace(/&/g, '&amp;')}"`), `${g.id}: map link`);
    assert.ok(html.includes('Today’s usual hours: 6:00 AM – 11:00 PM'), `${g.id}: today's hours`);
    assert.ok(!html.includes(FEE_LINE));
    clean(html, `${g.id} picker card`);
  }
});

test('front desk: /join/ cards: one gym, both gyms, and a kind sold only at the desk; nothing on the must-not list', () => {
  for (const g of [DH, WAYNE]) {
    const one = frontDeskCard(g, { date: MONDAY, place: 'join' });
    assert.ok(one.includes(`<h3 class="fd-title h4">Join at HYPE ${g.name}</h3>`), `${g.id}: heading`);
    assert.ok(one.includes(`>${FRONT_DESK_LINE}<`) && one.includes(g.street), `${g.id}: line and address`);
    assert.ok(!one.includes(CALL_TO_JOIN), `${g.id}: "Call {phone}" on /join/, not "Call to join"`);
    assert.ok(!/to join<\/a>/.test(one), `${g.id}: not "Call ... to join"`);
    clean(one, `${g.id} join card`);
    const kind = kindAtDeskCard('Couple', g);
    assert.ok(kind.includes(`>Couple memberships at HYPE ${g.name} are sold at the front desk<`) && kind.includes(`>${FRONT_DESK_LINE}<`) && kind.includes(`>Call ${g.phone}</a>`));
    clean(kind, `${g.id} kind card`);
  }
  const both = frontDeskBoth([DH, WAYNE], { date: MONDAY });
  assert.ok(both.startsWith(`<h3 class="fd-both-title h4">${FRONT_DESK_TITLE}</h3>`));
  assert.ok(both.includes('Join at HYPE Dearborn Heights') && both.includes('Join at HYPE Wayne'));
  clean(both, 'both cards');
});

test('front desk: today\'s hours, falling back to the weekly hours when today is unknown', () => {
  const h = DH.hours;
  assert.equal(hoursToday(h, detroitNoon(17)), '6:00 AM – 11:00 PM');   // Thursday
  assert.equal(hoursToday(h, detroitNoon(19)), '8:00 AM – 8:00 PM');    // Saturday
  assert.equal(hoursToday(h, detroitNoon(20)), '8:00 AM – 8:00 PM');    // Sunday
  const weekdaysOnly = [{ days: 'Monday – Friday', time: '6:00 AM – 10:00 PM' }];
  assert.equal(hoursLine(weekdaysOnly, detroitNoon(19)), 'Hours: Monday – Friday: 6:00 AM – 10:00 PM');   // Saturday unknown
  assert.equal(hoursLine(h, detroitNoon(19)), 'Today’s usual hours: 8:00 AM – 8:00 PM');
  assert.equal(hoursLine([], new Date()), '');
  assert.ok(frontDeskCard({ ...DH, hours: weekdaysOnly }, { date: detroitNoon(19) }).includes('Hours: Monday – Friday'));
});

test('front desk: the weekday is Detroit\'s, not the visitor\'s or UTC\'s', () => {
  // 2026-12-19 03:00 UTC is Saturday in UTC but Friday 10:00 PM in Detroit (EST, UTC-5).
  const lateFriday = new Date(Date.UTC(2026, 11, 19, 3, 0));
  assert.equal(lateFriday.getUTCDay(), 6, 'Saturday in UTC');
  assert.equal(detroitDay(lateFriday), 5, 'Friday in Detroit');
  assert.equal(hoursToday(DH.hours, lateFriday), '6:00 AM – 11:00 PM', 'the Friday hours');
  // And the other way: 2026-12-21 04:30 UTC is Monday in UTC, Sunday 11:30 PM in Detroit.
  const lateSunday = new Date(Date.UTC(2026, 11, 21, 4, 30));
  assert.equal(lateSunday.getUTCDay(), 1);
  assert.equal(detroitDay(lateSunday), 0);
  assert.equal(hoursToday(DH.hours, lateSunday), '8:00 AM – 8:00 PM');
  assert.match(read('../src/lib/front-desk.mjs'), /timeZone: 'America\/Detroit', weekday: 'long'/);
});

// A fetch that answers after a delay (0: at once).
const after = (ms, body, status = 200) => () => new Promise((res) => setTimeout(() => res(new Response(JSON.stringify(body), { status })), ms));

test('plans read: a hang ends as timeout after the limit (and the request is aborted); a 502 is failed; a reply is ok', async () => {
  assert.equal(PLANS_TIMEOUT_MS, 45000);   // over the server's worst case: two 20 s ABC reads (READ_TIMEOUT_MS plus one retry)
  assert.match(read('../server/abc.js'), /const READ_TIMEOUT_MS = 20000;/);
  let aborted = false;
  const hung = (url, init = {}) => new Promise((_, rej) => init.signal?.addEventListener('abort', () => { aborted = true; rej(new Error('aborted')); }));
  const t0 = Date.now();
  assert.deepEqual(await readPlansReply(hung, '/api/join/plans?club=9554', 30), { state: 'timeout' });
  assert.ok(Date.now() - t0 >= 25 && aborted, 'waited for the limit, then aborted');
  assert.deepEqual(await readPlansReply(after(0, {}, 502), '/x', 200), { state: 'failed' });
  assert.deepEqual(await readPlansReply(async () => { throw new Error('net'); }, '/x', 200), { state: 'failed' });
  assert.deepEqual(await readPlansReply(after(0, { plans: [] }), '/x', 200), { state: 'ok', data: { plans: [] } });
});

test('plans read: a late reply is ignored, and a Try again that succeeds shows the plans (attempt numbers)', async () => {
  const reads = attempts();
  const shown = [];
  // The page's rule: use a reply only if its attempt is still the latest.
  const load = async (fetchFn, ms) => {
    const mine = reads.next();
    const got = await readPlansReply(fetchFn, '/api/join/plans?club=9554', ms);
    if (!reads.current(mine)) return 'ignored';
    shown.push(got.state === 'timeout' ? 'front-desk + Try again' : got.state === 'ok' ? `plans:${got.data.plans.length}` : 'front-desk');
    return got.state;
  };
  // First attempt: the reply comes in 80 ms, the limit is 20 ms: timeout, card with Try again.
  assert.equal(await load(after(80, { plans: [{ planId: 'late' }] }), 20), 'timeout');
  assert.deepEqual(shown, ['front-desk + Try again']);
  // Two attempts in flight: the first answers late (after the second started); only the second is used.
  const first = load(after(60, { plans: [{ planId: 'old' }, { planId: 'old2' }] }), 500);
  const second = load(after(10, { plans: [{ planId: 'new' }] }), 500);   // Try again
  assert.equal(await second, 'ok');
  assert.equal(await first, 'ignored', 'the late reply never swaps the card');
  assert.deepEqual(shown, ['front-desk + Try again', 'plans:1']);
});

test('plans read: /join/ wires the timeout, the attempt number and Try again', () => {
  assert.match(JOIN, /const planReads = attempts\(\);/);
  assert.match(JOIN, /const got = await readPlansReply\(fetch, `\/api\/join\/plans\?club=\$\{n\}`, undefined, \{ onSlow \}\);/);
  assert.match(JOIN, /if \(!planReads\.current\(mine\) \|\| st\.club !== n\) return;/);
  // The slow line: only for this attempt and gym, once; removed as soon as the answer is in.
  assert.match(JOIN, /if \(!planReads\.current\(mine\) \|\| st\.club !== n \|\| box\.querySelector\('\[data-fd-slow\]'\)\) return;/);
  assert.match(JOIN, /box\.insertAdjacentHTML\('beforeend', slowLine\(clubInfo\(\)\)\);/);
  // Screen readers: one announcement, through the page's polite live region (in the page from the start).
  assert.match(JOIN, /<p class="sr-only" aria-live="polite" data-live><\/p>/);
  assert.match(JOIN, /\$\('\[data-live\]'\)\.textContent = slowLineText\(clubInfo\(\)\.phone\);/);
  // The visible line: no role, no aria-live.
  assert.ok(slowLine(DH).startsWith('<p class="fd-slow" data-fd-slow>'));
  assert.ok(!/role=|aria-live/.test(slowLine(DH)) && !/role=|aria-live/.test(slowLine(WAYNE)));
  // The live region is emptied (only of a slow sentence) at the start of every attempt and when any answer arrives.
  const loadFn = JOIN.slice(JOIN.indexOf('async function loadClubPlans('), JOIN.indexOf('async function loadClubPlans(') + 3000);
  assert.match(loadFn, /const mine = planReads\.next\(\);\s*\n\s*clearSlowLive\(\);/);
  assert.match(loadFn, /box\.querySelector\('\[data-fd-slow\]'\)\?\.remove\(\);[^\n]*\n\s*clearSlowLive\(\);/);
  assert.match(JOIN, /const next = liveAfterPlans\(now, CLUBS\.map\(\(c\) => c\.phone\)\);/);
  assert.match(JOIN, /box\.querySelector\('\[data-fd-slow\]'\)\?\.remove\(\);/);
  assert.match(JOIN, /\$\('\[data-fd-retry\]', box\)\?\.addEventListener\('click', \(\) => \{ if \(st\.club === n\) loadClubPlans\(n\); \}\);/);
  const card = frontDeskCard(DH, { place: 'join', retry: true, date: MONDAY });
  assert.ok(card.includes(`data-fd-retry>${TRY_AGAIN}</button>`) && TRY_AGAIN === 'Try again');
  // (The agreement panel's own Try again went with the panel, General Counsel 2026-12-19.)
  assert.ok(!JOIN.includes('data-terms-retry'), 'the agreement panel is gone from /join/');
  assert.ok(!frontDeskCard(DH, { place: 'join', date: MONDAY }).includes('data-fd-retry'), 'no Try again unless the read failed');
  clean(card, 'timeout card');
});

test('plans read: the 10 s slow line, counsel\'s exact words, its phone from site.ts', () => {
  assert.equal(PLANS_SLOW_MS, 10000);
  assert.equal(slowLineText('(313) 436-0043'), 'Taking longer than usual. You can also call (313) 436-0043 to join.');
  for (const g of [DH, WAYNE]) {
    const html = slowLine(g);
    assert.equal(html.replace(/<[^>]+>/g, ''), slowLineText(g.phone), g.id);
    assert.ok(html.includes(`href="tel:${g.phoneHref}"`), `${g.id}: tel digits`);
    clean(html, `${g.id} slow line`);
  }
});

// The page's rule for one gym pick, as in loadClubPlans: the slow line appears at slowMs if no answer, the answer
// (or the timeout card) replaces it, and only the latest attempt counts.
function pagePlans() {
  const reads = attempts(); const screen = [];
  const load = async (fetchFn, { ms, slowMs }) => {
    const mine = reads.next();
    screen.length = 0; screen.push('loading');
    const got = await readPlansReply(fetchFn, '/api/join/plans?club=9554', ms, { slowMs, onSlow: () => { if (reads.current(mine) && !screen.includes('slow')) screen.push('slow'); } });
    if (!reads.current(mine)) return 'ignored';
    screen.length = 0;
    if (got.state === 'ok') screen.push(`plans:${got.data.plans.length}`);
    else screen.push('front-desk', 'Try again');   // timeout, 502 or network
    return got.state;
  };
  return { load, screen };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('plans read: the slow line shows, then clears when the plans arrive', async () => {
  const p = pagePlans();
  const run = p.load(after(80, { plans: [{ planId: 'a' }] }), { ms: 400, slowMs: 20 });
  await wait(50);
  assert.deepEqual(p.screen, ['loading', 'slow'], 'the line under the placeholder, the read still going');
  assert.equal(await run, 'ok');
  assert.deepEqual(p.screen, ['plans:1'], 'the line went, the plans show');
});

test('plans read: the slow line is replaced by the card at the timeout', async () => {
  const p = pagePlans();
  const run = p.load(after(300, { plans: [] }), { ms: 60, slowMs: 20 });
  await wait(40);
  assert.deepEqual(p.screen, ['loading', 'slow']);
  assert.equal(await run, 'timeout');
  assert.deepEqual(p.screen, ['front-desk', 'Try again']);
});

test('plans read: a 502 gives the card with Try again; Try again that then succeeds shows the plans', async () => {
  const p = pagePlans();
  assert.equal(await p.load(after(0, {}, 502), { ms: 200, slowMs: 100 }), 'failed');
  assert.deepEqual(p.screen, ['front-desk', 'Try again']);
  assert.equal(await p.load(after(0, { plans: [{ planId: 'a' }, { planId: 'b' }] }), { ms: 200, slowMs: 100 }), 'ok');
  assert.deepEqual(p.screen, ['plans:2']);
});

// The live region as loadClubPlans uses it: cleared (of a slow sentence only) at each start and when an answer arrives;
// the slow tick writes the picked gym's sentence.
function pageLive() {
  const reads = attempts(); const live = { text: '' };
  const clear = () => { live.text = liveAfterPlans(live.text, [DH.phone, WAYNE.phone]); };
  const load = async (gym, fetchFn, { ms, slowMs }) => {
    const mine = reads.next(); clear();
    const got = await readPlansReply(fetchFn, '/x', ms, { slowMs, onSlow: () => { if (reads.current(mine)) live.text = slowLineText(gym.phone); } });
    if (!reads.current(mine)) return 'ignored';
    clear();
    return got.state;
  };
  return { load, live };
}

test('live region: holds the slow sentence at the tick, empty once the plans arrive', async () => {
  const p = pageLive();
  const run = p.load(DH, after(80, { plans: [] }), { ms: 400, slowMs: 20 });
  await wait(50);
  assert.equal(p.live.text, slowLineText(DH.phone));
  assert.equal(await run, 'ok');
  assert.equal(p.live.text, '');
});

test('live region: a gym switch or Try again empties it before the new read; a second slow read says it again', async () => {
  const p = pageLive();
  const first = p.load(DH, after(300, { plans: [] }), { ms: 600, slowMs: 20 });
  await wait(50);
  assert.equal(p.live.text, slowLineText(DH.phone));
  const other = p.load(WAYNE, after(200, { plans: [] }), { ms: 600, slowMs: 100 });   // gym switch
  assert.equal(p.live.text, '', 'emptied as the new read starts');
  await wait(140);
  assert.equal(p.live.text, slowLineText(WAYNE.phone), 'the other gym, said again');
  assert.equal(await other, 'ok');
  assert.equal(p.live.text, '');
  assert.equal(await first, 'ignored');
  // Try again at the same gym, slow once more: written into an empty region, so announced again.
  const again = p.load(WAYNE, after(80, { plans: [] }), { ms: 400, slowMs: 20 });
  await wait(50);
  assert.equal(p.live.text, slowLineText(WAYNE.phone));
  await again;
  assert.equal(p.live.text, '');
});

test('live region: a step label or "Creating your membership…" is never cleared by a plans read', async () => {
  for (const kept of ['Step 1 of 3 · Membership', 'Creating your membership. This can take up to a minute. Please don’t close this page.', '']) {
    assert.equal(liveAfterPlans(kept, [DH.phone, WAYNE.phone]), kept);
  }
  assert.equal(liveAfterPlans(slowLineText(WAYNE.phone), [DH.phone, WAYNE.phone]), '');
  const p = pageLive();
  p.live.text = 'Step 1 of 3 · Membership';
  assert.equal(await p.load(DH, after(5, { plans: [] }), { ms: 400, slowMs: 300 }), 'ok');
  assert.equal(p.live.text, 'Step 1 of 3 · Membership');
  // The two other writers in join.astro still write their own text.
  assert.match(JOIN, /\$\('\[data-live\]'\)\.textContent = label \|\| h\?\.textContent \|\| '';/);
  assert.match(JOIN, /\$\('\[data-live\]'\)\.textContent = 'Creating your membership\. This can take up to a minute\. Please don’t close this page\.';/);
});

test('plans read: a slow line from an older attempt never shows on a newer one', async () => {
  const p = pagePlans();
  const old = p.load(after(200, { plans: [] }), { ms: 400, slowMs: 30 });   // would go slow at 30 ms
  const fresh = p.load(after(5, { plans: [{ planId: 'x' }] }), { ms: 400, slowMs: 300 });
  assert.equal(await fresh, 'ok');
  await wait(60);   // past the old attempt's slow mark
  assert.deepEqual(p.screen, ['plans:1'], 'no stale slow line');
  assert.equal(await old, 'ignored');
  assert.deepEqual(p.screen, ['plans:1']);
});

test('front desk: no "coming soon" anywhere in the join page, join-flow or the front-desk sources', () => {
  for (const p of ['../src/pages/join.astro', '../server/join-flow.mjs', '../src/lib/join-flow.mjs', '../src/lib/front-desk.mjs',
    '../src/lib/join-prices.ts', '../src/components/AbcPlanPicker.astro']) {
    assert.ok(!/coming soon/i.test(read(p)), `${p}: "coming soon"`);
  }
});

test('front desk: the CTO import-list nit is fixed (a space after every comma)', () => {
  assert.ok(!/errorAfterTerms,familyAdultsOff/.test(JOIN));
});

test('front desk: the membership picker switches on frontDeskOn(prices), hides price, fees and Who, and calls instead of joining', () => {
  assert.match(PICKER, /const fd = frontDeskOn\(prices\);/);
  assert.match(PICKER, /\[data-who-set\]'\)!\.hidden = fd;/);
  assert.match(PICKER, /\[data-sum-fees\]'\)!\.hidden = fd;/);
  assert.match(PICKER, /if \(fd\) \{ sumPrice\.hidden = true; sumTerm\.hidden = true;/);
  assert.match(PICKER, /callMode\(join, fd, gym,/);                       // the picker button: no link into /join/
  assert.match(PICKER, /if \(bar && bar0\) callMode\(bar, fd, gym,/);     // the phone bar: "Call to join" for the selected gym
  assert.match(PICKER, /a\.href = telHref\(gyms\[gym\]\); a\.textContent = CALL_TO_JOIN;/);
});

test('front desk: /join/ shows the card for 0 plans, a blocked gym or a failed load (no plan kind, Who and Continue hidden), and both cards when neither gym has prices', () => {
  assert.match(JOIN, /const nothing = plans\.length === 0;/);   // the New Year waitlist is no plan (2026-12-19)
  assert.match(JOIN, /if \(nothing\) \{ frontDeskHere\('join_front_desk'\); return; \}/);
  assert.match(JOIN, /if \(data\.blocked\) \{ lead\(''\); frontDeskHere\(/);   // the offer never leads a blocked gym (2026-12-28)
  assert.match(JOIN, /if \(got\.state === 'timeout' \|\| !data\) \{/);
  assert.match(JOIN, /\(\$\('\[data-who-wrap\]'\) as HTMLElement\)\.hidden = true;/);
  assert.match(JOIN, /\$\('\[data-sample\]'\)\.hidden = true;/);          // no sample-price note beside it
  assert.match(JOIN, /box\.innerHTML = frontDeskCard\(c, \{ place: 'join', retry: Boolean\(opts\.retry\) \}\);/);
  // Try again only when the read itself failed (timeout, 502, network): exactly this one call passes retry (CTO).
  const retryCalls = JOIN.match(/frontDeskHere\([^)]*retry: true[^)]*\)/g) || [];
  assert.deepEqual(retryCalls, ["frontDeskHere(got.state === 'timeout' ? 'join_front_desk_timeout' : 'join_front_desk_load_error', { retry: true })"]);
  // 0 plans and a blocked gym: no Try again.
  const all = JOIN.match(/frontDeskHere\([^)]*\)/g) || [];
  assert.deepEqual(all.filter((c) => !c.includes('retry')).sort(), ["frontDeskHere('join_front_desk')", "frontDeskHere('join_front_desk_blocked')"]);
  assert.match(JOIN, /box\.innerHTML = kindAtDeskCard\(whoLabel\(\), c\);/);
  assert.match(JOIN, /if \(st\.club \|\| !all\.every\(\(p\) => frontDeskOn\(p\)\)\) return;/);
  assert.match(JOIN, /both\.innerHTML = frontDeskBoth\(/);
  assert.match(JOIN, /\$\('\[data-fd-both\]'\)\.hidden = true;/);       // a gym picked: the two cards go
});

test('front desk: /join/ looks the same picked or not (not error red), and the both-gyms state has no Next button', () => {
  // The plans box (.offer) is small accent text; the card overrides both for itself and its lines.
  assert.match(JOIN, /\.join-page \.front-desk \{ font-size: var\(--t-16, 1rem\); color: var\(--fg\); \}/);
  assert.match(JOIN, /\.join-page \.front-desk \.fd-line \{ font-size: var\(--t-16, 1rem\); color: var\(--fg\); \}/);
  assert.match(JOIN, /\.join-page \.front-desk \.fd-hours \{[^}]*color: var\(--fg-2\)/);
  const both = JOIN.slice(JOIN.indexOf('both.hidden = false;'), JOIN.indexOf('both.hidden = false;') + 400);
  assert.match(both, /\(\$\('\[data-primary="plan"\]'\)\.closest\('\.actions'\) as HTMLElement\)\.hidden = true;/);
  assert.match(both, /\[data-mbar\]/);
});

// After a build only: the built join page and every script it can load carry no "coming soon".
const MODE = process.env.HYPE_BUILD; const DIST = process.env.HYPE_DIST || 'dist';
test('built site: no "coming soon" in /join/ or any script', { skip: !MODE && 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' }, () => {
  const page = join(DIST, 'join', 'index.html');
  if (existsSync(page)) assert.ok(!/coming soon/i.test(readShipped(page)), 'dist/join/index.html');
  const astro = join(DIST, '_astro');
  assert.ok(existsSync(astro), `${astro} is missing: build first`);
  for (const f of readdirSync(astro).filter((n) => n.endsWith('.js'))) {
    assert.ok(!/coming soon/i.test(readFileSync(join(astro, f), 'utf8')), `_astro/${f}`);
  }
});
