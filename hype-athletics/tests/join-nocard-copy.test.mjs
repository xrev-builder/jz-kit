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
  // Front desk pass mode (2026-12-27) is quiet too: no "Next you'll pay" line; its button gets the pass.
  assert.match(body, /const desk = deskMode\(\);\n\s+const quiet = noCard \|\| desk;/);
  assert.match(body, /detailsGo\.innerHTML = desk \? 'Get my front desk pass' : quiet \? 'Continue' : CARD_GO_HTML;/);
  assert.match(body, /\$\('\[data-pay-trust\]'\)\.hidden = quiet;/);
  for (const sel of ["\\$\\('#h-pay'\\)", "\\$\\('\\[data-pay-note\\]'\\)"]) {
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
  const nc = PAGE.slice(PAGE.indexOf('function prepareNoCard('), PAGE.indexOf('function payAlt('));
  assert.ok(PAGE.indexOf('function payAlt(') > PAGE.indexOf('function prepareNoCard(') && nc.length > 0);
  assert.equal(/card goes|secure payment|pay on HYPE/i.test(nc), false);
});

test('front desk pass mode (2026-12-27): its labels, no tick, the key-terms rows, and its one analytics event; other modes keep theirs', () => {
  assert.ok(PAGE.includes("st.step === 'details' ? (deskMode() ? 'Get my front desk pass' : 'Continue to payment') : 'Next: your info'"));
  assert.ok(PAGE.includes("go.textContent = deskMode() ? 'Getting your pass ready…' : 'Getting payment ready…';"));
  assert.ok(PAGE.includes('const total = stepCount();'));
  assert.ok(PAGE.includes('const label = STEPS[step] ? `Step ${STEPS[step][0]} of ${total} · ${STEPS[step][1]}` : \'\';'));
  assert.match(PAGE, /<li data-dot="pay"><span>Payment<\/span><\/li>/, 'the built page still says Payment');
  // Legal reviewer: no tick; the box keeps every word but two rows and one first line.
  assert.match(PAGE, /<label class="check" data-agree-row><input type="checkbox" data-agree /);
  assert.ok(PAGE.includes("const DESK_TERMS_LEAD = 'You\\'ll review and sign these at the front desk.';"));
  const dt = PAGE.slice(PAGE.indexOf('function deskTerms('), PAGE.indexOf('\n  }', PAGE.indexOf('function deskTerms(')));
  assert.ok(dt.includes("i === 0 && a === 'Today' ? ['At sign-up', b, c]"));
  assert.ok(dt.includes("c === 'then every month' ? ['Then', b, 'every month after that'] : [a, b, c]"));
  assert.ok(PAGE.includes("box.innerHTML = deskMode() ? keyTermsHtml(deskTerms(termsOf(p, st.addons, st.groupPlans)), DESK_TERMS_LEAD) : keyTermsHtml(termsOf(p, st.addons, st.groupPlans));"));
  // keyTermsHtml with no lead is the same markup as before.
  assert.ok(PAGE.includes('`<p class="label">Key terms</p>${lead ? `<p class="small kt-lead">${esc(lead)}</p>` : \'\'}\n      <dl class="kt">'));
  // The event: desk_pass through the helper; location, plan_id and value only; never purchase, never the code.
  const ev = PAGE.slice(PAGE.indexOf('function passEvent('), PAGE.indexOf('\n  }\n', PAGE.indexOf('function passEvent(')));
  assert.ok(ev.includes("events: [{ event: 'desk_pass', location: clubInfo().id, plan_id: st.plan.planId, value: (Number(p.dueToday) || 0) / 100,"));
  assert.ok(ev.includes("...(/^[0-9a-f]{20}$/.test(String(res.eventId || '')) ? { event_id: String(res.eventId) } : {}) }],"));
  assert.ok(ev.includes('sendWithUserData(window, {'));
  assert.equal(/purchase|p\.code[^}]*events|firstName/.test(ev.slice(ev.indexOf('events:'))), false);
});

test('front desk pass mode: no "today" amount text remains; every "today" on the page is switched or never shown in this mode', () => {
  // The switches (2026-12-27): plan cards and timeline, the chosen plan, the "Due today:" parts line, the summary and
  // the phone bar.
  assert.ok(PAGE.includes("const nowWord = () => (deskMode() ? 'at sign-up' : 'today');"));
  assert.ok(PAGE.includes("const nowLine = (s: string) => (deskMode() ? s.replace(/^Due today:/, 'Due at sign-up:') : s);"));
  assert.ok(PAGE.includes("const rows: string[][] = [[deskMode() ? 'At sign-up' : 'Today', money(p.dueToday.total), '']];"));
  assert.ok(PAGE.includes('if (om) return nowRow(om.rows);'));
  assert.ok(PAGE.includes("const parts = oneMonthTerms(p) ? '' : nowLine(dueTodayLine(p));"));
  assert.ok(PAGE.includes('${money(p.dueToday.total)} ${nowWord()}</span></p>'));
  assert.ok(PAGE.includes("const dueWord = deskMode() ? 'Due at sign-up' : 'Due today';"));
  assert.ok(PAGE.includes("$('[data-mbar-due-label]').textContent = dueWord;"));
  // Every other line with the word "today" (comments aside), and why it never shows in pass mode.
  const ALLOWED = [
    ['One card for today and every month', 'card step choice; pass mode never opens the card step (submitDesk from details)'],
    ['Card for today, checking or savings', 'card step choice; never shown in pass mode'],
    ['data-mbar-due-label>Due today<', 'the markup default; renderSummary sets dueWord before the bar shows'],
    ["const nowWord = ", 'the switch'], ["const nowRow = ", 'the switch'], ["const nowLine = ", 'the switch'],
    ["deskMode() ? 'At sign-up' : 'Today'", 'the switch'], ["i === 0 && a === 'Today' ? ['At sign-up'", 'deskTerms'],
    ["const dueWord = deskMode()", 'the switch'],
    ["preparePay('today'", 'a phase name, not shown'], ["phase === 'today'", 'a phase name, not shown'], ["phase: 'today'", 'a phase name'],
    ['card for today’s', 'card step; never in pass mode'], ['Paid today', 'the done screen of a card sale; a pass uses showPass'],
  ];
  const lines = PAGE.split('\n').filter((l) => /\btoday\b/i.test(l) && !/^\s*(\/\/|\/\*|\*)/.test(l));
  for (const l of lines) assert.ok(ALLOWED.some(([s]) => l.includes(s)), `a "today" not handled in pass mode: ${l.trim().slice(0, 140)}`);
  // Off: the words are as before (each switch keeps the old word when deskMode() is false).
  assert.ok(PAGE.includes("deskMode() ? 'at sign-up' : 'today'") && PAGE.includes("deskMode() ? 'At sign-up' : 'Today'"));
});

test('front desk pass walkthrough fixes (2026-12-27): the step count set on step 1, one call button on the pass, no dated next charge', () => {
  // 1. The step list (one list, phone and desktop) is set as soon as the plans reply is stored, not only on a step change.
  const load = PAGE.slice(PAGE.indexOf('    st.data = data;\n'), PAGE.indexOf('    st.data = data;\n') + 200);
  assert.match(load, /^    st\.data = data;\n    stepCount\(\);/);
  assert.equal((PAGE.match(/<ol class="progress" data-progress>/g) || []).length, 1, 'one step list for every width');
  // 2. The lower call button hides on the pass only; "Back to home" stays; the pass card keeps its own call button.
  assert.ok(PAGE.includes('<a class="btn btn-secondary" data-call data-done-call href="#">Call the front desk</a><a class="btn btn-ghost" href="/">Back to home</a>'));
  assert.ok(PAGE.includes("$('[data-done-call]').hidden = state === 'pass';"));
  const pass = PAGE.slice(PAGE.indexOf('data-pass-print'), PAGE.indexOf('data-pass-print') + 400);
  assert.ok(pass.includes('data-call href="#"'), 'the pass card has its call button');
  // 3. No first-charge date in pass mode: timeline, summary (also the phone's See details); legal's key-terms words.
  assert.ok(PAGE.includes("const DESK_THEN_ROW = (monthly: number) => ['Then', `${money(monthly)} every month after that`, ''];"));
  assert.ok(PAGE.includes("rows.push(deskMode() ? DESK_THEN_ROW(n.monthly) : [n.firstDue, `${money(n.monthly)}, then every month`, '']);"));
  assert.ok(PAGE.includes("n ? (deskMode() ? line('Then', `${money(n.monthly)} every month after that`) : line(esc(n.firstDue), `${money(n.monthly)} a month`))"));
  // Every other use of the first-charge date is on a card sale's done screen only.
  const uses = PAGE.split('\n').filter((l) => l.includes('n.firstDue') && !/^\s*\/\//.test(l));
  assert.equal(uses.length, 3, uses.join('\n'));
  assert.ok(uses.some((l) => l.includes("<dt>Next charge</dt>")));
});

test('front desk pass, no middle page (Jamal, 2026-12-27): details goes straight to the pass; two steps; errors stay on details', () => {
  const fn = (name) => { const a = PAGE.indexOf(`function ${name}(`); assert.ok(a > 0, name); return PAGE.slice(a, PAGE.indexOf('\n  }\n', a)); };
  // The middle page is gone: no desk block, no button of its own, no "Finish at the front desk" heading, no prepareDesk.
  for (const gone of ['data-desk-go', 'data-desk ', 'Finish at the front desk', 'prepareDesk', 'payStepName']) assert.equal(PAGE.includes(gone), false, gone);
  // On the details step, hidden unless pass mode: the spam check, then the passed line, right above the button.
  const det = PAGE.slice(PAGE.indexOf('<section class="step" data-step="details"'), PAGE.indexOf('<section class="step" data-step="pay"'));
  assert.match(det, /<div class="ts ts-desk" data-ts-desk hidden><\/div>\n\s+<p class="small desk-line" data-desk-line hidden>Get a front desk pass now and pay when you visit\. Nothing is charged online\.<\/p>\n\s+<div class="actions actions-end">/);
  const nc = fn('noCardCopy');
  assert.ok(nc.includes("$('[data-ts-desk]').hidden = !desk;") && nc.includes("$('[data-desk-line]').hidden = !desk;"));
  assert.ok(PAGE.includes("const tsBox = () => $(deskMode() ? '[data-ts-desk]' : '[data-ts]');"));
  assert.ok(PAGE.includes("if (step === 'details' && deskMode()) turnstile();"));
  // The submit: a double tap is one pass; the form is checked first (field_error), the spam check before details_submit.
  const sub = PAGE.slice(PAGE.indexOf("form.addEventListener('submit'"), PAGE.indexOf('// No agreement panel, no lock'));
  assert.match(sub, /^form\.addEventListener\('submit', \(e\) => \{\n\s+e\.preventDefault\(\);\n\s+if \(deskMode\(\) && \(st\.submitting \|\| st\.done\)\) return;/);
  const order = ["track('field_error'", "if (deskMode() && root.dataset.turnstile && !tsToken) { err('details', 'Please finish the check above first.'); return; }", "track('details_submit'", 'go.disabled = true;', 'deskMode() ? submitDesk() : preparePay()'];
  let at = -1; for (const s of order) { const i = sub.indexOf(s); assert.ok(i > at, s); at = i; }
  // submitDesk: once, errors on details (nothing typed is lost: the form is never reset, the step never changes).
  const sd = PAGE.slice(PAGE.indexOf('async function submitDesk('), PAGE.indexOf('function showPass('));
  assert.ok(sd.includes('if (st.submitting || st.done) return;\n    st.submitting = true;'));
  assert.equal(/show\(|result\(|\.reset\(\)|err\('pay'|err\('plan'/.test(sd), false, 'no step change and no reset on an error');
  for (const s of ["if (r && r.status === 403) { err('details', 'Please finish the check above first.'); return; }",
    "if (r && r.status === 409) { st.replan = true; err('details', `That plan is no longer open online. Please choose again. ${stopEnding(false)}`); return; }",
    "err('details', DESK_FAILED_LINE);", 'resetTurnstile();']) assert.ok(sd.includes(s), s);
  assert.ok(PAGE.includes("const DESK_FAILED_LINE = 'We couldn’t finish online. Please call the front desk and we’ll sign you up.';"));
  assert.ok(PAGE.includes("error: ['We couldn’t finish online', 'Please call the front desk and we’ll sign you up.'],"), 'the same words as the error screen');
  assert.ok(PAGE.includes("if (step === 'plan' && st.replan) { st.replan = false; pickClub(st.club); }"));
  // Two steps in pass mode: the pay dot hidden, "of 2" in the label and the plan heading; three otherwise, as built.
  const sc = fn('stepCount');
  for (const s of ["$('[data-dot=\"pay\"]', bar).hidden = desk;", "if (desk) bar.setAttribute('data-steps', '2'); else bar.removeAttribute('data-steps');",
    "$('#h-plan').textContent = desk ? H_PLAN.replace(' of 3:', ' of 2:') : H_PLAN;", 'const n = desk ? 2 : 3;']) assert.ok(sc.includes(s), s);
  assert.ok(PAGE.includes('.join-page .progress[data-steps="2"] { grid-template-columns: repeat(2, 1fr); }'));
  // The pass screen hides the step list, so no step looks unfinished; Back never resubmits (the pass is a fetch, and
  // the done step writes no history entry).
  assert.ok(PAGE.includes("$('[data-progress]').hidden = step === 'done';"));
  assert.ok(PAGE.includes("if (step !== 'done') history.replaceState(null, '', `${location.search}#${step}`);"));
  assert.equal(/pushState|addEventListener\('(popstate|hashchange)'/.test(PAGE), false);
});

test('front desk pass: "First Last" and the email on the pass, wrapping inside the card, never in an event', () => {
  assert.match(PAGE, /<p class="pass-name" data-pass-name><\/p>\n\s+<p class="pass-email" data-pass-email><\/p>/);
  const sp = PAGE.slice(PAGE.indexOf('function showPass('), PAGE.indexOf('\n  }\n', PAGE.indexOf('function showPass(')));
  assert.ok(sp.includes("$('[data-pass-name]').textContent = [p.firstName || m.firstName, p.lastName || m.lastName].filter(Boolean).join(' ');"));
  assert.ok(sp.includes("$('[data-pass-email]').textContent = p.email || m.email || '';"));
  assert.equal(sp.includes('innerHTML'), false, 'text only');
  assert.ok(PAGE.includes('.join-page .pass-name, .join-page .pass-email { overflow-wrap: anywhere; word-break: break-word; }'));
  assert.ok(PAGE.includes('.join-page .pass > * { min-width: 0; }'));
  // The event: the same three parameters; the name and email reach only the helper's own person field (hashed there).
  const ev = PAGE.slice(PAGE.indexOf('function passEvent('), PAGE.indexOf('\n  }\n', PAGE.indexOf('function passEvent(')));
  assert.equal(/lastName|firstName|p\.email/.test(ev), false);
  assert.equal(/track\([^)]*(email|lastName)/.test(PAGE), false);
});

test('front desk pass: the line under the key terms drops its refund sentence in pass mode only; SIGN_IN_STORE_LINE unchanged', async () => {
  const { SIGN_IN_STORE_LINE } = await import('../server/join-flow.mjs');
  const LEGAL = "You'll sign HYPE's membership agreement at the front desk when you pick up your membership card. It has no charges beyond those shown above. It also includes HYPE's club rules, an injury waiver, and an agreement to settle disputes by arbitration instead of in court.";
  // Legal's words, word for word, are the built line's first three sentences; the built line keeps all four.
  assert.ok(PAGE.includes(`const DESK_SIGN_LINE = ${JSON.stringify(LEGAL)};`));
  assert.ok(SIGN_IN_STORE_LINE.startsWith(`${LEGAL} If you choose not to sign it, we'll cancel your membership and refund`));
  assert.match(PAGE, /<p class="small sign-in-store" id="j-sign-in-store" data-sign-in-store>\{SIGN_IN_STORE_LINE\}<\/p>/, 'the built HTML is as before');
  assert.ok(PAGE.includes("const SIGN_DEFAULT = root.querySelector('[data-sign-in-store]')?.textContent || '';"));
  const prep = PAGE.slice(PAGE.indexOf('function prepareDetails() {'), PAGE.indexOf('\n  }\n', PAGE.indexOf('function prepareDetails() {')));
  assert.ok(prep.includes("$('[data-sign-in-store]').textContent = deskMode() ? DESK_SIGN_LINE : SIGN_DEFAULT;"));
  // Nothing else writes the line, and the pass screen has no copy of it.
  assert.equal(PAGE.split('[data-sign-in-store]').length - 1, 2);
  assert.equal(/refund/i.test(PAGE.slice(PAGE.indexOf('data-pass hidden'), PAGE.indexOf('data-done-terms'))), false);
});

test('no-card copy: with the step heading hidden, opening a step focuses the step itself, never nowhere', () => {
  const from = PAGE.indexOf('const h = $(`[data-step="${step}"] h2`);');
  assert.ok(from > 0, 'no step heading focus');
  const body = PAGE.slice(from, PAGE.indexOf('// Scroll to the progress bar', from));
  assert.ok(body.includes('if (h && !h.hidden) h.focus({ preventScroll: true });'));
  assert.ok(body.includes('else { const sec = $(`[data-step="${step}"]`) as HTMLElement | null; if (sec) { sec.tabIndex = -1; sec.focus({ preventScroll: true }); } }'));
  assert.equal(PAGE.includes('h?.focus('), false, 'a bare h?.focus() can focus a hidden heading');
});
