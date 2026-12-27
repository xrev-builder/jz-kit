// Withdrawn plans (Jamal, 2026-12-20: "Take the veteran price off the site"). The Veteran plan is off online joining
// entirely: not listed, not quoted, not sold, and no veteran link or price on any page. server/abc.js WITHDRAWN_PLANS
// is the one switch; the sale's refusal (plan_unavailable, 0 POSTs, never read from ABC) is in tests/join.test.mjs.
// Bringing it back: delete its WITHDRAWN_PLANS line AND put back the /join/ veteran link and "who" words from git;
// this file fails until both are done (and then needs its own update).
// The built-page check runs only with HYPE_BUILD set after a build, like tests/build-no-internal-notes.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  WITHDRAWN_PLANS, isWithdrawn, ALLOWED_PLANS, EXPECTED, OPEN_PLANS, allowedEntry, expectedCents, isOpenPlan,
  clubAllows, sellablePlan, normalizePlan, priceOff,
} from '../server/abc.js';
import { whoOf, whoWord, whoChoices, offerFor, WHO } from '../server/join-flow.mjs';
import { readShipped } from './built-page.mjs';

const VET_ID = '47ef7942120d4c12812bfcfdcb4afb63';
const READ = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8')).results;
const VET = normalizePlan(READ[`9554/${VET_ID}`].body.paymentPlan);

test('withdrawn: the one switch lists exactly the Veteran plan, frozen', () => {
  assert.ok(Object.isFrozen(WITHDRAWN_PLANS));
  for (const list of Object.values(WITHDRAWN_PLANS)) assert.ok(Object.isFrozen(list));
  assert.deepEqual(JSON.parse(JSON.stringify(WITHDRAWN_PLANS)), { '9554': { [VET_ID]: 'Veteran Individual - 12 Months Term' } });
  assert.equal(VET.name, 'Veteran Individual - 12 Months Term');   // the saved ABC read names that id as Veteran
  assert.equal(isWithdrawn('9554', VET_ID), true);
  assert.equal(isWithdrawn(9554, VET_ID), true);
  for (const [club, id] of [['9553', VET_ID], ['9554', ''], ['9554', undefined], ['9554', 'toString'], ['9554', '__proto__']]) assert.equal(isWithdrawn(club, id), false, `${club} ${id}`);
});

test('withdrawn: off every list (gym list, price guard, open plans), so it is never read, listed, quoted or sold', () => {
  for (const [club, ids] of Object.entries(WITHDRAWN_PLANS)) for (const id of Object.keys(ids)) {
    assert.equal(id in ALLOWED_PLANS[club], false, `${club} ${id} ALLOWED_PLANS`);
    assert.equal(id in EXPECTED[club], false, `${club} ${id} EXPECTED`);
    assert.equal(id in OPEN_PLANS[club], false, `${club} ${id} OPEN_PLANS`);
    assert.equal(allowedEntry(club, id), null);
    assert.equal(expectedCents(club, id), null);
    assert.equal(isOpenPlan(club, id), false);
  }
  // OPEN_PLANS keeps its shape: both gyms, each list frozen and not empty.
  assert.ok(Object.isFrozen(OPEN_PLANS));
  for (const club of ['9554', '9553']) { assert.ok(Object.isFrozen(OPEN_PLANS[club])); assert.ok(Object.keys(OPEN_PLANS[club]).length > 0); }
  // Not sellable on any host, the test site included: the gym's list refuses it whatever the price.
  assert.equal(clubAllows('9554', VET), false);
  assert.equal(sellablePlan([VET], VET_ID, '9554', '2026-12-20'), null);
  assert.equal(sellablePlan([VET], VET_ID, '9554', '2026-12-20', undefined, { preview: true }), null);
  assert.ok(priceOff(VET, '9554').map((x) => x.reason).includes('no_expected'));
  // No plan left on any list is named Veteran (a half-undone switch fails here).
  for (const [club, ids] of Object.entries(ALLOWED_PLANS)) for (const id of Object.keys(ids)) {
    const raw = READ[`${club}/${id}`];
    if (raw) assert.doesNotMatch(raw.body.paymentPlan.planName, /veteran/i, `${club} ${id}`);
  }
});

test('withdrawn: the /join/ flow has no veteran group, link or words', () => {
  assert.ok(!WHO.some(([k, label]) => /vet/i.test(k) || /veteran/i.test(label)));
  assert.equal(whoOf(VET), 'me');   // no own group any more; it is never handed to the page (not on the list)
  assert.doesNotMatch(whoWord(VET), /veteran/i);
  assert.equal(offerFor([VET], 'veteran').main, null);
  assert.deepEqual(whoChoices([VET]).chips, ['me']);
  for (const f of ['../src/pages/join.astro', '../server/join-flow.mjs']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /veteran|data-vet|data-unvet/i, f);
  }
});

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
// ALLOW: [file (path in dist/), exact approved sentence]. Empty today. If HYPE ever wants wording such as a welcome line
// for veterans that is not the plan or a price, add the file and the exact sentence here with Jamal's go; only that
// sentence is removed before the check, so the plan name and any price still fail.
export const ALLOW = [];
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
test('built site: no page or file says Veteran or shows a veteran price', { skip: !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  const text = files(DIST).filter((f) => /\.(html|js|mjs|css|txt|xml|json|svg|webmanifest)$/.test(f));
  assert.ok(text.some((f) => f === join(DIST, 'index.html')), `no index.html in ${DIST}/`);
  for (const f of text) {
    let body = readShipped(f);
    for (const [file, sentence] of ALLOW) if (f === join(DIST, file)) body = body.split(sentence).join('');
    assert.doesNotMatch(body, /veteran|data-vet\b|data-unvet/i, f);
  }
});
