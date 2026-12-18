// Reads the repo's server code (server/), not dist/. That is acceptable (CTO, 2026-12-17): both Workers, the preview
// Worker (deploy/deploy-preview.py uploads server/ as flat files) and the live Pages functions (functions/ imports
// server/), run that same code, and tests/worker-upload.test.mjs proves nothing in the uploaded code calls the seam.
// No agreement, no online sale, with the REAL covered list (CTO, 2026-12-17). This file never calls
// setCoveredForTests: node --test runs each file in its own process, so here server/abc.js's COVERED_PLANS (empty
// today) is the only thing deciding. Runs under plain `npm test` and with the built tests (HYPE_BUILD=live or
// preview): it reads the repo's server code, not dist/, so it means the same in every run.
// ABC is stubbed with HYPE's own bodies from the 2026-12-17 19:39 read (tests/fixtures). Live host, keys on, every
// preview setting on except the host: nothing may be sold.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleJoin } from '../server/join.js';
import { COVERED_PLANS, ALLOWED_PLANS } from '../server/abc.js';

const READ = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8')).results;
const MTM_ID = 'd088fd4dbd01421ab41bedb627535d01';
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
  JOIN_AGREEMENT_URL: 'https://example.com/hype-agreement.pdf', ABC_PPS_ID: 'pps',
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

test('no agreement (real list): COVERED_PLANS is empty today', () => {
  assert.equal(COVERED_PLANS.length, 0);
});

for (const club of ['9554', '9553']) {
  test(`no agreement (real list), ${club}: /plans lists 0 regular plans, each named in priceOff with no_agreement`, async () => {
    const d = await (await handleJoin(req(`/api/join/plans?club=${club}`), env(), 'plans')).json();
    assert.deepEqual(d.plans, []);
    const ids = Object.keys(ALLOWED_PLANS[club]).filter((id) => READ[`${club}/${id}`]);
    assert.ok(ids.length > 0, `${club}: the fixture has plans for this gym`);
    for (const id of ids) {
      const off = (d.priceOff || []).find((x) => x.planId === id);
      assert.ok(off, `${club} ${id} is named in priceOff`);
      assert.ok(off.reasons.includes('no_agreement'), `${club} ${id}: no_agreement`);
    }
  });
}

test('no agreement (real list): the pay page and the sale are refused, 0 POSTs', async () => {
  const pay = await handleJoin(req('/api/join/paypage', { club: '9554', planId: MTM_ID }), env(), 'paypage');
  assert.equal(pay.status, 409);
  const sale = {
    club: '9554', planId: MTM_ID, shownSummary: 'x',
    member: { firstName: 'Test', lastName: 'Person', email: 't@example.com', cellPhone: '3135550100', birthday: '1990-04-02' },
    payment: { transactionId: TX, paymentType: 'Credit Card' }, turnstile: 't',
  };
  const r = await handleJoin(req('/api/join/agreement', sale), env(), 'agreement');
  const body = await r.json();
  assert.deepEqual([r.status, body.error, 'plan' in body], [409, 'plan_unavailable', false]);
  assert.equal(posts().length, 0);
});
