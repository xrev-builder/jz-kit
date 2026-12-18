// Scheduled plan refresh (server/join.js refreshPlanLists) and the deploy warm-up (deploy/warm_plans.py), CTO
// 2026-12-17. The refresh is BUILT, NOT SCHEDULED: no cron runs it until Jamal approves scheduled ABC reads (every
// ABC request is billed). These tests pin that, and that the refresh refreshes both gyms, keeps to the budget (never
// the sale reserve), and keeps the last good copy on a failure, with a log line.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { refreshPlanLists, PLANS_REFRESH_CRON, PLANS_REFRESH_CLUBS, handleJoin } from '../server/join.js';
import { ALLOWED_PLANS, detroitDate } from '../server/abc.js';
import { planCacheKey } from '../server/joinstore.js';
import { EVENTS_CRON } from '../server/events.js';

const ROOT = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const FIX = JSON.parse(read('tests/fixtures/abc-allowed-plans-2026-12-17T1939.json')).results;

// ---------------------------------------------------------------- no schedule anywhere
test('refresh: no cron is configured for it, on either Worker', () => {
  // The test site Worker's schedules, as deploy-preview.py sets them.
  const dp = read('deploy/deploy-preview.py');
  const m = /\/schedules'[\s\S]*?json\.dumps\((\[[^\]]*\])\)/.exec(dp);
  assert.ok(m, 'the schedules call is found');
  const crons = JSON.parse(m[1].replace(/'/g, '"')).map((x) => x.cron);
  assert.deepEqual(crons, ['0 9 * * 1', '*/15 * * * *', '0 10 * * *'], 'exactly the three existing schedules');
  assert.ok(!crons.includes(PLANS_REFRESH_CRON));
  // Every wrangler/toml config in the repo (the purge Worker's), and no cron string for the refresh anywhere in deploy/.
  const files = [];
  const walk = (d) => { for (const n of readdirSync(join(ROOT, d))) { if (n === 'node_modules' || n === '.git' || n === 'dist' || n === '__pycache__') continue; const p = join(d, n); if (statSync(join(ROOT, p)).isDirectory()) walk(p); else files.push(p); } };
  walk('.');
  const configs = files.filter((f) => /wrangler|\.toml$/.test(f));
  assert.ok(configs.length >= 1);
  for (const f of configs) assert.ok(!read(f).includes(PLANS_REFRESH_CRON), `${f} has no refresh cron`);
  for (const f of files.filter((p) => p.startsWith('deploy/') && /\.(py|toml|json|js)$/.test(p))) {
    assert.ok(!read(f).includes(PLANS_REFRESH_CRON), `${f} does not name the refresh cron string`);
  }
  // The live site is a Pages project: no scheduled entry under functions/.
  for (const f of files.filter((p) => p.startsWith('functions/'))) assert.ok(!/scheduled\s*\(/.test(read(f)), f);
  // The cron string can't collide with a scheduled one (the events reader is daily 10:00 UTC).
  assert.notEqual(PLANS_REFRESH_CRON, EVENTS_CRON);
});

test('refresh: the Worker calls it only for PLANS_REFRESH_CRON, checked before the follow-up catch-all', () => {
  const w = read('deploy/worker.js');
  const i = w.indexOf('event.cron === PLANS_REFRESH_CRON');
  assert.ok(i > 0, 'dispatched on its own cron');
  assert.ok(i < w.indexOf("event.cron === '0 9 * * 1'") && i < w.indexOf('reconcileStale(env'), 'before the purge and the follow-up');
  assert.match(w, /event\.cron === PLANS_REFRESH_CRON\) \{ ctx\.waitUntil\(refreshPlanLists\(env\)\.catch\(\(\) => null\)\); return; \}/);
  assert.deepEqual(PLANS_REFRESH_CLUBS, ['9554', '9553']);
});

// ---------------------------------------------------------------- the handler
// A D1 stand-in for the counters and the saved plan lists (the only tables the refresh touches).
// jump: other visitors' ABC reads landing during this one; added once, just before the first ABC count bump.
// The conditional bump (joinstore bumpBelow: ON CONFLICT DO UPDATE SET n = n + 1 WHERE n < ?2 RETURNING n) is honored
// exactly as SQLite does it: a new key is inserted as 1; an existing key at or over the limit is left alone and
// RETURNING gives no row (null).
function memDb({ jump = 0 } = {}) {
  const counters = new Map(); const plans = new Map(); let pending = jump;
  const prepare = (sql) => ({
    bind: (...a) => ({
      async first() {
        if (/INSERT INTO join_counters/.test(sql)) {
          if (pending && /^abc:/.test(a[0])) { counters.set(a[0], (counters.get(a[0]) || 0) + pending); pending = 0; }
          if (/WHERE n < \?2 RETURNING n/.test(sql) && counters.has(a[0]) && !(counters.get(a[0]) < a[1])) return null;
          const n = (counters.get(a[0]) || 0) + 1;
          counters.set(a[0], n); return { n };
        }
        if (/FROM join_counters/.test(sql)) return counters.has(a[0]) ? { n: counters.get(a[0]) } : null;
        if (/FROM join_plan_cache/.test(sql)) return plans.get(a[0]) || null;
        return null;
      },
      async run() {
        if (/INSERT INTO join_plan_cache/.test(sql)) plans.set(a[0], { saved_at: a[1], data: a[2] });
        return { meta: { changes: 1 } };
      },
      async all() { return { results: [] }; },
    }),
  });
  return { prepare, async batch() { return []; }, counters, plans };
}
const abcCount = (db) => [...db.counters].filter(([k]) => /^abc:\d{4}-\d{2}-\d{2}$/.test(k)).reduce((s, [, n]) => s + n, 0);
const costOf = (club) => 1 + Math.min(24, Object.keys(ALLOWED_PLANS[club] || {}).length);   // no New Year ids today
const env = (db, extra = {}) => ({ JOIN_ENABLED: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 's', JOIN_DB: db, ...extra });

let realFetch; let abcCalls = 0; let mode = 'ok';
beforeEach(() => {
  realFetch = globalThis.fetch; abcCalls = 0; mode = 'ok';
  globalThis.fetch = async (url) => {
    const u = String(url); abcCalls++;
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (mode === 'down') return reply({}, 503);
    const plan = /\/rest\/(\d+)\/clubs\/plans\/([0-9a-f]{32})$/.exec(u);
    if (plan) { const hit = FIX[`${plan[1]}/${plan[2]}`]; return hit ? reply(hit.body) : reply({}, 404); }
    if (/\/rest\/\d+\/clubs$/.test(u)) return reply({ status: { message: 'success' }, club: {} });
    return reply({}, 404);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

test('refresh: reads both gyms from ABC and saves both lists, even when the saved copies are still fresh', async () => {
  const db = memDb(); const logs = [];
  const old = new Date(Date.now() - 5 * 60 * 1000).toISOString();   // 5 minutes old: /plans would serve it
  for (const c of ['9554', '9553']) db.plans.set(planCacheKey(c), { saved_at: old, data: JSON.stringify({ sample: false, settings: {}, plans: [] }) });
  const out = await refreshPlanLists(env(db), { log: (o) => logs.push(o) });
  assert.deepEqual(out, [{ club: '9554', state: 'fresh' }, { club: '9553', state: 'fresh' }]);
  for (const c of ['9554', '9553']) {
    const row = db.plans.get(planCacheKey(c));
    assert.notEqual(row.saved_at, old, `${c}: saved again`);
    assert.ok(JSON.parse(row.data).plans.length > 0, `${c}: the new list has plans`);
    assert.ok(!('savedAt' in JSON.parse(row.data)), `${c}: no savedAt written into the saved data`);
  }
  assert.equal(abcCount(db), costOf('9554') + costOf('9553'), 'every ABC call went through the budget counter');
  assert.deepEqual(logs, [{ event: 'plans_refresh', club: '9554', state: 'fresh' }, { event: 'plans_refresh', club: '9553', state: 'fresh' }]);
});

test('refresh: stops when the budget is spent and never touches the sale reserve', async () => {
  const db = memDb(); const logs = [];
  const reserve = 200; const cap = reserve + costOf('9554') + 1;   // room for one gym's read, not two
  const out = await refreshPlanLists(env(db, { ABC_DAILY_CAP: String(cap), ABC_SALE_RESERVE: String(reserve) }), { log: (o) => logs.push(o) });
  assert.deepEqual(out, [{ club: '9554', state: 'fresh' }, { club: '9553', state: 'budget' }]);
  assert.ok(abcCount(db) <= cap - reserve, `used ${abcCount(db)}, reserve untouched (cap ${cap}, reserve ${reserve})`);
  assert.ok(!db.plans.has(planCacheKey('9553')), '9553 not read');
  assert.deepEqual(logs.at(-1), { event: 'plans_refresh', club: '9553', state: 'budget' });
  // Already into the reserve: nothing is read at all.
  const db2 = memDb(); db2.counters.set(`abc:${detroitDate()}`, 1500 - 200);   // default cap 1500, reserve 200
  const before = abcCalls;
  const out2 = await refreshPlanLists(env(db2), { log: () => {} });
  assert.deepEqual(out2, [{ club: '9554', state: 'budget' }]);
  assert.equal(abcCalls, before, '0 ABC calls');
});

test('refresh: the cap reached during a read (visitors used it up) is a budget stop, and no second gym is read', async () => {
  const reserve = 200; const cap = reserve + costOf('9554') + 5;   // the pre-check passes for the first gym
  const db = memDb({ jump: 1000 }); const logs = [];
  const goodAt = '2026-12-16T10:00:00.000Z'; const good = JSON.stringify({ sample: false, settings: {}, plans: [{ planId: 'good' }] });
  db.plans.set(planCacheKey('9554'), { saved_at: goodAt, data: good });
  const urls = [];
  const inner = globalThis.fetch; globalThis.fetch = async (u, i) => { urls.push(String(u)); return inner(u, i); };
  const out = await refreshPlanLists(env(db, { ABC_DAILY_CAP: String(cap), ABC_SALE_RESERVE: String(reserve) }), { log: (o) => logs.push(o) });
  assert.deepEqual(out, [{ club: '9554', state: 'budget' }], 'budget, not kept, and the loop stops');
  assert.deepEqual(logs, [{ event: 'plans_refresh', club: '9554', state: 'budget' }]);
  assert.ok(!urls.some((u) => u.includes('/rest/9553/')), 'no 9553 read');
  assert.deepEqual(db.plans.get(planCacheKey('9554')), { saved_at: goodAt, data: good }, 'the saved copy is unchanged');
});

test('refresh: ABC 503s are kept (an ABC failure), not a budget stop; both gyms are tried', async () => {
  const db = memDb(); const good = JSON.stringify({ sample: false, settings: {}, plans: [{ planId: 'good' }] });
  for (const c of ['9554', '9553']) db.plans.set(planCacheKey(c), { saved_at: '2026-12-16T10:00:00.000Z', data: good });
  mode = 'down';
  assert.deepEqual(await refreshPlanLists(env(db), { log: () => {} }), [{ club: '9554', state: 'kept' }, { club: '9553', state: 'kept' }]);
});

// The public /plans reply: savedAt is in it on purpose (CTO approved; the warm-up prints it); staleReason never is.
async function plansReply(db, extra = {}) {
  const e = { ...env(db), JOIN_AGREEMENT_URL: 'https://example.com/a.pdf', ...extra };
  const r = await handleJoin(new Request('https://hype.test/api/join/plans?club=9554'), e, 'plans');
  assert.equal(r.status, 200);
  return r.json();
}
const REPLY_KEYS = ['club', 'clubName', 'feeOff', 'freqOff', 'kindOff', 'plans', 'priceOff', 'promo', 'sample', 'savedAt', 'settings'];
test('plans reply: the saved copy carries savedAt; the keys are exactly these', async () => {
  const db = memDb();
  db.plans.set(planCacheKey('9554'), { saved_at: new Date(Date.now() - 60e3).toISOString(), data: JSON.stringify({ sample: false, settings: {}, plans: [] }) });
  const d = await plansReply(db);
  assert.deepEqual(Object.keys(d).sort(), REPLY_KEYS);
  assert.ok(Date.parse(d.savedAt) > 0);
});
test('plans reply: a stale answer carries stale and savedAt, never staleReason (ABC down, and budget)', async () => {
  for (const [why, extra] of [['abc', {}], ['budget', { ABC_DAILY_CAP: '200', ABC_SALE_RESERVE: '200' }]]) {
    const db = memDb();
    db.plans.set(planCacheKey('9554'), { saved_at: '2026-12-16T10:00:00.000Z', data: JSON.stringify({ sample: false, settings: {}, plans: [] }) });
    mode = why === 'abc' ? 'down' : 'ok';
    const d = await plansReply(db, extra);
    assert.equal(d.stale, true, why);
    assert.ok(!('staleReason' in d), `${why}: no staleReason in the reply`);
    assert.deepEqual(Object.keys(d).sort(), [...REPLY_KEYS, 'stale'].sort(), why);
  }
  assert.match(read('server/join.js'), /\(\(\{ staleReason, \.\.\.rest \}\) => rest\)\(got\)/);
});

test('refresh: a failed ABC read keeps the last good copy, and logs it', async () => {
  const db = memDb(); const logs = [];
  const goodAt = '2026-12-16T10:00:00.000Z'; const good = JSON.stringify({ sample: false, settings: {}, plans: [{ planId: 'good' }] });
  for (const c of ['9554', '9553']) db.plans.set(planCacheKey(c), { saved_at: goodAt, data: good });
  mode = 'down';
  const out = await refreshPlanLists(env(db), { log: (o) => logs.push(o) });
  assert.deepEqual(out, [{ club: '9554', state: 'kept' }, { club: '9553', state: 'kept' }]);
  for (const c of ['9554', '9553']) assert.deepEqual(db.plans.get(planCacheKey(c)), { saved_at: goodAt, data: good }, `${c}: last good copy unchanged`);
  assert.deepEqual(logs.map((l) => l.state), ['kept', 'kept']);
  // No saved copy at all and ABC down: failed, logged, nothing written.
  const empty = memDb(); const logs2 = [];
  const out2 = await refreshPlanLists(env(empty), { log: (o) => logs2.push(o) });
  assert.deepEqual(out2.map((x) => x.state), ['failed', 'failed']);
  assert.equal(empty.plans.size, 0);
  assert.deepEqual(logs2.map((l) => l.state), ['failed', 'failed']);
});

test('refresh: off without a database or ABC keys (no reads)', async () => {
  const logs = [];
  assert.deepEqual(await refreshPlanLists({ JOIN_DB: memDb() }, { log: (o) => logs.push(o) }), []);
  assert.deepEqual(await refreshPlanLists({ ABC_APP_ID: 'id', ABC_APP_KEY: 'k' }, { log: (o) => logs.push(o) }), []);
  assert.equal(abcCalls, 0);
  assert.deepEqual(logs, [{ event: 'plans_refresh', state: 'off' }, { event: 'plans_refresh', state: 'off' }]);
});

test('refresh: log lines carry the event, club and state only', async () => {
  const logs = [];
  await refreshPlanLists(env(memDb()), { log: (o) => logs.push(o) });
  for (const l of logs) assert.deepEqual(Object.keys(l).sort(), ['club', 'event', 'state']);
});

// ---------------------------------------------------------------- deploy warm-up
test('warm-up: deploy-preview.py reads both gyms after the new-Worker check and reports a failure', () => {
  const dp = read('deploy/deploy-preview.py');
  assert.ok(dp.indexOf('check_new_worker(base)') < dp.indexOf('warm(base)'));
  assert.match(dp, /from warm_plans import warm/);
  assert.match(dp, /raise SystemExit\(f'Uploaded and live, but the warm-up read FAILED/);
  const wp = read('deploy/warm_plans.py');
  assert.match(wp, /CLUBS = \('9554', '9553'\)/);
  assert.match(wp, /about 23 ABC calls for both gyms/);
  assert.ok(!/ABC failed, last good|ABC calls were made/.test(wp), 'the stale line never claims ABC was asked');
  assert.match(wp, /costs 0, because \/plans serves the copy/);
});

const py = existsSync('/usr/bin/python3') || existsSync('/usr/local/bin/python3');
test('warm-up: each gym is reported as saved copy, stale copy, fresh read or FAILED', { skip: !py && 'no python3' }, () => {
  const code = [
    'import sys, json, io',
    `sys.path.insert(0, ${JSON.stringify(join(ROOT, 'deploy'))})`,
    'from warm_plans import describe, warm',
    'class R(io.BytesIO):',
    '  def __enter__(self): return self',
    '  def __exit__(self, *a): return False',
    'bodies = {"9554": {"plans": [], "savedAt": "2026-12-17T20:00:00.000Z"}, "9553": {"plans": []}}',
    'def opener(req):',
    '  club = req.full_url.rsplit("=", 1)[1]',
    '  return R(json.dumps(bodies[club]).encode())',
    'res = warm("https://example.test", opener=opener)',
    'def boom(req): raise OSError("down")',
    'res2 = warm("https://example.test", clubs=("9554",), opener=boom)',
    'print(json.dumps({"a": describe({"plans": [], "stale": True, "savedAt": "T"}), "res": res, "res2": res2}))',
  ].join('\n');
  const r = spawnSync('python3', ['-I', '-c', code], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const last = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.equal(last.a[0], 'stale copy: last good list served, ABC not read or failed (saved T)');   // no guessed reason
  assert.deepEqual(last.res.map((x) => [x[0], x[2]]), [['9554', true], ['9553', true]]);
  assert.match(last.res[0][1], /^saved copy \(saved 2026-12-17T20:00:00\.000Z\), no ABC call$/);
  assert.match(last.res[1][1], /^fresh read from ABC, saved now \(billed\)$/);
  assert.equal(last.res2[0][2], false);
  assert.match(last.res2[0][1], /^FAILED \(OSError/);
  assert.match(r.stdout, /warm-up 9554: saved copy/);
});

test('plans reply: a saved copy carries savedAt (the warm-up prints it); /prices still reads by age only', () => {
  const js = read('server/joinstore.js');
  assert.match(js, /\{ \.\.\.d, savedAt: String\(row\.saved_at \|\| ''\) \}/);
  assert.match(read('server/join.js'), /export async function refreshPlanLists\(/);
});
