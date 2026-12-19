// ONE source for a plan's name on /join/ (technical reviewer, 2026-12-19). On the practice plan the card read
// "Just me · 5 months", the summary "Just me · 12-month membership" (a hard-coded word) and the done screen
// "Single · Paid in full" (a second set of words, from a plan with no monthly dues). Now payWord, whoWord and planTitle
// (server/join-flow.mjs) are the only words, and the plan card, the step 2 box, the summary and the done screen use them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALLOWED_PLANS, normalizePlan, withServerFields } from '../server/abc.js';
import { payWord, whoWord, planTitle, payOf } from '../server/join-flow.mjs';

const READ = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8')).results;
const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
const monthsText = (n) => `${n} ${n === 1 ? 'month' : 'months'}`;

// The practice gym's two plans, in the shape ABC gave them (research/abc-9003-zero-due-plan-details-2026-12-16.json).
const SBX = { planName: '!! test Ignite Cash Plan with Zero due', planId: '214748b78d1a4c0d91c23579e42a8a43', membershipType: 'Basic',
  agreementTerm: 'Cash', termInMonths: 5, onlineSignupAllowedPaymentMethods: 'ALL', totalContractValue: '$0.00', downPaymentTotalAmount: '$0.00',
  downPayments: [{ name: 'Enrollment Fee', subTotal: '$0.00', tax: '$0.00', total: '$0.00' }], scheduleTotalAmount: '$0.00',
  renewalInformation: { term: 'None', renewalFrequency: 'Bi-Weekly' }, agreementTerms: '', planValidation: 77 };
const OPEN = { ...SBX, planName: '! nadia 0409 open with dp0', planId: '5a89d5418be04ad48f747e39494be8da', agreementTerm: 'Open' };

// Every plan on every list (OPEN_PLANS is ALLOWED_PLANS in server/abc.js), as the server hands it to the page.
function allPlans() {
  const out = [];
  for (const [club, ids] of Object.entries(ALLOWED_PLANS)) {
    for (const id of Object.keys(ids)) {
      const raw = club === '9003' ? [SBX, OPEN].find((x) => x.planId === id) : READ[`${club}/${id}`]?.body?.paymentPlan;
      assert.ok(raw, `${club} ${id}: no ABC read to test with`);
      const p = withServerFields({ ...normalizePlan(raw), tab: ids[id].tab, minAge: ids[id].minAge }, {}, club);
      out.push({ club, id, raw, p });
    }
  }
  return out;
}

test('plan words: every listed plan has one name, and the term is ABC\'s own length', () => {
  const plans = allPlans();
  assert.ok(plans.length >= 25, `${plans.length} plans`);
  for (const { club, id, raw, p } of plans) {
    const word = payWord(p); const who = whoWord(p);
    assert.ok(word && who, `${club} ${id}`);
    assert.equal(planTitle(p), `${who} · ${word}`, `${club} ${id}`);
    if (payOf(p) === 'term') assert.equal(word, monthsText(raw.termInMonths), `${club} ${id} ${raw.planName}`);
    assert.ok(!/12-month membership|Paid in full|Single/.test(planTitle(p)), planTitle(p));
  }
  // The practice plans: the reported mismatch, now one name.
  const sbx = plans.find((x) => x.id === SBX.planId).p;
  assert.equal(planTitle(sbx), 'Just me · 5 months');
  assert.equal(planTitle(plans.find((x) => x.id === OPEN.planId).p), 'Just me · Month to month');
  // HYPE's real plans, by kind (the 2026-12-17 read: every term plan is 12 months).
  const title = (club, id) => planTitle(plans.find((x) => x.club === club && x.id === id).p);
  assert.equal(title('9554', '52148a47fd584eebb15e7406b05cacd5'), 'Just me · 12 months');
  assert.equal(title('9554', 'd088fd4dbd01421ab41bedb627535d01'), 'Just me · Month to month');
  assert.equal(title('9554', 'ea7670c254c646068e9b641c197f3cc0'), 'Just me · Pay in full');
  assert.equal(title('9554', '70175f9996d440ef96e903305cc96e16'), 'Just me · One month');
  assert.equal(title('9554', '47ef7942120d4c12812bfcfdcb4afb63'), 'Veteran · 12 months');
  assert.equal(title('9554', 'f3cbe1005c3c405eb6b2f0794b501e29'), 'Senior 59+, with partner · 12 months');
  assert.equal(title('9553', '94dc5725d95247d091682782050089f1'), 'Family · 12 months');
  // A term plan ABC says is another length is named by that length, never "12".
  const nine = { ...plans.find((x) => x.id === '52148a47fd584eebb15e7406b05cacd5').p, termMonths: 9 };
  assert.equal(planTitle(nine), 'Just me · 9 months');
  assert.equal(planTitle({ offerName: 'New Year $25' }), 'New Year $25, New Year special');
});

// The page: each place a plan is named takes its words from those three, and the page has no words of its own.
const fn = (name) => {
  const at = PAGE.indexOf(`function ${name}(`);
  assert.ok(at > 0, `join.astro has no ${name}()`);
  const next = PAGE.indexOf('\n  function ', at + 10);
  return PAGE.slice(at, next > 0 ? next : undefined);
};

test('plan words: the card, step 2, the summary and the done screen name the plan only through join-flow.mjs', () => {
  assert.match(PAGE, /import \{[^}]*\bpayWord, whoWord, planTitle \}[^;]*from '\.\.\/lib\/join-flow\.mjs'/);
  const card = fn('offerCard');
  assert.match(card, /whoWord\(main\)/);
  assert.match(card, /payWord\(o\.plan\)/);
  assert.match(card, /payWord\(main\)/);
  assert.match(fn('renderChosen'), /<b>\$\{esc\(planTitle\(p\)\)\}<\/b>/);
  assert.match(fn('renderSummary'), /<b>\$\{esc\(planTitle\(p\)\)\}<\/b>/);
  assert.match(fn('result'), /<dt>Plan<\/dt><dd>\$\{esc\(planTitle\(st\.plan\)\)\}<\/dd>/);
  assert.match(fn('planCard'), /planTitle\(p\)/);
  // No second set of words anywhere in the page's code.
  const code = PAGE.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const gone of ['PAY_WORD', 'headline(', 'cardTitle(', 'payShort(', "'12-month membership'", "'Paid in full'", '-month membership`']) {
    assert.equal(code.includes(gone), false, `join.astro still has ${gone}`);
  }
});
