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

// A plan the online form can complete (no required ABC field it can't collect). Others are not offered.
export const joinable = (p) => Boolean(p && p.fields && Array.isArray(p.fields.unknownRequired) && p.fields.unknownRequired.length === 0);

// The plan group shown: Senior plus "With partner" means the Senior Couple plans.
export const groupKey = (who, partner) => (who === 'senior' && partner ? 'senior2' : who);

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
  if (byPay.pif && tv(t) != null && tv(byPay.pif) != null && tv(t) > tv(byPay.pif)) out.pif = tv(t) - tv(byPay.pif);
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
