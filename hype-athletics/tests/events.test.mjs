// "Next at HYPE" LeagueApps reader (server/events.js, server/events-shape.mjs): the CTO's and counsel's conditions,
// against synthetic responses only (no real key, no network). Field names follow the UNVERIFIED table in events.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseProgram, priceText, cleanText, startDay, readSite, runEvents, serveEvents, programList,
  TIMEOUT_MS, STALE_MS, EVENTS_CRON, LA_API, HIDDEN_LA_IDS, shown,
} from '../server/events.js';
import { readFileSync } from 'node:fs';
import { SITES, laLink, checkEvents, checkItem, MAX_ITEMS, laIdOf, laIdFor, mergeEvents, priceMismatches } from '../server/events-shape.mjs';
import { TX_FEE_WORDS, TX_FEE_WORDS_ONLINE, feeLine, feeParts } from '../src/lib/fee-text.mjs';
import { metaDescription, META_MAX } from '../src/lib/program-meta.mjs';

const NOW = new Date('2026-12-17T15:00:00Z');     // 10 AM in Detroit
const DAY = 24 * 3600 * 1000;
const raw = (o = {}) => ({
  programId: 5114207, name: 'Winter Break Basketball Camp', startTime: '2026-12-21T13:45:00Z', type: 'CAMP',
  price: 125, state: 'LIVE', description: 'SECRET DESCRIPTION TEXT', url: 'https://evil.example/steal', ...o,
});
const kv = (init = {}) => {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return { m, async get(k, o) { const v = m.get(k); return v === undefined ? null : o && o.type === 'json' ? JSON.parse(v) : v; }, async put(k, v) { m.set(k, v); } };
};
const ok = (body) => async () => ({ status: 200, json: async () => body });
const env = (o = {}) => ({ LEAGUEAPPS_EVENTS_ENABLED: 'true', LEAGUEAPPS_EVENTS_SHOW: 'true', EVENTS: kv(), ...o });
const get = (headers = {}, method = 'GET') => new Request('https://hypeathletics.xrev.co/api/events', { method, headers: { 'sec-fetch-site': 'same-origin', ...headers } });

test('sites: a fixed table, Dearborn Heights 55429 and Wayne 55430, each on its own host', () => {
  assert.deepEqual(SITES.map((s) => [s.id, s.gym, s.host]), [
    ['55429', 'dearborn-heights', 'hypedearborn.leagueapps.com'], ['55430', 'wayne', 'hypewayne.leagueapps.com']]);
  assert.equal(EVENTS_CRON, '0 10 * * *');
  assert.equal(TIMEOUT_MS, 10000);
  assert.equal(STALE_MS, 2 * DAY);
});

test('one program: only the five listing fields; no description, no link from the source', () => {
  const it = parseProgram(raw());
  assert.deepEqual(it, { id: '5114207', kind: 'camps', title: 'Winter Break Basketball Camp', start: '2026-12-21', fee: '$125' });
  assert.ok(!JSON.stringify(it).includes('SECRET'), 'description copied');
  assert.ok(!JSON.stringify(it).includes('evil'), 'source link copied');
});

test('links are rebuilt per site on that site\'s exact host from the numeric id; anything else gives none', () => {
  assert.equal(laLink('dearborn-heights', 'camps', '5114207'), 'https://hypedearborn.leagueapps.com/camps/5114207');
  assert.equal(laLink('wayne', 'leagues', '42'), 'https://hypewayne.leagueapps.com/leagues/42');
  assert.equal(laLink('belle-isle', 'camps', '1'), null);
  assert.equal(laLink('wayne', 'programs', '1'), null);
  assert.equal(laLink('wayne', 'camps', '1/../../x'), null);
  assert.equal(laLink('wayne', 'camps', 'javascript:alert(1)'), null);
});

test('title: mechanical cleanup only (entities, spaces); markup, empty or over 120 characters skips the item', () => {
  assert.equal(parseProgram(raw({ name: '  Daddy &amp; Daughter   Night ' })).title, 'Daddy & Daughter Night');
  assert.equal(parseProgram(raw({ name: '<script>alert(1)</script>Camp' })), null);
  assert.equal(parseProgram(raw({ name: '&lt;b&gt;Camp' })), null);
  assert.equal(parseProgram(raw({ name: '' })), null);
  assert.equal(parseProgram(raw({ name: 'x'.repeat(121) })), null);
  assert.equal(parseProgram(raw({ name: 'x'.repeat(120) })).title.length, 120);
  assert.equal(cleanText(42), null);
});

test('price: copied exactly as the source gives it ($N or $N.NN, never reformatted); a free program is listed with no price (Free held); anything else skips the item', () => {
  assert.equal(priceText({ price: 125 }), '$125');
  assert.equal(priceText({ price: 12.75 }), '$12.75');
  assert.equal(priceText({ price: 12.5 }), null, 'not padded to $12.50');
  assert.equal(priceText({ price: '$30' }), '$30');
  assert.equal(priceText({ price: '45.00' }), '$45.00');
  assert.equal(priceText({ price: '45' }), '$45');
  assert.equal(priceText({ price: '$45.5' }), null);
  assert.equal(priceText({ price: 'Free' }), 'Free');
  assert.equal(priceText({ free: true, price: 0 }), 'Free');
  for (const p of [0, -5, 12.345, '10-20', '$10+', 'call', null, undefined, NaN, 1e6]) assert.equal(priceText({ price: p }), null, String(p));
  assert.equal(parseProgram(raw({ price: 0 })), null, 'a zero price is not "Free"');
  // "Free" is held (2026-12-17, until Jamal answers): a program the source marks free is listed with no price.
  assert.equal(parseProgram(raw({ price: 'FREE' })).fee, null);
  assert.equal(parseProgram(raw({ free: true, price: 0 })).fee, null);
  assert.ok(!/free/i.test(JSON.stringify(parseProgram(raw({ name: 'Camp', price: 'Free' })))), 'Free reached an item');
  assert.equal(parseProgram(raw({ price: undefined })), null);
  // Fields we never invent: missing id, type, start each skip.
  for (const k of ['programId', 'name', 'startTime', 'type']) assert.equal(parseProgram(raw({ [k]: undefined })), null, k);
});

test('kind and state: only LEAGUE, CAMP, EVENT; only LIVE or UPCOMING; private or deleted skipped', () => {
  assert.equal(parseProgram(raw({ type: 'LEAGUE' })).kind, 'leagues');
  assert.equal(parseProgram(raw({ type: 'event' })).kind, 'events');
  assert.equal(parseProgram(raw({ type: 'CLINIC' })), null);
  assert.equal(parseProgram(raw({ state: 'UPCOMING' })).kind, 'camps');
  assert.equal(parseProgram(raw({ state: 'DRAFT' })), null);
  assert.equal(parseProgram(raw({ state: 'COMPLETED' })), null);
  assert.equal(parseProgram(raw({ private: true })), null);
});

test('start: an ISO date, an ISO time (as the Detroit date) or epoch ms; anything else skips', () => {
  assert.equal(startDay('2027-01-11'), '2027-01-11');
  assert.equal(startDay('2027-01-11T03:00:00Z'), '2027-01-10');   // 10 PM the night before in Detroit
  assert.equal(startDay(Date.parse('2027-01-11T18:00:00Z')), '2027-01-11');
  assert.equal(startDay('Jan 11'), null);
  assert.equal(startDay(20270111), null);
});

test('read: a parse failure skips that item only; past items dropped; 200 at most; sorted by date', async () => {
  const bad = {}; Object.defineProperty(bad, 'programId', { enumerable: true, get() { throw new Error('boom'); } });
  const list = [raw({ programId: 1, startTime: '2026-12-01' }), bad, raw({ programId: 2, startTime: '2027-01-05' }), raw({ programId: 3, startTime: '2026-12-20' })];
  const r = await readSite({ LEAGUEAPPS_KEY_55429: 'k' }, SITES[0], { fetchImpl: ok({ programs: list }), now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((x) => x.id), ['3', '2']);
  assert.equal(r.skipped, 1);
  const many = Array.from({ length: 450 }, (_, i) => raw({ programId: 1000 + i, startTime: '2027-02-01' }));
  const r2 = await readSite({ LEAGUEAPPS_KEY_55429: 'k' }, SITES[0], { fetchImpl: ok(many), now: NOW });
  assert.equal(r2.items.length, MAX_ITEMS);
});

test('hidden listings: 5259743 (still the cooking class) is dropped when read and when a saved list is served', async () => {
  assert.deepEqual([...HIDDEN_LA_IDS], ['5259743']);
  const list = [raw({ programId: 5259743, name: 'Daddy & Daughter: Whisking Up Memories', startTime: '2027-01-11', price: 'Free' }), raw({ programId: 7, startTime: '2027-01-05' })];
  const r = await readSite({ LEAGUEAPPS_KEY_55429: 'k' }, SITES[0], { fetchImpl: ok(list), now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((x) => x.id), ['7']);
  assert.equal(r.skipped, 0, 'a hidden listing is not counted as a parse failure');
  // Only the hidden one: an empty good read, not "none parsed".
  const only = await readSite({ LEAGUEAPPS_KEY_55429: 'k' }, SITES[0], { fetchImpl: ok([list[0]]), now: NOW });
  assert.deepEqual([only.ok, only.items], [true, []]);
  // A list saved before the id was hidden: dropped on the way out too.
  const e = env({ LEAGUEAPPS_KEY_55429: 'k', EVENTS: kv({ 'site:55429': { readAt: new Date(+NOW - 3600e3).toISOString(), items: [
    { id: '5259743', kind: 'camps', title: 'Daddy & Daughter', start: '2027-01-11', fee: null },
    { id: '7', kind: 'camps', title: 'Camp', start: '2027-01-05', fee: '$125' }] } }) });
  const body = await (await serveEvents(get(), e, { now: NOW })).json();
  assert.deepEqual(body.sites['dearborn-heights'].map((x) => x.id), ['7']);
  // The id as a number is hidden the same (CTO, 2026-12-18). Checked on shown() itself: the saved-list check
  // (checkItem) already refuses a numeric id, so a serve test would pass without it.
  assert.equal(shown({ id: 5259743, title: 'x' }), false);
  assert.equal(shown({ id: '5259743' }), false);
  assert.equal(shown({ id: 7 }), true);
  assert.equal(shown({ id: '52597430' }), true, 'only the exact id');
  assert.equal(shown(null), false);
  // Kept out of the module the page bundles (src/lib/events-shape.mjs re-exports server/events-shape.mjs).
  const shared = readFileSync(new URL('../server/events-shape.mjs', import.meta.url), 'utf8');
  assert.ok(!shared.includes('5259743'), 'the hidden id is in the module bundled into the page');
});

test('read: the request goes to the site\'s own address with the key in la-api-key and a 10-second timeout; key never in the result', async () => {
  let seen;
  const r = await readSite({ LEAGUEAPPS_KEY_55430: ' secret-key ' }, SITES[1], { fetchImpl: async (url, init) => { seen = { url, init }; return { status: 200, json: async () => [raw()] }; }, now: NOW });
  assert.equal(seen.url, `${LA_API}/55430/programs/current`);
  assert.equal(seen.init.headers['la-api-key'], 'secret-key');
  assert.ok(seen.init.signal instanceof AbortSignal);
  assert.ok(!JSON.stringify(r).includes('secret-key'));
});

test('read failures: no key, 403, timeout, bad JSON, wrong shape, nothing parseable: each a failed read, never a throw', async () => {
  const s = SITES[0];
  assert.equal((await readSite({}, s, { fetchImpl: ok([]) })).error, 'no_key');
  const k = { LEAGUEAPPS_KEY_55429: 'k' };
  assert.equal((await readSite(k, s, { fetchImpl: async () => ({ status: 403, json: async () => ({}) }) })).error, 'http_403');
  assert.equal((await readSite(k, s, { fetchImpl: async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; } })).error, 'timeout');
  assert.equal((await readSite(k, s, { fetchImpl: async () => ({ status: 200, json: async () => { throw new SyntaxError('x'); } }) })).error, 'bad_json');
  assert.equal((await readSite(k, s, { fetchImpl: ok({ nope: 1 }) })).error, 'bad_shape');
  const wrongFields = [{ id: 1, title: 'Camp', date: '2027-01-01' }, { id: 2, title: 'League', date: '2027-01-02' }];
  const r = await readSite(k, s, { fetchImpl: ok(wrongFields), now: NOW });
  assert.equal(r.error, 'none_parsed');
  assert.deepEqual(r.shape.item, ['date', 'id', 'title'], 'field names (never values) are kept for checking');
  assert.equal(programList({ results: [] }).length, 0);
});

test('two sites: only 55429 keyed gives automatic Dearborn Heights rows and null for Wayne (the hand-kept list)', async () => {
  const e = env({ LEAGUEAPPS_KEY_55429: 'k' });
  const st = await runEvents(e, { fetchImpl: ok([raw()]), now: NOW });
  assert.deepEqual(Object.keys(st.sites).sort(), ['55429', '55430'], 'the status names both sites');
  assert.equal(st.sites['55429'].ok, true);
  assert.equal(st.sites['55429'].count, 1);
  assert.equal(st.sites['55430'].keyed, false);
  assert.equal(st.sites['55430'].ok, false);
  const body = await (await serveEvents(get(), e, { now: NOW })).json();
  assert.equal(body.sites['dearborn-heights'].length, 1);
  assert.equal(body.sites.wayne, null);
});

test('two sites: a 403 on one site neither empties nor stales the other; the failing site keeps its last good list for 2 days', async () => {
  const yesterday = new Date(NOW - DAY).toISOString();
  const e = env({
    LEAGUEAPPS_KEY_55429: 'k1', LEAGUEAPPS_KEY_55430: 'k2',
    EVENTS: kv({ 'site:55430': { readAt: yesterday, items: [{ id: '9', kind: 'leagues', title: 'Wayne League', start: '2027-01-10', fee: '$50' }] } }),
  });
  const fetchImpl = async (url) => (url.includes('/55430/') ? { status: 403, json: async () => ({}) } : { status: 200, json: async () => [raw()] });
  const st = await runEvents(e, { fetchImpl, now: NOW });
  assert.equal(st.sites['55429'].ok, true);
  assert.equal(st.sites['55430'].ok, false);
  assert.equal(st.sites['55430'].error, 'http_403');
  let body = await (await serveEvents(get(), e, { now: NOW })).json();
  assert.equal(body.sites['dearborn-heights'].length, 1);
  assert.deepEqual(body.sites.wayne.map((x) => x.id), ['9'], 'the last good Wayne list is kept');
  // Three days on with no good Wayne read: Wayne goes back to null; Dearborn Heights (read today) is unaffected.
  body = await (await serveEvents(get(), e, { now: new Date(+NOW + 3 * DAY - 3600 * 1000) })).json();
  assert.equal(body.sites.wayne, null);
});

test('serve: GET only, same origin only, nothing unless switched on, nothing for a site whose key is gone, past items dropped', async () => {
  const saved = { 'site:55429': { readAt: NOW.toISOString(), items: [
    { id: '1', kind: 'camps', title: 'Past', start: '2026-12-01', fee: '$5' }, { id: '2', kind: 'camps', title: 'Next', start: '2026-12-20', fee: '$5' }] } };
  const e = env({ LEAGUEAPPS_KEY_55429: 'k', EVENTS: kv(saved) });
  assert.equal((await serveEvents(get({}, 'POST'), e, { now: NOW })).status, 405);
  assert.equal((await serveEvents(get({}, 'HEAD'), e, { now: NOW })).status, 405);
  assert.equal((await serveEvents(get({ origin: 'https://evil.example' }), e, { now: NOW })).status, 403);
  assert.equal((await serveEvents(get({ 'sec-fetch-site': 'cross-site' }), e, { now: NOW })).status, 403);
  const res = await serveEvents(get(), e, { now: NOW });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).sites['dearborn-heights'].map((x) => x.id), ['2']);
  for (const off of [{ LEAGUEAPPS_EVENTS_SHOW: '' }, { LEAGUEAPPS_EVENTS_ENABLED: '' }, { EVENTS: undefined }, { LEAGUEAPPS_KEY_55429: '' }]) {
    const body = await (await serveEvents(get(), { ...e, ...off }, { now: NOW })).json();
    assert.deepEqual(body.sites, { 'dearborn-heights': null, wayne: null }, JSON.stringify(off));
  }
  // The reader does nothing when switched off.
  assert.equal(await runEvents({ ...e, LEAGUEAPPS_EVENTS_ENABLED: '' }, { fetchImpl: ok([]), now: NOW }), null);
});

test('page check: a bad reply keeps both hand-kept lists; a bad item is dropped on its own; markup never gets through', () => {
  assert.deepEqual(checkEvents(null), { 'dearborn-heights': null, wayne: null });
  assert.deepEqual(checkEvents({ sites: { wayne: 'x' } }), { 'dearborn-heights': null, wayne: null });
  assert.equal(checkEvents({ sites: { wayne: Array(201).fill({}) } }).wayne, null);
  const good = { id: '1', kind: 'camps', title: 'Camp', start: '2027-01-01', fee: '$5' };
  const noPrice = { ...good, id: '2', fee: null };
  const got = checkEvents({ sites: { 'dearborn-heights': [good, noPrice, { ...good, title: '<img src=x onerror=alert(1)>' }, { ...good, url: 'https://evil.example' }, { ...good, fee: '$0' }, { ...good, fee: 'Free' }, { ...good, fee: undefined }] } });
  assert.deepEqual(got['dearborn-heights'], [good, noPrice], 'Free is never accepted from the reply; null (no price) is');
  assert.equal(checkItem({ ...good, kind: 'javascript' }), null);
});

// Merge, never replace (CTO, 2026-12-17).
test('laIdOf: the LeagueApps id from a hand-kept link, only on that gym\'s own host', () => {
  assert.equal(laIdOf('https://hypedearborn.leagueapps.com/camps/5114207-winter-break-basketball-camp-session-1', 'dearborn-heights'), '5114207');
  assert.equal(laIdOf('https://hypedearborn.leagueapps.com/leagues/basketball/5165234-premier-winter-basketball-league-2027-boys-varsity-6th-8th-grade', 'dearborn-heights'), '5165234');
  assert.equal(laIdOf('https://hypedearborn.leagueapps.com/events/5244188-saad-soccer-train--play-mondays', 'dearborn-heights'), '5244188');
  assert.equal(laIdOf('https://hypewayne.leagueapps.com/events/4747181-karate', 'wayne'), '4747181');
  assert.equal(laIdOf('https://hypewayne.leagueapps.com/events/4747181-karate', 'dearborn-heights'), null, 'the other gym\'s host');
  assert.equal(laIdOf('https://www.michiganacademy.com/hype-athletics-center-wayne/', 'wayne'), null);
  assert.equal(laIdOf('https://evil.example/camps/5114207-x', 'dearborn-heights'), null);
  assert.equal(laIdOf(undefined, 'wayne'), null);
});

// Registration-off programs keep their LeagueApps id with no link (CTO, 2026-12-17).
test('laIdFor: an explicit laId on a program with no link, else the id in its link', () => {
  const DH = 'https://hypedearborn.leagueapps.com/camps/';
  assert.equal(laIdFor({ registerOff: true, laId: '5184588' }, 'dearborn-heights'), '5184588');
  assert.equal(laIdFor({ url: DH + '5114207-x' }, 'dearborn-heights'), '5114207');
  assert.equal(laIdFor({ url: DH + '5114207-x', laId: '5184588' }, 'dearborn-heights'), null, 'a laId beside a link is refused');
  assert.equal(laIdFor({ laId: 5184588 }, 'dearborn-heights'), null, 'only a string');
  assert.equal(laIdFor({ laId: '518' }, 'dearborn-heights'), null, '4 to 12 digits');
  assert.equal(laIdFor({ laId: '5184588-x' }, 'dearborn-heights'), null);
  assert.equal(laIdFor({}, 'dearborn-heights'), null);
  assert.equal(laIdFor(null, 'dearborn-heights'), null);
});

test('merge: a registration-off program known by its laId is neither added back nor priced when the reader returns it', () => {
  const it = (id, fee) => ({ id, kind: 'camps', title: 'T' + id, start: '2027-02-03', fee });
  const programs = [
    { slug: 'fundamental', location: 'dearborn-heights', registerOff: true, laId: '5184588', fee: '$60' },
    { slug: 'premier-winter', location: 'dearborn-heights', registerOff: true, laId: '5063232', fee: '$225' },
    { slug: 'open', location: 'dearborn-heights', url: 'https://hypedearborn.leagueapps.com/camps/5184653-x', fee: '$100' },
  ];
  // The known list, built the way the home block builds it.
  const known = { 'dearborn-heights': programs.map((p) => laIdFor(p, 'dearborn-heights')).filter(Boolean), wayne: [] };
  assert.deepEqual(known['dearborn-heights'], ['5184588', '5063232', '5184653']);
  // Closed programs are not shown as rows; the open one is.
  const hand = [{ gym: 'dearborn-heights', id: '5184653', fee: '$100', tx: false }];
  const plan = mergeEvents(hand, known, { 'dearborn-heights': [it('5184588', '$60'), it('5063232', '$250'), it('5184653', '$100'), it('5999999', '$5')], wayne: [] });
  assert.deepEqual(plan.add.map((x) => x.item.id), ['5999999'], 'only the unknown item is added');
  assert.deepEqual(plan.price, [], 'no closed program is priced');
  // Without the laId (link removed, no id), the closed program would come back: the case this guards.
  const bare = mergeEvents(hand, { 'dearborn-heights': ['5184653'], wayne: [] }, { 'dearborn-heights': [it('5184588', '$60')], wayne: [] });
  assert.deepEqual(bare.add.map((x) => x.item.id), ['5184588']);
});

test('merge: a match keeps the hand-kept item and only its price follows LeagueApps; unmatched reader items are added; nothing is removed', () => {
  const it = (id, fee) => ({ id, kind: 'camps', title: 'T' + id, start: '2027-01-10', fee });
  const hand = [
    { gym: 'dearborn-heights', id: '100', fee: '$125' },   // 0: LeagueApps agrees
    { gym: 'dearborn-heights', id: '200', fee: '$100' },   // 1: LeagueApps has another price
    { gym: 'dearborn-heights', id: '300', fee: '$60' },    // 2: LeagueApps gives no readable price, or says free
    { gym: 'dearborn-heights', id: '400', fee: null },     // 3: Daddy & Daughter: no price, LeagueApps says free
    { gym: 'dearborn-heights', id: '500', fee: '$30' },    // 4: the read skipped it
    { gym: 'dearborn-heights', id: null, fee: null },      // 5: no LeagueApps link (pickleball)
    { gym: 'wayne', id: '900', fee: '$45' },               // 6: Wayne, whose part is null
  ];
  const known = { 'dearborn-heights': ['100', '200', '300', '400', '500', '600'], wayne: ['900'] };
  const byGym = { 'dearborn-heights': [it('100', '$125'), it('200', '$110'), it('300', null), it('400', null), it('600', '$5'), it('700', '$9')], wayne: null };
  const plan = mergeEvents(hand, known, byGym);
  // Prices: only where the shown price changes; the reader's exact price, or none. Never the hand-typed one kept.
  assert.deepEqual(plan.price, [{ index: 1, fee: '$110', tx: false }, { index: 2, fee: null, tx: false }]);
  // Added: only 700. 600 is a hand-kept program not shown here, so it is not added twice; Wayne is untouched.
  assert.deepEqual(plan.add.map((x) => [x.gym, x.item.id]), [['dearborn-heights', '700']]);
  // Nothing hand-kept is ever removed: the plan has no removals at all.
  assert.deepEqual(Object.keys(plan).sort(), ['add', 'price']);
  // Daddy & Daughter: once LeagueApps carries a real price, that price shows.
  assert.deepEqual(mergeEvents(hand, known, { 'dearborn-heights': [it('400', '$35')] }).price, [{ index: 3, fee: '$35', tx: false }]);
  // A gym that comes back null changes nothing; an empty list adds nothing and removes nothing.
  assert.deepEqual(mergeEvents(hand, known, { 'dearborn-heights': null, wayne: null }), { price: [], add: [] });
  assert.deepEqual(mergeEvents(hand, known, { 'dearborn-heights': [], wayne: [] }), { price: [], add: [] });
  // The other gym's list never matches or prices this gym's items.
  assert.deepEqual(mergeEvents(hand, known, { wayne: [it('200', '$1')] }).price, []);
  assert.deepEqual(mergeEvents(hand, known, { wayne: [it('200', '$1')] }).add.map((x) => x.gym), ['wayne']);
});

// Price mismatches between programs.ts and the saved read (CTO, 2026-12-17).
test('price check: lists every hand fee that differs from LeagueApps, with its note; unread programs listed apart', () => {
  const DHU = 'https://hypedearborn.leagueapps.com/camps/';
  const WU = 'https://hypewayne.leagueapps.com/events/';
  const it = (id, fee) => ({ id, kind: 'camps', title: 'T' + id, start: '2027-01-10', fee });
  // Real LeagueApps ids have 4 to 12 digits (laIdOf); these are 7.
  const programs = [
    { slug: 'same', location: 'dearborn-heights', url: DHU + '5000100-a', fee: '$125' },
    { slug: 'other-price', location: 'dearborn-heights', url: DHU + '5000200-b', fee: '$100' },
    { slug: 'noted', location: 'dearborn-heights', url: DHU + '5000300-c', fee: '$40', feeNote: '/month' },
    { slug: 'la-free', location: 'dearborn-heights', url: DHU + '5000400-d', fee: '$60' },
    { slug: 'hand-none', location: 'dearborn-heights', url: DHU + '5000500-e' },
    { slug: 'both-none', location: 'dearborn-heights', url: DHU + '5000600-f' },
    { slug: 'not-read', location: 'dearborn-heights', url: DHU + '5000700-g', fee: '$9' },
    { slug: 'no-link', location: 'dearborn-heights', fee: '$5' },
    { slug: 'wayne-unread-gym', location: 'wayne', url: WU + '5000800-h', fee: '$45' },
  ];
  const byGym = { 'dearborn-heights': [it('5000100', '$125'), it('5000200', '$110'), it('5000300', '$45'), it('5000400', null), it('5000500', '$30'), it('5000600', null)], wayne: null };
  const { mismatch, unread } = priceMismatches(programs, byGym);
  assert.deepEqual(mismatch, [
    { slug: 'other-price', gym: 'dearborn-heights', id: '5000200', hand: '$100', note: null, leagueapps: '$110' },
    { slug: 'noted', gym: 'dearborn-heights', id: '5000300', hand: '$40', note: '/month', leagueapps: '$45' },
    { slug: 'la-free', gym: 'dearborn-heights', id: '5000400', hand: '$60', note: null, leagueapps: null },
    { slug: 'hand-none', gym: 'dearborn-heights', id: '5000500', hand: null, note: null, leagueapps: '$30' },
  ]);
  // Not read: the Dearborn Heights program missing from its gym's read. The Wayne program is not listed, because
  // Wayne had no read (null), so nothing there is compared.
  assert.deepEqual(unread, [{ slug: 'not-read', gym: 'dearborn-heights', id: '5000700' }]);
  // Once Wayne has a read, its program is compared (5000800 differs) and listed.
  const withWayne = { ...byGym, wayne: [it('5000800', '$50')] };
  assert.deepEqual(priceMismatches(programs, withWayne).mismatch.map((x) => [x.slug, x.hand, x.leagueapps]).slice(-1), [['wayne-unread-gym', '$45', '$50']]);
  // The same id on the other gym's host never matches: a Wayne program with a Dearborn Heights link has no id.
  assert.deepEqual(priceMismatches([{ slug: 'x', location: 'wayne', url: DHU + '5000800-b', fee: '$1' }], withWayne), { mismatch: [], unread: [], txFee: [] });
});

// The transaction-fee note (counsel and CTO, 2026-12-17).
test('fee text: counsel\'s exact words beside the amount, a "/month" unit kept with the amount, the rest after', () => {
  assert.equal(TX_FEE_WORDS, '+ transaction fee at checkout');
  assert.equal(feeLine('$125', undefined, true), '$125 + transaction fee at checkout');
  assert.equal(feeLine('$125', undefined, false), '$125');
  assert.equal(feeLine('$125'), '$125', 'no flag, no note');
  assert.equal(feeLine('$80', '/month · uniform extra', true), '$80/month + transaction fee at checkout · uniform extra');
  assert.equal(feeLine('$80', '/month', true), '$80/month + transaction fee at checkout');
  assert.equal(feeLine('$175', '$25 sibling discount', false), '$175 · $25 sibling discount');
  assert.equal(feeLine(undefined, '/month', true), null);
  assert.equal(feeLine('$80', '/month', 'yes'), '$80/month', 'only a real true sets the note');
  assert.deepEqual(feeParts('$80', '/month · uniform extra', true),
    { amount: '$80/month', tx: true, words: '+ transaction fee at checkout', rest: 'uniform extra' });
  assert.deepEqual(feeParts('$80', '/month', false), { amount: '$80/month', tx: false, words: '', rest: '' });
});

test('fee text: front-desk programs say "at online checkout"; the flag still decides whether any words show', () => {
  assert.equal(TX_FEE_WORDS_ONLINE, '+ transaction fee at online checkout');
  assert.equal(feeLine('$80', '/month · uniform extra', true, true), '$80/month + transaction fee at online checkout · uniform extra');
  assert.equal(feeLine('$95', '/month', true, true), '$95/month + transaction fee at online checkout');
  assert.equal(feeLine('$95', '/month', false, true), '$95/month', 'front desk without the flag: no words');
  assert.equal(feeLine('$100', undefined, true, false), '$100 + transaction fee at checkout');
  assert.equal(feeLine('$100', undefined, true, 'yes'), '$100 + transaction fee at checkout', 'only a real true is front desk');
});

test('fee text: a drop-in amount in a flagged note takes "+ transaction fee"; other note parts never do', () => {
  assert.equal(feeLine('$250', '12 sessions · $40 drop-in', true),
    '$250 + transaction fee at checkout · 12 sessions · $40 drop-in + transaction fee');
  assert.equal(feeLine('$250', 'winter pass · $40 drop-in', true),
    '$250 + transaction fee at checkout · winter pass · $40 drop-in + transaction fee');
  assert.equal(feeLine('$250', '12 sessions · $40 drop-in', false), '$250 · 12 sessions · $40 drop-in', 'no flag: drop-in unchanged');
  assert.equal(feeLine('$360', 'package · first session free', true), '$360 + transaction fee at checkout · package · first session free');
  assert.equal(feeLine('$175', '$25 sibling discount', true), '$175 + transaction fee at checkout · $25 sibling discount', 'only drop-in amounts');
});

// The home block rebuilds a row's price from feeParts with the row's own note when only the flag flips (CTO,
// 2026-12-17), so no piece that depends on the flag can be left behind.
test('fee text: a flag flip on the same price leaves no fee words anywhere, drop-in included; and back again', () => {
  const NOTE = '12 sessions · $40 drop-in';
  const off = feeParts('$250', NOTE, false);
  assert.ok(![off.amount, off.words, off.rest].join(' ').includes('transaction fee'), 'flag off: no words in any piece');
  assert.equal(off.rest, NOTE, 'flag off: the note exactly as kept by hand');
  const on = feeParts('$250', NOTE, true);
  assert.equal(on.words, TX_FEE_WORDS);
  assert.equal(on.rest, '12 sessions · $40 drop-in + transaction fee');
  // Front desk, flipped on and off: the right words or none.
  assert.equal(feeParts('$80', '/month · uniform extra', true, true).words, TX_FEE_WORDS_ONLINE);
  assert.equal(feeParts('$80', '/month · uniform extra', false, true).words, '');
});

test('meta description: whole pieces only, fee line first, at most 160 characters', () => {
  const head = 'Saad Soccer Train & Play Mondays at HYPE Athletics Dearborn Heights.';
  const fee = '$250 + transaction fee at checkout · 12 sessions · $40 drop-in + transaction fee';
  const facts = [fee, 'Ages 4–7 · 8–12', 'Mondays', '5–6 PM (4–7) · 6–7 PM (8–12)', 'Nov 30, 2026 – Mar 1, 2027'];
  const d = metaDescription(head, facts, 'Elite soccer training. 12 training sessions.');
  assert.ok(d.length <= META_MAX, d);
  assert.ok(d.startsWith(`${head} ${fee}`), 'the fee line comes whole and first');
  // Every fact is in whole or not at all, in order; a fact that does not fit is skipped, a later short one may still fit.
  const kept = facts.filter((f) => d.slice(head.length).includes(f));
  assert.ok(d.startsWith(`${head} ${kept.join(' · ')}.`), d);
  assert.ok(!d.includes('Nov 30, 2026 – Mar') || d.includes('Nov 30, 2026 – Mar 1, 2027'));
  // The blurb goes in a whole sentence at a time, never cut.
  assert.equal(metaDescription('A.', ['$1'], 'One two. Three four.', 15), 'A. $1. One two.');
  assert.equal(metaDescription('A.', ['$1'], 'Ages 1.5 and up. Next.', 30), 'A. $1. Ages 1.5 and up. Next.');
  assert.equal(metaDescription('A.', ['a long fact that will not fit', 'b'], undefined, 10), 'A. b.');
  assert.equal(metaDescription('A.', [null, '', undefined], ''), 'A.');
});

test('reader transaction-fee flag: read only as a real boolean beside a price; checked; never text from the source', () => {
  assert.equal(parseProgram(raw({ hasTransactionFee: true })).txFee, true);
  assert.equal(parseProgram(raw({ transactionFee: false })).txFee, false);
  for (const v of ['true', 1, 2.5, '+ Transaction Fee', null, {}]) assert.ok(!('txFee' in parseProgram(raw({ hasTransactionFee: v }))), `took ${JSON.stringify(v)}`);
  assert.ok(!('txFee' in parseProgram(raw())), 'no field, no flag');
  assert.ok(!('txFee' in (parseProgram(raw({ free: true, hasTransactionFee: true })) || {})), 'no price, no flag');
  const good = { id: '5114207', kind: 'camps', title: 'Camp', start: '2026-12-21', fee: '$100' };
  assert.deepEqual(checkItem({ ...good, txFee: true }), { ...good, txFee: true });
  assert.deepEqual(checkItem(good), good, 'the flag stays optional');
  assert.equal(checkItem({ ...good, txFee: 'yes' }), null);
  assert.equal(checkItem({ ...good, fee: null, txFee: true }), null);
});

test('merge: the reader\'s flag decides the note on a match when it has one; otherwise the hand-kept flag stays', () => {
  const it = (id, fee, txFee) => ({ id, kind: 'camps', title: 'T' + id, start: '2027-01-10', fee, ...(txFee === undefined ? {} : { txFee }) });
  const hand = [
    { gym: 'dearborn-heights', id: '5000001', fee: '$100', tx: true },
    { gym: 'dearborn-heights', id: '5000002', fee: '$100', tx: true },
    { gym: 'dearborn-heights', id: '5000003', fee: '$100', tx: false },
    { gym: 'dearborn-heights', id: '5000004', fee: '$100', tx: true },
    { gym: 'dearborn-heights', id: '5000005', fee: '$100', tx: true },
  ];
  const plan = mergeEvents(hand, {}, { 'dearborn-heights': [
    it('5000001', '$100'),           // no flag from the reader: the hand flag stays, nothing changes
    it('5000002', '$100', false),    // the reader says no fee line marker: the note goes
    it('5000003', '$100', true),     // the reader says it has one: the note comes
    it('5000004', '$120'),           // new price, no reader flag: the hand flag carries over
    it('5000005', null),             // no price: no note
  ] });
  assert.deepEqual(plan.price, [
    { index: 1, fee: '$100', tx: false },
    { index: 2, fee: '$100', tx: true },
    { index: 3, fee: '$120', tx: true },
    { index: 4, fee: null, tx: false },
  ]);
  // A bare row carries its own flag only; there is no gym fallback.
  const add = mergeEvents([], {}, { 'dearborn-heights': [it('5000009', '$50')] }).add;
  assert.ok(!('txFee' in add[0].item));
});

test('price check: lists programs whose transaction-fee flag differs from the reader\'s', () => {
  const U = 'https://hypedearborn.leagueapps.com/camps/';
  const it = (id, fee, txFee) => ({ id, kind: 'camps', title: 'T', start: '2027-01-10', fee, ...(txFee === undefined ? {} : { txFee }) });
  const programs = [
    { slug: 'a', location: 'dearborn-heights', url: U + '5000001-a', fee: '$100', txFee: true },
    { slug: 'b', location: 'dearborn-heights', url: U + '5000002-b', fee: '$100', txFee: true },
    { slug: 'c', location: 'dearborn-heights', url: U + '5000003-c', fee: '$100' },
    { slug: 'd', location: 'dearborn-heights', url: U + '5000004-d', fee: '$100', txFee: true },
  ];
  const r = priceMismatches(programs, { 'dearborn-heights': [it('5000001', '$100', true), it('5000002', '$100', false), it('5000003', '$100', true), it('5000004', '$100')] });
  assert.deepEqual(r.txFee, [
    { slug: 'b', gym: 'dearborn-heights', id: '5000002', hand: true, leagueapps: false },
    { slug: 'c', gym: 'dearborn-heights', id: '5000003', hand: false, leagueapps: true },
  ]);
  assert.deepEqual(r.mismatch, []);
});
