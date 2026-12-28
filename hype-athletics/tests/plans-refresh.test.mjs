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
import { ALLOWED_PLANS, promoFor, detroitDate, promoOver } from '../server/abc.js';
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
  // Two only (2026-12-19): the 15-minute follow-up is the real site's; the account's free plan has 5 triggers in all.
  assert.deepEqual(crons, ['0 9 * * 1', '0 10 * * *'], 'exactly the two test-site schedules');
  assert.equal(dp.replace(/^\s*#.*$/gm, '').includes('*/15'), false, 'the test Worker never sends the 15-minute cron');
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
// One read of a gym: /clubs and each listed plan, plus the limited offer's plans at its gym while it is on and not over.
// offer: true counts them whatever the real switch says (the test site's env, JOIN_PREVIEW).
const offerOn = (club) => promoFor(club).enabled && !promoOver(promoFor(club), detroitDate());   // each gym its own switch
const offerIds = (club) => Object.keys(promoFor(club).planIds[club] || {}).length;
const costOf = (club, { offer = offerOn(club) } = {}) => 1 + Math.min(24, Object.keys(ALLOWED_PLANS[club] || {}).length + (offer ? offerIds(club) : 0));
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

test('refresh with each gym\'s New Year offer (3 extra reads): 20 calls for Dearborn Heights, 10 for Wayne, 30 in all; one call short of the room it needs, it reads nothing and the sale reserve is whole', async () => {
  assert.deepEqual([costOf('9554', { offer: false }), costOf('9554', { offer: true }), costOf('9553', { offer: false }), costOf('9553', { offer: true })], [17, 20, 7, 10]);
  const reserve = 200;
  // JOIN_PREVIEW: the offer's plans are in the read whatever the real site's switch or today's date.
  const run = async (room) => {
    const db = memDb(); const before = abcCalls;
    const out = await refreshPlanLists(env(db, { JOIN_PREVIEW: 'true', ABC_DAILY_CAP: String(reserve + room), ABC_SALE_RESERVE: String(reserve) }), { log: () => {} });
    assert.equal(abcCount(db), abcCalls - before, 'every call counted');
    assert.ok(abcCount(db) <= room, `room ${room}: used ${abcCount(db)}, never the reserve`);
    return [out.map((x) => x.state).join(), abcCalls - before];
  };
  assert.deepEqual(await run(19), ['budget', 0]);
  assert.deepEqual(await run(20), ['fresh,budget', 20]);
  assert.deepEqual(await run(29), ['fresh,budget', 20]);
  assert.deepEqual(await run(30), ['fresh,fresh', 30]);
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
const REPLY_KEYS = ['club', 'clubName', 'feeOff', 'freqOff', 'kindOff', 'offer', 'plans', 'priceOff', 'sample', 'savedAt', 'settings'];   // offer: the limited offer (2026-12-27)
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
  assert.ok(dp.indexOf('check_new_worker(base, build)') > 0);
  assert.ok(dp.indexOf('check_new_worker(base, build)') < dp.indexOf('res = warm(base)'));
  assert.match(dp, /from warm_plans import abc_calls, total_line, warm/);
  // The total line, after both steps, from the check's count and each gym's (CTO, 2026-12-18).
  assert.match(dp, /print\(total_line\(\[check_calls\] \+ \[n for _, _, _, n in res\]\)\)/);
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
    'from warm_plans import total_line',
    'class R(io.BytesIO):',
    '  headers = {}',
    '  def __enter__(self): return self',
    '  def __exit__(self, *a): return False',
    'bodies = {"9554": {"plans": [], "savedAt": "2026-12-17T20:00:00.000Z"}, "9553": {"plans": []}}',
    'calls = {"9554": "0", "9553": "12"}',
    'def opener(req):',
    '  club = req.full_url.rsplit("=", 1)[1]',
    '  r = R(json.dumps(bodies[club]).encode()); r.headers = {"x-abc-calls": calls[club]}; return r',
    'res = warm("https://example.test", opener=opener)',
    'def boom(req): raise OSError("down")',
    'res2 = warm("https://example.test", clubs=("9554",), opener=boom)',
    'def nohdr(req): return R(json.dumps({"plans": []}).encode())',
    'res3 = warm("https://example.test", clubs=("9554",), opener=nohdr)',
    'def odd(req):',
    '  r = R(json.dumps({"plans": []}).encode()); r.headers = {"x-abc-calls": "3, 9554"}; return r',
    'res4 = warm("https://example.test", clubs=("9554",), opener=odd)',
    'tot = [total_line([0] + [x[3] for x in res]), total_line([0, None, 4])]',
    'print(json.dumps({"a": describe({"plans": [], "stale": True, "savedAt": "T"}), "res": res, "res2": res2, "res3": res3, "res4": res4, "tot": tot}))',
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
  // Each gym's ABC calls from its x-abc-calls header; missing, malformed or no reply is unknown (null), never 0.
  assert.deepEqual(last.res.map((x) => x[3]), [0, 12]);
  assert.equal(last.res2[0][3], null);
  assert.equal(last.res3[0][3], null);
  assert.equal(last.res4[0][3], null);
  assert.match(r.stdout, /warm-up 9553: fresh read from ABC, saved now \(billed\); ABC calls: 12/);
  assert.match(r.stdout, /warm-up 9554: [^\n]*; ABC calls: unknown/);
  assert.deepEqual(last.tot, ['billed ABC reads this deploy: 12', 'billed ABC reads this deploy: unknown (at least 4; a step did not report its count)']);
});

// ---------------------------------------------------------------- the deploy's new-Worker check (CTO, 2026-12-18)
// check_new_worker and build_id from deploy/deploy-preview.py, run with a fake opener: no network, no upload.
const runDeployPy = (body) => spawnSync('python3', ['-I', '-c', [
  'import sys, json, io, os, importlib.util',
  `sys.path.insert(0, ${JSON.stringify(join(ROOT, 'deploy'))})`,
  `spec = importlib.util.spec_from_file_location('dp', ${JSON.stringify(join(ROOT, 'deploy', 'deploy-preview.py'))})`,
  'dp = importlib.util.module_from_spec(spec); spec.loader.exec_module(dp)',
  'class R(io.BytesIO):',
  '  headers = {"x-abc-calls": "0"}',
  '  def __enter__(self): return self',
  '  def __exit__(self, *a): return False',
  // A fake Worker: version answers vb, build.txt answers tb (each a value, or a list taken one per try).
  'def worker(vb, tb, log=None):',
  '  vs, ts = (list(vb) if isinstance(vb, list) else None), (list(tb) if isinstance(tb, list) else None)',
  '  def op(req):',
  '    if log is not None: log.append(req.full_url)',
  '    if req.full_url.endswith("/api/join/version"): return R(json.dumps({"build": vs.pop(0) if vs is not None else vb}).encode())',
  '    if req.full_url.endswith("/build.txt"): return R((ts.pop(0) if ts is not None else tb).encode())',
  '    raise OSError("unexpected " + req.full_url)',
  '  return op',
  'def answering(build): return worker(build, build)',
  'WANT = "a" * 40',
  'OLD = "b" * 40',
  body,
].join('\n')], { encoding: 'utf8' });

test('deploy check: passes when /api/join/version and /build.txt both answer the deployed id 3 tries in a row; 0 ABC calls', { skip: !py && 'no python3' }, () => {
  const r = runDeployPy([
    'urls = []',
    'naps = []',
    'n = dp.check_new_worker("https://example.test/", WANT, opener=worker(WANT, WANT, urls), sleep=naps.append, clock=lambda: "T")',
    'print(json.dumps({"n": n, "urls": urls, "naps": naps}))',
  ].join('\n'));
  assert.equal(r.status, 0, r.stderr);
  const last = JSON.parse(r.stdout.trim().split('\n').at(-1));
  const pair = ['https://example.test/api/join/version', 'https://example.test/build.txt'];
  assert.deepEqual(last.urls, [...pair, ...pair, ...pair], 'three tries, both addresses each');
  assert.deepEqual(last.naps, [10, 10], 'about 10 seconds between tries');
  assert.equal(last.n, 0);
  assert.match(r.stdout, /version first answered the deployed build on try 1, T/);
  assert.match(r.stdout, /build\.txt first answered the deployed build on try 1, T/);
  assert.match(r.stdout, new RegExp(`3 tries in a row, ending try 3\\): build ${'a'.repeat(40)}`));
});

test('deploy check: the two probes disagree (version new, build.txt old) and it never passes; a miss resets the run', { skip: !py && 'no python3' }, () => {
  const r = runDeployPy([
    'out = {}',
    'try:',
    '  dp.check_new_worker("https://example.test", WANT, tries=6, opener=worker(WANT, OLD), sleep=lambda s: None)',
    '  out["stale"] = "PASSED"',
    'except SystemExit as e: out["stale"] = str(e)',
    // Both good on tries 1, 2, 4, 5, 6: the miss on try 3 resets, so it passes on try 6, not 3.
    'seq = [WANT, WANT, OLD, WANT, WANT, WANT]',
    'out["reset"] = dp.check_new_worker("https://example.test", WANT, tries=6, opener=worker(WANT, seq), sleep=lambda s: None, clock=lambda: "T")',
    'print(json.dumps(out))',
  ].join('\n'));
  assert.equal(r.status, 0, r.stderr);
  const last = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.notEqual(last.stale, 'PASSED');
  assert.ok(last.stale.includes(`build.txt '${'b'.repeat(40)}'`) && last.stale.includes('a'.repeat(40)), 'the old build.txt and the deployed id are printed');
  assert.equal(last.reset, 0);
  assert.match(r.stdout, /ending try 6\)/);
});

test('deploy check: fails on "" and on another id, printing both ids', { skip: !py && 'no python3' }, () => {
  for (const got of ['', 'b'.repeat(40)]) {
    const r = runDeployPy([
      'tries = []',
      `def op(req):`,
      `  if req.full_url.endswith("/api/join/version"): tries.append(1)`,
      `  return answering(${JSON.stringify(got)})(req)`,
      'try:',
      '  dp.check_new_worker("https://example.test", WANT, tries=3, opener=op, sleep=lambda s: None)',
      '  print("PASSED")',
      'except SystemExit as e:',
      '  print("EXIT", len(tries), str(e))',
    ].join('\n'));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes('PASSED'), `${got || '""'} must fail`);
    assert.match(r.stdout, /^EXIT 3 /m);
    assert.ok(r.stdout.includes(`build ${JSON.stringify(got).replace(/"/g, "'")}`), `${got || '""'}: the id answered is printed`);
    assert.ok(r.stdout.includes('a'.repeat(40)), 'the deployed id is printed');
  }
});

test('deploy build.txt: bundled with the pages, holding only the deployed hash; never in dist; a dist/build.txt stops the deploy', { skip: !py && 'no python3' }, () => {
  const r = runDeployPy([
    'import tempfile',
    'out = {}',
    'with tempfile.TemporaryDirectory() as dist, tempfile.TemporaryDirectory() as td:',
    '  open(os.path.join(dist, "index.html"), "w").write("<p>home</p>")',
    '  dp.DIST = dist',
    '  path, n = dp.build_text_module(td, WANT)',
    '  src = open(path).read()',
    '  site = json.loads(src[len("export default "):].rstrip().rstrip(";"))',
    '  out["keys"] = sorted(site); out["file"] = site["build.txt"]; out["n"] = n',
    '  out["dist"] = sorted(os.listdir(dist))',
    '  try: dp.build_text_module(td, "abc"); out["bad"] = "PASSED"',
    '  except SystemExit as e: out["bad"] = str(e)',
    '  open(os.path.join(dist, "build.txt"), "w").write("x")',
    '  try: dp.build_text_module(td, WANT); out["clash"] = "PASSED"',
    '  except SystemExit as e: out["clash"] = str(e)',
    'print(json.dumps(out))',
  ].join('\n'));
  assert.equal(r.status, 0, r.stderr);
  const last = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.deepEqual(last.keys, ['build.txt', 'index.html'], 'in the same module as the pages');
  assert.equal(last.file, 'a'.repeat(40), 'nothing but the hash');
  assert.deepEqual(last.dist, ['index.html'], 'never written into dist/ (so the stored page list never sees it)');
  assert.match(last.bad, /full 40-character commit hash/);
  assert.match(last.clash, /dist\/build\.txt exists/);
  // The Worker serves it never cached; the deploy reads it before the warm-up (check_new_worker comes first).
  assert.match(read('deploy/worker.js'), /key === 'build\.txt' \? 'no-store'/);
});

test('deploy build id: HYPE_BUILD_ID must be the full 40-character hash; the binding carries it', { skip: !py && 'no python3' }, () => {
  const r = runDeployPy([
    'out = []',
    'for v in ["A" * 40, "abc1234", "g" * 40]:',
    '  os.environ["HYPE_BUILD_ID"] = v',
    '  try: out.append(dp.build_id())',
    '  except SystemExit as e: out.append("EXIT " + str(e))',
    'print(json.dumps(out))',
  ].join('\n'));
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.equal(out[0], 'a'.repeat(40));
  assert.match(out[1], /^EXIT HYPE_BUILD_ID must be the full 40-character commit hash.*Nothing was uploaded/);
  assert.match(out[2], /^EXIT /);
  const dp = read('deploy/deploy-preview.py');
  assert.match(dp, /\{'type': 'plain_text', 'name': 'JOIN_BUILD_ID', 'text': build\}/);
  // The id is settled before anything is uploaded.
  // In main(): the calls, not the definitions (def upload_worker(build) comes earlier in the file).
  const main = dp.slice(dp.indexOf('\ndef main():'));
  assert.ok(main.length > 20, 'main() found');
  const at = main.indexOf('    build = build_id()\n');
  assert.ok(at > 0, 'main settles the build id');
  assert.ok(at < main.indexOf('    n = upload_files()\n'), 'before the files upload');
  assert.ok(at < main.indexOf('    upload_worker(build)\n'), 'before the Worker upload');
  assert.ok(main.indexOf('    upload_worker(build)\n') > 0);
});

test('plans reply: a saved copy carries savedAt (the warm-up prints it); /prices still reads by age only', () => {
  const js = read('server/joinstore.js');
  assert.match(js, /\{ \.\.\.d, savedAt: String\(row\.saved_at \|\| ''\) \}/);
  assert.match(read('server/join.js'), /export async function refreshPlanLists\(/);
});
