// Lead forms server (server/lead.js): the per-visitor limit, the spam check and the one Resend key name
// (CTO, 2026-12-18). Mocks only: nothing is sent. Run: npm test
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleLead, leadOverLimit, LEAD_LIMITS } from '../server/lead.js';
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
        throw new Error('unexpected sql ' + sql);
      },
      async first() {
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

let calls; let realFetch; let resendStatus = 200; let activeDb = null;
beforeEach(() => {
  calls = []; realFetch = globalThis.fetch;
  resendStatus = 200;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push({ url: u, body: init.body });
    if (u.includes('challenges.cloudflare.com')) return new Response(JSON.stringify({ success: String(init.body).includes('response=good') }), { status: 200 });
    if (u.includes('api.resend.com')) {
      if (activeDb) activeDb.log.push('resend');
      if (resendStatus === 'throw') throw new Error('network');
      return new Response('{}', { status: resendStatus });
    }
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

// ---------------------------------------------------------------- New Year waitlist (/join/, 2026-12-19)
const WAIT = { kind: 'newyear-waitlist', name: 'Test Person', email: 'visitor@example.com', option: 'Couple' };

test('waitlist: needs a good email and one of Individual, Couple, Family; else 422 and nothing sent', async () => {
  for (const extra of [{ email: undefined }, { email: 'not-an-email' }, { option: undefined }, { option: 'couple' }, { option: 'Senior' }, { phone: '313' }]) {
    calls = [];
    const r = await handleLead(lead({ ...WAIT, ...extra }), ENV());
    assert.equal(r.status, 422, JSON.stringify(extra));
    assert.equal(resends().length, 0, JSON.stringify(extra));
  }
  calls = [];
  assert.equal((await handleLead(lead(WAIT), ENV())).status, 200);
  const [mail] = resends().map((c) => JSON.parse(c.body));
  assert.match(mail.subject, /^\[TEST\] New Year waitlist: Test Person · Dearborn Heights$/);
  assert.match(mail.text, /New Year option: Couple/);
  assert.match(mail.html, /They joined the New Year special waitlist at HYPE Dearborn Heights\. Please email them when the New Year special opens\./);
  // Another kind never carries an option.
  calls = [];
  assert.equal((await handleLead(lead({ email: 'visitor@example.com', option: 'Couple' }), ENV())).status, 200);
  assert.equal(JSON.parse(resends()[0].body).text.includes('New Year option'), false);
});

test('waitlist: the mobile number is optional (legal reviewer, 2026-12-19); one that is given is still checked; other kinds still need it', async () => {
  for (const phone of [undefined, '', '   ']) {
    calls = [];
    const r = await handleLead(lead({ ...WAIT, phone }), ENV());
    assert.equal(r.status, 200, JSON.stringify(phone));
    const [mail] = resends().map((c) => JSON.parse(c.body));
    assert.equal(/Phone:/.test(mail.text), false, 'no phone line');
    assert.equal(/tel:|sms:|>Call /.test(mail.html), false, 'no call or text button');
    assert.match(mail.html, /href="mailto:visitor@example\.com"/);
  }
  for (const phone of ['313', '313-555']) {
    calls = [];
    assert.equal((await handleLead(lead({ ...WAIT, phone }), ENV())).status, 422, phone);
    assert.equal(resends().length, 0);
  }
  calls = [];
  assert.equal((await handleLead(lead({ ...WAIT, phone: '(313) 555-0100' }), ENV())).status, 200);
  assert.match(JSON.parse(resends()[0].body).text, /Phone: \(313\) 555-0100/);
  // A tour without a phone is still refused.
  calls = [];
  assert.equal((await handleLead(lead({ phone: undefined, email: 'visitor@example.com' }), ENV())).status, 422);
  assert.equal(resends().length, 0);
});

test('waitlist recipients: LEAD_TO_WAITLIST when set (comma list), else the tour list; LEAD_ALERT_TO wins; on the test site only LEAD_ALERT_TO', async () => {
  const live = { ...ENV(), LEAD_TEST: undefined, LEAD_ALERT_TO: undefined, LEAD_TO_TOUR: 'desk@example.com' };
  const to = async (env) => { calls = []; assert.equal((await handleLead(lead(WAIT), env)).status, 200); return resends().map((c) => JSON.parse(c.body).to); };
  assert.deepEqual(await to(live), [['desk@example.com']]);
  assert.deepEqual(await to({ ...live, LEAD_TO_WAITLIST: ' list@example.com , info@example.com ,' }), [['list@example.com', 'info@example.com']]);
  assert.deepEqual(await to({ ...live, LEAD_TO_WAITLIST: 'list@example.com', LEAD_ALERT_TO: 'ops@example.com' }), [['ops@example.com']]);
  // Test site: LEAD_ALERT_TO only; without it, 503 and nothing sent (as every lead).
  assert.deepEqual(await to({ ...ENV(), LEAD_TO_WAITLIST: 'list@example.com' }), [['ops@example.com']]);
  calls = [];
  assert.equal((await handleLead(lead(WAIT), { ...ENV(), LEAD_ALERT_TO: '', LEAD_TO_WAITLIST: 'list@example.com' })).status, 503);
  assert.equal(calls.length, 0);
});

test('waitlist: no confirmation email to the person, even with LEAD_AUTOREPLY on; the spam check and the visitor limit apply', async () => {
  calls = [];
  const live = { ...ENV(), LEAD_TEST: undefined, LEAD_ALERT_TO: undefined, LEAD_TO_TOUR: 'desk@example.com', LEAD_AUTOREPLY: 'true' };
  assert.equal((await handleLead(lead(WAIT), live)).status, 200);
  assert.deepEqual(resends().map((c) => JSON.parse(c.body).to), [['desk@example.com']]);
  calls = [];
  assert.equal((await handleLead(lead(WAIT), { ...ENV(), TURNSTILE_SECRET: 's' })).status, 403);
  assert.equal(resends().length, 0);
  const env = ENV();
  for (const d of [new Date(), new Date(Date.now() + H)]) env.JOIN_DB.m.set(await visitorKey(lead(), 'lead', d, 'salt'), LEAD_LIMITS.hour);
  calls = [];
  assert.equal((await handleLead(lead(WAIT), env)).status, 429);
  assert.equal(calls.length, 0);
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
  await none(lead({ name: '' }), ENV());
  await none(lead({ kind: 'nope' }), ENV());
  await none(lead({ phone: '123' }), ENV());
  await none(lead({ ...WAIT, option: 'Nope' }), ENV());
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

test('lead store: the row holds only what the form sent (NULL for the rest), the source tags and label; the waitlist is saved too', async () => {
  const env = ENV();
  assert.equal((await handleLead(new Request('https://hypeathletics.xrev.co/api/lead', {
    method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': IP },
    body: JSON.stringify({ ...WAIT, source: { utm_source: 'google', gclid: 'abc', bogus: 'x' }, extra: 'not a field', company: '' }),
  }), env)).status, 200);
  const [row] = [...env.JOIN_DB.leads.values()];
  const COLS = ['id', 'created_at', 'kind', 'location', 'name', 'phone', 'email', 'insurer', 'when_wanted', 'event_type', 'event_date', 'guests', 'event_time',
    'message', 'waitlist_option', 'page', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'ad_network', 'ad_device', 'ad_match',
    'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'referrer', 'landing_page', 'first_seen', 'source_label', 'send_status', 'send_http', 'sent_at'];
  assert.deepEqual(Object.keys(row).sort(), [...COLS].sort());
  const sent = { kind: 'newyear-waitlist', name: 'Test Person', email: 'visitor@example.com', waitlist_option: 'Couple', utm_source: 'google', gclid: 'abc' };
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
  assert.deepEqual(line[1].split(', ').map((d) => d.split(' ')[0]), COLS);
  assert.ok(migrate.includes(`--command "CREATE TABLE IF NOT EXISTS lead_submissions (${line[1]})"`));
  assert.ok(migrate.includes('CREATE INDEX IF NOT EXISTS lead_submissions_status ON lead_submissions (send_status, created_at)'));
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
