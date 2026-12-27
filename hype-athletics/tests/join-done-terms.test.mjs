// /join/ done screen (legal reviewer's ruling, 2026-12-19; launch without the email sending domain): on "created" the
// key terms the person ticked, built from the plan the sale was made on through the same functions as the details step,
// then the box's own words and "Save or print your terms" (window.print), with print styles. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transform } from 'esbuild';
import * as F from '../server/join-flow.mjs';

const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
const SRC = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const between = (from, to) => { const i = PAGE.indexOf(from); assert.ok(i > 0, from); const j = PAGE.indexOf(to, i); assert.ok(j > i, to); return PAGE.slice(i, j); };

test('the done line: the legal reviewer\'s words; the email sentence is gone from src and server', () => {
  assert.equal(F.CONFIRM_SCREEN_LINE('HYPE Wayne, 4635 Howe Rd, Wayne'), "You're in. Bring a photo ID to the front desk at HYPE Wayne, 4635 Howe Rd, Wayne to pick up your membership card and sign your membership agreement. Below are the terms you agreed to. Please save or print them for your records.");
  for (const p of ['src/pages/join.astro', 'server/join-flow.mjs', 'src/lib/join-flow.mjs', 'server/join.js', 'server/joinstore.js']) {
    assert.equal(SRC(p).includes('We emailed you the terms'), false, p);
  }
  // termsVersion is built from the box, the line under it, the key terms and the email paragraph, not this line: it
  // does not move.
  assert.equal(F.termsCanonical().includes('Below are the terms you agreed to'), false);
});

test('the created screen: the key terms box, the ticked words, then the print button; built hidden', () => {
  const block = between('<div class="done-terms" data-done-terms hidden>', '<div class="visit card card-pad" data-visit hidden>');
  assert.match(block, /<div class="keyterms" data-done-keyterms><\/div>/);
  assert.match(block, /<p class="small done-agreed" data-done-agreed><\/p>/);
  assert.match(block, /<button type="button" class="btn btn-primary" data-terms-print data-track="terms_print">Save or print your terms<\/button>/);
  assert.ok(PAGE.includes("$('[data-terms-print]').addEventListener('click', () => window.print());"));
  // In the done section, under the line and the facts.
  const done = between('<section class="step" data-step="done"', '</section>');
  assert.ok(done.indexOf('data-result-text') < done.indexOf('data-done-terms'));
  assert.ok(done.indexOf('data-result-facts') < done.indexOf('data-done-terms'));
});

test('built from the plan the sale was made on (frozen as sent), the same functions as the details step; created only', () => {
  const send = between("const r = await fetch('/api/join/agreement'", 'body: JSON.stringify');
  assert.equal(send.length > 0, true);
  // Frozen right before the agreement POST, from what that POST sends (st.plan, st.addons) and its group.
  const before = PAGE.slice(PAGE.lastIndexOf('st.sold = ', PAGE.indexOf("await fetch('/api/join/agreement'")), PAGE.indexOf("await fetch('/api/join/agreement'"));
  assert.match(before, /^st\.sold = \{ plan: st\.plan, addons: new Set\(st\.addons\), groupPlans: st\.groupPlans \};\n\s+let res: Json = \{ state: 'check' \};/);
  const result = between('function result(state: string', '\n  }\n');
  assert.ok(result.includes("const doneHtml = state === 'created' && sold && sold.plan ? keyTermsHtml(termsOf(sold.plan, sold.addons, sold.groupPlans)) : '';"));
  assert.ok(result.includes("$('[data-done-agreed]').textContent = doneHtml ? agreeLabel(sold.plan) : '';"));
  assert.ok(result.includes('done.hidden = !doneHtml;'));
  assert.equal(/st\.plan|st\.addons|st\.groupPlans/.test(result.slice(result.indexOf('const done = '), result.indexOf('done.hidden'))), false, 'never the live state');
  // The details step: the same two functions on the same three things.
  // Off pass mode (the online sale): keyTermsHtml(termsOf(...)) as before, no lead line. Pass mode: deskTerms over it.
  assert.ok(PAGE.includes('box.innerHTML = deskMode() ? keyTermsHtml(deskTerms(termsOf(p, st.addons, st.groupPlans)), DESK_TERMS_LEAD) : keyTermsHtml(termsOf(p, st.addons, st.groupPlans));'));
  assert.ok(PAGE.includes('function keyTermsHtml(kt: Json, lead = \'\') {'));
  assert.ok(PAGE.includes("$('[data-agree-text]').textContent = agreeLabel(p);"));
  // Other states unchanged.
  for (const s of ['queued', 'check', 'prospect', 'error', 'off']) assert.match(result, new RegExp(`\\n\\s+${s}: \\[`), s);
});

test('same plan, same add-ons: the done screen\'s terms are the details step\'s, byte for byte, escaped (the page code run)', async () => {
  // The page's own functions, compiled from join.astro, run with the real keyTerms.
  const code = [
    PAGE.match(/\n  const esc = \(s: unknown\)[^\n]*\n/)[0],
    between('  function termsOf(', '\n  }\n') + '\n  }\n',
    between('  function keyTermsHtml(', '\n  }\n') + '\n  }\n',
    between('  function ktItem(', '\n  }\n') + '\n  }\n',
  ].join('\n');
  const js = (await transform(code, { loader: 'ts' })).code;
  // deskMode: the page's pass-mode switch (termsOf passes it to keyTerms). Card mode first; pass mode below.
  const ctx = { keyTerms: (p, o) => F.keyTerms(p, { ...o, now: F.REF_NOW }), preview: false, out: null, desk: false };
  vm.runInNewContext(`${js}\nconst deskMode = () => this.desk;\nthis.run = (p, a, g) => keyTermsHtml(termsOf(p, a, g));`, ctx);
  // Pass mode: the reference plans carry no yearly fee, so legal's line is the one difference, once, escaped as text.
  for (const base of F.REF_PLANS) {
    ctx.desk = false; const card = ctx.run(base, new Set(), []);
    ctx.desk = true; const desk = ctx.run(base, new Set(), []);
    assert.equal(card.includes(F.DESK_NO_FEE_LINE), false, base.name);
    assert.equal(desk.split(`<li>${F.DESK_NO_FEE_LINE}</li>`).length, 2, base.name);
    assert.equal(desk.replace(`<li>${F.DESK_NO_FEE_LINE}</li>`, ''), card, base.name);
  }
  ctx.desk = false;
  for (const base of F.REF_PLANS) {
    const p = { ...base, name: `${base.name} <b>&"x"</b>`, addons: [{ name: 'Towel', description: 'Towel <i>service</i>', amount: 500, recurring: true }] };
    const details = ctx.run(p, new Set(['Towel']), []);
    const done = ctx.run(p, new Set(['Towel']), []);
    assert.equal(done, details);
    // Every key-terms item is there, escaped; the charge-until-cancel wording is in it.
    const kt = F.keyTerms(p, { groupPlans: [], chosen: p.addons, testSite: false, now: F.REF_NOW });
    assert.ok(kt.items.length > 0);
    for (const row of kt.rows) assert.ok(done.includes(row[0].replace(/&/g, '&amp;').replace(/</g, '&lt;')), row[0]);
    assert.ok(/until you cancel/.test(done), 'the charge-until-cancel line');
    assert.equal(/<i>|<b>/.test(done), false, 'escaped');
  }
});

test('print styles: only the done screen, dark on white, no header, footer, bars or buttons; name and date print', () => {
  const css = between('  @media print {', '\n  }\n</style>');
  assert.ok(css.includes('body * { visibility: hidden !important; }'));
  assert.ok(css.includes('.join-page [data-step="done"], .join-page [data-step="done"] * { visibility: visible !important; }'));
  assert.ok(css.includes('background: #fff !important; color: #000 !important;'));
  assert.ok(css.includes('.join-page .print-only { display: block; }'));
  assert.ok(css.includes('.join-page [data-step="done"] .actions, .join-page [data-terms-print], .join-page [data-visit-map], .join-page [data-result-icon] { display: none !important; }'));
  assert.ok(PAGE.includes('  .join-page .print-only { display: none; }'));
  // The member's name and the date, escaped, on the printed copy only; the agreement number, plan and gym stay.
  const result = between('function result(state: string', '\n  }\n');
  assert.ok(result.includes('facts.push(`<div class="print-only"><dt>Member</dt><dd>${esc(who)}</dd></div>`);'));
  assert.match(result, /facts\.push\(`<div class="print-only"><dt>Date<\/dt><dd>\$\{esc\(new Date\(\)/);
  assert.ok(result.includes('<dt>Agreement number</dt><dd class="mono">${esc(res.agreementNumber)}</dd>'));
  assert.ok(result.includes("$('[data-visit-where]').textContent = `HYPE ${c.name}, ${c.street}, ${c.city}`;"));
  // The print click: a plain data-track name, nothing else (Analytics.astro sends the name with the page path only).
  assert.equal(/data-terms-print[^>]*data-(placement|plan|location)=/.test(PAGE), false);
});
