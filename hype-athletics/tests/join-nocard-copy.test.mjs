// A plan that takes no card (the sandbox's $0 plan) never talks about paying (CTO, 2026-12-19, approved wording):
// step 2's button reads "Continue" and its "Next you'll pay..." line hides; step 3's "Secure payment" heading and its
// card line hide. Every other plan keeps the card words. Read from the page source (the page can't run in node).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');

test('no-card copy: the card lines carry their hooks in the markup', () => {
  assert.match(PAGE, /<p class="trust small" data-pay-trust>[\s\S]{0,80}Next you’ll pay on HYPE’s payment page/);
  assert.match(PAGE, /<h2 id="h-pay"[^>]*>Secure payment<\/h2>/);
  assert.match(PAGE, /<p class="muted small pay-note" data-pay-note>[\s\S]{0,80}Your card goes straight to ABC Fitness/);
  assert.match(PAGE, /data-primary="details"><Icon name="Lock" size=\{16\} \/>Continue to secure payment<\/button>/);
});

test('no-card copy: one switch sets all four, from the plan\'s noCard, on every plan pick', () => {
  const at = PAGE.indexOf('function noCardCopy(');
  assert.ok(at > 0, 'no noCardCopy()');
  const body = PAGE.slice(at, PAGE.indexOf('\n  }', at));
  assert.match(body, /detailsGo\.innerHTML = noCard \? 'Continue' : CARD_GO_HTML;/);
  for (const sel of ["\\$\\('\\[data-pay-trust\\]'\\)", "\\$\\('#h-pay'\\)", "\\$\\('\\[data-pay-note\\]'\\)"]) {
    assert.match(body, new RegExp(`${sel}\\.hidden = noCard;`), sel);
  }
  // The card words are put back for any plan that takes a card (the saved markup, not retyped).
  assert.match(PAGE, /const CARD_GO_HTML = detailsGo\.innerHTML;/);
  assert.match(PAGE, /const detailsGo = \$\('\[data-primary="details"\]'\) as HTMLButtonElement;/);
  // Called first thing in prepareDetails, which runs on every plan pick (pickPlan).
  const prep = PAGE.slice(PAGE.indexOf('function prepareDetails() {'));
  assert.match(prep, /^function prepareDetails\(\) \{\s*noCardCopy\(Boolean\(st\.plan\.noCard\)\);/);
  const pick = PAGE.slice(PAGE.indexOf('function pickPlan('), PAGE.indexOf('function pickPlan(') + 800);
  assert.match(pick, /prepareDetails\(\);/);
  // The no-card pay step adds no card words of its own.
  const nc = PAGE.slice(PAGE.indexOf('function prepareNoCard('), PAGE.indexOf('async function payAlt('));
  assert.ok(nc.length > 0);
  assert.equal(/card goes|secure payment|pay on HYPE/i.test(nc), false);
});
