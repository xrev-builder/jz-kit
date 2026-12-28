// The first 100 (Jamal, 2026-12-27; the CTO's rules): one conditional statement takes a slot, a slot and its pass are one
// transaction, one per email and phone, a database error means closed, and with many requests at once exactly 100 get in.
// The SQL the site runs is run here in a real SQLite file (python3's), on deploy/join-schema.sql, from many threads; the
// answers a person sees are tested through the endpoint with a small stand-in database.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startOfferPass, offerTaken, offerSpot, offerCountLine, deskPassEmailText, deskPassAlertLines } from '../server/joinstore.js';
import { PAY_LINE } from '../server/join-flow.mjs';
import { handleJoin } from '../server/join.js';
import { NEW_YEAR_2027, offerWords } from '../server/abc.js';

const SCHEMA = readFileSync(new URL('../deploy/join-schema.sql', import.meta.url), 'utf8');
const LIMIT = NEW_YEAR_2027.limit;
const py = spawnSync('python3', ['--version']).status === 0;
const noPy = !py && 'no python3';
const hex = (n) => n.toString(16).padStart(32, '0');
const phone = (n) => `313${String(2000000 + n)}`;
const person = (n, extra = {}) => ({ tx: hex(n), club: '9554', planId: 'a'.repeat(32), planName: 'Individual, New Year special', dueToday: 5400, code: 'AAAA-AAAA',
  member: { firstName: 'P', lastName: 'Q', email: `p${n}@example.com`, cellPhone: phone(n), ...extra.member }, now: new Date(extra.at || '2026-12-28T15:00:00Z'), ...(extra.tx ? { tx: extra.tx } : {}) });

// The two statements startOfferPass sends as one batch, with their values, as it really builds them.
async function statements(args, opts = {}) {
  let sent = null;
  const db = { prepare: (sql) => ({ bind: (...a) => ({ sql, a, first: async () => null }) }), batch: async (list) => { sent = list; return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }]; } };
  assert.equal(await startOfferPass(db, args, { offer: 'ny2027', limit: LIMIT, ...opts }), 'saved');
  assert.equal(sent.length, 2);
  return sent.map(({ sql, a }) => [sql, a]);
}
const PY = `
import json, sqlite3, sys, threading
job = json.load(open(sys.argv[1])); path = sys.argv[2]
db = sqlite3.connect(path); db.executescript(job['schema']); db.commit()
for sql in job.get('setup', []): db.execute(sql)
db.commit(); db.close()
out = [None] * len(job['runs']); nxt = iter(range(len(job['runs']))); lock = threading.Lock(); gate = threading.Barrier(job['threads'])
def work():
    c = sqlite3.connect(path, timeout=60, isolation_level=None)
    gate.wait()
    while True:
        with lock:
            i = next(nxt, None)
        if i is None: break
        try:
            c.execute('BEGIN IMMEDIATE')             # as D1's batch: one transaction at a time, all or nothing
            n = [c.execute(sql, args).rowcount for sql, args in job['runs'][i]]
            c.execute('COMMIT'); out[i] = n
        except Exception as e:
            if c.in_transaction: c.execute('ROLLBACK')
            out[i] = str(e)
    c.close()
ts = [threading.Thread(target=work) for _ in range(job['threads'])]
[t.start() for t in ts]; [t.join() for t in ts]
db = sqlite3.connect(path)
print(json.dumps({'out': out, 'slots': db.execute('SELECT COUNT(*) FROM offer_slots').fetchone()[0], 'passes': db.execute("SELECT COUNT(*) FROM join_attempts WHERE state='desk_pass'").fetchone()[0],
  'pairs': db.execute('SELECT COUNT(*) FROM offer_slots s JOIN join_attempts a ON a.tx = s.tx').fetchone()[0]}))
`;
function sqlite(runs, { threads = 1, setup = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hype-offer-'));
  try {
    writeFileSync(join(dir, 'job.json'), JSON.stringify({ schema: SCHEMA, runs, threads, setup }));
    writeFileSync(join(dir, 'run.py'), PY);
    const r = spawnSync('python3', [join(dir, 'run.py'), join(dir, 'job.json'), join(dir, 'db.sqlite')], { encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const won = (r) => r.out.filter((x) => Array.isArray(x) && x[0] === 1 && x[1] === 1).length;
const lost = (r) => r.out.filter((x) => Array.isArray(x) && x[0] === 0 && x[1] === 0).length;

test('many at once: 300 different people from 24 threads, exactly 100 get in, each with one slot and one pass', { skip: noPy }, async () => {
  const runs = []; for (let i = 0; i < 300; i++) runs.push(await statements(person(i)));
  const r = sqlite(runs, { threads: 24 });
  assert.deepEqual(r.out.filter((x) => !Array.isArray(x)), [], 'no database error');
  assert.deepEqual([won(r), lost(r), r.slots, r.passes, r.pairs], [LIMIT, 300 - LIMIT, LIMIT, LIMIT, LIMIT]);
});

test('the last slot: 99 taken, 40 people at once, one gets it', { skip: noPy }, async () => {
  const setup = []; for (let i = 0; i < LIMIT - 1; i++) setup.push(`INSERT INTO offer_slots (offer, tx, email_hash, phone_hash, taken_at) VALUES ('ny2027', 't${i}', 'e${i}', 'p${i}', '2026-12-28')`);
  const runs = []; for (let i = 0; i < 40; i++) runs.push(await statements(person(1000 + i)));
  const r = sqlite(runs, { threads: 20, setup });
  assert.deepEqual([won(r), lost(r), r.slots, r.passes], [1, 39, LIMIT, 1]);
});

test('the same request many times takes one slot; the same email or phone takes one; another offer has its own count', { skip: noPy }, async () => {
  const same = await statements(person(1));
  const r = sqlite(Array.from({ length: 20 }, () => same), { threads: 10 });
  assert.deepEqual([won(r), lost(r), r.slots, r.passes], [1, 19, 1, 1]);
  const runs = [await statements(person(1)),
    await statements(person(2, { member: { email: ' P1@Example.com ' } })),        // the same email, written differently
    await statements(person(3, { member: { cellPhone: phone(1) } })),              // the same phone
    await statements(person(4)), await statements(person(5), { offer: 'other' })];
  assert.deepEqual(sqlite(runs).out, [[1, 1], [0, 0], [0, 0], [1, 1], [1, 1]]);
});

test('a pass that can\'t be saved takes no slot: both or neither', { skip: noPy }, async () => {
  const [claim, [sql, args]] = await statements(person(1));
  const broken = [claim, [sql.replace('INSERT INTO join_attempts', 'INSERT INTO no_such_table'), args]];
  const r = sqlite([broken, await statements(person(2))]);
  assert.match(r.out[0], /no such table/);
  assert.deepEqual([r.out[1], r.slots, r.passes], [[1, 1], 1, 1]);
});

test('freeing unpaid slots is off; with a number of days, an old slot frees unless staff marked it as kept', { skip: noPy }, async () => {
  const setup = [];
  for (let i = 0; i < LIMIT; i++) setup.push(`INSERT INTO offer_slots (offer, tx, email_hash, phone_hash, taken_at, kept_at) VALUES ('ny2027', 't${i}', 'e${i}', 'p${i}', '2026-12-20T00:00:00.000Z', ${i < LIMIT - 1 ? "'2026-12-21'" : 'NULL'})`);
  assert.equal(NEW_YEAR_2027.releaseDays, 0);
  assert.deepEqual(sqlite([await statements(person(1))], { setup }).out, [[0, 0]], 'off: still full');
  const cutoff = '2026-12-25T00:00:00.000Z';
  assert.deepEqual(sqlite([await statements(person(1), { cutoff }), await statements(person(2), { cutoff })], { setup }).out, [[1, 1], [0, 0]], 'one old unkept slot: one more person');
});

test('the table is in the schema and the migration, the same line; emptied after a year', () => {
  const line = /^CREATE TABLE IF NOT EXISTS offer_slots \(.*\);$/m.exec(SCHEMA)[0].slice(0, -1);
  assert.ok(readFileSync(new URL('../deploy/join-migrate.sh', import.meta.url), 'utf8').includes(`--command "${line}"`));
  assert.match(readFileSync(new URL('../server/joinstore.js', import.meta.url), 'utf8'), /DELETE FROM offer_slots WHERE taken_at < \?1/);
  assert.match(readFileSync(new URL('../deploy/worker.js', import.meta.url), 'utf8'), /\(version\|plans\|prices\|offer\|paypage/);
});

// ---------------------------------------------------------------- what a person sees, through the endpoints
const NY = JSON.parse(readFileSync(new URL('./fixtures/abc-new-year-2027-plans-2026-12-19.json', import.meta.url), 'utf8')).details;
const IDS = NEW_YEAR_2027.planIds['9554'];
class Db {
  constructor(taken = 0) { this.slots = Array.from({ length: taken }, (_, i) => ({ tx: `t${i}`, eh: `e${i}`, ph: `p${i}` })); this.rows = new Map(); this.cache = null; this.down = false; }
  prepare(sql) {
    const db = this;
    const st = (...a) => ({ sql, a,
      async first() {
        if (/offer_slots/.test(sql)) {
          if (db.down) throw new Error('D1_ERROR');
          if (/COUNT/.test(sql)) return { n: db.slots.length };
          return db.slots.some((s) => s.eh === a[1] || s.ph === a[2]) ? { n: 1 } : null;
        }
        if (/FROM join_attempts WHERE tx/.test(sql)) return db.rows.get(a[0]) || null;
        if (/join_plan_cache/.test(sql)) return db.cache;
        if (/join_counters/.test(sql)) return /^\s*SELECT/.test(sql) ? { n: 0 } : { n: 1 };
        return null;
      },
      async run() { if (/INSERT INTO join_plan_cache/.test(sql)) db.cache = { saved_at: a[1], data: a[2] }; return { meta: { changes: 1 } }; } });
    return { bind: st };
  }
  async batch([claim, save]) {   // the claim's rule, as the SQL above proves it
    if (this.down) throw new Error('D1_ERROR');
    const [, tx, eh, ph, , , limit] = claim.a;
    if (this.slots.length >= limit || this.slots.some((s) => s.tx === tx || s.eh === eh || s.ph === ph)) return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }];
    this.slots.push({ tx, eh, ph });
    const cols = /INSERT INTO join_attempts \(([^)]*)\)/.exec(save.sql)[1].split(', ');
    this.rows.set(tx, Object.fromEntries(cols.map((c, i) => [c, save.a[i]])));
    return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
  }
}
let real; let log; let calls;
beforeEach(() => {
  real = globalThis.fetch; log = console.log; console.log = () => {}; calls = [];
  globalThis.fetch = async (u, init = {}) => {
    const url = String(u); calls.push({ url, method: init.method || 'GET', body: init.body });
    const j = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
    if (url.includes('challenges.cloudflare.com')) return j({ success: true });
    if (url.includes('api.resend.com')) return j({ id: 'x' });
    const plan = /\/9554\/clubs\/plans\/([0-9a-f]{32})/.exec(url);
    if (plan && NY[`9554/${plan[1]}`]) return j(NY[`9554/${plan[1]}`].body);
    if (/\/clubs$/.test(url)) return j({ status: { message: 'success' }, club: {} });
    return j({}, 404);
  };
});
afterEach(() => { globalThis.fetch = real; console.log = log; });
const HOST = 'https://hypeathletics.xrev.co';
const ENV = (db, day = '2026-12-28', extra = {}) => ({ JOIN_ENABLED: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 's', JOIN_DB: db, TURNSTILE_SECRET: 's', JOIN_ALERT_TO: 'staff@example.com',
  LEAD_RESEND_API_KEY: 'r', LEAD_FROM: 'HYPE <join@hypeathletics.org>', ABC_PROSPECTS_ENABLED: 'true', ABC_PAYPAGE_OFF: 'true', JOIN_PREVIEW: 'true', JOIN_TEST_DATE: day, ...extra });
const get = async (env, action, q = '') => (await handleJoin(new Request(`${HOST}/api/join/${action}${q}`), env, action)).json();
const ANN = { firstName: 'Ann', lastName: 'Jones', age: 35 };
async function pass(env, key, n, extra = {}) {
  const plans = await get(env, 'plans', '?club=9554');
  const plan = plans.plans.find((p) => p.offerKey === key) || extra.plan;
  calls = [];
  const r = await handleJoin(new Request(`${HOST}/api/join/prospect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ club: '9554', requestId: hex(n), planId: plan.planId,
    shownSummary: plan.summary, member: { firstName: 'Mary', lastName: 'Jones', email: `m${n}@example.com`, cellPhone: phone(n), age: 36 }, turnstile: 't', ...extra.body }) }), env, 'prospect');
  return { status: r.status, d: await r.json(), plan, mail: calls.filter((c) => c.url.includes('api.resend.com')).length };
}

test('open right away, before January 1: the three plans are listed with the words, and a pass takes a slot, Family with its people', async () => {
  const db = new Db(); const env = ENV(db);
  const d = await get(env, 'plans', '?club=9554');
  const w = offerWords();
  assert.deepEqual([d.offer.state, d.offer.tag, d.offer.line, d.offer.feeLine, d.offer.payLine, d.offer.finePrint], ['open', w.tag, w.line, w.fee, w.pay,NEW_YEAR_2027.finePrint]);
  assert.deepEqual(d.offer.offers.map((o) => [o.key, o.planId]), [['individual', IDS.individual], ['couple', IDS.couple], ['family', IDS.family]]);
  assert.equal(d.plans.find((p) => p.planId === IDS.family).additionalMembers, 5);
  assert.equal(JSON.stringify(d.offer).includes('taken'), false, 'the count is not shown');
  const one = await pass(env, 'individual', 1);
  assert.deepEqual([one.status, one.d.pass.plan, one.d.pass.dueToday, db.slots.length, one.mail], [200, 'Individual, New Year special', 5400, 1, 1]);
  const fam = await pass(env, 'family', 2, { body: { secondaries: [ANN, { firstName: 'Sam', lastName: 'Jones', age: 9 }], household: true } });
  assert.deepEqual([fam.status, fam.d.pass.plan, db.slots.length, JSON.parse(db.rows.get(hex(2)).people).people.length], [200, 'Family, New Year special', 2, 2]);
  // A Couple with nobody else is refused before it can take a slot.
  assert.deepEqual([(await pass(env, 'couple', 3)).d.code, db.slots.length], ['none', 2]);
  // The same request again: its pass, no second slot.
  assert.deepEqual([(await pass(env, 'individual', 1)).status, db.slots.length], [200, 2]);
});

test('when it starts: legal\'s one sentence on the offer, the pass and the customer email, and no second start line anywhere; the staff email has the date; a regular pass says none of it', async () => {
  const w = offerWords();
  const dated = NEW_YEAR_2027.startWhen === 'january1';
  assert.deepEqual([w.startsOn, w.pay], dated
    ? ['on or after January 1, 2027', 'Your membership starts when you pay at the front desk, on or after January 1, 2027.'] : ['today', PAY_LINE]);
  const env = ENV(new Db(), '2026-12-28', { DESK_PASS_EMAIL: 'true' });
  const d = await get(env, 'plans', '?club=9554');
  assert.equal(d.offer.payLine, w.pay);
  assert.equal(JSON.stringify(d.offer).includes('can start'), false);
  await pass(env, 'individual', 1);
  const mails = calls.filter((c) => c.url.includes('api.resend.com')).map((c) => JSON.parse(c.body));
  const staff = mails.find((m) => m.to[0] === 'staff@example.com'); const mine = mails.find((m) => m.to[0] === 'm1@example.com');
  assert.ok(staff.text.includes(`\nMembership can start: ${w.startsOn}\n`) && staff.html.includes(w.startsOn), staff.text);
  assert.ok(mine.text.includes(`Nothing has been charged. ${w.pay}\n\nBring a photo ID.\n`), mine.text);
  assert.ok(mine.html.includes(w.pay));
  assert.equal(/can start/.test(mine.text + mine.html), false, 'one sentence, not two');
  // Every other pass: the usual sentence, no date.
  const args = { club: '9554', clubName: 'Dearborn Heights', firstName: 'M', lastName: 'J', planName: 'Individual · 12 months', due: '$89', member: { firstName: 'M', lastName: 'J' }, submitted: 'x', abc: 'off' };
  assert.ok(deskPassEmailText(args).includes(`Nothing has been charged. ${PAY_LINE}\n`));
  assert.equal(/can start|January 1/.test(deskPassEmailText(args) + deskPassAlertLines(args).join('\n')), false);
  // The pass on the page: its own line back unless the plan is the offer's.
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.ok(page.includes('You are not a member yet. <span data-pass-pay>{PAY_LINE}</span></p>'));
  assert.ok(page.includes("$('[data-pass-pay]').textContent = (st.plan && st.plan.offerKey && st.offerPay) || PAY_LINE;"));
  assert.ok(page.includes("$('[data-ny-pay]').textContent = open ? w.payLine : '';"));
  assert.equal(/startLine|offerStart|data-pass-start|can start/.test(page), false);
  assert.equal(page.includes('membership starts when you pay'), false, 'the words have one place');
});

test('the count (2026-12-28): the staff email says which spot; one more email at 80 and at the last spot, and at no other', async () => {
  const mails = () => calls.filter((c) => c.url.includes('api.resend.com')).map((c) => JSON.parse(c.body));
  for (const [taken, alert] of [[0, ''], [78, ''], [79, 'Get ready to pause the HYPE Dearborn Heights ads'], [80, ''], [98, ''], [99, 'Pause the HYPE Dearborn Heights New Year ads and switch that offer off']]) {
    assert.equal((await pass(ENV(new Db(taken)), 'individual', 500 + taken)).status, 200);
    const [staff, count, ...rest] = mails();
    assert.ok(staff.text.includes(`\nNew Year spot ${taken + 1} of ${LIMIT}\n`) && staff.html.includes(`New Year spot ${taken + 1} of ${LIMIT}`), staff.text);
    assert.equal(rest.length, 0);
    if (!alert) { assert.equal(count, undefined, String(taken)); continue; }
    assert.deepEqual([count.subject, count.to, count.text], [`[TEST] ${alert}`, ['staff@example.com'], `${alert}\n${taken + 1} of ${LIMIT} New Year spots at HYPE Dearborn Heights are taken.`]);
    assert.equal(/Mary|Jones|@example/.test(count.text + count.html), false, 'nobody\'s details');
  }
  assert.deepEqual([0, 79, 81, 100].map((n) => offerCountLine(n, 0)), ['', '', '', '']);
  // A pass that is not the offer's says nothing about spots.
  const args = { clubName: 'Wayne', planName: 'Individual', due: '$1', member: { firstName: 'M', lastName: 'J' }, submitted: 'x', abc: 'off' };
  assert.equal(deskPassAlertLines(args).join('\n').includes('spot'), false);
});

test('the spot number, in a real SQLite: the order taken, not the time or the id; another offer apart; none is 0', { skip: noPy }, async () => {
  let sent; const db = { prepare: (sql) => ({ bind: (...a) => ({ first: async () => { sent = [sql, a]; return { n: 3 }; } }) }) };
  assert.equal(await offerSpot(db, 'ny2027', 'b'), 3);
  assert.equal(await offerSpot({ prepare: () => ({ bind: () => ({ first: async () => null }) }) }, 'ny2027', 'b'), 0);
  const [sql] = sent;
  const code = ['import json, sqlite3, sys', 'schema, sql = json.load(sys.stdin)', 'db = sqlite3.connect(":memory:"); db.executescript(schema)',
    'for o, t in [("ny2027", "z"), ("other", "q"), ("ny2027", "a"), ("ny2027", "m")]: db.execute("INSERT INTO offer_slots (offer, tx, email_hash, phone_hash, taken_at) VALUES (?, ?, ?, ?, ?)", (o, t, t, t, "2026-12-28"))',
    'print(json.dumps([db.execute(sql, ("ny2027", t, "")).fetchone()[0] for t in ["z", "a", "m", "none"]]))'].join('\n');
  const r = spawnSync('python3', ['-c', code], { input: JSON.stringify([SCHEMA, sql]), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [1, 2, 3, 0]);
});

test('full: the page, the banner and the pass all say so; nothing is saved or sent; the regular plans stay', async () => {
  const open = await get(ENV(new Db()), 'plans', '?club=9554');
  const plan = open.plans.find((p) => p.offerKey === 'individual');
  const db = new Db(LIMIT); const env = ENV(db);
  const d = await get(env, 'plans', '?club=9554');
  const gone = 'The first 100 spots at HYPE Dearborn Heights are gone.';
  assert.deepEqual([d.offer.state, d.offer.message, d.plans.some((p) => p.offerKey)], ['full', gone, false]);
  assert.deepEqual(await get(env, 'offer'), { state: 'full', message: gone });
  const late = await pass(env, 'individual', 7, { plan });   // the page was open since before the last slot went
  assert.deepEqual([late.status, late.d, late.mail, db.slots.length, db.rows.size], [409, { error: 'offer', code: 'full', message: gone }, 0, LIMIT, 0]);
});

test('one per person; a database error is closed, never a pass; no last day, but an offer with one is over after it', async () => {
  const db = new Db(); const env = ENV(db);
  assert.equal((await pass(env, 'individual', 1)).status, 200);
  const twice = await pass(env, 'individual', 2, { body: { member: { firstName: 'Mary', lastName: 'Jones', email: 'm1@example.com', cellPhone: phone(2), age: 36 } } });
  assert.deepEqual([twice.status, twice.d.code, twice.d.message, twice.mail, db.slots.length], [409, 'duplicate', offerWords().duplicate, 0, 1]);
  const { plan } = await pass(ENV(new Db()), 'individual', 3);
  const down = new Db(); down.down = true;
  assert.deepEqual((await get(ENV(down), 'plans', '?club=9554')).offer, { state: 'off' });
  const o = await pass(ENV(down), 'individual', 4, { plan });
  assert.deepEqual([o.status, o.d.code, o.d.message, o.mail], [409, 'closed', offerWords().closed, 0]);
  // The offer as it is, on a later day: still open, a pass is given, and nothing sent or shown has an end date.
  const later = ENV(new Db(), '2027-02-15', { DESK_PASS_EMAIL: 'true' });
  const l = await get(later, 'plans', '?club=9554');
  assert.deepEqual([l.offer.state, l.plans.filter((p) => p.offerKey).length], ['open', 3]);
  calls = [];
  assert.equal((await pass(later, 'individual', 5)).status, 200);
  const mails = calls.filter((c) => c.url.includes('api.resend.com')).map((c) => c.body);
  assert.equal(mails.length, 2, 'staff and customer');
  assert.equal(/January 10|whichever comes first|offer ended/.test(JSON.stringify(l) + mails.join('')), false);
  // The same offer with a last day, for one that has it.
  try {
    NEW_YEAR_2027.end = '2027-03-31';
    const over = ENV(new Db(), '2027-04-01');
    const e = await get(over, 'plans', '?club=9554');
    assert.deepEqual([e.offer.state, e.offer.message, e.plans.some((p) => p.offerKey)], ['ended', 'This offer ended March 31.', false]);
    assert.deepEqual([(await pass(over, 'individual', 6, { plan })).d.error, await get(over, 'offer')], ['plan_unavailable', { state: 'ended' }]);
  } finally { NEW_YEAR_2027.end = null; }
});

test('/offer, the new route: GET only, 30 seconds of cache and only the state in it; every other route\'s answer stays uncached as before', async () => {
  const env = ENV(new Db());
  const raw = (action, init) => handleJoin(new Request(`${HOST}/api/join/${action}${action === 'plans' ? '?club=9554' : ''}`, init), env, action);
  const o = await raw('offer');
  assert.deepEqual([o.status, o.headers.get('cache-control'), o.headers.get('x-abc-calls'), Object.keys(await o.json())], [200, 'public, max-age=30', '0', ['state']]);
  assert.equal((await raw('offer', { method: 'POST', body: '{}' })).status, 405);
  const POST = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ club: '9554' }) };
  for (const [action, init] of [['version'], ['plans'], ['paypage', POST], ['agreement', POST], ['prospect', POST]]) assert.equal((await raw(action, init)).headers.get('cache-control'), 'no-store', action);
  // Switched off, the route is not there at all.
  assert.equal((await handleJoin(new Request(`${HOST}/api/join/offer`), { ...env, JOIN_ENABLED: '' }, 'offer')).status, 404);
});

test('the banner\'s question never calls ABC and says nothing about how many are left; off without a saved plan list', async () => {
  const db = new Db(40); const env = ENV(db);
  assert.deepEqual(await get(env, 'offer'), { state: 'off' });
  await get(env, 'plans', '?club=9554');   // saves the list
  calls = [];
  assert.deepEqual(await get(env, 'offer'), { state: 'open' });
  assert.equal(calls.length, 0);
  await assert.rejects(offerTaken({ prepare: () => ({ bind: () => ({ first: async () => null }) }) }, 'x'), /offer count/);
});
