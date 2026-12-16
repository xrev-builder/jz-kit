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
  if (/veteran/i.test(n)) return 'veteran';
  return 'me';
}

// How a plan is paid, from ABC's plan name (the names HYPE uses in ABC).
export function payOf(p) {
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
    || (k === 'me' && have.has('veteran'))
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

// Pay in full renews into month to month on the same card (HYPE's agreement; General Counsel, 2026-12-16), at ABC's
// month-to-month price for the same group (e.g. DH Just me MTM). No matching MTM plan: pay in full isn't offered.
export function pifRenewalMonthly(plans, p) {
  if (!p || payOf(p) !== 'pif') return null;
  const key = whoOf(p);
  const mtm = (plans || []).find((x) => whoOf(x) === key && payOf(x) === 'mtm' && monthlyOf(x) > 0);
  return mtm ? monthlyOf(mtm) : null;
}
// Which plans may be shown: joinable, and pay in full only with its month-to-month price known.
export const offerable = (plans) => (plans || []).filter((p) => joinable(p) && (payOf(p) !== 'pif' || pifRenewalMonthly(plans, p) != null));

// The yearly fee date by join month, from HYPE's agreement (research/hype-abc-agreement-2023-12-26/KEY-CLAUSES.md,
// 2026-12-16): joins December through April pay each June 1; joins May through November pay each January 1.
// The month is the join day in Detroit.
export function detroitMonth(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', month: 'numeric' }).format(now));
}
export const yearlyFeeDay = (now = new Date()) => { const m = detroitMonth(now); return m >= 5 && m <= 11 ? 'January 1' : 'June 1'; };

// The fees the page shows. Pay in full with a yearly-fee line already in today's payment: none (the page says only
// "Includes your $40 yearly fee." until HYPE confirms what ABC charges; counsel, 2026-12-16). Otherwise ABC's fees,
// with the yearly fee (server/abc.js FEE_FLYER, marked by abcName) dated by join month.
export const YEARLY_FEE_LINE = /annual fee|maintenance|enhancement/i;
export const todayFeeLine = (p) => ((p && p.dueToday && p.dueToday.lines) || []).find((l) => (l.total || 0) > 0 && YEARLY_FEE_LINE.test(String(l.name || '')));
export const feeInToday = (p) => Boolean(todayFeeLine(p));
export const shownFees = (p, now = new Date()) => (feeInToday(p) ? []
  : ((p && p.fees) || []).map((f) => (f.abcName ? { ...f, due: `Due ${yearlyFeeDay(now)}` } : f)));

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

// The one card (the 12-month membership unless another way to pay was chosen) and the other ways to pay.
export function offerFor(plans, key, pay = 'term') {
  const byPay = {};
  for (const p of plans || []) if (whoOf(p) === key) { const k = payOf(p); if (!byPay[k]) byPay[k] = p; }
  const main = byPay[pay] || byPay.term || byPay.mtm || byPay.pif || byPay.onemonth || null;
  return { main, others: PAY_ORDER.filter((k) => byPay[k] && byPay[k] !== main).map((k) => ({ pay: k, plan: byPay[k] })) };
}
