// Reads the repo's server code (server/), not dist/. That is acceptable (CTO, 2026-12-17): the preview Worker and the
// live Worker run that same code, and tests/worker-upload.test.mjs proves nothing in the uploaded code calls the seam.
// OPEN_PLANS with the REAL list (technical reviewer, 2026-12-19, ruling B; this file replaced the no-agreement checks
// of 2026-12-17). It never calls setOpenForTests: node --test runs each file in its own process, so here
// server/abc.js's OPEN_PLANS is the only list deciding. Runs under plain `npm test` and with the built tests.
// ABC is stubbed with HYPE's own bodies from the 2026-12-17 19:39 read (tests/fixtures). Live host, keys on, every
// preview setting on except the host: only plans on OPEN_PLANS may be listed, and nothing else may be sold.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleJoin } from '../server/join.js';
import { OPEN_PLANS, ALLOWED_PLANS, isOpenPlan } from '../server/abc.js';
import { termsVersion } from '../server/join-flow.mjs';

const READ = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8')).results;
const NOT_OPEN_ID = '52148a47fd584eebb15e7406b05cacd5';   // DH individual - 12 Month Term: no yearly fee in ABC, left out
const TX = '3ea2dc8e-9537-4c1b-a1b2-0123456789ab';

// A D1 stand-in that remembers nothing: no saved plan list, every counter at 0. Enough for the list read and the
// refusal, which both come before anything is written about a sale. A counter increment (bump, and the ABC meter's
// conditional bumpBelow) answers as SQLite does for a key with no row yet: inserted as 1, RETURNING gives that row
// (CTO, 2026-12-18: a fresh counter table counts the first read, it never refuses it).
const NULL_DB = {
  prepare(sql) {
    const stmt = {
      bind() { return stmt; },
      async first() { return /^\s*INSERT INTO join_counters/.test(sql) ? { n: 1 } : null; },
      async run() { return { meta: { changes: 1 } }; },
      async all() { return { results: [] }; },
    };
    return stmt;
  },
  async batch() { return []; },
};

const env = () => ({
  JOIN_ENABLED: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 'test-salt', JOIN_DB: NULL_DB,
  ABC_AGREEMENTS_ENABLED: 'true', TURNSTILE_SECRET: 's', JOIN_ALERT_TO: 'staff@example.com', LEAD_RESEND_API_KEY: 'r', JOIN_MIN_AGE: '16',
  LEAD_FROM: 'HYPE <join@hypeathletics.org>', ABC_PPS_ID: 'pps',
  JOIN_PREVIEW: 'true', JOIN_SANDBOX_WRITES: 'true',   // every preview setting on; the host below is still live
});
const req = (path, body) => new Request(`https://hype.test${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});

let calls = []; let realFetch;
beforeEach(() => {
  calls = []; realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push({ url: u, method: init.method || 'GET' });
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (/challenges\.cloudflare\.com/.test(u)) return reply({ success: true });
    if (/api\.resend\.com/.test(u)) return reply({ id: 'email' });
    const plan = /\/rest\/(\d+)\/clubs\/plans\/([0-9a-f]{32})$/.exec(u);
    if (plan) { const hit = READ[`${plan[1]}/${plan[2]}`]; return hit ? reply(hit.body) : reply({}, 404); }
    if (/\/rest\/\d+\/clubs$/.test(u)) return reply({ status: { message: 'success' }, club: {} });
    return reply({}, 404);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });
const posts = () => calls.filter((c) => c.method === 'POST' && c.url.includes('/members/agreements'));

for (const club of ['9554', '9553']) {
  test(`open plans (real list), ${club}: /plans lists only OPEN_PLANS ids; every other plan on the gym's list is named not_open`, async () => {
    const d = await (await handleJoin(req(`/api/join/plans?club=${club}`), env(), 'plans')).json();
    for (const p of d.plans) assert.ok(isOpenPlan(club, p.planId), `${club} ${p.planId} listed but not open`);
    const ids = Object.keys(ALLOWED_PLANS[club]).filter((id) => READ[`${club}/${id}`]);
    assert.ok(ids.length > 0, `${club}: the fixture has plans for this gym`);
    for (const id of ids.filter((x) => !isOpenPlan(club, x))) {
      const off = (d.priceOff || []).find((x) => x.planId === id);
      assert.ok(off && off.reasons.includes('not_open'), `${club} ${id}: not_open`);
    }
    assert.ok(Object.keys(OPEN_PLANS[club]).length > 0);
  });
}

test('open plans (real list): a plan not on the list is refused at the pay page and the sale, 0 POSTs', async () => {
  assert.equal(isOpenPlan('9554', NOT_OPEN_ID), false);
  const pay = await handleJoin(req('/api/join/paypage', { club: '9554', planId: NOT_OPEN_ID }), env(), 'paypage');
  assert.equal(pay.status, 409);
  const sale = {
    club: '9554', planId: NOT_OPEN_ID, shownSummary: 'x',
    member: { firstName: 'Test', lastName: 'Person', email: 't@example.com', cellPhone: '3135550100', birthday: '1990-04-02' },
    payment: { transactionId: TX, paymentType: 'Credit Card' }, turnstile: 't', agreed: true, termsVersion: await termsVersion(),
  };
  const r = await handleJoin(req('/api/join/agreement', sale), env(), 'agreement');
  const body = await r.json();
  assert.deepEqual([r.status, body.error, 'plan' in body], [409, 'plan_unavailable', false]);
  assert.equal(posts().length, 0);
});
