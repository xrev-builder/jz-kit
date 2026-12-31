// Lead forms server (server/lead.js): the per-visitor limit, the spam check and the one Resend key name
// (CTO, 2026-12-18). Mocks only: nothing is sent. Run: npm test
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleLead, leadOverLimit, LEAD_LIMITS, TOUR_ABC_PER_DAY } from '../server/lead.js';
import { visitorKey } from '../server/joinstore.js';

// Only what the lead limit uses: the counter bump and the 24-hour sum, as SQLite would answer them.
// Plus the lead_submissions row (2026-12-27): the INSERT and the send-status UPDATE, with the order of events in db.log.
class CountD1 {
  constructor() { this.m = new Map(); this.leads = new Map(); this.log = []; this.failInsert = false; }
  prepare(sql) {
    const db = this;
    return { bind: (...a) => ({
      async run() {
        const ins = /^INSERT INTO lead_submissions \(([^)]*)\) VALUES \(([^)]*)\)$/.exec(sql);
        if (ins) {
          if (db.failInsert) throw new Error('D1_ERROR: no such table: lead_submissions');
          const cols = ins[1].split(', ');
          assert.equal(ins[2], cols.map((_, i) => `?${i + 1}`).join(', '));
          const row = Object.fromEntries(cols.map((c, i) => [c, a[i]]));
          db.leads.set(row.id, row); db.log.push('lead-insert'); return { meta: { changes: 1 } };
        }
        if (sql === 'UPDATE lead_submissions SET send_status = ?2, send_http = ?3, sent_at = ?4 WHERE id = ?1') {
          const r = db.leads.get(a[0]); if (r) Object.assign(r, { send_status: a[1], send_http: a[2], sent_at: a[3] });
          db.log.push('lead-status'); return { meta: { changes: r ? 1 : 0 } };
        }
        // A tour request's ABC prospect (2026-12-28): the claim, then the result.
        if (sql === "UPDATE lead_submissions SET prospect_state = 'sending' WHERE id = ?1 AND prospect_state IS NULL") {
          if (db.noProspectColumns) throw new Error('D1_ERROR: no such column: prospect_state');
          const r = db.leads.get(a[0]); const ok = Boolean(r) && r.prospect_state == null;
          if (ok) r.prospect_state = 'sending';
          db.log.push('tour-claim'); return { meta: { changes: ok ? 1 : 0 } };
        }
        if (sql === 'UPDATE lead_submissions SET prospect_state = ?2, prospect_http = ?3, prospect_id = ?4 WHERE id = ?1') {
          Object.assign(db.leads.get(a[0]), { prospect_state: a[1], prospect_http: a[2], prospect_id: a[3] });
          db.log.push('tour-result'); return { meta: { changes: 1 } };
        }
        throw new Error('unexpected sql ' + sql);
      },
      async first() {
        if (sql === 'SELECT n FROM join_counters WHERE k = ?1') return db.m.has(a[0]) ? { n: db.m.get(a[0]) } : null;
        if (/^INSERT INTO join_counters \(k, n\) VALUES \(\?1, 1\) ON CONFLICT\(k\) DO UPDATE SET n = n \+ 1 WHERE n < \?2 RETURNING n$/.test(sql)) {
          const had = db.m.get(a[0]) || 0; if (had && had >= a[1]) return null;
          db.m.set(a[0], had + 1); return { n: had + 1 };
        }
        if (/^INSERT INTO join_counters \(k, n\) VALUES \(\?1, 1\) ON CONFLICT\(k\) DO UPDATE SET n = n \+ 1 RETURNING n$/.test(sql)) {
          const n = (db.m.get(a[0]) || 0) + 1; db.m.set(a[0], n); return { n };
        }
        if (/^SELECT SUM\(n\) AS n FROM join_counters WHERE k >= \?1 AND k <= \?2$/.test(sql)) {
          let s = 0; let any = false;
          for (const [k, v] of db.m) if (k >= a[0] && k <= a[1]) { s += v; any = true; }
          return { n: any ? s : null };
        }
        throw new Error('unexpected sql ' + sql);
      },
    }) };
  }
}

let calls; let realFetch; let resendStatus = 200; let activeDb = null; let abcReply;
beforeEach(() => {
  calls = []; realFetch = globalThis.fetch;
  resendStatus = 200;
  abcReply = () => new Response(JSON.stringify({ status: { message: 'success' }, result: { memberId: 'c'.repeat(32), barcode: '' } }), { status: 200 });
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push({ url: u, body: init.body });
    if (u.includes('challenges.cloudflare.com')) return new Response(JSON.stringify({ success: String(init.body).includes('response=good') }), { status: 200 });
    if (u.includes('api.resend.com')) {
      if (activeDb) activeDb.log.push('resend');
      if (resendStatus === 'throw') throw new Error('network');
      return new Response('{}', { status: resendStatus });
    }
    if (u.includes('api.abcfinancial.com')) { if (activeDb) activeDb.log.push('abc'); return abcReply(); }
    return new Response('{}', { status: 200 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const IP = '203.0.113.9';
const lead = (extra = {}, ip = IP) => new Request('https://hypeathletics.xrev.co/api/lead', {
  method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip },
  body: JSON.stringify({ kind: 'tour', name: 'Test Person', phone: '3135550100', location: 'dearborn-heights', ...extra }),
});
const ENV = () => ({ LEAD_RESEND_API_KEY: 'k', LEAD_ALERT_TO: 'ops@example.com', LEAD_TEST: 'true', JOIN_DB: new CountD1(), JOIN_EVENT_SALT: 'salt' });
const resends = () => calls.filter((c) => c.url.includes('api.resend.com'));
const H = 3600 * 1000;

test('lead limit: at most LEAD_LIMITS.hour a visitor an hour; the next is 429 before the spam check or any email', async () => {
  const env = { ...ENV(), TURNSTILE_SECRET: 's' };
  const t0 = new Date('2026-12-18T15:10:00Z');
  for (let i = 0; i < LEAD_LIMITS.hour; i++) assert.equal(await leadOverLimit(lead(), env, t0), false, `lead ${i + 1}`);
  assert.equal(await leadOverLimit(lead(), env, t0), true);
  assert.equal(await leadOverLimit(lead({}, '198.51.100.7'), env, t0), false, 'another visitor is counted apart');
  // Through the endpoint: this visitor's current hour (and the next, in case the clock turns) already at the limit.
  const env2 = { ...ENV(), TURNSTILE_SECRET: 's' };
  for (const d of [new Date(), new Date(Date.now() + H)]) env2.JOIN_DB.m.set(await visitorKey(lead(), 'lead', d, 'salt'), LEAD_LIMITS.hour);
  const r = await handleLead(lead({ 'cf-turnstile-response': 'good' }), env2);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error, 'slow_down');
  assert.equal(calls.length, 0, 'no spam check, no email, no webhook');
});

test('lead limit: at most LEAD_LIMITS.day in any 24 hours, across hours', async () => {
  const env = ENV();
  const t0 = new Date('2026-12-18T00:30:00Z');
  // Two an hour for the first five hours: 10, all allowed.
  for (let h = 0; h < 5; h++) for (let j = 0; j < 2; j++) assert.equal(await leadOverLimit(lead(), env, new Date(t0.getTime() + h * H)), false, `hour ${h}`);
  assert.equal(await leadOverLimit(lead(), env, new Date(t0.getTime() + 6 * H)), true, 'the 11th within 24 hours');
  // 24 hours after the first ones, those have left the window.
  assert.equal(await leadOverLimit(lead(), env, new Date(t0.getTime() + 25 * H)), false);
});

test('lead limit rows are the purge\'s ip: rows: salted hash, hour at the end of the key', async () => {
  const now = new Date('2026-12-18T15:10:00Z');
  const key = await visitorKey(lead(), 'lead', now, 'salt');
  assert.match(key, /^ip:[0-9a-f]{24}:lead:\d{4}-\d{2}-\d{2}T\d{2}$/);
  assert.equal(key.slice(-13), '2026-12-18T15');   // purgeOldCounters reads substr(k, -13): gone after 2 days
  assert.equal(key.includes(IP), false);
});

test('lead limit without the database or the salt: not counted, the lead still goes', async () => {
  for (const drop of ['JOIN_DB', 'JOIN_EVENT_SALT']) {
    const env = ENV(); delete env[drop];
    for (let i = 0; i < LEAD_LIMITS.hour + 1; i++) assert.equal(await leadOverLimit(lead(), env), false, drop);
    assert.equal((await handleLead(lead(), env)).status, 200, drop);
  }
});

test('spam check on: no token or a bad one is 403 and nothing is sent; a good one goes', async () => {
  const env = { ...ENV(), TURNSTILE_SECRET: 's' };
  for (const extra of [{}, { 'cf-turnstile-response': 'bad' }]) {
    calls = [];
    assert.equal((await handleLead(lead(extra), env)).status, 403);
    assert.equal(resends().length, 0);
  }
  calls = [];
  assert.equal((await handleLead(lead({ 'cf-turnstile-response': 'good' }), env)).status, 200);
  assert.equal(resends().length, 1);
});

test('preview (LEAD_TEST) with LEAD_ALERT_TO empty: the staff alert never falls back to LEAD_TO_*; 503 not_configured, nothing sent', async () => {
  for (const LEAD_ALERT_TO of [undefined, '', ' , ']) {
    calls = [];
    const env = { ...ENV(), LEAD_ALERT_TO, LEAD_TO_TOUR: 'desk@example.com', LEAD_TO_INSURANCE: 'desk@example.com', LEAD_WEBHOOK_URL: 'https://hook.example.com/x' };
    const r = await handleLead(lead(), env);
    assert.equal(r.status, 503, String(LEAD_ALERT_TO));
    assert.equal((await r.json()).error, 'not_configured');
    assert.equal(calls.length, 0, `${LEAD_ALERT_TO}: no email, no webhook, no spam check`);
    assert.equal(env.JOIN_DB.m.size, 0, 'not even counted');
  }
});

test('preview (LEAD_TEST) with LEAD_ALERT_TO empty and LEAD_AUTOREPLY on: no confirmation to the typed address; 503, nothing sent', async () => {
  for (const LEAD_ALERT_TO of [undefined, '']) {
    calls = [];
    const env = { ...ENV(), LEAD_ALERT_TO, LEAD_AUTOREPLY: 'true', LEAD_TO_TOUR: 'desk@example.com' };
    const r = await handleLead(lead({ email: 'visitor@example.com' }), env);
    assert.equal(r.status, 503);
    assert.equal(calls.length, 0);
  }
  // With LEAD_ALERT_TO set, the confirmation goes there, never to the typed address.
  calls = [];
  assert.equal((await handleLead(lead({ email: 'visitor@example.com' }), { ...ENV(), LEAD_AUTOREPLY: 'true' })).status, 200);
  const to = resends().map((c) => JSON.parse(c.body).to);
  assert.deepEqual(to, [['ops@example.com'], ['ops@example.com']]);
  // Off the preview, the per-kind address still works as before.
  calls = [];
  const live = { ...ENV(), LEAD_TEST: undefined, LEAD_ALERT_TO: undefined, LEAD_TO_TOUR: 'desk@example.com' };
  assert.equal((await handleLead(lead(), live)).status, 200);
  assert.deepEqual(resends().map((c) => JSON.parse(c.body).to), [['desk@example.com']]);
});

test('one key name: RESEND_API_KEY alone sends nothing (503); LEAD_RESEND_API_KEY sends the alert to LEAD_ALERT_TO, [TEST] on the preview', async () => {
  const env = ENV(); delete env.LEAD_RESEND_API_KEY;
  assert.equal((await handleLead(lead(), { ...env, RESEND_API_KEY: 'k' })).status, 503);
  assert.equal(calls.length, 0);
  assert.equal((await handleLead(lead({ email: 'visitor@example.com' }), ENV())).status, 200);
  const [mail] = resends().map((c) => JSON.parse(c.body));
  assert.deepEqual(mail.to, ['ops@example.com']);
  assert.match(mail.subject, /^\[TEST\] /);
});

// ---- The site keeps the forms (Jamal, 2026-12-27: "The site needs to keep the forms themselves")
test('lead store: a row before the email; sent on 200; failed with send_http on 403, 502 or no answer; the visitor\'s answer as before', async () => {
  for (const [status, want, http, answer] of [[200, 'sent', 200, 200], [403, 'failed', 403, 502], [502, 'failed', 502, 502], ['throw', 'failed', 0, 502]]) {
    const env = ENV(); activeDb = env.JOIN_DB; resendStatus = status;
    const r = await handleLead(lead({ email: 'visitor@example.com', message: 'Hi' }), env);
    activeDb = null;
    assert.equal(r.status, answer, String(status));
    assert.deepEqual(env.JOIN_DB.log, ['lead-insert', 'resend', 'lead-status'], `${status}: saved before the send, status after`);
    const [row] = [...env.JOIN_DB.leads.values()];
    assert.equal(env.JOIN_DB.leads.size, 1);
    assert.equal(row.send_status, want, String(status));
    assert.equal(row.send_http, http, String(status));
    if (want === 'sent') assert.match(row.sent_at, /^\d{4}-\d{2}-\d{2}T/); else assert.equal(row.sent_at, null);
    assert.deepEqual([row.kind, row.name, row.phone, row.email, row.location, row.message], ['tour', 'Test Person', '3135550100', 'visitor@example.com', 'dearborn-heights', 'Hi']);
    assert.match(row.id, /^[0-9a-f-]{36}$/);
  }
});

test('lead store: a failed insert is logged (no personal fields) and the email still goes', async () => {
  const env = ENV(); env.JOIN_DB.failInsert = true;
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  let r;
  try { r = await handleLead(lead({ email: 'visitor@example.com' }), env); } finally { console.log = orig; }
  assert.equal(r.status, 200);
  assert.equal(resends().length >= 1, true, 'the staff email went');
  assert.equal(env.JOIN_DB.leads.size, 0);
  const line = logs.find((l) => l.startsWith('lead-store-error'));
  assert.ok(line, 'lead-store-error logged');
  assert.match(line, /"kind":"tour","step":"insert"/);
  for (const p of ['Test Person', '3135550100', 'visitor@example.com']) assert.equal(line.includes(p), false, p);
  // No database binding at all: the same.
  const env2 = ENV(); delete env2.JOIN_DB; calls = [];
  const o2 = console.log; console.log = () => {};
  try { assert.equal((await handleLead(lead(), env2)).status, 200); } finally { console.log = o2; }
  assert.equal(resends().length, 1);
});

test('lead store: honeypot, bad input, 429 and a failed Turnstile store nothing; no email configured stores failed with no HTTP', async () => {
  const none = async (req, env) => { await handleLead(req, env); assert.equal(env.JOIN_DB.leads.size, 0); };
  await none(lead({ company: 'bot' }), ENV());
  assert.deepEqual(await (await handleLead(lead({ company: 'bot' }), ENV())).json(), { ok: true, counted: false });   // the page sends no conversion
  await none(lead({ name: '' }), ENV());
  await none(lead({ kind: 'nope' }), ENV());
  await none(lead({ phone: '123' }), ENV());
  await none(lead({ kind: 'newyear-waitlist', email: 'visitor@example.com', option: 'Couple' }), ENV());   // no such form (2026-12-27)
  const busy = ENV();
  for (const d of [new Date(), new Date(Date.now() + H)]) busy.JOIN_DB.m.set(await visitorKey(lead(), 'lead', d, 'salt'), LEAD_LIMITS.hour);
  assert.equal((await handleLead(lead(), busy)).status, 429); assert.equal(busy.JOIN_DB.leads.size, 0);
  const ts = { ...ENV(), TURNSTILE_SECRET: 's' };
  assert.equal((await handleLead(lead({ 'cf-turnstile-response': 'bad' }), ts)).status, 403); assert.equal(ts.JOIN_DB.leads.size, 0);
  const tsOk = { ...ENV(), TURNSTILE_SECRET: 's' };
  assert.equal((await handleLead(lead({ 'cf-turnstile-response': 'good' }), tsOk)).status, 200); assert.equal(tsOk.JOIN_DB.leads.size, 1);
  // No Resend key (and no webhook): the visitor's answer is still 503 not_configured; the row says failed, no HTTP.
  const nokey = ENV(); delete nokey.LEAD_RESEND_API_KEY;
  assert.equal((await handleLead(lead(), nokey)).status, 503);
  const [row] = [...nokey.JOIN_DB.leads.values()];
  assert.deepEqual([row.send_status, row.send_http, row.sent_at], ['failed', null, null]);
});

test('lead store: the row holds only what the form sent (NULL for the rest), the source tags and label', async () => {
  const env = ENV();
  assert.equal((await handleLead(new Request('https://hypeathletics.xrev.co/api/lead', {
    method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': IP },
    body: JSON.stringify({ kind: 'tour', name: 'Test Person', phone: '3135550100', option: 'Couple', source: { utm_source: 'google', gclid: 'abc', bogus: 'x' }, extra: 'not a field', company: '' }),
  }), env)).status, 200);
  const [row] = [...env.JOIN_DB.leads.values()];
  const COLS = ['id', 'created_at', 'kind', 'location', 'name', 'phone', 'email', 'insurer', 'when_wanted', 'event_type', 'event_date', 'guests', 'event_time',
    'message', 'waitlist_option', 'page', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'ad_network', 'ad_device', 'ad_match',
    'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'referrer', 'landing_page', 'first_seen', 'source_label', 'send_status', 'send_http', 'sent_at'];
  assert.deepEqual(Object.keys(row).sort(), [...COLS].sort());
  // `option` was the waitlist's (removed 2026-12-27): dropped from a post, its column always NULL.
  const sent = { kind: 'tour', name: 'Test Person', phone: '3135550100', utm_source: 'google', gclid: 'abc' };
  for (const c of COLS) {
    if (c in sent) assert.equal(row[c], sent[c], c);
    else if (!['id', 'created_at', 'source_label', 'send_status', 'send_http', 'sent_at'].includes(c)) assert.equal(row[c], null, `${c} was not sent`);
  }
  assert.ok(row.source_label);
  assert.equal(row.send_status, 'sent');
  // The table in join-schema.sql has exactly these columns, and join-migrate.sh makes it with the same line.
  const { readFileSync } = await import('node:fs');
  const schema = readFileSync(new URL('../deploy/join-schema.sql', import.meta.url), 'utf8');
  const migrate = readFileSync(new URL('../deploy/join-migrate.sh', import.meta.url), 'utf8');
  const line = /^CREATE TABLE IF NOT EXISTS lead_submissions \((.*)\);$/m.exec(schema);
  assert.ok(line);
  // The three ABC prospect columns (2026-12-28) are never in the insert: an older table without them still keeps the lead.
  const TOUR_COLS = ['prospect_state', 'prospect_http', 'prospect_id'];
  assert.deepEqual(line[1].split(', ').map((d) => d.split(' ')[0]), [...COLS, ...TOUR_COLS]);
  assert.ok(migrate.includes(`for col in ${TOUR_COLS.join(' ')}; do`) && migrate.includes('ALTER TABLE lead_submissions ADD COLUMN $col $type'));
  assert.ok(migrate.includes(`--command "CREATE TABLE IF NOT EXISTS lead_submissions (${line[1]})"`));
  assert.ok(migrate.includes('CREATE INDEX IF NOT EXISTS lead_submissions_status ON lead_submissions (send_status, created_at)'));
});

// ---- A tour request as one ABC prospect (TOUR_TO_ABC, 2026-12-28)
const TOUR = (extra = {}) => ({ ...ENV(), LEAD_TEST: undefined, TOUR_TO_ABC: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', ...extra });
const tour = (extra = {}) => lead({ adult: true, email: 'visitor@example.com', ...extra });
const abcCalls = () => calls.filter((c) => c.url.includes('api.abcfinancial.com'));
const rowOf = (env) => [...env.JOIN_DB.leads.values()][0];

test('tour to ABC: off unless exactly "true", with keys, and never on the test site; no ABC call and no prospect_state', async () => {
  for (const [label, extra] of [['unset', { TOUR_TO_ABC: undefined }], ['TRUE', { TOUR_TO_ABC: 'TRUE' }], ['no key', { ABC_APP_KEY: '' }],
    ['mock', { ABC_MOCK: 'true' }], ['LEAD_TEST', { LEAD_TEST: 'true' }], ['JOIN_PREVIEW', { JOIN_PREVIEW: 'true' }]]) {
    calls = []; const env = TOUR(extra);
    assert.equal((await handleLead(tour(), env)).status, 200, label);
    assert.equal(abcCalls().length, 0, label); assert.equal(rowOf(env).prospect_state, undefined, label);
  }
});

test('tour to ABC: saved, emailed, then one prospect with ABC\'s documented fields only; insurance and rental never', async () => {
  const env = TOUR({ JOIN_CAMPAIGN_MAP: JSON.stringify({ google_ads: 'G1' }) }); activeDb = env.JOIN_DB;
  const r = await handleLead(tour({ name: 'Zoë van Dyke', phone: '+1 (313) 555-0100', when: 'Evenings', message: 'My knee surgery', source: { gclid: 'click', utm_campaign: 'new<year>', utm_term: 'secret term' } }), env);
  activeDb = null;
  assert.equal(r.status, 200);
  assert.deepEqual(env.JOIN_DB.log, ['lead-insert', 'resend', 'lead-status', 'tour-claim', 'abc', 'tour-result']);
  const [c] = abcCalls();
  assert.equal(abcCalls().length, 1);
  assert.match(c.url, /\/9554\/prospects$/);
  const p = JSON.parse(c.body).prospects[0].prospect;
  assert.deepEqual(Object.keys(p).sort(), ['agreement', 'note', 'personal']);
  assert.deepEqual(p.personal, { firstName: 'Zoe', lastName: 'van Dyke', sendEmail: 'false', email: 'visitor@example.com', mobilePhone: '3135550100' });
  assert.deepEqual(Object.keys(p.agreement).sort(), ['beginDate', 'campaignId']);
  assert.match(p.agreement.beginDate, /^\d{4}-\d{2}-\d{2}$/); assert.equal(p.agreement.campaignId, 'G1');
  assert.equal(p.note.text, 'Asked for a tour on the website. Best time to visit: Evenings. Came from: Google Ads. Campaign: new year.');
  for (const no of ['knee', 'secret term', 'click']) assert.equal(c.body.includes(no), false, no);
  assert.deepEqual([rowOf(env).prospect_state, rowOf(env).prospect_http, rowOf(env).prospect_id], ['added', 200, 'c'.repeat(32)]);
  calls = []; await handleLead(tour({ location: 'wayne' }), TOUR());
  assert.match(abcCalls()[0].url, /\/9553\/prospects$/);
  for (const kind of ['insurance', 'rental']) { calls = []; await handleLead(tour({ kind }), TOUR()); assert.equal(abcCalls().length, 0, kind); }
});

test('tour to ABC: 18 or over must be confirmed; a gym or a full name that is missing sends nothing; the row says why', async () => {
  for (const [want, extra] of [['age', { adult: undefined }], ['age', { adult: false }], ['age', { adult: 'yes' }], ['gym', { location: 'belle-isle' }], ['gym', { location: '' }], ['name', { name: 'Cher' }], ['name', { name: '李 小龙' }]]) {
    calls = []; const env = TOUR();
    assert.equal((await handleLead(tour(extra), env)).status, 200, want);
    assert.equal(abcCalls().length, 0, want); assert.equal(rowOf(env).prospect_state, want);
  }
});

test('tour to ABC: a refusal, an error inside a 200, no id or no answer never changes the visitor\'s answer and is never retried', async () => {
  const j = (b, s = 200) => () => new Response(JSON.stringify(b), { status: s });
  for (const [reply, state, http] of [[j({}, 401), 'failed', 401], [j({}, 500), 'failed', 500], [j({ status: { message: 'Invalid request' } }), 'failed', 200],
    [j({ status: { message: 'success' }, result: {} }), 'no_id', 200], [() => { throw new Error('network'); }, 'failed', 0]]) {
    calls = []; abcReply = reply; const env = TOUR();
    assert.equal((await handleLead(tour(), env)).status, 200);
    assert.equal(abcCalls().length, 1);
    assert.deepEqual([rowOf(env).prospect_state, rowOf(env).prospect_http, rowOf(env).prospect_id], [state, http, null]);
  }
});

test('tour to ABC: the day\'s limit, and ABC\'s daily cap less the calls kept for sign-ups', async () => {
  const { detroitDate } = await import('../server/abc.js');
  const days = [detroitDate(), detroitDate(new Date(Date.now() + H))];
  const full = TOUR(); for (const d of days) full.JOIN_DB.m.set(`abc:tour:${d}`, TOUR_ABC_PER_DAY);
  await handleLead(tour(), full);
  assert.deepEqual([abcCalls().length, rowOf(full).prospect_state], [0, 'day_cap']);
  const cap = TOUR({ ABC_DAILY_CAP: '1000', ABC_SALE_RESERVE: '200' }); for (const d of days) cap.JOIN_DB.m.set(`abc:${d}`, 800);
  await handleLead(tour(), cap);
  assert.deepEqual([abcCalls().length, rowOf(cap).prospect_state], [0, 'cap']);
});

test('tour to ABC: no saved row, a table without the columns, or a staff email that failed: nothing goes to ABC', async () => {
  const orig = console.log; console.log = () => {};
  try {
    const unsaved = TOUR(); unsaved.JOIN_DB.failInsert = true;
    assert.equal((await handleLead(tour(), unsaved)).status, 200);
    const old = TOUR(); old.JOIN_DB.noProspectColumns = true;
    assert.equal((await handleLead(tour(), old)).status, 200);
    resendStatus = 500;
    assert.equal((await handleLead(tour(), TOUR())).status, 502);
  } finally { console.log = orig; }
  assert.equal(abcCalls().length, 0);
});

test('tour to ABC: with waitUntil the visitor is answered before ABC does; the Worker passes ctx', async () => {
  let release; const gate = new Promise((r) => { release = r; }); const waits = [];
  abcReply = async () => { await gate; return new Response('{}', { status: 200 }); };
  const env = TOUR();
  assert.equal((await handleLead(tour(), env, { waitUntil: (p) => waits.push(p) })).status, 200);
  assert.equal(waits.length, 1); assert.equal(rowOf(env).prospect_id, undefined, 'still waiting on ABC');
  release(); await Promise.all(waits);
  assert.equal(rowOf(env).prospect_state, 'no_id');
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../deploy/worker.js', import.meta.url), 'utf8'), /return handleLead\(request, env, ctx\);/);
  assert.match(readFileSync(new URL('../deploy/deploy-preview.py', import.meta.url), 'utf8'), /\{'type': 'plain_text', 'name': 'TOUR_TO_ABC', 'text': ''\}/);
});

test('lead reply_to is never empty (CTO, 2026-12-27): the visitor\'s valid email on the staff alert, else info@hypeathletics.org', async () => {
  const alertOf = () => resends().map((c) => JSON.parse(c.body)).find((b) => JSON.stringify(b.to).includes('ops@example.com'));
  calls = [];
  assert.equal((await handleLead(lead({ email: 'visitor@example.com' }), ENV())).status, 200);
  assert.equal(alertOf().reply_to, 'visitor@example.com');
  // The visitor's own confirmation (when one goes) replies to HYPE, never to the sender.
  for (const b of resends().map((c) => JSON.parse(c.body))) assert.ok(b.reply_to, 'every email has a reply_to');
  for (const [label, extra] of [['none', {}], ['invalid', { email: 'not-an-email' }], ['spaced', { email: 'a b@example.com' }]]) {
    calls = [];
    assert.equal((await handleLead(lead(extra), ENV())).status, 200, label);
    assert.equal(alertOf().reply_to, 'info@hypeathletics.org', label);
  }
});
