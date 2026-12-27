// STANDING RULE (CTO, 2026-12-17): this file ships to the browser and its bundle is public at its URL on the live site,
// even while the checkout is off. It must never hold keys, secrets or internal-only data.
//
// Step 1 of /join/ (the simpler flow Jamal chose, 2026-12-16): gym, then who it is for, then ONE plan card.
// Shared by src/pages/join.astro and tests/join.test.mjs so the rules are tested exactly as the page runs them.
// Plans come only from the server's list (ALLOWED_PLANS, prices from ABC). This file only groups and picks them.
//
// Jamal's choices: show only Couple (Me + 1 plans are never offered here; their ids stay in ALLOWED_PLANS for now),
// one "Senior 59+" chip with a Just me / With partner switch, and the 12-month membership as the default card.

export const WHO = [['me', 'Just me'], ['couple', 'Couple'], ['family', 'Family'], ['senior', 'Senior 59+']];
export const PAY_ORDER = ['term', 'mtm', 'pif', 'onemonth'];

// Who a plan is for, from the server's tab and ABC's plan name.
export function whoOf(p) {
  const n = String((p && p.name) || ''); const tab = (p && p.tab) || '';
  if (/\+\s*1/.test(n)) return 'plus1';   // never offered
  if (tab === 'senior' || /senior/i.test(n)) return /couple/i.test(n) ? 'senior2' : 'senior';
  if (tab === 'family' || /family/i.test(n)) return 'family';
  if (tab === 'couple' || /couple/i.test(n)) return 'couple';
  return 'me';
}

// How a plan is paid, from ABC's plan name (the names HYPE uses in ABC).
export function payOf(p) {
  // Set by the server for ABC's sandbox club only (server/abc.js withServerFields); HYPE's plans never carry it.
  if (p && ['mtm', 'term', 'pif', 'onemonth'].includes(p.sandboxPay)) return p.sandboxPay;
  const n = String((p && p.name) || '');
  if (/one\s*month/i.test(n)) return 'onemonth';
  if (/\bpif\b|paid\s*in\s*full/i.test(n)) return 'pif';
  if (/\bmtm\b|month\s*to\s*month/i.test(n)) return 'mtm';
  return 'term';
}

// The chips a gym shows, and whether the Senior partner switch appears (only where both senior groups are sold).
export function whoChoices(plans) {
  const have = new Set((plans || []).map(whoOf));
  const chips = WHO.map(([k]) => k).filter((k) => have.has(k)
    || (k === 'senior' && have.has('senior2')));
  return { chips, partnerSwitch: have.has('senior') && have.has('senior2'), seniorCoupleOnly: !have.has('senior') && have.has('senior2') };
}

// A 12-month (term) plan billed monthly must say what happens at the end of the term: ABC's renewal amount. Without
// one we can't state the end-of-term terms, so it is not sold online (General Counsel, 2026-12-16).
export const termEndKnown = (p) => !(p && payOf(p) === 'term' && ((p.dues || []).some((x) => (x.amount || 0) > 0)))
  || Boolean(p.renewal && Number(p.renewal.amount) > 0);

// A plan the online form can complete (no required ABC field it can't collect) and whose end-of-term terms are known.
// Others are not offered.
export const joinable = (p) => Boolean(p && p.fields && Array.isArray(p.fields.unknownRequired) && p.fields.unknownRequired.length === 0)
  && termEndKnown(p);

// The plan group shown: Senior plus "With partner" means the Senior Couple plans.
export const groupKey = (who, partner) => (who === 'senior' && partner ? 'senior2' : who);

// "Who it is for", handed in by a link (/join/?club=wayne&who=couple, ?who=senior&partner=1). Only a WHO key is
// accepted; anything else is ignored (null). partner only counts with senior, and only as exactly "1".
export function whoFromQuery(qs) {
  const who = qs && typeof qs.get === 'function' ? qs.get('who') : null;
  if (!who || !WHO.some(([k]) => k === who)) return null;
  return { who, partner: who === 'senior' && qs.get('partner') === '1' };
}

// Pay in full renews into month to month on the same card (HYPE's agreement; General Counsel, 2026-12-16), at ABC's
// month-to-month price for the same group (e.g. DH Just me MTM). No matching MTM plan: pay in full isn't offered.
export function pifRenewalMonthly(plans, p) {
  if (!p || payOf(p) !== 'pif') return null;
  const key = whoOf(p);
  const mtm = (plans || []).find((x) => whoOf(x) === key && payOf(x) === 'mtm' && monthlyOf(x) > 0);
  return mtm ? monthlyOf(mtm) : null;
}
// Which plans may be shown: joinable, and pay in full only when switched on (JOIN_PIF_ENABLED, off: hidden until a
// test join in ABC shows whether a second $40 yearly fee is charged; General Counsel final, 2026-12-16) and with its
// month-to-month price known.
export const offerable = (plans, opts = {}) => (plans || []).filter((p) => joinable(p)
  && (payOf(p) !== 'pif' || (opts.pif === true && pifRenewalMonthly(plans, p) != null))
  && (payOf(p) !== 'onemonth' || oneMonthTerms(p) !== null));   // a pass needs ABC's end date for its key terms

// Money in plain words: 4000 -> "$40", 4050 -> "$40.50". Cents in, text out.
export const money = (c) => (c == null ? '' : '$' + (c % 100 === 0 ? (c / 100).toLocaleString('en-US')
  : (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })));

// How to cancel, word for word (General Counsel final, 2026-12-16; HYPE's agreement: 30 days' written notice or the
// form at a HYPE center; no email route). Shown on every plan, in the key terms and on the welcome page.
export const CANCEL_LINE = 'To cancel, give 30 days’ written notice to the club, or fill out the cancellation form at the front desk.';
// Counsel round 3 key terms: the 3-day cancel right on every plan; the early-end cost on 12-month plans billed monthly;
// pay in full's month-to-month renewal at the group's MTM price.
export const THREE_DAY_LINE = 'You can cancel within 3 business days of signing for a full refund.';
const monthsText = (n) => `${n} ${n === 1 ? 'month' : 'months'}`;
// Both need ABC's length (termKnown); a plan without one is never offered (kindOff), so neither guesses one.
export const earlyEndLine = (p) => (payOf(p) === 'term' && monthlyOf(p) && termKnown(p)
  ? `Ending the ${monthsText(p.termMonths)} early costs 50% of your remaining dues.` : '');
export function pifEndLine(plans, p) {
  const m = pifRenewalMonthly(plans, p); if (m == null || !termKnown(p)) return '';
  return `After ${monthsText(p.termMonths)}, it continues month to month at ${money(m)} a month on the same card, until you cancel. No refund after the 3-day cancel period.`;
}

// The yearly fee's date comes from each plan's own ABC fee, through counsel's exact-name list (server/abc.js FEE_RULES,
// General Counsel 2026-12-16): "Enhancement Fee - January 1" is marked rule 'jan1' with dayLabel "January 1"; "PIF
// ANNUAL FEE" is rule 'anniversary' and the page names no date for it. A plan with any other fee name never reaches
// the page (it is off online). No fixed date here.

// The fees the page shows. Pay in full with a yearly-fee line already in today's payment: none (the page says only
// "Includes your $40 yearly fee."; counsel, 2026-12-16). Otherwise the plan's ABC fees as server/abc.js shaped them.
export const YEARLY_FEE_LINE = /annual fee|maintenance|enhancement/i;
export const todayFeeLine = (p) => ((p && p.dueToday && p.dueToday.lines) || []).find((l) => (l.total || 0) > 0 && YEARLY_FEE_LINE.test(String(l.name || '')));
export const feeInToday = (p) => Boolean(todayFeeLine(p));
export const shownFees = (p) => (feeInToday(p) ? [] : ((p && p.fees) || []).filter((f) => !f.off));

// Front desk pass mode only (legal, 2026-12-27; Jamal 12-18: "all plans have a maintenance fee in June"): a plan with
// NO yearly fee in ABC shows exactly this line in the key terms, the plan step and the order summary, because the line
// under the key terms says there are no charges beyond those shown. Never with ABC's own fee line, never in "Due at
// sign-up". Legal corrected the line on 2026-12-27: now the same sentence a plan with ABC's own June 1 fee shows
// (feeShort below, General Counsel 2026-12-17), with a period. The year is typed: from June 1, 2027 a new sign-up's
// first charge is 2028, so legal's next line is needed before that day.
export const DESK_NO_FEE_LINE = '$40 yearly fee, first charged June 1, 2027, then once a year while you’re a member.';
export const deskFeeLine = (p) => (p && !feeInToday(p) && !shownFees(p).some((f) => (f.amount || 0) > 0) ? DESK_NO_FEE_LINE : '');

// The June 1 fee's own words after "yearly fee," (counsel): the first charge with ABC's year, then once a year.
export const firstChargeWords = (f) => `first charged ${f.dateLabel}, then once a year while you’re a member`;
// The fee in plain words, for the card and the key terms: "$40 yearly fee each January 1, while you’re a member"
// (General Counsel final wording), the day from the fee's own rule. An anniversary fee names no date.
export function feeShort(p) {
  const f = shownFees(p).find((x) => (x.amount || 0) > 0); if (!f) return '';
  if (f.rule === 'jan1' && f.dayLabel) return `${money(f.amount)} yearly fee each ${f.dayLabel}, while you’re a member`;
  // June 1 (General Counsel, 2026-12-17, exact): "$40 yearly fee, first charged June 1, 2027, then once a year while
  // you’re a member" (the page adds the period). Day and year from ABC's own feeDueDate; never "each June 1".
  if (f.rule === 'first' && f.dateLabel) return `${money(f.amount)} yearly fee, ${firstChargeWords(f)}`;
  if (f.rule) return `${money(f.amount)} yearly fee, while you’re a member`;   // never a raw ABC date
  return `${money(f.amount)} ${String(f.name).toLowerCase()}`;   // not reachable online: such a plan is off
}

// What comes after today's payment, in date order (General Counsel C1, 2026-12-16). The yearly fee is due on the next
// January 1 after today (Detroit time); when that comes before ABC's first monthly due date, it is named first.
// now: the clock (tests pass a fixed one).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const abcYMD = (s) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s || '')); return m ? { y: +m[3], m: +m[1], d: +m[2] } : null; };
const ymdKey = (x) => x.y * 10000 + x.m * 100 + x.d;
const shortDate = (x) => `${MONTHS[x.m - 1]} ${x.d}`;
export function detroitYear(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', year: 'numeric' }).format(now));
}
function detroitToday(now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day) };
}
export function nextPayments(p, now = new Date()) {
  const d = ((p && p.dues) || []).find((x) => (x.amount || 0) > 0); if (!d) return null;
  const first = abcYMD(d.firstDue || p.firstDueDate); if (!first) return null;
  // The yearly fee with a fixed day (rule 'jan1' from counsel's list); its next date strictly after today, Detroit time.
  // The June 1 fee ('first'): its date is ABC's own, year included (General Counsel, 2026-12-17).
  const fee = shownFees(p).find((f) => (f.rule === 'jan1' || (f.rule === 'first' && f.year)) && f.month && f.day && (f.amount || 0) > 0);
  let feeDay = null;
  if (fee && fee.rule === 'first') feeDay = { y: fee.year, m: fee.month, d: fee.day };
  else if (fee) {
    const t = detroitToday(now);
    const y = (fee.month * 100 + fee.day) > (t.m * 100 + t.d) ? t.y : t.y + 1;
    feeDay = { y, m: fee.month, d: fee.day };
  }
  // when: the words after the amount on a dated fee row. Only the June 1 fee carries it (January 1 rows keep theirs).
  return { monthly: d.amount, firstDue: shortDate(first),
    fee: fee && ymdKey(feeDay) < ymdKey(first) ? { amount: fee.amount, on: shortDate(feeDay), day: fee.dayLabel, ...(fee.rule === 'first' ? { when: firstChargeWords(fee) } : {}) } : null };
}
// One Month pass (General Counsel, 2026-12-17), shown only with JOIN_ONE_MONTH_ENABLED, which stays off until ABC is
// shown not to bill the recurring $40 after the pass expires, HYPE says whether a one-month buyer owes the $40 at all,
// counsel passes the rendered page and Jamal says go. Counsel's words. The pass ends on ABC's expirationDate; the
// yearly fee row appears only when the fee's next date falls inside the pass. Never "until you cancel", never the
// 30-day cancel line, never "each January 1, while you're a member" (the pass ends first). No expiration date from
// ABC: null, and the plan is not offered (offerable).
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const ONE_MONTH_END_LINE = (end) => `Your membership ends on ${end}. It does not renew, and nothing is charged after that.`;
export function oneMonthTerms(p, now = new Date()) {
  if (!p || payOf(p) !== 'onemonth') return null;
  const end = abcYMD(p.expirationDate); if (!end) return null;
  const today = (p.dueToday && p.dueToday.total) || 0;
  const fee = shownFees(p).find((f) => (f.rule === 'jan1' || (f.rule === 'first' && f.year)) && f.month && f.day && (f.amount || 0) > 0);
  let feeRow = null;
  if (fee) {
    const t = detroitToday(now);
    const y = fee.rule === 'first' ? fee.year : (fee.month * 100 + fee.day) > (t.m * 100 + t.d) ? t.y : t.y + 1;
    const on = { y, m: fee.month, d: fee.day };
    // TODO(General Counsel): a fee date AFTER the pass ends (e.g. a July buyer) is unruled; nothing is printed about
    // the fee in that case rather than a guess.
    if (ymdKey(on) <= ymdKey(end)) feeRow = { on: shortDate(on), amount: fee.amount };
  }
  return {
    rows: [['Today', money(today), 'one month of membership'], ...(feeRow ? [[feeRow.on, money(feeRow.amount), 'yearly fee']] : [])],
    bullets: [ONE_MONTH_END_LINE(`${LONG_MONTHS[end.m - 1]} ${end.d}, ${end.y}`), THREE_DAY_LINE],
    label: `I am 18 or older and agree to the key terms above and the membership agreement, including the payment of ${money(today)} today${feeRow ? ` and the ${money(feeRow.amount)} yearly fee on ${feeRow.on}` : ''}.`,
    price: `${money(today)} for one month`,
    feeLine: feeRow ? `+ ${money(feeRow.amount)} yearly fee ${feeRow.on}` : '',
  };
}

// Key terms: "Next payments: $40 yearly fee on Jan 1, then $69 on Jan 16 and every month after." or
// "Next payment: $69 on Jan 16, then every month."
export function nextPaymentLine(p, now = new Date()) {
  const n = nextPayments(p, now); if (!n) return '';
  return n.fee ? `Next payments: ${money(n.fee.amount)} yearly fee on ${n.fee.on}, then ${money(n.monthly)} on ${n.firstDue} and every month after.`
    : `Next payment: ${money(n.monthly)} on ${n.firstDue}, then every month.`;
}
// The step-1 card rows after "Today". Fee first: ["Jan 1", "$40 yearly fee, then each January 1 while you’re a member"],
// then ["Then", "$69 a month from Jan 16"]. Otherwise only the Then row.
export function thenRows(p, now = new Date()) {
  const n = nextPayments(p, now); if (!n) return [];
  return [...(n.fee ? [[n.fee.on, n.fee.when ? `${money(n.fee.amount)} yearly fee, ${n.fee.when}` : `${money(n.fee.amount)} yearly fee, then each ${n.fee.day} while you’re a member`]] : []),
    ['Then', `${money(n.monthly)} a month from ${n.firstDue}`]];
}
// The card's "Plus" fee row: only when the yearly fee isn't already its own dated row (the $40 shows once).
export function plusRow(p, now = new Date()) {
  const n = nextPayments(p, now); if (n && n.fee) return null;
  const fee = feeShort(p); return fee ? ['Plus', fee] : null;
}

// The monthly dues amount (cents) of a plan, or null for a one-payment plan.
export const monthlyOf = (p) => { const d = ((p && p.dues) || []).find((x) => (x.amount || 0) > 0); return d ? d.amount : null; };

// How the ways to pay compare, in cents, only from ABC's numbers (Jamal, 2026-12-16: show the pay-in-full discount
// and what month to month costs extra). pif: what paying in full saves against the 12-month membership, from ABC's
// total contract values (both include the enrollment and maintenance fees); only when it really is cheaper.
// mtmToday / mtmMonthly: how much more month to month costs to start, and per month, than the 12-month membership.
export function payCompare(plans, key) {
  const byPay = {};
  for (const p of plans || []) if (whoOf(p) === key) { const k = payOf(p); if (!byPay[k]) byPay[k] = p; }
  const t = byPay.term; const out = {};
  if (!t) return out;
  const tv = (p) => (Number.isFinite(p && p.totalContractValue) && p.totalContractValue > 0 ? p.totalContractValue : null);
  // Like for like (General Counsel, 2026-12-16): both totals must cover the same months and the same fees, and each
  // must add up from ABC's own lines (due today + every counted monthly payment + fees). Otherwise no saving is shown.
  // Every yearly fee a plan carries: ABC's club fees plus a yearly-fee line inside today's payment (pay in full can
  // have both; then its fees differ from the 12-month plan's and no saving is claimed until HYPE confirms them).
  const clubFees = (p) => (p.fees || []).reduce((s, f) => s + (Number(f.amount) || 0), 0);
  const fees = (p) => clubFees(p) + ((p.dueToday && p.dueToday.lines) || [])
    .filter((l) => /annual fee|maintenance|enhancement/i.test(String(l.name || ''))).reduce((s, l) => s + (Number(l.total) || 0), 0);
  const built = (p) => {
    let s = (p.dueToday && p.dueToday.total) || 0;
    for (const d of p.dues || []) {
      if (!(d.amount > 0)) continue;
      const n = Number(d.payments); if (!Number.isInteger(n) || n < 1) return null;   // "Recurring": no fixed total
      s += d.amount * n;
    }
    return s + clubFees(p);   // today's total already holds any fee line in it
  };
  const same = (a, b) => Number(a.termMonths) > 0 && Number(a.termMonths) === Number(b.termMonths) && fees(a) === fees(b)
    && built(a) === tv(a) && built(b) === tv(b);
  if (byPay.pif && tv(t) != null && tv(byPay.pif) != null && same(t, byPay.pif) && tv(t) > tv(byPay.pif)) out.pif = tv(t) - tv(byPay.pif);
  if (byPay.mtm) {
    const today = (byPay.mtm.dueToday.total || 0) - (t.dueToday.total || 0);
    const monthly = (monthlyOf(byPay.mtm) || 0) - (monthlyOf(t) || 0);
    if (today > 0) out.mtmToday = today;
    if (monthly > 0) out.mtmMonthly = monthly;
  }
  return out;
}

// ABC's text formats for names, street and city (create-agreement guide, CREATE-AGR p4-5 and p14-16, as cited in
// research/abc-join-wiring-audit-2026-12-16.md): names are letters with spaces, hyphens and apostrophes, starting with
// a letter; the street is letters and numbers with spaces, "/" and "#"; the city is letters and numbers with spaces
// and hyphens. One copy for the server (validateMember) and the page (field checks), so ABC never refuses details
// after the card step (CTO, 2026-12-16). Harmless marks are fixed for the person rather than refused: accents
// dropped (José -> Jose), curly apostrophes straightened, periods and commas removed from names, street and city
// ("El-Sayed Jr." -> "El-Sayed Jr"),
// ("123 Main St." -> "123 Main St", "St. Clair Shores" -> "St Clair Shores"), extra spaces collapsed.
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[‘’ʼ]/g, "'");
const squash = (s) => s.replace(/\s+/g, ' ').trim();
export const ABC_FORMATS = {
  name: { clean: (s) => squash(fold(s).replace(/[.,]/g, ' ')), ok: (v) => /^[A-Za-z][A-Za-z '-]*$/.test(v) },   // "Jr." -> "Jr"
  street: { clean: (s) => squash(fold(s).replace(/[.,]/g, ' ')), ok: (v) => /^[A-Za-z0-9][A-Za-z0-9 /#]*$/.test(v) },
  city: { clean: (s) => squash(fold(s).replace(/[.,]/g, ' ')), ok: (v) => /^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(v) },
};
const FORMAT_OF = { firstName: 'name', lastName: 'name', ecFirstName: 'name', ecLastName: 'name', addressLine1: 'street', city: 'city' };
// { value: what is sent to ABC, ok } for a field with an ABC format; fields without one pass through.
export function abcField(field, raw) {
  const f = ABC_FORMATS[FORMAT_OF[field]];
  if (!f) return { value: String(raw ?? '').trim(), ok: true };
  const value = f.clean(raw);
  return { value, ok: f.ok(value) };
}

// The last sentence of a "didn't work" message (General Counsel, 2026-12-16): once the person has submitted card or
// bank details on ABC's page during this visit, nobody has seen whether ABC ran a card check, so no promise about
// charges; before that, none can have happened.
export const NOT_CHARGED_LINE = 'You have not been charged.';
export const NOT_THROUGH_LINE = 'Your sign-up didn’t go through.';
export const stopEnding = (cardEntered) => (cardEntered ? NOT_THROUGH_LINE : NOT_CHARGED_LINE);

// The one card (the 12-month membership unless another way to pay was chosen) and the other ways to pay.
export function offerFor(plans, key, pay = 'term') {
  const byPay = {};
  for (const p of plans || []) if (whoOf(p) === key) { const k = payOf(p); if (!byPay[k]) byPay[k] = p; }
  const main = byPay[pay] || byPay.term || byPay.mtm || byPay.pif || byPay.onemonth || null;
  return { main, others: PAY_ORDER.filter((k) => byPay[k] && byPay[k] !== main).map((k) => ({ pay: k, plan: byPay[k] })) };
}

// ---------------------------------------------------------------- the price, as the checkout card shows it
// The monthly dues: ABC's first recurring schedule with an amount (scheduleAmount, the regular monthly payment; not
// a prorated or first-month figure, which ABC puts in the down payment, dueToday).
export const firstDues = (p) => (p && Array.isArray(p.dues) ? p.dues.find((x) => (x.amount || 0) > 0) : undefined) || null;
// The big price on the checkout's plan card, and on every in-page join tool (one function, so they can't disagree).
export function cardPrice(p) {
  const d = firstDues(p);
  if (d) return { cents: d.amount, text: money(d.amount), per: '/month' };
  const total = p && p.dueToday ? p.dueToday.total : null;
  return { cents: total, text: money(total), per: oneMonthTerms(p) ? 'for one month' : 'once' };
}
// ABC's length in months, when it is a whole number above 0 (technical reviewer, 2026-12-19: refuse, never guess).
// A term or pay-in-full plan without one is taken off (server/abc.js kindOff), so it never reaches these words.
export const termKnown = (p) => Boolean(p) && Number.isInteger(p.termMonths) && p.termMonths > 0;
// The term, only when the plan has one ("12 months"); month to month and the rest say nothing here. No length from
// ABC: '' (never "12").
export const termText = (p) => (payOf(p) === 'term' && termKnown(p) ? monthsText(p.termMonths) : '');

// ---------------------------------------------------------------- the plan's name, everywhere it is shown
// ONE source for who a plan is for and how long or how it is paid (technical reviewer, 2026-12-19, after the practice
// plan read "5 months" on the card, "12-month membership" in the summary and "Single · Paid in full" when done). The
// plan card, the step 2 box, the summary, the done screen and any confirmation email to the member use these and
// nothing else. The term length is ABC's termInMonths (termText); the other words are the card's own.
const PAY_WORDS = { mtm: 'Month to month', pif: 'Pay in full', onemonth: 'One month' };
export const payWord = (p) => (payOf(p) === 'term' ? termText(p) : PAY_WORDS[payOf(p)]);
const WHO_WORDS = { ...Object.fromEntries(WHO), senior2: 'Senior 59+, with partner' };
export const whoWord = (p) => WHO_WORDS[whoOf(p)] || WHO_WORDS.me;
// ---------------------------------------------------------------- the GA4 purchase event
// The value is the real amount paid today (Jamal, 2026-12-19, via the Chief of Staff; technical reviewer re-ruled the
// same day): the plan's dueToday total, in dollars, for GA4, Google Ads and Meta alike. No total, no event.
export const saleValue = (p) => {
  const c = p && p.dueToday ? p.dueToday.total : null;
  return Number.isInteger(c) && c >= 0 ? Math.round(c) / 100 : null;
};

// The site saves each visitor's source on their first page (src/components/Analytics.astro, window.hypeSource):
// campaign tags, ad click ids, referring site. sourceChannel makes it one plain channel from CHANNELS. Moved here from
// server/abc.js (2026-12-19, unchanged) so the page's purchase event uses the same list; abc.js re-exports it.
export const CHANNELS = ['flyer', 'school', 'text', 'friend', 'ai', 'google_maps', 'google_ads', 'meta_ads', 'other_ads', 'email', 'google_search', 'other_search', 'social', 'other_site', 'direct'];
export function sourceChannel(src = {}) {
  const s = src && typeof src === 'object' ? src : {};
  const medium = String(s.utm_medium || '').toLowerCase(); const source = String(s.utm_source || '').toLowerCase();
  let host = ''; try { host = new URL(String(s.referrer || '')).hostname.replace(/^www\./, ''); } catch { host = ''; }
  // Tags from the naming sheet (prep/60) first: QR codes, HYPE's own email and texts, AI and Maps referrals.
  if (source === 'flyer' || medium === 'print') return 'flyer';
  if (source === 'event' || medium === 'offline') return 'school';
  if (source === 'hype_sms' || medium === 'sms') return 'text';
  if (source === 'referral_member' || medium === 'referral') return 'friend';
  if (medium === 'ai_referral' || /chatgpt|perplexity|gemini|copilot|claude/.test(source) || /chatgpt\.com|openai\.com|perplexity\.ai|gemini\.google|copilot\.microsoft|claude\.ai/.test(host)) return 'ai';
  if (source === 'google_maps' || medium === 'local' || /maps\.google|google\.[a-z.]+\/maps/.test(String(s.referrer || ''))) return 'google_maps';
  if (s.gclid || s.gbraid || s.wbraid || (/google/.test(source) && /cpc|paid|ads?/.test(medium))) return 'google_ads';
  if ((s.fbclid && /paid|cpc|ads?/.test(medium)) || (/facebook|instagram|meta|fb|ig/.test(source) && /cpc|paid|ads?/.test(medium))) return 'meta_ads';
  if (s.msclkid || s.ttclid || /cpc|paid|display/.test(medium)) return 'other_ads';
  if (/e-?mail|newsletter/.test(medium) || /e-?mail|newsletter|mailchimp/.test(source)) return 'email';
  if (/social/.test(medium) || /facebook|instagram|tiktok|youtube|twitter|x\.com|linkedin/.test(source) || s.fbclid) return 'social';
  if (/google\./.test(host)) return 'google_search';
  if (/bing\.|duckduckgo\.|yahoo\./.test(host)) return 'other_search';
  if (/instagram\.|facebook\.|fb\.|t\.co$|tiktok\.|youtube\.|linkedin\./.test(host)) return 'social';
  if (source || host) return 'other_site';
  return 'direct';
}
// "How did you hear about us?" (optional, Jamal 2026-12-16 via the Chief of Staff). [key, the answer shown (exact),
// the report name stored (exact)] from the naming sheet, prep/60-source-names-and-utm-2026-12-16.md. Site, ABC note
// and reports all use the report name. Moved here from server/abc.js (2026-12-19, unchanged).
export const HEARD_OPTIONS = [
  ['facebook', 'Facebook', 'Facebook'], ['instagram', 'Instagram', 'Instagram'], ['tiktok', 'TikTok', 'TikTok'],
  ['youtube', 'YouTube', 'YouTube'], ['google_search', 'Google search', 'Google search'], ['google_maps', 'Google Maps', 'Google Maps'],
  ['ai', 'ChatGPT or another AI assistant', 'AI assistant'], ['website', 'The HYPE website', 'HYPE website'],
  ['friend', 'Friend or family', 'Friend or family'], ['flyer', 'Flyer', 'Flyer'], ['walkin', 'Drove by / walk-in', 'Walk-in'],
  ['email', 'Email', 'Email'], ['text', 'Text message', 'Text message'], ['school', 'School / team / event', 'School, team or event'],
  ['other', 'Other (please tell us)', 'Other'],
];

// The purchase event's source fields (technical reviewer, 2026-12-19): each from a fixed list here, never free text, a
// full address or a query string. GA4 data layer only (hypeTrack with meta:false), never Meta or Google Ads uploads.
// source_channel: one of CHANNELS (anything else: 'unknown'). source_label: SOURCE_LABELS[source_channel], plain
// report words. heard_about: the report name of their "How did you hear" answer (never their typed "Other" words),
// or 'Not answered'.
export const SOURCE_LABELS = {
  flyer: 'Flyer', school: 'School, team or event', text: 'Text message', friend: 'Friend or family', ai: 'AI assistant',
  google_maps: 'Google Maps', google_ads: 'Google Ads', meta_ads: 'Facebook or Instagram ad', other_ads: 'Other ad',
  email: 'Email', google_search: 'Google search', other_search: 'Other search engine', social: 'Social media',
  other_site: 'Another website', direct: 'Came straight to the site', unknown: 'Unknown',
};
export const HEARD_NOT_ANSWERED = 'Not answered';
export function purchaseSource(channel, heardKey) {
  const ch = CHANNELS.includes(channel) ? channel : 'unknown';
  const heard = HEARD_OPTIONS.find(([k]) => k === heardKey);
  return { source_channel: ch, source_label: SOURCE_LABELS[ch], heard_about: heard ? heard[2] : HEARD_NOT_ANSWERED };
}

// Plan facts for GA4 only (technical reviewer re-ruled, 2026-12-19, after Jamal's direction): plan_tab is the plan's
// tab, one of PLAN_TABS; plan_type and plan_term are the words the plan card shows (whoWord, payWord).
// They go to the GA4 data layer only; Meta and Google Ads get adsPurchaseParams (value, currency, event id).
export const PLAN_TABS = ['single', 'couple', 'family', 'senior'];
const TAB_OF_WHO = { me: 'single', couple: 'couple', family: 'family', senior: 'senior', senior2: 'senior' };
export const planTab = (p) => (p && PLAN_TABS.includes(p.tab) ? p.tab : TAB_OF_WHO[whoOf(p)] || 'single');
export const planFacts = (p) => ({ plan_tab: planTab(p), plan_type: whoWord(p), plan_term: payWord(p) || '' });

// transaction_id, value, currency, gym, plan_tab, plan_type, plan_term, source_channel, source_label, heard_about,
// items: exactly these keys. plan: the plan just bought; value is saleValue(plan), today's amount paid.
export function purchaseParams(transactionId, gym, source = {}, plan = null) {
  const value = saleValue(plan);
  if (value === null) return null;
  const s = purchaseSource(source && source.channel, source && source.heard);
  const f = planFacts(plan);
  const item = { item_id: f.plan_tab, item_name: [f.plan_type, f.plan_term].filter(Boolean).join(' · '), price: value, quantity: 1 };
  return { transaction_id: transactionId, value, currency: 'USD', gym, ...f, ...s, items: [item] };
}

// What Meta and Google Ads get for a sale (technical reviewer, 2026-12-19): value, currency and the event id ONLY,
// never a plan name, tab or term (platform policy on health and age signals). The page pushes it as its own
// data-layer event, 'ads_purchase', only when the server's report says ads: true (no GPC, opt-out, denied consent,
// minor or insurance plan: the same skips as the Meta server event) and the browser shows no opt-out either.
export function adsPurchaseParams(eventId, plan) {
  const value = saleValue(plan);
  if (value === null || !/^[0-9a-f]{20}$/.test(String(eventId || ''))) return null;
  return { value, currency: 'USD', event_id: eventId };
}

// "Just me · 12 months". A New Year card keeps its offer's own name.
export const planTitle = (p) => (p && p.offerName ? `${p.offerName}, New Year special` : `${whoWord(p)} · ${payWord(p)}`);

// The fees named next to an in-page price (General Counsel, 2026-12-17), from the same ABC plan the price comes from.
// Each fee is cents when known, 0 when the plan is known to have none, or null when it can't be read (CTO).
// enroll: today's "Enrollment Fee" line (0: today's lines are readable and have no such line, or it is $0).
// yearly: the yearly fee the checkout names (shownFees, or the yearly line already in today's payment for pay in full).
// "No enrollment fee" is decided only from a known list (General Counsel and CTO, 2026-12-17): every other due-today
// line must be one of these exact names (as ABC sends them today, tests/fixtures). Any other name makes enroll
// unreadable (null), never 0, and is reported in `unknown` for the server log (never sent to the page).
const ENROLL_LINE = /enrol+ment/i;
export const KNOWN_TODAY_LINES = Object.freeze(['First Month Dues', 'Paid In Full Dues', 'PIF Annual Fee', 'Lockers Paid In Full']);
export function feeParts(p) {
  const lines = p && p.dueToday && Array.isArray(p.dueToday.lines) ? p.dueToday.lines : null;
  const name = (l) => String((l && l.name) || '');
  const unknown = lines ? lines.filter((l) => !ENROLL_LINE.test(name(l)) && !KNOWN_TODAY_LINES.includes(name(l))).map(name) : [];
  const e = lines ? lines.find((l) => ENROLL_LINE.test(name(l))) : undefined;
  const enroll = !lines || unknown.length ? null : !e ? 0 : (Number.isInteger(e.total) && e.total >= 0 ? e.total : null);
  let yearly;
  const inToday = todayFeeLine(p);
  if (inToday) yearly = Number.isInteger(inToday.total) ? inToday.total : null;
  else if (!p || !Array.isArray(p.fees)) yearly = null;   // no fee list to read: unknown, not "none"
  else {
    const f = shownFees(p).find((x) => x && x.amount !== 0);
    yearly = !f ? 0 : (Number.isInteger(f.amount) && f.amount > 0 ? f.amount : null);
  }
  return { enroll, yearly, unknown };
}
// Counsel's sentence (CTO, 2026-12-17): it names only fees the plan is not known to lack. All amounts known: name
// them. Any fee unreadable: no amounts, naming each fee not known to be absent. Neither fee: no fee words at all.
// Each argument: cents > 0, 0 (none) or anything else (unreadable).
export function feeSentence(enroll, yearly) {
  const tail = 'Full terms on the next screen, before you pay.';
  const st = (v) => (v === 0 ? 'none' : Number.isInteger(v) && v > 0 ? 'amt' : 'unknown');
  const e = st(enroll); const y = st(yearly);
  if (e === 'unknown' || y === 'unknown') {
    if (e !== 'none' && y !== 'none') return `Plus an enrollment fee and a yearly fee. ${tail}`;
    return e !== 'none' ? `Plus an enrollment fee. ${tail}` : `Plus a yearly fee. ${tail}`;
  }
  if (e === 'amt' && y === 'amt') return `+ ${money(enroll)} enrollment fee and ${money(yearly)} yearly fee. ${tail}`;
  if (e === 'amt') return `+ ${money(enroll)} enrollment fee. ${tail}`;
  if (y === 'amt') return `+ ${money(yearly)} yearly fee. ${tail}`;
  return tail;
}
// HYPE's checkout asks (2026-12-17 meeting), counsel's exact words the same day. Every amount from ABC.

// Today's amount in ABC's own parts: "Due today: $49 enrollment fee + $40 first month = $89". Only the known due-today
// lines (the enrollment fee and ABC's exact "First Month Dues"), every line readable, and the parts must add up to
// ABC's total. Anything else: no breakdown ('' / null), never a guess.
export function todayParts(p) {
  const lines = p && p.dueToday && Array.isArray(p.dueToday.lines) ? p.dueToday.lines : null;
  const total = p && p.dueToday ? p.dueToday.total : null;
  if (!lines || !Number.isInteger(total) || total <= 0) return null;
  const parts = []; let sum = 0;
  for (const l of lines) {
    const name = String((l && l.name) || '').trim();
    if (!Number.isInteger(l && l.total)) return null;
    if (l.total === 0) continue;
    const word = ENROLL_LINE.test(name) ? 'enrollment fee' : name === 'First Month Dues' ? 'first month' : null;
    if (!word) return null;
    parts.push(`${money(l.total)} ${word}`); sum += l.total;
  }
  return parts.length >= 2 && sum === total ? parts : null;
}
export const dueTodayLine = (p) => { const t = todayParts(p); return t ? `Due today: ${t.join(' + ')} = ${money(p.dueToday.total)}` : ''; };

// Month to month next to the same group's 12-month plan: "Month to month: $99 enrollment fee instead of $49 ($50 more
// to start). No cancellation fee. Billed every month until you cancel." Both enrollment fees from ABC's lines
// (feeParts), and the difference must be exactly what today's totals differ by (the "+$50 to start" on the switch).
export function mtmStartLine(mtm, term) {
  if (!mtm || !term) return '';
  const a = feeParts(mtm).enroll; const b = feeParts(term).enroll;
  if (!Number.isInteger(a) || !Number.isInteger(b) || b <= 0 || a <= b) return '';
  if (((mtm.dueToday && mtm.dueToday.total) || 0) - ((term.dueToday && term.dueToday.total) || 0) !== a - b) return '';
  return `Month to month: ${money(a)} enrollment fee instead of ${money(b)} (${money(a - b)} more to start). No cancellation fee. Billed every month until you cancel.`;
}

// Family: who counts (HYPE's rule; counsel's words). Shown only when ABC's plan allows exactly 5 more people (6 in all,
// 2 adults and 4 kids); another count means the rule and the plan disagree, so nothing is said. The extra adult is not
// sold online ("Add them at the front desk").
// "$10 a month more" for another adult is a TYPED price, not from ABC (CTO, 2026-12-17). Source: Jamal's meeting with
// HYPE on 2026-12-17 (prep/meeting-2026-12-17-ali-faraj-what-was-decided.md). HYPE confirms it before launch.
export const FAMILY_RULE_LINE = 'For 2 adults and up to 4 kids under 18 who live at the same address. Another adult at the same address is $10 a month more. Add them at the front desk.';
// The in-page price picker's short form (counsel ruling 4, 2026-12-17), same guard: ABC allows exactly 5 more.
export const FAMILY_PICKER_LINE = '2 adults + up to 4 kids under 18, same address';
export const familyRuleLine = (p) => (p && whoOf(p) === 'family' && p.additionalMembers === 5 ? FAMILY_RULE_LINE : '');

// Whole years between a YYYY-MM-DD birthday and a YYYY-MM-DD day; null if unreadable. (Moved here from server/abc.js,
// which re-exports it, so the page and the server count ages the same way.)
export function ageOn(birthday, day) {
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthday || '')); const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!b || !d) return null;
  let age = +d[1] - +b[1];
  if (+d[2] < +b[2] || (+d[2] === +b[2] && +d[3] < +b[3])) age -= 1;
  return age;
}
// The Family rule enforced, not only stated (CTO, 2026-12-17): on the Family plan with exactly 5 more (familyRuleLine),
// at most 1 extra person aged 18 or over on the sign-up day. A kid who turns 18 by then counts as an adult. Other
// plans and counts: never off here. Unreadable birthdays are refused elsewhere (server: secondaryBirthday).
// Where it is a STOP (step-2 inline line and error slot, the server's 400 extra_adult): counsel and CTO, 2026-12-17.
// The information sentence in FAMILY_RULE_LINE stays where it is information.
export const FAMILY_ADULT_STOP_LINE = 'Online, this plan covers 1 more adult. Remove the extra adult to continue, then add them at the front desk for $10 a month more.';
const isAdultOn = (b, day) => { const a = ageOn(b, day); return a !== null && a >= 18; };
export function familyAdultsOff(plan, birthdays, day) {
  return familyAdultTip(plan, birthdays, day) !== -1;
}
// The index of the extra-person row whose date of birth tips it over (the second adult), or -1. Rows in page order,
// blank rows included (a blank birthday is not an adult), so the index is the row on screen.
export function familyAdultTip(plan, birthdays, day) {
  if (!familyRuleLine(plan)) return -1;
  let adults = 0;
  const list = birthdays || [];
  for (let i = 0; i < list.length; i++) if (isAdultOn(list[i], day) && ++adults > 1) return i;
  return -1;
}

// Step 2, above the extra-person fields (not the one-partner row). Family with ABC's exactly 5 more: counsel's line
// (2026-12-17); any other plan or count: the old line from ABC's count.
export const FAMILY_PEOPLE_NOTE = 'Add the people who live with you: 1 more adult and up to 4 kids under 18. Adults’ names must match their photo ID.';
// Couple and Senior with partner, above the one partner row (the legal reviewer, 2026-12-27).
export const PARTNER_NOTE = 'The second person on this membership. Their name and date of birth, as on their ID.';
export function peopleNote(p) {
  const max = (p && p.additionalMembers) || 0;
  if (familyRuleLine(p)) return FAMILY_PEOPLE_NOTE;
  return `Up to ${max} more ${max === 1 ? 'person' : 'people'} on this plan. Adults’ names must match their photo ID.`;
}

// ---------------------------------------------------------------- everyone on the pass (Jamal, 2026-12-27)
// The first real sign-up (Couple) lost the partner's name: the form asked, the pass never carried it. One check, run by
// the page before it sends and by the server again (server/join.js prospect), so a Couple or Family pass can't be made
// without its people. Front desk pass mode; the card checkout keeps its own checks (validateSecondaries).
// AGES, NOT BIRTH DATES (CTO, 2026-12-27): the page works out each person's age and sends only that. No rule about last
// names (legal, 2026-12-27).
// HYPE's Family rules (head of memberships, 2026-12-17; prep/meeting-2026-12-17-ali-faraj-what-was-decided.md).
export const FAMILY_KIDS_MAX = 4;
export const FAMILY_MORE_MAX = 5;   // 1 more adult and 4 kids
export const FAMILY_RULES = Object.freeze([
  'The Family plan is for one family living at the same address.',
  'It covers 2 adults and up to 4 kids under 18.',
  'A single parent’s 18 year old can be the second adult.',
  'Each extra adult in the household is $10 a month more. Add them at the front desk.',
]);
export const HOUSEHOLD_LINE = 'Everyone on this membership is family and lives at the same address.';   // legal PASS, 2026-12-27
// On every pass and its email. A limited offer can have its own (server/abc.js offerWords().pay).
export const PAY_LINE = 'Your membership starts when you pay at the front desk.';
// WHAT TO BRING, the one place (the form, the pass and the customer email all read it). DRAFT, pending HYPE and legal.
export const FAMILY_BRING_LINE = 'Bring a photo ID for each adult showing the same address, and proof of age for each child.';
// The staff email, beside each person on a Family pass.
export const FAMILY_CHECK_LINE = 'Check ID and address before activating';
// The staff email's slot for HYPE's answer on people who aren't there when the first person pays. Empty: no line.
export const ABSENT_PEOPLE_LINE = '';
export const PEOPLE_LINES = Object.freeze({
  none: 'This plan is for more than one person. Add at least one more person.',
  names: 'Enter a first and last name for each extra person, or leave the whole row blank.',
  format: 'Please check each person’s name. Enter it as it appears on their ID.',
  long_name: 'That name is too long for our online form. Please call or visit the front desk and we’ll sign you up.',
  age: 'Enter a date of birth for each person on the membership.',
  extra_adult: FAMILY_ADULT_STOP_LINE,
  kids: 'Online, this plan covers up to 4 kids under 18. Please call or visit the front desk to add more.',
  too_many: 'That is more people than this plan covers online. Please call or visit the front desk.',
  household: 'Please tick the box that everyone is family and lives at the same address.',
});
export const isFamilyPlan = (p) => whoOf(p) === 'family';
// Couple, Senior Couple and Family plans, by the server's tab, ABC's names or the offer card.
export const needsPeople = (p) => Boolean(p) && (p.additionalMembers || 0) > 0 && (['couple', 'family'].includes(p.tab)
  || /couple|family|\+\s*1/i.test(`${p.membershipType || ''} ${p.name || ''}`) || ['couple', 'family'].includes(p.offerKey));
export const NAME_MAX = Object.freeze({ firstName: 15, lastName: 19 });   // ABC's lengths (server/abc.js LIMITS)

// REAL NAMES ON A PASS (Chief of Staff, 2026-12-27: "Nobody should be refused for a real name"). A name is kept as the
// person typed it (José, O’Neil, Al-Hassan, Søren, محمد) on the row, the pass and the emails; only what goes to ABC is
// turned into ABC's plain letters (nameForAbc). Any alphabet's letters, spaces, hyphens, apostrophes and periods pass;
// digits, symbols and markup don't. The card checkout keeps ABC's own format (abcField).
const PLAIN = { ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'Th', ß: 'ss', æ: 'ae', Æ: 'Ae', œ: 'oe', Œ: 'Oe', ı: 'i', ħ: 'h', Ħ: 'H' };
// '' when it can't be written in ABC's letters (another alphabet): the caller doesn't send it, never a guess.
export function nameForAbc(name) {
  const s = String(name ?? '').replace(/[øØłŁđĐðÐþÞßæÆœŒıħĦ]/g, (c) => PLAIN[c]).replace(/[‐‑‒–—]/g, '-').replace(/[ʻ`´′]/g, "'").replace(/^[\s'’‘ʼ-]+/, '');
  const f = abcField('lastName', s);   // accents dropped, curly apostrophes straightened, periods and commas out
  return f.ok ? f.value : '';
}
// -> { value: the real spelling, problem: '' | 'format' | 'long' }.
// Two rules from the CTO (2026-12-27): more than NAME_TYPED_MAX characters typed is 'long' before anything else (the
// length below counts ABC's version, which drops periods and accents); and a period followed directly by two or more
// letters gets a space after it, so no name is a web address a mail app would link ("St.John" -> "St. John").
export const NAME_TYPED_MAX = 60;
export function passName(field, raw) {
  const typed = String(raw ?? '').trim();
  if (typed.length > NAME_TYPED_MAX) return { value: typed.slice(0, NAME_TYPED_MAX), problem: 'long' };
  const value = typed.normalize('NFC').replace(/\s+/g, ' ').replace(/\.(?=\p{L}{2})/gu, '. ');
  if (!/\p{L}/u.test(value) || !/^[\p{L}\p{M} .,'’‘ʼʻ`´′‐‑‒–—-]+$/u.test(value)) return { value, problem: 'format' };
  return { value, problem: (nameForAbc(value) || value).length > NAME_MAX[field] ? 'long' : '' };
}
export const nameLine = (problem) => PEOPLE_LINES[problem === 'long' ? 'long_name' : 'format'];

// list: [{ firstName, lastName, age }], age a whole number of years on the sign-up day (null: not given).
// -> { ok: true, people: the same, names as typed } or { ok: false, code, message }.
export function peopleCheck(plan, list, { household = false } = {}) {
  const no = (code) => ({ ok: false, code, message: PEOPLE_LINES[code] });
  const given = (r, k) => String(r[k] ?? '').trim();
  const rows = (Array.isArray(list) ? list : []).filter((r) => r && typeof r === 'object' && ['firstName', 'lastName', 'age'].some((k) => given(r, k) !== ''));
  const family = isFamilyPlan(plan);
  const more = (plan && plan.additionalMembers) || 0;
  const max = family ? Math.min(more, FAMILY_MORE_MAX) : more;
  if (!max) return { ok: true, people: [] };   // a plan for one person
  if (!rows.length) return needsPeople(plan) ? no('none') : { ok: true, people: [] };
  if (rows.some((r) => !given(r, 'firstName') || !given(r, 'lastName'))) return no('names');
  const people = [];
  for (const r of rows) {
    const f = passName('firstName', r.firstName); const l = passName('lastName', r.lastName);
    if (f.problem === 'format' || l.problem === 'format') return no('format');
    if (f.problem || l.problem) return no('long_name');
    if (!Number.isInteger(r.age) || r.age < 0 || r.age > 120) return no('age');
    people.push({ firstName: f.value, lastName: l.value, age: r.age });
  }
  if (family && people.filter((p) => p.age >= 18).length > 1) return no('extra_adult');
  if (family && people.filter((p) => p.age < 18).length > FAMILY_KIDS_MAX) return no('kids');
  if (people.length > max) return no('too_many');
  if (family && household !== true) return no('household');
  return { ok: true, people };
}
// For the staff email: "adult" or "child, age 9".
export const personWord = (p) => (p.age >= 18 ? 'adult' : `child, ${p.age < 1 ? 'under 1' : `age ${p.age}`}`);
export const fullName = (p) => `${p.firstName} ${p.lastName}`.trim();

// (The online agreement read, its lock and its lines were removed 2026-12-19: General Counsel's sign-in-store ruling
// and the technical reviewer's ruling A. GET /api/join/terms is gone too.)

// SIGN THE AGREEMENT IN STORE (General Counsel, first written 2026-12-18, corrected 2026-12-19; Jamal, 2026-12-19: the
// member's email comes from the site, ABC's own agreement email is off, HYPE's other fees are listed). Word for word
// from prep/checkout-sign-in-store-wording-2026-12-19-from-the-legal-reviewer.txt, straight apostrophes as written
// there; tests/sign-in-store.test.mjs pins every string to that file. Change no word without a new text from counsel.
// 1. The box the person ticks before paying.
export const AGREE_LINE = 'I am 18 or older and agree to the key terms above, including that HYPE will charge my payment method as shown until I cancel.';
// 7. The error when Continue is pressed with the box unticked (General Counsel, 2026-12-19; replaces "Please read and
// agree to the membership agreement.").
export const AGREE_MISSING_LINE = 'Please tick the box to confirm you are 18 or older and agree to the key terms above.';
// 2. The line under the box.
export const SIGN_IN_STORE_LINE = "You'll sign HYPE's membership agreement at the front desk when you pick up your membership card. It has no charges beyond those shown above. It also includes HYPE's club rules, an injury waiver, and an agreement to settle disputes by arbitration instead of in court. If you choose not to sign it, we'll cancel your membership and refund what you paid.";
// 3. The confirmation screen after paying. where: counsel's "[gym, address]", e.g. "HYPE Wayne, 4635 Howe Rd, Wayne".
// The legal reviewer's ruling of 2026-12-19 (launch without the email sending domain): the email sentence is gone and
// the terms are shown on the screen below this line (join.astro result()).
export const CONFIRM_SCREEN_LINE = (where) => `You're in. Bring a photo ID to the front desk at ${where} to pick up your membership card and sign your membership agreement. Below are the terms you agreed to. Please save or print them for your records.`;
// 4. The member's confirmation email, from the site: the subject, then the key terms box exactly as shown at checkout
// (its last item is the other-fees line, 6), then the next-step paragraph. No standalone cancel paragraph (counsel,
// 2026-12-19: the cancel line is already in the key terms box, so the email says it once).
export const MEMBER_EMAIL_SUBJECT = 'Your HYPE membership: your terms and next step';
export const MEMBER_EMAIL_NEXT_STEP = "Next step: bring a photo ID to the front desk to pick up your membership card and sign your membership agreement. These are the terms you agreed to online. The agreement you sign has no charges beyond those listed here. It also includes HYPE's club rules, an injury waiver, and an agreement to settle disputes by arbitration instead of in court. If you choose not to sign it, we'll cancel your membership and refund what you paid.";
// 5. Added to the staff email when someone joins online (server/joinstore.js alertStaff, state 'created').
export const STAFF_SIGN_LINE = 'This member joined online and still needs to sign the membership agreement when they pick up their card. Print the agreement for their plan. Give the member a copy of the signed agreement. If the member does not want to sign it, cancel the membership and refund in full, and tell the manager.';
// 6. The other-fees line: the last item in the key terms box (directly above the box to tick) and in the member email.
// The late-payment and returned-payment amounts are not in ABC or HYPE's 2023 form: placeholders on the test site; on
// the real site those two items are left out (HYPE does not charge them to online members) until HYPE gives the amounts.
const OTHER_FEES_HEAD = 'Other fees, only if they apply: ';
const OTHER_FEES_TAIL = ' Your dues can also go up at renewal or if sales tax rises.';
const OTHER_FEES_ITEMS = [
  '$49 to switch to a lower-priced plan',
  '$5 for each month you freeze (up to 3 months a year)',
  '$25 to reactivate after 30 days unpaid',
  '$10 a month more if you stop or change your automatic payments',
  { held: '$[late] if a payment is more than 10 days late' },
  { held: '$[returned] for a returned payment' },
  '$20 for each guest you let in without a pass',
];
export const otherFeesLine = (testSite) => `${OTHER_FEES_HEAD}${OTHER_FEES_ITEMS
  .filter((x) => typeof x === 'string' || testSite === true).map((x) => (typeof x === 'string' ? x : x.held)).join('; ')}.${OTHER_FEES_TAIL}`;
// The same words as the box's last two items (Jamal approved the break, 2026-12-19; counsel passed the wording; the
// technical reviewer: the break is made here, in keyTerms, so the page box and the email match item for item):
// the fees ("Other fees, only if they apply: a; b; c.", each fee shown on its own line by the page and the email), then
// "Your dues can also go up at renewal or if sales tax rises." as its own item right after. Joined with one space they
// are otherFeesLine, counsel's line, exactly.
export const DUES_RISE_LINE = OTHER_FEES_TAIL.trim();
export const otherFeesItems = (testSite) => {
  const line = otherFeesLine(testSite);
  return [line.slice(0, line.length - OTHER_FEES_TAIL.length), DUES_RISE_LINE];
};

// THE KEY TERMS BOX (moved here from join.astro so the member email shows exactly what the checkout showed).
// rows: [when, amount, what]; items: the bullet lines, the other-fees line last. ABC's numbers only.
// opts: groupPlans (the plan's group, for pay in full's renewal), chosen (the add-ons picked, ABC's objects),
// testSite (true on a test-site build or Worker), now (the clock).
const monthsWord = (n) => `${n} ${n === 1 ? 'month' : 'months'}`;
export const feeIncludedLine = (p) => (feeInToday(p) ? `Includes your ${money(todayFeeLine(p).total)} yearly fee.` : '');
// ABC's down-payment line names in plain words (no "PIF"): "enrollment fee", "first month", "for 12 months", "yearly fee".
export function plainLine(name, p) {
  const n = String(name || '').trim();
  // ABC's length only (termKnown); without it, ABC's own line name below, never a guessed "12 months".
  if (/paid\s*in\s*full\s*dues|\bpif\b.*dues/i.test(n) && termKnown(p)) return `for ${monthsWord(p.termMonths)}`;
  if (/first\s*month/i.test(n)) return 'first month';
  if (YEARLY_FEE_LINE.test(n)) return 'yearly fee';
  return n.toLowerCase();
}
// Every add-on says how often, from ABC's schedule: monthly when ABC marks it recurring or gives more than one payment.
export const addonWhen = (a) => (a.recurring || Number(a.payments) > 1 ? 'a month' : 'one time');
// deskPass: front desk pass mode, where a plan with no yearly fee in ABC gets DESK_NO_FEE_LINE in the fee's place. Off
// by default, so the member email and termsVersion (termsCanonical) are unchanged.
export function keyTerms(p, { groupPlans = [], chosen = [], testSite = false, now = new Date(), deskPass = false } = {}) {
  if (!p) return null;
  const om = oneMonthTerms(p, now);
  if (om) return { rows: om.rows, items: [...om.bullets, ...otherFeesItems(testSite)] };
  const d = firstDues(p); const key = payOf(p);
  const fee = feeShort(p);
  const r = p.renewal && Number(p.renewal.amount) > 0 ? p.renewal.amount : 0;
  // Today's amount with ABC's own lines (counsel R3), then the next payments in date order (counsel R4, C1).
  const parts = ((p.dueToday && p.dueToday.lines) || []).filter((l) => (l.total || 0) > 0).map((l) => `${money(l.total)} ${plainLine(l.name, p)}`);
  const n = nextPayments(p, now);
  const rows = [['Today', money(p.dueToday.total), parts.join(', ')]];
  if (n && n.fee) rows.push([n.fee.on, money(n.fee.amount), n.fee.when ? `yearly fee, ${n.fee.when}` : `yearly fee each ${n.fee.day}, while you’re a member`]);
  if (n) rows.push([n.firstDue, money(n.monthly), 'then every month']);
  const items = [
    feeIncludedLine(p),
    [key === 'term' && d && p.termMonths ? `${monthsWord(Number(p.termMonths))} at ${money(d.amount)} a month.` : '',
      key === 'term' && r ? `Month to month after that, at ${money(r)} a month, until you cancel.` : ''].filter(Boolean).join(' '),
    key === 'mtm' && d ? `Month to month at ${money(d.amount)} a month until you cancel.` : '',
    !d && Number(p.termMonths) > 1 ? `Covers ${monthsWord(Number(p.termMonths))}.` : '',
    fee && !(n && n.fee) ? `${fee.replace(/^./, (x) => x.toUpperCase())}.` : '',   // the dated row above already says it
    deskPass ? deskFeeLine(p) : '',   // '' whenever ABC has a fee (it is shown above)
    key === 'pif' ? pifEndLine(groupPlans, p) : '',
    ...(chosen || []).map((a) => `${a.description || a.name}: ${money(a.amount)} ${addonWhen(a)}${addonWhen(a) === 'a month' ? ' until you cancel' : ''}, billed separately.`),
    earlyEndLine(p),   // counsel round 3, 12-month plans
    THREE_DAY_LINE,    // counsel round 3, every plan
    CANCEL_LINE,       // every plan, always
    ...otherFeesItems(testSite),   // counsel 2026-12-19: last in the box, directly above the box to tick (two items)
  ].filter(Boolean);
  return { rows, items };
}
// The same box as plain text, for the member email: "Key terms", one line per row, then one "- " line per item.
export function keyTermsText(kt) {
  if (!kt) return '';
  return ['Key terms', ...kt.rows.map(([a, b, c]) => `${a}: ${b}${c ? ` (${c})` : ''}`), ...kt.items.map((t) => `- ${t}`)].join('\n');
}
// The member's confirmation email as plain text: the key terms box (the cancel line inside it), then counsel's
// next-step paragraph.
export const memberEmailText = (kt) => [keyTermsText(kt), MEMBER_EMAIL_NEXT_STEP].join('\n\n');

// TERMS VERSION (technical reviewer, 2026-12-19, ruling A): which wording the person agreed to. sha256 (hex) of one
// canonical render through the SAME functions the page and the member email use: the box line, the line under it,
// then the key terms box (keyTermsText of keyTerms) for fixed reference plans, on the real site and on the test site,
// then the email's next-step paragraph. Any change to that wording changes the version. The page carries the version
// it was built with (join.astro, at build time) and sends it with the tick; the server refuses the sale (409
// terms_changed, before any ABC call) unless the tick is true and the version equals its own. The build stamp records
// it (termsVersion); deploy-live.py --joining-on checks the stamp against the code and the live Worker
// (/api/join/version). TERMS_LABEL is the readable name stored beside it on our record.
export const TERMS_LABEL = 'sign-in-store v1';
export const REF_NOW = new Date('2027-01-05T17:00:00Z');
export const REF_PLANS = Object.freeze([
  { name: 'Reference Individual MTM', planId: 'ref-mtm', termMonths: 0, addons: [],
    dueToday: { total: 13900, lines: [{ name: 'Enrollment Fee', total: 7000 }, { name: 'First Month Dues', total: 6900 }] },
    dues: [{ amount: 6900, payments: '0', firstDue: '02/05/2027' }], firstDueDate: '02/05/2027', fees: [] },
  { name: 'Reference Individual - 12 Month Term', planId: 'ref-term', termMonths: 12, addons: [],
    renewal: { amount: 6900, frequency: 'Monthly' },
    dueToday: { total: 10900, lines: [{ name: 'Enrollment Fee', total: 6000 }, { name: 'First Month Dues', total: 4900 }] },
    dues: [{ amount: 4900, payments: '11', firstDue: '02/05/2027' }], firstDueDate: '02/05/2027', fees: [] },
]);
export function termsCanonical() {
  const boxes = [false, true].flatMap((testSite) => REF_PLANS.map((p) => keyTermsText(keyTerms(p, { testSite, now: REF_NOW }))));
  return [AGREE_LINE, SIGN_IN_STORE_LINE, ...boxes, MEMBER_EMAIL_NEXT_STEP].join('\n\n');
}
let termsVersionMemo = null;
export function termsVersion() {
  if (!termsVersionMemo) {
    termsVersionMemo = crypto.subtle.digest('SHA-256', new TextEncoder().encode(termsCanonical()))
      .then((b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''));
  }
  return termsVersionMemo;
}
export const TERMS_VERSION_RE = /^[0-9a-f]{64}$/;

// Who a plan covers, as the checkout's summary says it (join.astro): Family "You and up to N more (N+1 people)".
export const familyCovers = (extra) => (Number.isInteger(extra) && extra > 0 ? `You and up to ${extra} more (${extra + 1} people)` : '');

// What the in-page join tools quote (GET /api/join/prices): for each "who" group, the card the checkout would open
// with (offerFor, 12 months first) among the plans it can sell (offerable). Nothing else: the checkout shows the rest.
export const PRICE_KEYS = ['me', 'couple', 'family', 'senior', 'senior2'];
export function priceRows(plans, opts = {}) {
  const ok = offerable(plans, opts);
  const rows = [];
  for (const key of PRICE_KEYS) {
    const main = offerFor(ok, key, 'term').main;
    if (!main) continue;
    const cp = cardPrice(main);
    if (!Number.isInteger(cp.cents) || cp.cents <= 0) continue;   // no usable price: the row is left out
    const fp = feeParts(main);
    const extra = Number.isInteger(main.additionalMembers) && main.additionalMembers >= 0 ? main.additionalMembers : null;
    rows.push({ key, cents: cp.cents, price: cp.text, per: cp.per, term: termText(main), enroll: fp.enroll, yearly: fp.yearly, extra });
  }
  return rows;
}

// Checks a /api/join/prices reply before a page shows any of it (CTO): known keys only, whole cents in a sane range,
// text that is exactly what money() writes. Anything off means no price at all for that gym (null).
export function checkPrices(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d) || !Array.isArray(d.prices) || d.prices.length > PRICE_KEYS.length) return null;
  if (Object.keys(d).some((k) => !['club', 'prices'].includes(k))) return null;
  const cents = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
  const out = {};
  for (const r of d.prices) {
    if (!r || typeof r !== 'object' || !PRICE_KEYS.includes(r.key) || out[r.key]) return null;
    if (Object.keys(r).some((k) => !['key', 'cents', 'price', 'per', 'term', 'enroll', 'yearly', 'extra'].includes(k))) return null;
    if (!cents(r.cents, 100, 100000) || r.price !== money(r.cents)) return null;
    if (!['/month', 'for one month', 'once'].includes(r.per)) return null;
    if (!(r.term === '' || /^\d{1,2} months?$/.test(r.term))) return null;
    // Fees and people: a value that isn't clean is dropped (the no-amount sentence, the plain "Family"), not trusted.
    const enroll = r.enroll === 0 || cents(r.enroll, 100, 100000) ? r.enroll : null;
    const yearly = r.yearly === 0 || cents(r.yearly, 100, 100000) ? r.yearly : null;
    const extra = Number.isInteger(r.extra) && r.extra >= 0 && r.extra <= 20 ? r.extra : null;
    out[r.key] = { price: r.price, per: r.per, term: r.term, fees: feeSentence(enroll, yearly), covers: r.key === 'family' ? (extra === 5 ? FAMILY_PICKER_LINE : familyCovers(extra)) : '' };
  }
  return out;
}
