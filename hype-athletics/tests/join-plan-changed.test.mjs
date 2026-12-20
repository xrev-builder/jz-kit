// /join/: when the server answers plan_changed with the new plan (ABC changed it between the pick and the sign-up),
// step 1 is redrawn from the new numbers by the same path a pick runs, so the card, add-ons, summary and agree box all
// show the new plan before the person is asked to check again (technical reviewer, 2026-12-19). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
const CODE = PAGE.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
const fnBody = (name) => { const i = CODE.indexOf(`function ${name}(`); assert.ok(i > 0, name); return CODE.slice(i, CODE.indexOf('\n  }\n', i)); };

test('plan_changed with a plan: swap it in, redraw step 1 through renderPlans (which picks it), then show step 1 and the line', () => {
  const start = CODE.indexOf("if (res.error === 'plan_changed' && res.plan) {");
  assert.ok(start > 0);
  const branch = CODE.slice(start, CODE.indexOf('return;', start));
  const at = (s) => { const i = branch.indexOf(s); assert.ok(i > 0, `missing: ${s}`); return i; };
  const swap = at('st.data.plans[i] = res.plan;');
  const redraw = at('st.plan = null; renderPlans();');
  const step = at("show('plan');");
  const line = at("err('plan', 'This plan was updated since you started. Please check the details and total again. Your sign-up didn’t go through.');");
  assert.ok(swap < redraw && redraw < step && step < line, 'order: swap, redraw, show, line');
  // The old code looked for radio cards no longer drawn, so nothing was redrawn.
  for (const gone of ['[data-plan]', 'planCard', '.click()', 'st.plan = res.plan']) assert.equal(branch.includes(gone), false, gone);
});

test('the pick path the redraw relies on: renderPlans picks the card when nothing is picked; pickPlan redraws add-ons, summary and details', () => {
  assert.match(fnBody('renderPlans'), /if \(!st\.plan \|\| st\.plan\.planId !== main\.planId\) \{ pickPlan\(main\.planId\);/);
  const pick = fnBody('pickPlan');
  assert.match(pick, /st\.plan = st\.data\.plans\.find\(\(p: Json\) => p\.planId === id\);/);   // reads the swapped-in plan
  for (const step of ['renderAddons();', 'renderSummary();', 'prepareDetails();']) assert.ok(pick.includes(step), step);
});

test('no dead plan-radio code: no planCard, no [data-plan] lookups, no .plan card styles', () => {
  assert.equal(CODE.includes('planCard'), false);
  assert.equal(CODE.includes('termLine('), false);
  assert.equal(/\[data-plan\]|\[data-plan\]\[|data-plan \/>/.test(CODE), false);
  assert.equal(/\.join-page \.plan(\b(?!s\b|-check)|-body|-name|-price|-due|-terms)/.test(CODE), false);
  // Kept: the gym cards' check circle and the plans box (class "offer").
  assert.match(CODE, /\.join-page \.plan-check \{ width: 22px;/);
  assert.match(CODE, /<div class="offer" data-plans /);
});
