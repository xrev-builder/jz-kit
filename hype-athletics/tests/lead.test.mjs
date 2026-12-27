// Lead forms server (server/lead.js): the per-visitor limit, the spam check and the one Resend key name
// (CTO, 2026-12-18). Mocks only: nothing is sent. Run: npm test
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleLead, leadOverLimit, LEAD_LIMITS } from '../server/lead.js';
import { visitorKey } from '../server/joinstore.js';

// Only what the lead limit uses: the counter bump and the 24-hour sum, as SQLite would answer them.
class CountD1 {
  constructor() { this.m = new Map(); }
  prepare(sql) {
    const db = this;
    return { bind: (...a) => ({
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

let calls; let realFetch;
beforeEach(() => {
  calls = []; realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push({ url: u, body: init.body });
    if (u.includes('challenges.cloudflare.com')) return new Response(JSON.stringify({ success: String(init.body).includes('response=good') }), { status: 200 });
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
  assert.match(mail.html, /joined the New Year special waitlist at Dearborn Heights\. Email them when the New Year special opens\./);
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
