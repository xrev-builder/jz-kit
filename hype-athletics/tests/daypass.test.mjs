// Day pass server: no verification codes are ever handed back to the page unless DAYPASS_DEMO is "true", which no
// config sets any more (Jamal, 2026-12-16: no test wording or on-screen codes anywhere). Mocks only: nothing is sent.
// Run: npm test   (Node 18+)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleDayPass } from '../server/daypass.js';

class FakeKV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v) { this.m.set(k, v); }
  async delete(k) { this.m.delete(k); }
}
let calls; let realFetch;
beforeEach(() => { calls = []; realFetch = globalThis.fetch; globalThis.fetch = async (url) => { calls.push(String(url)); return new Response('{}', { status: 200 }); }; });
afterEach(() => { globalThis.fetch = realFetch; });

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });
const start = (env) => handleDayPass(new Request('https://hype.test/api/daypass/start', {
  method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
  body: JSON.stringify({ name: 'Test Person', phone: '3135550100', email: 'test@example.com', location: 'wayne', date: today(), adult: true }),
}), env, 'start');

test('day pass with no SMS or email set up and DAYPASS_DEMO off (the preview now): no codes back, the page gets "not available"', async () => {
  for (const DAYPASS_DEMO of [undefined, '', 'false']) {
    const r = await start({ DAYPASS: new FakeKV(), DAYPASS_DEMO });
    assert.equal(r.status, 503, String(DAYPASS_DEMO));
    const text = await r.text();
    assert.equal('demo' in JSON.parse(text), false);
    assert.ok(!/\b\d{6}\b/.test(text), 'no 6-digit code in the reply');
  }
  assert.equal(calls.length, 0, 'nothing sent');
});

test('resend sends the new code by text, never in the reply, when DAYPASS_DEMO is off', async () => {
  const kv = new FakeKV(); const id = 'ABCDEFGHJKLMNPQR';
  await kv.put(`pending:${id}`, JSON.stringify({ name: 'Test Person', phone: '+13135550100', email: 'test@example.com', location: 'wayne', date: today(), sms: 'x', mail: 'y', tries: 0, resends: 0 }));
  const env = { DAYPASS: kv, TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+13135550000' };
  const r = await handleDayPass(new Request('https://hype.test/api/daypass/resend', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, channel: 'sms' }) }), env, 'resend');
  const text = await r.text();
  assert.equal(r.status, 200, text);
  assert.equal('demo' in JSON.parse(text), false);
  assert.ok(!/\b\d{6}\b/.test(text), 'no code in the reply');
  assert.ok(calls.some((u) => u.includes('api.twilio.com')), 'the code went by text');
});

// ---------------------------------------------------------------- email recipients and the one key name (CTO, 2026-12-18)
import { readFileSync } from 'node:fs';
const SMS_ENV = { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+13135550000' };
// Every request, with its body: Resend's JSON, Twilio's form.
let sent;
const capture = () => {
  sent = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = u.includes('api.resend.com') ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(String(init.body || '')));
    sent.push({ url: u, body });
    return new Response('{}', { status: 200 });
  };
};
const emails = () => sent.filter((c) => c.url.includes('api.resend.com')).map((c) => c.body);
const post = (action, body, env) => handleDayPass(new Request(`https://hype.test/api/daypass/${action}`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' }, body: JSON.stringify(body),
}), env, action);
// The whole flow: start, then verify with the codes as they were sent (the text's code, the email's code).
async function fullFlow(env) {
  capture();
  const s = await start(env);
  assert.equal(s.status, 200, await s.clone().text());
  const { id } = await s.json();
  const smsCode = /code is (\d{6})/.exec(sent.find((c) => c.url.includes('api.twilio.com')).body.Body)[1];
  const emailCode = /(\d{6}) is your HYPE day pass code/.exec(emails()[0].subject)[1];
  const v = await post('verify', { id, smsCode, emailCode }, env);
  assert.equal(v.status, 200, await v.clone().text());
  return emails();
}

test('day pass on the preview (LEAD_TEST): every email (code, pass, front-desk notice) goes only to LEAD_ALERT_TO, marked [TEST]', async () => {
  const env = { DAYPASS: new FakeKV(), ...SMS_ENV, LEAD_RESEND_API_KEY: 'k', LEAD_TEST: 'true', LEAD_ALERT_TO: 'ops@example.com', DAYPASS_NOTIFY_TO: 'desk@example.com' };
  const all = await fullFlow(env);
  assert.equal(all.length, 3, 'code, pass, front-desk notice');
  for (const e of all) {
    assert.deepEqual(e.to, ['ops@example.com'], e.subject);
    assert.match(e.subject, /^\[TEST\] /);
  }
  assert.equal(JSON.stringify(all.map((e) => e.to)).includes('test@example.com'), false, 'never the typed address');
  assert.equal(JSON.stringify(all.map((e) => e.to)).includes('desk@example.com'), false, 'never DAYPASS_NOTIFY_TO on the preview');
});

test('day pass on the preview with LEAD_ALERT_TO empty: refused, nothing sent', async () => {
  capture();
  for (const LEAD_ALERT_TO of [undefined, '', ' , ']) {
    const r = await start({ DAYPASS: new FakeKV(), ...SMS_ENV, LEAD_RESEND_API_KEY: 'k', LEAD_TEST: 'true', LEAD_ALERT_TO, DAYPASS_NOTIFY_TO: 'desk@example.com' });
    assert.equal(r.status, 503, String(LEAD_ALERT_TO));
  }
  assert.equal(sent.length, 0);
});

test('day pass reads only LEAD_RESEND_API_KEY: RESEND_API_KEY alone is "not configured" and sends nothing', async () => {
  capture();
  const r = await start({ DAYPASS: new FakeKV(), ...SMS_ENV, RESEND_API_KEY: 'k', DAYPASS_NOTIFY_TO: 'desk@example.com' });
  assert.equal(r.status, 503);
  assert.equal(sent.length, 0);
  for (const f of ['server/daypass.js', 'server/lead.js', 'server/joinstore.js', 'server/join.js']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.equal(/(?<!LEAD_)RESEND_API_KEY/.test(src), false, `${f} names RESEND_API_KEY`);
  }
});

test('day pass with no DAYPASS_NOTIFY_TO: refused before any code is sent; no built-in front-desk address', async () => {
  capture();
  for (const DAYPASS_NOTIFY_TO of [undefined, '', ' ']) {
    const r = await start({ DAYPASS: new FakeKV(), ...SMS_ENV, LEAD_RESEND_API_KEY: 'k', DAYPASS_NOTIFY_TO });
    assert.equal(r.status, 503, String(DAYPASS_NOTIFY_TO));
  }
  assert.equal(sent.length, 0);
  assert.equal(readFileSync(new URL('../server/daypass.js', import.meta.url), 'utf8').includes('info@hypeathletics.org'), false);
});

test('day pass on the live site (no LEAD_TEST): the person gets their code and pass; the notice goes to DAYPASS_NOTIFY_TO', async () => {
  const env = { DAYPASS: new FakeKV(), ...SMS_ENV, LEAD_RESEND_API_KEY: 'k', LEAD_ALERT_TO: 'ops@example.com', DAYPASS_NOTIFY_TO: 'desk@example.com, desk2@example.com' };
  const all = await fullFlow(env);
  assert.deepEqual(all.map((e) => e.to), [['test@example.com'], ['test@example.com'], ['desk@example.com', 'desk2@example.com']]);
  assert.ok(all.every((e) => !e.subject.startsWith('[TEST]')));
});
