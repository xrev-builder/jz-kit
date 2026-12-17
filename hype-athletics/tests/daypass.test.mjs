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
