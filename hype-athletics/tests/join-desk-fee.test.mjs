// Front desk pass mode, plans as ABC has them (Jamal, 2026-12-27: "Whatever's in ABC is in ABC"), with legal's line
// (2026-12-27): on a plan where ABC has NO yearly fee, the key terms say legal's yearly fee line (corrected
// 2026-12-27, pinned below), and the plan step and the order summary say the same words. On a plan where ABC has the fee, today's line stays. Never both,
// never in "Due at sign-up". Card mode and the key-terms version are unchanged. Both gyms, on the ABC read of
// 2026-12-17 19:39 (tests/fixtures/abc-allowed-plans-2026-12-17T1939.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePlan } from '../server/abc.js';
import { keyTerms, firstChargeWords, deskFeeLine, DESK_NO_FEE_LINE, termsCanonical, REF_PLANS, REF_NOW, keyTermsText, dueTodayLine } from '../server/join-flow.mjs';

const READ = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8'));
const raw = (club, id) => READ.results[`${club}/${id}`].body.paymentPlan;
const NOW = new Date('2026-12-27T17:00:00Z');
const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
const words = (kt) => [...kt.rows.flat(), ...kt.items].join('\n');

const CASES = [
  // [gym, label, plan, ABC has the yearly fee]
  ['Dearborn Heights', 'Individual MTM (fee in ABC)', normalizePlan(raw('9554', 'd088fd4dbd01421ab41bedb627535d01')), true],
  ['Dearborn Heights', 'individual - 12 Month Term (no fee in ABC)', normalizePlan(raw('9554', '52148a47fd584eebb15e7406b05cacd5')), false],
  ['Wayne', 'Wayne Only Individual - 12 Month Term (fee in ABC)', normalizePlan(raw('9553', '93e8f8d6052c42bc9c45f8cd637407df')), true],
  // No Wayne plan lacks the fee in this read; the same plan with ABC's club fees taken away stands in for one.
  ['Wayne', 'Wayne Only Individual - 12 Month Term with no club fees (no fee in ABC)', normalizePlan({ ...raw('9553', '93e8f8d6052c42bc9c45f8cd637407df'), clubFees: [] }), false],
];

test('legal\'s line, exact', () => {
  assert.equal(DESK_NO_FEE_LINE, '$40 yearly fee, first charged June 1, 2027, then once a year while you’re a member.');
  // The same sentence as a plan whose June 1 fee comes from ABC, so the two kinds of plan read alike.
  assert.equal(DESK_NO_FEE_LINE, `$40 yearly fee, ${firstChargeWords({ dateLabel: 'June 1, 2027' })}.`);
});

for (const [gym, label, p, hasFee] of CASES) {
  test(`${gym}, ${label}: pass mode key terms ${hasFee ? 'keep today\'s fee line and never add legal\'s' : 'show legal\'s yearly fee line once'}; card mode unchanged`, () => {
    const card = keyTerms(p, { now: NOW });
    const desk = keyTerms(p, { now: NOW, deskPass: true });
    assert.equal(/yearly fee/.test(words(card)), hasFee, 'the fixture is the case it says');
    if (hasFee) {
      assert.equal(deskFeeLine(p), '');
      assert.deepEqual(desk, card);   // today's line, nothing added
    } else {
      assert.equal(deskFeeLine(p), DESK_NO_FEE_LINE);
      assert.deepEqual(desk.rows, card.rows);
      assert.equal(desk.items.filter((t) => t === DESK_NO_FEE_LINE).length, 1);
      assert.deepEqual(desk.items.filter((t) => t !== DESK_NO_FEE_LINE), card.items);
    }
    // The rule: one yearly fee line on every plan, never two. (Since 2026-12-27 legal's line is the same sentence as a
    // June 1 fee from ABC, so which of the two it is can't be told from the words: deskFeeLine above says it.)
    assert.equal(words(desk).match(/yearly fee/g).length, 1, 'never two fee lines');
    // Never in "Due at sign-up": the amount and its parts don't move.
    assert.equal(dueTodayLine(p).includes('yearly fee'), false);
    assert.equal(desk.rows[0][1], card.rows[0][1]);
  });
}

test('the key-terms version and the member email are unchanged (deskPass is off by default)', () => {
  for (const p of REF_PLANS) assert.equal(keyTermsText(keyTerms(p, { now: REF_NOW })).includes(DESK_NO_FEE_LINE), false);
  assert.equal(termsCanonical().includes(DESK_NO_FEE_LINE), false);
});

test('the page: the key terms, the plan step and the order summary use the same line in pass mode only, never in the due lines', () => {
  assert.match(PAGE, /return keyTerms\(p, \{ groupPlans: groupPlans \|\| \[\], chosen, testSite: preview, deskPass: deskMode\(\) \}\);/);
  // The plan step (payRows): one row, after the payments.
  assert.match(PAGE, /if \(deskMode\(\) && deskFeeLine\(p\)\) rows\.push\(\['', deskFeeLine\(p\), ''\]\);\n\s+return rows;/);
  // The order summary: in the later lines, not the due lines.
  const at = PAGE.indexOf('const later = [');
  const later = PAGE.slice(at, PAGE.indexOf('].filter(Boolean)', at));
  assert.match(later, /deskMode\(\) && deskFeeLine\(p\) \? line\(esc\(deskFeeLine\(p\)\), ''\) : '',/);
  const due = PAGE.slice(PAGE.indexOf('const dueWord ='), at);
  assert.equal(due.includes('deskFeeLine'), false);
  assert.equal((PAGE.match(/deskFeeLine\(/g) || []).length, 4);   // payRows (2), the summary (2); the import has no "("
});
