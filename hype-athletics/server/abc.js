// ABC Fitness (ABC Ignite) API: client and pure helpers for the online sign-up at /join/.
// Used by server/join.js (Pages Function and preview Worker). No card or bank number ever passes through here:
// payment is collected on ABC's Pay Page and only its transaction id reaches us.
//
// Sources: hype-athletics/prep/54 (how to use the API), prep/56 (the 3 plans open online), ABC's spec in
// research/abc-api-spec-2026-12-15/. "INFERRED" marks a reading ABC has not confirmed.

import { usPhone, emailOk } from './contact-rules.mjs';
import { PAY_LINE, abcField, payOf, ageOn, familyAdultsOff, termKnown, CHANNELS, sourceChannel, HEARD_OPTIONS } from './join-flow.mjs';   // ABC's text formats and the plan kind, shared with the page
import { MEMBERSHIP_TIERS } from './membership-tiers.mjs';   // the site's typed prices, for the price guard

export const BASE = 'https://api.abcfinancial.com/rest';
export const PAYPAGE_ORIGIN = 'https://apipayservice.abcfinancial.net';
// HYPE's Pay Page settings id from ABC (2026-12-16, one for both clubs, prep/56). Not a secret: it sits in the
// iframe address every visitor loads. The Pay Page only turns card or bank details into a transaction id; nothing
// is charged until POST /members/agreements, which stays off without Jamal's go. Override with env ABC_PPS_ID.
export const HYPE_PPS_ID = '62C24601C51F4F8AE0633EE114AC9C95';
export const payPageUrl = (ppsId, accountTypes) =>
  safePayPageUrl(`${PAYPAGE_ORIGIN}/ABC-API-CollectBillingPayPage.jsp?ppsId=${encodeURIComponent(ppsId || HYPE_PPS_ID)}`, accountTypes);

// Clubs offered on /join/. `online: false` shows the club but routes people to the front desk.
// Wayne: open. Jamal, 2026-12-16: ABC's Wayne prices are right (the site's old $25 was wrong).
export const CLUBS = {
  '9554': { id: 'dearborn-heights', name: 'Dearborn Heights', online: true },
  '9553': { id: 'wayne', name: 'Wayne', online: true },
  // ABC's sandbox club (Jamal, 2026-12-16: "There should be a test sandbox location in the api that we can test").
  // Reachable ONLY when sandboxOn(env, request): the test site's host with JOIN_SANDBOX="true" and JOIN_PREVIEW="true";
  // sales only with JOIN_SANDBOX_WRITES="true". The live Pages function refuses it outright. Never listed on
  // the page, reached by the unlinked address /join/?club=9003. ABC's FAQ: the sandbox is a production location with a
  // real merchant account, so only $0 plans are listed (ALLOWED_PLANS['9003']).
  '9003': { id: 'abc-sandbox', name: 'ABC sandbox 9003', online: true, sandbox: true },
};
export const clubByNumber = (n) => CLUBS[String(n)] || null;

// Add-ons (ABC "schedules" with addon=true) held back until Jamal confirms them. Lowercase profit center names.
// "Cc fee" $3/mo: what it is and when it applies is not confirmed (prep/56, ABC Financial session).
// "Locker" ($10 or $12/mo): held 2026-12-17 on Jamal's word, "Get rid of the locker add on for now. No lockers
// available. Might add later". It comes back only on his word: delete the 'locker' entry below.
export const HELD_ADDONS = ['cc fee', 'locker'];

// Offer labels. Off by default. A label can only attach to a plan ABC returns (by planId), and only after HYPE's CEO
// decides the offer in writing, Jamal confirms it, and HYPE turns the matching ABC plan on for online sale (prep/57).
export const OFFER_LABELS = {
  // 'planId-from-ABC': 'Label text Jamal approved',
};

// ---------------------------------------------------------------- HTTP

const READ_TIMEOUT_MS = 20000;
const WRITE_TIMEOUT_MS = 60000;   // ABC create-agreement calls have taken 45 s (prep/54 section 1)

// The daily ABC cap was reached (or a read could not be counted): no fetch. server/join.js turns it into a stale copy
// or "busy".
export class CapReached extends Error {}

// THE ONE PLACE an ABC request is counted (CTO, 2026-12-18): charge() runs right before every real fetch in call(),
// reads, abcGet's retry and writes alike, so the daily cap counts every billed hit. The meter (server/join.js
// meterAbc, registered once with setAbcMeter) only does the D1 increment:
//   read  -> a conditional +1 that stops at the full cap; at the cap it counts nothing and the read never fetches.
//   write -> an unconditional +1; a write is never refused here (the sale's gate ran before its lock).
// Failure modes (CTO): no meter, or the increment fails -> a READ fails closed (CapReached, the same as a cap stop); a
// WRITE goes ahead and logs "uncounted ABC write", because cutting a sale after its lock is worse than one uncounted hit.
let meter = null;
export function setAbcMeter(fn) { meter = typeof fn === 'function' ? fn : null; }

async function charge(env, write) {
  let counted = false;
  try { counted = Boolean(meter) && (await meter(env, { write })) === true; } catch { counted = false; }
  if (!counted) {
    if (!write) throw new CapReached();
    try { console.log('uncounted ABC write'); } catch { /* logging only */ }
  }
  // This request's own count (the x-abc-calls header, CTO 2026-12-18): raised for every fetch about to happen, on the
  // env object passed in (server/join.js gives each request its own), never in module state, so requests running at
  // once never see each other's fetches. A refused read threw above and is not counted here either.
  if (env && env.abcTally && typeof env.abcTally.n === 'number') env.abcTally.n += 1;
}

async function call(env, club, path, init, timeoutMs) {
  // Counted before the fetch and outside the try below, so a refused read reaches the caller as CapReached.
  await charge(env, String(init.method || 'GET').toUpperCase() !== 'GET');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}/${club}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { app_id: env.ABC_APP_ID, app_key: env.ABC_APP_KEY, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
    });
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    return { ok: res.ok, http: res.status, body, timedOut: false };
  } catch (err) {
    return { ok: false, http: 0, body: null, timedOut: err && err.name === 'AbortError' };
  } finally {
    clearTimeout(timer);
  }
}

// Reads may be retried once (network error or 5xx); the retry is counted and held to the cap like any read (charge).
// A 200 can still carry an error, so check status.message too. Only reads retry: no POST is ever retried, anywhere.
export async function abcGet(env, club, path) {
  let r = await call(env, club, path, { method: 'GET' }, READ_TIMEOUT_MS);
  if (!r.ok && (r.http === 0 || r.http >= 500)) r = await call(env, club, path, { method: 'GET' }, READ_TIMEOUT_MS);
  const msg = r.body && r.body.status && String(r.body.status.message || '').toLowerCase();
  if (r.ok && msg && msg !== 'success') r.ok = false;
  return r;
}

// One read, no retry: for the follow-up check, where the CTO allows exactly one ABC read per sign-up.
export async function abcGetOnce(env, club, path) {
  const r = await call(env, club, path, { method: 'GET' }, READ_TIMEOUT_MS);
  const msg = r.body && r.body.status && String(r.body.status.message || '').toLowerCase();
  if (r.ok && msg && msg !== 'success') r.ok = false;
  return r;
}

// Writes are never retried: a time-out does not prove nothing was created (prep/54 section 4, item 3).
export function abcPost(env, club, path, body, timeoutMs = WRITE_TIMEOUT_MS) {
  return call(env, club, path, { method: 'POST', body: JSON.stringify(body) }, timeoutMs);
}

// ---------------------------------------------------------------- Plans

// "$1,234.50", "40.00", "40" -> cents. Empty or unreadable -> null (never guess a price).
export function cents(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

const truthy = (v) => v === true || String(v).toLowerCase() === 'true';

// The yearly $40 fee: ABC calls it "Enhancement fee", due January 1. ABC is the source of truth for fees and dates
// (Jamal, 2026-12-16, replacing the earlier "flyer wins" rule and its June 1), so the date stays January 1; only the
// name shown is plainer. The amount stays ABC's. Pay in full is NOT renamed: its "PIF ANNUAL FEE" stays as ABC sends
// it and the page says only "Includes your $40 yearly fee." (counsel, 2026-12-16).
//
// The fee's date (General Counsel, 2026-12-16): an EXACT-MATCH list of ABC fee names, nothing else. No pattern match,
// no dates read out of free text. ABC's plan detail also gives feeDueDate (MM/DD/YYYY; ABC returns only feeName,
// feeAmount, feeDueDate, feeApply, feeRecurring, research/abc-inclub-plans-2026-12-16.json), and it is checked against
// the list. Any other name (even a spacing or case change) or a date that doesn't match takes the plan OFF online
// (hidden on the page, refused on the sale, reported in the plans reply as feeOff) until it is reviewed.
//
// June 1 (HYPE, 2026-12-17 meeting; CTO and General Counsel the same day): the $40 is charged to everybody, normally
// January 1; anyone who joins on or after December 1 is charged June 1 instead, and HYPE switched on "Annual Fee -
// June 1st" in ABC for that. Both names stay; each plan's own ABC fee says which applies. Same shown name (counsel:
// same fee, different date). Rule 'first': the page names the FIRST charge with ABC's own year ("first charged June 1,
// 2027, then once a year"), never "each June 1" (ABC's recurring flag doesn't promise the date in later years).
export const FEE_RULES = Object.freeze({
  'Enhancement Fee - January 1': Object.freeze({ rule: 'jan1', shownName: 'Annual maintenance fee', month: 1, day: 1, dayLabel: 'January 1' }),
  'Annual Fee - June 1st': Object.freeze({ rule: 'first', shownName: 'Annual maintenance fee', month: 6, day: 1, dayLabel: 'June 1' }),
  'PIF ANNUAL FEE': Object.freeze({ rule: 'anniversary' }),   // the join date each year; pay in full stays off online
});
// The yearly fees a monthly or 12-month plan is expected to carry (EXPECTED yearly: true): either dated rule.
export const YEARLY_FEE_RULES = Object.freeze(['jan1', 'first']);
const ABC_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
export function feeShown(f) {
  const r = Object.prototype.hasOwnProperty.call(FEE_RULES, f.name) ? FEE_RULES[f.name] : null;
  if (!r) return { ...f, off: 'fee_name' };
  // ABC's own date field is required (counsel): missing or unreadable takes the plan off, so the date shown always
  // rests on it.
  const m = ABC_DATE.exec(String(f.due || ''));
  if (!m) return { ...f, off: 'fee_date' };
  if (r.rule === 'jan1' || r.rule === 'first') {
    if (Number(m[1]) !== r.month || Number(m[2]) !== r.day) return { ...f, off: 'fee_date' };   // ABC's date must agree
    if (r.rule === 'jan1') return { ...f, name: r.shownName, abcName: f.name, rule: 'jan1', month: r.month, day: r.day, dayLabel: r.dayLabel, due: `Due ${r.dayLabel}` };
    // The year is ABC's own (feeDueDate), never a fixed one.
    const year = Number(m[3]); const dateLabel = `${r.dayLabel}, ${year}`;
    return { ...f, name: r.shownName, abcName: f.name, rule: 'first', month: r.month, day: r.day, year, dayLabel: r.dayLabel, dateLabel, due: `Due ${dateLabel}` };
  }
  return { ...f, rule: 'anniversary' };   // kept as ABC sends it; the page names no date for it
}
// Billing frequency (CTO and General Counsel, 2026-12-17): MONTHLY ONLY, at every club, an exact match like the fee
// names ("monthly", "Bi-Weekly", '' or missing are all off). ABC gives one frequency for all of a plan's dues and add-on
// schedules (scheduleFrequency; the schedules carry no frequency of their own), and renewalFrequency for the renewal.
// Checked: scheduleFrequency whenever the plan has any dues or add-on schedule; renewalFrequency whenever ABC sends
// renewal information, except a renewal whose term is exactly "None" (nothing renews, so nothing is billed at that
// frequency; HYPE's pay-in-full plans read "None" + "Monthly", ABC's sandbox Cash plan "None" + "Bi-Weekly").
// A plan with no schedules and no renewal (pay in full, the sandbox $0 plan) bills nothing repeatedly: no check.
// Reads the parsed fields only, so the saved plan cache needs no new version.
export const MONTHLY = 'Monthly';
export function freqOff(p) {
  if (!p) return [];
  const out = [];
  const billed = ((p.dues || []).length + (p.addons || []).length) > 0;
  if (billed && p.frequency !== MONTHLY) out.push({ field: 'scheduleFrequency', value: String(p.frequency || '') });
  if (p.renewal && p.renewal.term !== 'None' && p.renewal.frequency !== MONTHLY) out.push({ field: 'renewalFrequency', value: String(p.renewal.frequency || '') });
  return out;
}

// Plan kind (General Counsel, 2026-12-16 23:17): the page reads the kind from the plan's NAME (payOf), so the name
// must agree with ABC's own open-or-fixed field, agreementTerm (parsed as `term`). Month to month must be "Open";
// every other kind (12-month term, pay in full, one month) must be a fixed term, "Installment" or "Cash" ("Paid in
// full" is the built-in sample's wording). Anything else, or a missing term, takes the plan off. termInMonths is not
// used: ABC sends 12 on HYPE's open month-to-month plans and 5 on the sandbox's open plan, so it can't tell open from
// fixed. The sandbox override (pay, server/abc.js withServerFields) goes through payOf too, so it must agree as well.
const KIND_TERMS = Object.freeze({ mtm: ['Open'], term: ['Installment', 'Cash', 'Paid in full'], pif: ['Installment', 'Cash', 'Paid in full'], onemonth: ['Installment', 'Cash', 'Paid in full'] });
// Length (technical reviewer, 2026-12-19): a 12-month term or pay-in-full plan is named by ABC's own length
// (termInMonths, join-flow.mjs termText). One whose length is not a whole number above 0 is taken off too: the site
// never guesses a length (the old "|| 12" is gone).
const NEEDS_LENGTH = new Set(['term', 'pif']);
export function kindOff(p) {
  if (!p) return [];
  const kind = payOf(p);
  const ok = KIND_TERMS[kind] || [];
  if (!ok.includes(p.term)) return [{ kind, abcTerm: String(p.term || '') }];
  if (NEEDS_LENGTH.has(kind) && !termKnown(p)) return [{ kind, abcTerm: String(p.term || ''), termMonths: p.termMonths ?? null }];
  return [];
}

// A due-today locker line (ABC names it "Lockers Paid In Full" on pay-in-full plans) that is above $0 or has no readable
// amount takes the plan off online (CTO, 2026-12-17; Jamal, the same day: "No lockers available"). A line that reads
// exactly $0.00 charges nothing and is left alone. Applied wherever feeOff is: /plans, /prices and the sale check.
export const lockerOff = (p) => ((p && p.dueToday && Array.isArray(p.dueToday.lines)) ? p.dueToday.lines : [])
  .filter((l) => /locker/i.test(String((l && l.name) || '')) && !(Number.isInteger(l.total) && l.total === 0))
  .map((l) => ({ name: String(l.name).slice(0, 80), reason: 'locker_line' }));

// The fee names that take a plan off online ([] when none), and any locker line that charges or can't be read.
export const feeOff = (p) => [...((p && p.fees) || []).filter((f) => f.off).map((f) => ({ name: f.name, reason: f.off })), ...lockerOff(p)];

// ABC field option codes -> our fields. ABC's code list is not published, so matching is by name (INFERRED).
const FIELD_MAP = [
  // ABC's own sign-up page for 9554 requires a "Secondary phone" (Chief of Staff, 2026-12-16): that is homePhone.
  // ABC's codes say "Number", not "phone" (homeNumber, cellNumber, workNumber: tests/fixtures/abc-inclub-plans-2026-12-16.json).
  // homeNumber is required on every saved HYPE plan; unmatched, it marked every plan "call the front desk".
  [/^e?mail/, 'email'], [/cell|mobile/, 'cellPhone'], [/home.*(phone|num)|^phone|secondary.*(phone|num)|other.*phone|alt.*phone/, 'homePhone'], [/work.*ext/, 'workExt'],
  [/work.*(phone|num)/, 'workPhone'], [/birth|dob/, 'birthday'], [/gender|sex/, 'gender'], [/middle/, 'middleInitial'],
  [/address|street|city|state|zip|postal/, 'address'], [/driver|license|licence/, 'driversLicense'],
  [/emergency/, 'emergencyContact'], [/employer/, 'employer'],
];
// Fields /join/ can collect. A plan that requires anything else goes to "we'll follow up" instead of failing at ABC.
export const SUPPORTED_FIELDS = ['email', 'cellPhone', 'homePhone', 'birthday', 'gender', 'middleInitial', 'address', 'emergencyContact'];

// ---------------------------------------------------------------- Where the member came from (no question asked)

// CHANNELS, sourceChannel and HEARD_OPTIONS live in server/join-flow.mjs since 2026-12-19, so the page's purchase
// event reads the same fixed lists (technical reviewer); re-exported here for the server and the tests.
// sourceChannel: the visitor's saved source (window.hypeSource) as one plain channel, which picks the ABC campaign id
// (Cloudflare variable JOIN_CAMPAIGN_MAP, JSON {"google_ads": "<ABC campaign id>", ...}; ids from GET
// /clubs/campaigns). No match: ABC_CAMPAIGN_ID. HEARD_OPTIONS: "How did you hear about us?"; only exact matches map to
// one of HYPE's ABC campaigns (HEARD_CAMPAIGNS); the rest go in an ABC member note.
export { CHANNELS, sourceChannel, HEARD_OPTIONS };
export const HEARD_CAMPAIGNS = {
  flyer: '730E227DC96F7F9EE05302E014ACD689',    // Flyers
  friend: '730E227DC9707F9EE05302E014ACD689',   // Friends Are Free (same meaning NOT CONFIRMED, prep/60)
  walkin: '730E227DC96E7F9EE05302E014ACD689',   // Walk-In
};
export function readHeard(input) {
  const key = input && typeof input === 'object' ? String(input.key || '') : '';
  const opt = HEARD_OPTIONS.find(([k]) => k === key);
  if (!opt) return null;
  const other = key === 'other' ? String(input.other || '').replace(/[^A-Za-z0-9 .,'&/!?-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  // label: the report name, exactly. other: their typed words, kept apart so reports group on "Other".
  return { key, label: opt[2], other, text: other ? `${opt[2]} (they wrote: ${other})` : opt[2], campaignId: HEARD_CAMPAIGNS[key] || '' };
}
export function campaignFor(src, env = {}) {
  let map = {};
  try { map = JSON.parse(env.JOIN_CAMPAIGN_MAP || '{}') || {}; } catch { map = {}; }
  const ch = sourceChannel(src);
  const id = map[ch] || HEARD_CAMPAIGNS[ch] || env.ABC_CAMPAIGN_ID || '';   // a tagged flyer QR scan counts as Flyers
  return { channel: ch, campaignId: /^[A-Za-z0-9-]{1,64}$/.test(String(id)) ? String(id) : '' };
}

// Youngest age that may sign up online without a parent or guardian: ONE setting, the Cloudflare variable
// JOIN_MIN_AGE (whole number). Unset = not decided: Jamal sets it before launch (parked). ABC does not stop minors:
// both gyms' DataTrak online settings send minors to an approval queue with the minor age "1 and under"
// (Chief of Staff, 2026-12-16). While unset: birthday is still required, nobody is turned away for age, and real
// sales stay off (agreementBlockers in server/join.js).
export const minAgeOf = (env) => (/^\d{1,2}$/.test(String((env && env.JOIN_MIN_AGE) || '')) ? Number(env.JOIN_MIN_AGE) : null);

// Whole years between a YYYY-MM-DD birthday and a YYYY-MM-DD day. null if unreadable. One copy, in join-flow.mjs,
// shared with the page (the Family adult rule uses it on both sides).
export { ageOn };

// `base`: what we always ask. Main member: email and mobile so HYPE can follow up, and birthday for the age rule.
// Extra people: names only (plus what the plan requires).
export function planFields(fieldOption, base = ['firstName', 'lastName', 'email', 'cellPhone', 'birthday']) {
  const required = new Set(base);
  const unknownRequired = [];
  for (const f of Array.isArray(fieldOption) ? fieldOption : []) {
    const code = String(f.fieldOptionCode || '').toLowerCase().replace(/[^a-z]/g, '');
    const state = String(f.state || f.fieldOptionState || '').toLowerCase();
    if (!state.includes('required')) continue;          // ask only for what the plan needs
    const hit = FIELD_MAP.find(([re]) => re.test(code));
    if (!hit) { if (!/first|last|country/.test(code)) unknownRequired.push(f.fieldOptionCode); continue; }
    if (SUPPORTED_FIELDS.includes(hit[1])) required.add(hit[1]); else unknownRequired.push(f.fieldOptionCode);
  }
  return { required: [...required], unknownRequired };
}

// Shape one plan for the browser. Never includes planValidation (the hash): it is fetched again right before a sign-up.
export function normalizePlan(p) {
  if (!p || !p.planId) return null;
  const schedules = Array.isArray(p.schedules) ? p.schedules : [];
  const sched = (s) => ({
    name: s.profitCenter || '', description: s.description || '', amount: cents(s.scheduleAmount),
    firstDue: s.scheduleDueDate || '', payments: s.numberOfPayments || '', recurring: truthy(s.recurring),
  });
  return {
    planId: p.planId,
    name: p.planName || '',
    promoName: p.promotionName || '',
    offerLabel: OFFER_LABELS[p.planId] || '',
    description: p.agreementDescription || '',
    note: p.agreementNote || '',
    membershipType: p.membershipType || '',
    term: p.agreementTerm || '',
    termMonths: Number.isFinite(p.termInMonths) ? p.termInMonths : null,
    frequency: p.scheduleFrequency || '',
    firstDueDate: p.firstDueDate || '',
    expirationDate: p.expirationDate || '',
    paymentMethods: p.onlineSignupAllowedPaymentMethods || '',
    dueToday: {
      total: cents(p.downPaymentTotalAmount),
      lines: (Array.isArray(p.downPayments) ? p.downPayments : []).map((d) => ({ name: d.name || '', total: cents(d.total), tax: cents(d.tax) })),
    },
    dues: schedules.filter((s) => !truthy(s.addon)).map(sched),
    addons: schedules.filter((s) => truthy(s.addon)).map((s) => ({
      ...sched(s), defaultChecked: truthy(s.defaultChecked), held: HELD_ADDONS.includes(String(s.profitCenter || '').trim().toLowerCase()),
    })),
    fees: (Array.isArray(p.clubFees) ? p.clubFees : []).filter((f) => f.feeApply !== false)
      .map((f) => feeShown({ name: f.feeName || '', amount: cents(f.feeAmount), due: f.feeDueDate || '', recurring: truthy(f.feeRecurring) })),
    renewal: p.renewalInformation ? {
      term: p.renewalInformation.term || '', amount: cents(p.renewalInformation.paymentAmount), frequency: p.renewalInformation.renewalFrequency || '',
    } : null,
    totalContractValue: cents(p.totalContractValue),
    hasTerms: Boolean(p.agreementTerms),
    fields: planFields(p.fieldOption),
    // Extra people on the agreement (couple, family). ABC gives "additionalMembersAllowed" as a string; a number is
    // the most allowed. "true" with no number: up to MAX_ADDITIONAL (INFERRED; confirm with ABC per plan).
    additionalMembers: additionalCount(p.additionalMembersAllowed),
    secondaryFields: planFields(p.secondaryFieldOptions && p.secondaryFieldOptions.fieldOption, ['firstName', 'lastName']),
  };
}

export const MAX_ADDITIONAL = 6;
function additionalCount(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (/^\d+$/.test(s)) return Math.min(Number(s), MAX_ADDITIONAL);
  return s === 'true' || s === 'yes' ? MAX_ADDITIONAL : 0;
}

// ---------------------------------------------------------------- New Year offer

// Source: HYPE's printed flyer "New Year's Membership Special" (shared by Jamal via the Chief of Staff, 2026-12-16).
// Jan 1 to Jan 10, 2027, both locations. Flyer says only the amounts below. Anything else (term, price afterward,
// first payment date, fees or tax, who Family covers, who qualifies, cancellation) comes from the ABC plan itself
// once HYPE creates it, and is listed as "needs Jamal" in prep/58 until then.
export const NEW_YEAR_2027 = {
  // REAL SITE OFF. Jamal, 2026-12-27: it starts as soon as he says so, online, no waitlist, "while supplies last", the
  // first 100. Switching it on: this and NEW_YEAR_BANNER.realSiteEnabled together, with his go written in `go` as
  // "Jamal, YYYY-MM-DD: ..." (tests/build-join-links.test.mjs, which every release runs, fails without it).
  // ON HERE, HELD: do not release before the Chief of Staff has put his go in `go`, and `startWhen` below says what HYPE's
  // front desk can really do on that day.
  enabled: true,
  go: 'Jamal, 2026-12-31: "Everything will go live at 7pm EST. Push the 2027 promotion at 6:30 pm est"',
  // TEST SITE ON: the test site only (previewSite: JOIN_PREVIEW and its own host; JOIN_TEST_DATE fakes the date there).
  // Nothing set on live can reach it.
  previewEnabled: true,
  id: 'ny2027',
  gym: 'HYPE Dearborn Heights',   // named wherever the offer speaks (offerWords): each gym has its own 100 (technical reviewer, 2026-12-28)
  title: 'New Year’s Membership Special',
  start: null,           // no first day: open once switched on (a date here would hold it until that day, Detroit time)
  // No last day (Jamal, 2026-12-27: "There isn't an end date, there's a capacity rate."): it closes when the limit is
  // reached, or when it is switched off. null and only null means that (promoOver); a date here is the last day, Detroit.
  // ABC has none either (its list, read 2026-12-28). The Individual plan's 2027-01-10, there on 2026-12-19, was removed
  // by HYPE. If one comes back, the site reads past it (server/join.js windowFlag) but the front desk may not.
  end: null,
  // THE LIMIT, one number, changed only by a reviewed release: the passes this offer gives, all its plans together
  // (offer_slots, server/joinstore.js startOfferPass). The words below follow it.
  limit: 100,
  // Unpaid passes: after this many days a slot nobody marked as kept is free again. 0: never (off until Jamal and HYPE
  // decide). Paid passes must be marked first (offer_slots.kept_at), or they would be freed too.
  releaseDays: 0,
  // When a membership on this offer can start, the one switch: 'today', or 'january1'. ABC has the three plans starting
  // 2027-01-01 (planStartDate, read 2026-12-19), so 'january1' until HYPE moves that date in ABC.
  startWhen: 'january1',
  // Dearborn Heights only. Wayne has its own offer, NEW_YEAR_WAYNE_2027 below, with its own switch and its own count.
  clubs: ['9554'],
  // Prices differ by gym (two HYPE flyers, brand/flyers/hype-flyer-new-year-2027-*; prep/57 update 2026-12-16).
  // Dearborn Heights: the "two locations" flyer. Wayne: the "Wayne only special" flyer, which wins for Wayne.
  offers: {
    // priceLine: the fallback card's price line (shown only when no ABC plan matched the card), the legal reviewer's
    // words byte for byte (2026-12-19), in place of "$27 down".
    '9554': [
      { key: 'individual', name: 'Individual', down: 2700, monthly: 2700, priceLine: 'Individual plan: $27 enrollment, $27/month ($54 due at sign-up)' },
      { key: 'couple', name: 'Couple', down: 2700, monthly: 6000, priceLine: 'Couple plan: $27 enrollment, $60/month ($87 due at sign-up)' },
      { key: 'family', name: 'Family', down: 2700, monthly: 9900, priceLine: 'Family plan: $27 enrollment, $99/month ($126 due at sign-up)' },
    ],
    // Used by NEW_YEAR_WAYNE_2027. priceLine: the same wording with Wayne's amounts (ABC, read 2026-12-28).
    '9553': [
      { key: 'individual', name: 'Individual', down: 2700, monthly: 1500, priceLine: 'Individual plan: $27 enrollment, $15/month ($42 due at sign-up)' },
      { key: 'couple', name: 'Couple', down: 2700, monthly: 3500, priceLine: 'Couple plan: $27 enrollment, $35/month ($62 due at sign-up)' },
      { key: 'family', name: 'Family', down: 2700, monthly: 6900, priceLine: 'Family plan: $27 enrollment, $69/month ($96 due at sign-up)' },
    ],
  },
  // Fine print, word for word in meaning from both flyers. Shown on the offer cards and the review step. The legal
  // reviewer (2026-12-19): the dates, the 12-month plan and the $40 yearly fee are backed by ABC or the post; "New
  // memberships only" and "Can't be combined" are HYPE's own flyer terms, kept for Jamal to see on the test site.
  // Order and the renewal line: the legal reviewer's fallback-card file, byte for byte (2026-12-19;
  // tests/fixtures/new-year-2027-join-fallback-card-wording.txt). The renewal amounts are ABC's (tests/new-year.test.mjs).
  finePrint: [
    'First 100 HYPE Dearborn Heights memberships signed up online, all plans combined, while they last.',   // the legal reviewer, 2026-12-28; the ads say the same
    'Requires a 12-month installment plan.',
    'After 12 months, renews month to month at $40 / $69 / $109.',
    'All memberships carry a $40 annual maintenance fee, due June 1.',
    'New memberships only.',
    'Can\'t be combined with any other offer.',
  ],
  termMonths: 12,   // "requires a 12-month installment plan": a plan ABC says is another length never matches
  // ABC planId per club and offer. A planId only counts if ABC returns that plan and its amounts equal the flyer.
  // 9554: HYPE's in-club plans, read 2026-12-19 15:20 with ignorePlanAvailabilityWindow (they start 2027-01-01;
  // tests/fixtures/abc-new-year-2027-plans-2026-12-19.json). They are not on OPEN_PLANS, so the real site would still
  // refuse them (not_open) even when switched on, until counsel's notes add them.
  planIds: {
    '9554': {
      individual: '86b978b7a52b455ba107e73079407035',   // New Year Special - 2027
      couple: 'ef304f42cc0b4625b3b9fa975a800458',       // New Year Couple - 2027
      family: 'dd8d6fef40904cbb8459b080a425391d',       // New Year Family - 2027
    },
    '9553': { /* none here: NEW_YEAR_WAYNE_2027 has Wayne's */ },
  },
};

// The same offer at Wayne (Chief of Staff, 2026-12-28: each gym has its own 100). Its own id, so its spots, its count and
// its one-per-person check are apart from Dearborn Heights'; its own switch and its own go, so either gym opens alone.
// Every value that can change is written out here, never taken from the offer above, so a change there never moves Wayne.
export const NEW_YEAR_WAYNE_2027 = {
  // ON HERE, HELD: do not release before his go is in `go`. The switch: this and NEW_YEAR_WAYNE_BANNER.realSiteEnabled together, with Jamal's go for Wayne in
  // `go` as "Jamal, YYYY-MM-DD: ..." (tests/build-join-links.test.mjs).
  enabled: true,
  go: 'Jamal, 2026-12-31: "Everything will go live at 7pm EST. Push the 2027 promotion at 6:30 pm est"',
  previewEnabled: true,   // the test site only, as above
  id: 'ny2027-wayne',
  gym: 'HYPE Wayne',
  // In view beside the prices on /join/, never only in the folded terms (legal, 2026-12-28): ABC's type is "Wayne Only", and
  // a Dearborn Heights membership covers both gyms.
  access: 'Access to HYPE Wayne only.',
  title: NEW_YEAR_2027.title,
  start: null,
  end: null,              // no last day, as above; ABC has none on Wayne's three plans either (its list, read 2026-12-28)
  limit: 100,
  releaseDays: 0,
  startWhen: 'january1',  // ABC's planStartDate is 2027-01-01 on all three (read 2026-12-28)
  clubs: ['9553'],
  offers: { '9553': NEW_YEAR_2027.offers['9553'] },
  finePrint: [
    'First 100 HYPE Wayne memberships signed up online, all plans combined, while they last.',
    'Requires a 12-month installment plan.',
    'After 12 months, renews month to month at $25 / $45 / $79.',   // ABC's (tests/new-year-wayne.test.mjs)
    'All memberships carry a $40 annual maintenance fee, due June 1.',
    'New memberships only.',
    'Can\'t be combined with any other offer.',
  ],
  termMonths: 12,
  // HYPE's in-club plans, read 2026-12-28 14:20 with ignorePlanAvailabilityWindow (tests/fixtures/abc-wayne-new-year-2027-*).
  // The ids are last year's three plans, renamed and repriced in ABC, so the amounts are what tells the years apart.
  planIds: {
    '9553': {
      individual: '6352cdaca0284796a90aa8330df2881e',   // New Years Individual 2027
      couple: '051ac7060ba9489b86813d991822f8b6',       // New Years Couple 2027
      family: 'd5179f18e153428faddff850616d11bf',       // New Years Family 2027
    },
  },
};
export const NEW_YEAR_OFFERS = Object.freeze([NEW_YEAR_2027, NEW_YEAR_WAYNE_2027]);
// The offer a gym has. A club with none (the sandbox) gets the first one, whose own `clubs` then keeps it off there.
export const promoFor = (club) => NEW_YEAR_OFFERS.find((o) => o.clubs.includes(String(club))) || NEW_YEAR_2027;

// The offer's words. tag: Jamal's ruling (2026-12-28), the same on the site and the ads, never "only 100 memberships".
// line and fee: passed by the copy auditor and the legal reviewer the same day. The others: legal, 2026-12-27.
export const offerWords = (promo = NEW_YEAR_2027) => ({
  tag: `New Year price: first ${promo.limit} memberships`,
  line: '12-month plan',
  fee: 'Plus a $40 yearly fee, due June 1. Nothing is charged online.',   // the amount and date: ABC's (tests/new-year.test.mjs)
  // When it can start, from the one switch. pay: legal's one sentence (2026-12-27), the same on the offer, the pass and
  // the customer email. startsOn: the staff email's words. Any other start than these goes to legal first.
  startsOn: promo.startWhen === 'today' ? 'today' : 'on or after January 1, 2027',
  pay: promo.startWhen === 'today' ? PAY_LINE : 'Your membership starts when you pay at the front desk, on or after January 1, 2027.',
  // full and duplicate name the gym: each one has its own spots.
  full: promo.releaseDays > 0 ? `All ${promo.limit} spots at ${promo.gym} are taken right now.` : `The first ${promo.limit} spots at ${promo.gym} are gone.`,
  // Only an offer with a last day ever says it.
  ended: promo.end ? `This offer ended ${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' }).format(new Date(`${promo.end}T12:00:00Z`))}.` : '',
  duplicate: `This email or phone number already has one of the ${promo.limit} spots at ${promo.gym}. Please call the front desk to change it.`,
  closed: 'We couldn’t finish online. Please call the front desk and we’ll sign you up.',   // the pass's own failure words
});
// The oldest a slot may be and still count, as an ISO time; '' when slots are never freed.
export const slotCutoff = (promo, now = new Date()) => (promo.releaseDays > 0 ? new Date(now.getTime() - promo.releaseDays * 24 * 3600e3).toISOString() : '');

// Is the offer switched on for this request? The real site: `enabled` only. The test site (opts.preview, from
// previewSite): also `previewEnabled`. The dates are checked separately (promoState).
export const promoOn = (promo = NEW_YEAR_2027, opts = {}) => promo.enabled === true || (opts && opts.preview === true && promo.previewEnabled === true);

// Is the offer past its last day (today: YYYY-MM-DD, Detroit)? null: it has none, never over by date. Anything else that
// isn't a date (left out, empty) counts as over, so a mistake closes the offer and never leaves it open for good.
export const promoOver = (promo, today) => promo.end !== null && !(/^\d{4}-\d{2}-\d{2}$/.test(String(promo.end)) && today <= promo.end);

// Today's date in Detroit as YYYY-MM-DD.
export function detroitDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// First amount billed after today: the first non-add-on schedule above $0.
const firstMonthly = (plan) => { const d = plan.dues.find((x) => (x.amount || 0) > 0); return d ? d.amount : null; };

// Which offer cards to show, and which ABC plan each one sells. A card is available only when its planId is set,
// ABC returned that plan for this club, and ABC's amounts equal the flyer exactly. Never falls back to a regular plan.
// The flyer's "$27 down" is ABC's Enrollment Fee; ABC also collects the first month at sign-up (read 2026-12-19:
// $27 + $27 = $54, $27 + $60 = $87, $27 + $99 = $126). So: the Enrollment Fee line equals `down`, the First Month
// Dues line and the first billed month equal `monthly`, due today is their sum, the term is 12 months, and ABC
// renews the plan (renewal with a price), so the key terms can state what it costs after the 12 months.
// opts.preview: the test site (previewSite), where previewEnabled also switches it on.
const lineTotal = (p, re) => { const l = (p.dueToday.lines || []).filter((x) => re.test(x.name)); return l.length === 1 ? l[0].total : null; };
export function promoState(plans, club, today, promo = promoFor(club), opts = {}) {
  const active = promoOn(promo, opts) && promo.clubs.includes(String(club)) && (!promo.start || today >= promo.start) && !promoOver(promo, today);
  if (!active) return { active: false };
  const ids = (promo.planIds && promo.planIds[String(club)]) || {};
  return {
    active: true, id: promo.id, title: promo.title, start: promo.start, end: promo.end, finePrint: promo.finePrint || [],
    offers: (promo.offers[String(club)] || []).map((o) => {
      const amountsMatch = (p) => lineTotal(p, /^enrollment fee$/i) === o.down && lineTotal(p, /^first month dues$/i) === o.monthly
        && p.dueToday.total === o.down + o.monthly && (p.dueToday.lines || []).length === 2 && firstMonthly(p) === o.monthly
        && Boolean(p.renewal && p.renewal.term && p.renewal.term !== 'None' && Number.isInteger(p.renewal.amount) && p.renewal.amount > 0)
        && (!promo.termMonths || p.termMonths === promo.termMonths);
      // 1) The planId set by hand. 2) Until then, a plan ABC returns whose name says New Year and this offer's kind
      // (HYPE is creating them as inactive; they go active Jan 1). Either way the amounts must equal the flyer.
      // Each offer is matched on its own, so one, two or three cards can switch over.
      const id = ids[o.key];
      let plan = id ? plans.find((p) => p.planId === id && amountsMatch(p)) : null;
      if (!plan && !id) {
        const hits = plans.filter((p) => NEW_YEAR_NAME.test(p.name) && OFFER_NAME[o.key].test(p.name) && amountsMatch(p));
        plan = hits.length === 1 ? hits[0] : null;   // two candidates: don't guess
      }
      return { key: o.key, name: o.name, down: o.down, monthly: o.monthly, priceLine: o.priceLine || '', planId: plan ? plan.planId : null };
    }),
  };
}
// The offer's plans that can be picked today, front desk pass mode ONLY (opts.deskPass; Jamal, 2026-12-27: people sign up
// online "immediately when I tell you to"). Each must be matched to its card (promoState: switched on, the gym, the
// last day, ABC's amounts) by an id typed in planIds, never by name. Never the card step or the agreement: those never
// pass deskPass. Whether a spot is left is not decided here: the claim is one statement in the database
// (server/joinstore.js startOfferPass).
// Family: ABC allows 6 more people on this plan (read 2026-12-19); the site's rule is 5 (1 more adult and 4 kids). A pass
// makes no ABC agreement, so the site's rule holds the limit: sellablePlan gives the plan with 5 (Chief of Staff,
// 2026-12-27, this offer only; Wayne Only Family stays out).
const FAMILY_EXTRA = 5;
const deskPromoId = (club, planId, promo) => Object.values((promo.planIds && promo.planIds[String(club)]) || {}).includes(planId);
export function promoSellable(plans, club, today, promo = promoFor(club), opts = {}) {
  if (!(opts && opts.deskPass === true)) return [];
  const s = promoState(plans, club, today, promo, opts);
  if (!s.active) return [];
  return s.offers.filter((o) => o.planId && deskPromoId(club, o.planId, promo)
    && (o.key !== 'family' || plans.find((p) => p.planId === o.planId).additionalMembers >= FAMILY_EXTRA));
}
const NEW_YEAR_NAME = /new\s*year|\bny\b|nye/i;
const OFFER_NAME = { individual: /individual|single|\bind\b/i, couple: /couple/i, family: /family/i };

// Recurring dues exist when any non-add-on schedule bills more than once or is marked recurring.
export const hasRecurring = (plan) => plan.dues.some((d) => (d.amount || 0) > 0 && (d.recurring || Number(d.payments) > 1));


// ---------------------------------------------------------------- Member details

const LIMITS = { firstName: 15, lastName: 19, city: 23, address: 44 };   // CREATE-AGR p14 to p15 (prep/54 item 9)

const digits = (s) => String(s || '').replace(/\D/g, '');
const clean = (s, max = 100) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

// Validate what the person typed against the plan's needs. Returns field errors keyed by field name.
export function validateMember(input, required, today = new Date()) {
  const m = {}; const errors = {};
  const need = new Set(required);
  // ABC's formats (join-flow.mjs abcField): harmless marks fixed, anything else refused here, before the card step.
  const fn = abcField('firstName', clean(input.firstName)); const ln = abcField('lastName', clean(input.lastName));
  m.firstName = fn.value; m.lastName = ln.value;
  if (!fn.ok || m.firstName.length > LIMITS.firstName) errors.firstName = 'first_name';
  if (!ln.ok || m.lastName.length > LIMITS.lastName) errors.lastName = 'last_name';
  m.email = clean(input.email, 120).toLowerCase();
  if ((need.has('email') || m.email) && !emailOk(m.email)) errors.email = 'email';
  for (const k of ['cellPhone', 'homePhone']) {
    let d = digits(input[k]); if (d.length === 11 && d[0] === '1') d = d.slice(1);
    // ABC's homePhone is "The primary phone number for the member" (members API schema), so when a plan requires
    // it (ABC code homeNumber) and no other number was given, the mobile number fills it. /join/ asks for one phone.
    if (k === 'homePhone' && need.has(k) && !d && m.cellPhone && m.cellPhone.length === 10) d = m.cellPhone;
    m[k] = d;
    if ((need.has(k) || d) && !usPhone(d)) errors[k] = 'phone';
  }
  if (need.has('birthday') || input.birthday) {
    const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(input.birthday || ''));   // from <input type="date">
    const date = b ? new Date(Date.UTC(+b[1], +b[2] - 1, +b[3])) : null;
    if (!date || isNaN(date) || date > today || +b[1] < 1900) errors.birthday = 'birthday';
    else m.birthday = `${b[2]}/${b[3]}/${b[1]}`;   // MM/DD/YYYY per CREATE-AGR p9 (spec example shows YYYY-MM-DD; confirm with ABC)
  }
  if (need.has('gender')) {
    m.gender = ['Male', 'Female', 'Unknown'].includes(input.gender) ? input.gender : '';
    if (!m.gender) errors.gender = 'gender';
  }
  if (need.has('middleInitial') || input.middleInitial) m.middleInitial = clean(input.middleInitial, 1).toUpperCase();
  // Emergency contact (ABC EmergencyContactRestBody: ecFirstName, ecLastName, ecPhone). Asked when the plan requires it.
  if (need.has('emergencyContact') || input.ecFirstName || input.ecLastName || input.ecPhone) {
    let p = digits(input.ecPhone); if (p.length === 11 && p[0] === '1') p = p.slice(1);
    const ef = abcField('ecFirstName', clean(input.ecFirstName)); const el = abcField('ecLastName', clean(input.ecLastName));
    const ec = { ecFirstName: ef.value.slice(0, LIMITS.firstName), ecLastName: el.value.slice(0, LIMITS.lastName), ecPhone: p };
    if (!ef.ok) errors.ecFirstName = 'first_name';
    if (!el.ok) errors.ecLastName = 'last_name';
    if (p.length !== 10) errors.ecPhone = 'phone';
    m.emergencyContact = ec;
  }
  if (need.has('address')) {
    const st = abcField('addressLine1', clean(input.addressLine1)); const ct = abcField('city', clean(input.city));
    m.address = {
      addressLine1: st.value, city: ct.value,
      state: clean(input.state, 2).toUpperCase(), zipCode: digits(input.zipCode).slice(0, 5),
    };
    if (!m.address.addressLine1) errors.addressLine1 = 'required';
    else if (!st.ok || m.address.addressLine1.length > LIMITS.address) errors.addressLine1 = 'format';
    if (!m.address.city) errors.city = 'required';
    else if (!ct.ok || m.address.city.length > LIMITS.city) errors.city = 'format';
    if (!/^[A-Z]{2}$/.test(m.address.state)) errors.state = 'state';
    if (m.address.zipCode.length !== 5) errors.zipCode = 'zip';
  }
  return { ok: Object.keys(errors).length === 0, errors, member: m };
}

// Extra people (couple, family). Blank rows are dropped. At least one person is needed when the plan allows extras
// and `min` says so; never more than the plan allows. Field names follow ABC's SecondaryMemberInfo (members.json).
// today (YYYY-MM-DD, the sign-up day): the Family rule (CTO, 2026-12-17), on the Family plan with exactly 5 more,
// at most 1 extra person aged 18 or over that day (join-flow.mjs familyAdultsOff); more is 'extra_adult'.
export function validateSecondaries(list, plan, min = 0, today = null) {
  const max = plan.additionalMembers || 0;
  const rows = (Array.isArray(list) ? list : []).filter((r) => r && (String(r.firstName || '').trim() || String(r.lastName || '').trim()));
  if (rows.length > max) return { ok: false, errors: { secondary: 'too_many' }, members: [] };
  if (rows.length < min) return { ok: false, errors: { secondary: 'too_few' }, members: [] };
  if (today && familyAdultsOff(plan, rows.map((r) => r.birthday), today)) return { ok: false, errors: { secondary: 'extra_adult' }, members: [] };
  const need = new Set(plan.secondaryFields ? plan.secondaryFields.required : ['firstName', 'lastName']);
  const members = []; const errors = {};
  rows.forEach((r, i) => {
    // validateMember always checks names; email, phones and birthday only when required or given.
    const v = validateMember(r, [...need]);
    for (const [k, e] of Object.entries(v.errors)) errors[`secondary.${i}.${k}`] = e;
    const m = v.member;
    const out = { secondaryFirstName: m.firstName, secondaryLastName: m.lastName };
    if (m.email) out.secondaryEmail = m.email;
    if (m.cellPhone) out.secondaryMobilePhone = m.cellPhone;
    if (m.homePhone) out.secondaryHomePhone = m.homePhone;
    if (m.birthday) out.secondaryDateOfBirth = m.birthday;   // same format as the main member's birthday (confirm with ABC)
    if (m.gender) out.secondaryGender = m.gender;
    members.push(out);
  });
  return { ok: Object.keys(errors).length === 0, errors, members };
}

// ---------------------------------------------------------------- Pay Page

// Pay Page transaction id: shown with dashes, sent without (prep/54 item 13, INFERRED). 32 hex characters.
export function normalizeTransactionId(id) {
  const t = String(id || '').replace(/-/g, '').toLowerCase();
  return /^[0-9a-f]{32}$/.test(t) ? t : null;
}

// Turn ABC's Pay Page address into one safe to give the browser: ABC's host only, https, and only the ppsId and
// accountTypes parameters. ABC's spec example shows app_id and app_key in this address; those must never leave the server.
export function safePayPageUrl(raw, accountTypes) {
  let u; try { u = new URL(String(raw || '')); } catch { return null; }
  if (u.hostname !== new URL(PAYPAGE_ORIGIN).hostname) return null;
  const pps = u.searchParams.get('ppsId');
  if (!pps || !/^[0-9a-f-]{32,36}$/i.test(pps)) return null;
  const out = new URL(PAYPAGE_ORIGIN + u.pathname);
  out.searchParams.set('ppsId', pps);
  if (accountTypes && /^(card|eft|card,eft)$/.test(accountTypes)) out.searchParams.set('accountTypes', accountTypes);
  return out.toString();
}

// ---------------------------------------------------------------- Agreement

export class AgreementInputError extends Error {}

// Build the POST /members/agreements body. Payment only through payPageBillingInfo (never typed card or bank fields).
// sendAgreementEmail "false": ABC's own agreement email is OFF (Jamal, 2026-12-19, via the Chief of Staff, replacing
// his 2026-12-16 "true"). The member signs HYPE's agreement at the front desk, and the site emails them the terms they
// agreed to (server/joinstore.js sendMemberConfirm). Booleans are strings in ABC's API.
// Two settings a real test join may need changed (CTO: a config change, not a code change), read by agreementSwitches:
//   ABC_TX_DASHES="true"        sends Pay Page ids as 8-4-4-4-12 with dashes (default: 32 characters, no dashes)
//   ABC_SEND_DUES_SCHEDULES="true"  also lists the plan's dues schedules by name in `schedules` (code 0024 says
//                               "schedules required by the payment plan" must be sent; default: add-ons only)
export const agreementSwitches = (env) => ({ txDashes: (env && env.ABC_TX_DASHES) === 'true', sendDues: (env && env.ABC_SEND_DUES_SCHEDULES) === 'true' });
// The Pay Page's paymentType values (GUIDE p8; prep/54-abc-api-how-to-use-2026-12-15.md step 4).
export const PAY_TYPE_CARD = 'Credit Card';
export const PAY_TYPE_BANK = 'Bank Account';
const dashed = (t) => `${t.slice(0, 8)}-${t.slice(8, 12)}-${t.slice(12, 16)}-${t.slice(16, 20)}-${t.slice(20)}`;
// noBilling: a sandbox plan that bills nothing (noCardPlan): no payPageBillingInfo at all, no card step.
// cardSecondPass (JOIN_CARD_DRAFT_SECOND_PASS, technical reviewer 2026-12-21, after the live "0106" replies): with an
// amount due today AND monthly dues, the monthly dues need their own Pay Page transaction (payment.draft, a second pass),
// card or bank; the first pass's transaction goes only in payPageDueTodayCreditCard. Off: exactly as before (one card
// transaction in both card slots).
export function buildAgreementBody({ plan, hash, member, secondaries = [], addons = [], payment, campaignId, salesPersonId, txDashes = false, sendDues = false, noBilling = false, cardSecondPass = false }) {
  if (!plan || !plan.planId) throw new AgreementInputError('plan');
  if (hash === undefined || hash === null || hash === '') throw new AgreementInputError('hash');
  if (noBilling && (((plan.dueToday && plan.dueToday.total) || 0) > 0 || hasRecurring(plan))) throw new AgreementInputError('billing_needed');
  let pay = null;
  if (!noBilling) {
  const plain = normalizeTransactionId(payment && payment.transactionId);
  if (!plain) throw new AgreementInputError('transaction');
  const fmt = (t) => (txDashes ? dashed(t) : t);
  const tx = fmt(plain);
  // ABC's Pay Page names the account type in its message exactly "Credit Card" or "Bank Account" (GUIDE p8, prep/54
  // step 4). Exact match only (technical reviewer, 2026-12-21): anything else, or a value that reads as both, is refused
  // with payment_type before any record or ABC call. The value as ABC sent it is kept on the row (pay_type).
  const type = String(payment.paymentType ?? '');
  const isCard = type === PAY_TYPE_CARD;
  const isBank = type === PAY_TYPE_BANK;
  if (isCard === isBank) throw new AgreementInputError('payment_type');

  const dueToday = (plan.dueToday && plan.dueToday.total) || 0;
  const recurring = hasRecurring(plan);
  pay = {};
  // A down payment needs a card (CREATE-AGR code 0021); the Pay Page has no "due today bank account" slot (prep/54 Q3).
  if (dueToday > 0) {
    if (!isCard) throw new AgreementInputError('due_today_needs_card');
    pay.payPageDueTodayCreditCard = { todayCreditCardTransactionId: tx };
  }
  if (recurring) {
    // Monthly dues on a bank account while today's amount goes on the card, as ABC's own sign-up page allows:
    // a second Pay Page transaction (payment.draft). INFERRED from the spec (both slots exist in payPageBillingInfo);
    // confirm on 9003 before real use.
    const draftTx = payment.draft ? normalizeTransactionId(payment.draft.transactionId) : '';
    const secondPass = cardSecondPass === true && dueToday > 0;
    if (secondPass && !payment.draft) throw new AgreementInputError('draft_needed');
    if (payment.draft) {
      const dType = String(payment.draft.paymentType ?? '');
      if (!draftTx || draftTx === plain) throw new AgreementInputError('draft_transaction');
      if (secondPass && dType === PAY_TYPE_CARD) pay.payPageDraftCreditCard = { draftCreditCardTransactionId: fmt(draftTx) };
      else if (dType === PAY_TYPE_BANK) pay.payPageDraftBankAccount = { draftAccountTransactionId: fmt(draftTx) };
      else throw new AgreementInputError('draft_payment_type');
    } else if (isCard) pay.payPageDraftCreditCard = { draftCreditCardTransactionId: tx };
    else pay.payPageDraftBankAccount = { draftAccountTransactionId: tx };
  }
  if (!Object.keys(pay).length) throw new AgreementInputError('nothing_to_bill');
  }

  const contact = { firstName: member.firstName, lastName: member.lastName, agreementAddressInfo: { country: 'US' } };
  for (const k of ['email', 'cellPhone', 'homePhone', 'birthday', 'gender', 'middleInitial']) if (member[k]) contact[k] = member[k];
  if (member.address) Object.assign(contact.agreementAddressInfo, member.address);
  if (member.emergencyContact) contact.emergencyContact = member.emergencyContact;

  // Add-ons go in by exact profit center name, case-sensitive (CREATE-AGR codes 0023 and 0024). Held ones never go.
  const allowed = new Set(plan.addons.filter((a) => !a.held).map((a) => a.name));
  const chosen = [...new Set(addons)].filter((n) => allowed.has(n));
  const dues = sendDues ? (plan.dues || []).map((d) => d.name).filter(Boolean) : [];
  const schedules = [...new Set([...dues, ...chosen])];

  const body = {
    paymentPlanId: plan.planId,
    planValidationHash: String(hash),
    activePresale: 'false',
    sendAgreementEmail: 'false',
    agreementContactInfo: contact,
  };
  if (campaignId) body.campaignId = String(campaignId);
  if (salesPersonId) body.salesPersonId = String(salesPersonId);
  if (schedules.length) body.schedules = schedules;
  if (secondaries.length) {
    if (secondaries.length > (plan.additionalMembers || 0)) throw new AgreementInputError('too_many_people');
    body.secondaryMembers = { secondaryMemberInfo: secondaries };
  }
  if (pay) body.payPageBillingInfo = pay;   // "at the end of the request body" (ABC video 3:08)
  return body;
}

// Read ABC's answer to a create-agreement call. Codes: CREATE-AGR p9 to p12 (prep/54 section 1).
// ABC codes for a request ABC refused BEFORE creating anything (CTO: built from the saved docs, not guesses). Source:
// ABC's create-agreement guide, "Create Agreement Error Codes" p9-12 and "Validation Codes" p13-19
// (research/abc-createagreement-codes-2026-12-16.txt). Each is an "Invalid request" rule: the request is refused as
// sent, so nothing was created. The lock is released (state 'error'), staff get an alert with the code (CTO: every
// release is seen by a person) and, where the person can fix it, the page sends them back to that step with a new
// card step.
// NOT here, so they stay 'check' (locked, staff look): API-MEM-DT-001 (any message from ABC's billing system, which
// may include a card decline; its shape is unknown until a real test), API-MEM-DT-0019 (ABC's own error),
// API-MEM-MEM-0018 (created, queued) and every unknown code, 5xx or time-out.
const REFUSED_MEM = ['0002', '0003', '0004', '0005', '0006', '0007', '0009', '0011', '0012', '0013', '0014', '0015', '0016',
  '0017', '0021', '0022', '0023', '0024', '0025', '0026'].map((n) => `API-MEM-MEM-${n}`);
// Only the validation codes printed in ABC's guide (p13-19); a code not printed there stays 'check' (CTO, 2026-12-16).
const REFUSED_VAL = ['0002', '0003', '0015', '0018', '0021', '0029', '0030', '0042', '0049', '0065', '0075', '0082', '0084', '0085',
  '0086', '0087', '0091', '0092', '0094', '0095', '0096', '0097', '0098', '0099', '0100', '0101', '0102', '0103', '0104', '0105',
  '0106', '0107', '0108', '0109', '0110', '0111', '0112', '0113', '0114', '0116', '0118', '0119', '0123', '0124', '0125', '0126',
  '0127', '0129'].map((n) => `API-MEM-VAL-${n}`);
export const PRE_CHARGE_CODES = [...REFUSED_MEM, ...REFUSED_VAL];
// Refusals the person can fix: a field on the details step, or the card or bank step.
const FIX_FIELD = {
  'API-MEM-VAL-0029': 'firstName', 'API-MEM-VAL-0042': 'lastName', 'API-MEM-VAL-0124': 'cellPhone', 'API-MEM-VAL-0123': 'homePhone',
  'API-MEM-VAL-0125': 'email', 'API-MEM-VAL-0030': 'gender', 'API-MEM-VAL-0127': 'birthday', 'API-MEM-MEM-0005': 'birthday',
  'API-MEM-VAL-0002': 'addressLine1', 'API-MEM-VAL-0015': 'city', 'API-MEM-VAL-0065': 'state', 'API-MEM-MEM-0006': 'state',
  'API-MEM-VAL-0129': 'zipCode', 'API-MEM-VAL-0092': 'ecFirstName', 'API-MEM-VAL-0094': 'ecLastName', 'API-MEM-VAL-0095': 'ecPhone',
};
const FIX_PAYMENT = new Set(['API-MEM-MEM-0009', 'API-MEM-MEM-0011', 'API-MEM-MEM-0012', 'API-MEM-MEM-0013', 'API-MEM-MEM-0014',
  'API-MEM-MEM-0021', 'API-MEM-MEM-0025',
  ...['0084', '0085', '0086', '0087', '0097', '0098', '0099', '0100', '0101', '0102', '0103', '0104', '0105', '0106', '0107', '0108',
    '0109', '0110', '0119'].map((n) => `API-MEM-VAL-${n}`)]);
export const refusedBeforeCreate = (code) => PRE_CHARGE_CODES.includes(code);

// JOIN_REFUSED_TO_PROSPECT (2026-12-27, Jamal: no online sign-up goes missing; CTO's conditions): the ONLY codes after
// which the site may add the person to ABC as a prospect. Each is an "Invalid request" refusal in ABC's create-agreement
// guide (research/abc-createagreement-codes-2026-12-16.txt, the page named), so nothing was created, AND one the person
// cannot fix on the page (no FIX_FIELD, no FIX_PAYMENT), so they would not try again online and become a member twice.
// Never: 'check' (unknown codes, 5xx, unreadable replies, time-outs), 'queued' (0018, created), plan_changed (DT-0020,
// they re-pick the plan), the fixable codes, or any reply that carries a member id or agreement number.
// The bare "0106" ABC sent on 2026-12-20 is NOT here: it ended 'check' and its meaning is unconfirmed. Add it (with
// its source) only once ABC says what it means.
export const PROSPECT_ON_REFUSAL = Object.freeze({
  'API-MEM-MEM-0002': 'create-agreement guide p9: both draftBankAccount and draftCreditCard sent',
  'API-MEM-MEM-0003': 'create-agreement guide p9: isTodayBillingSameAsDraft without draftCreditCard',
  'API-MEM-MEM-0004': 'create-agreement guide p9: extra todayBillingInfo with isTodayBillingSameAsDraft',
  'API-MEM-MEM-0007': 'create-agreement guide p10: the club does not support the country',
  'API-MEM-MEM-0015': 'create-agreement guide p10: partial todayBillingInfo',
  'API-MEM-MEM-0016': 'create-agreement guide p10: partial draftBankAccount',
  'API-MEM-MEM-0017': 'create-agreement guide p10: partial draftCreditCard',
  'API-MEM-MEM-0022': 'create-agreement guide p11: draft payment information required for recurring payments',
  'API-MEM-MEM-0023': 'create-agreement guide p11: a schedule does not match the plan',
  'API-MEM-MEM-0024': 'create-agreement guide p11: a schedule the plan requires is missing',
  'API-MEM-MEM-0026': 'create-agreement guide p12: no payment plan found for the paymentPlanId',
});

// A definite refusal (one of PROSPECT_ON_REFUSAL), read from ABC's raw reply: answered (no time-out, an HTTP status),
// a readable body, the code on the list, no member id or agreement number anywhere in the result, and
// agreementOutcome's own verdict 'error'. Anything else is false.
export function definiteRefusal(r) {
  if (!r || r.timedOut || !r.http || !r.body || typeof r.body !== 'object') return false;
  const code = String((r.body.status || {}).messageCode || '');
  if (!Object.prototype.hasOwnProperty.call(PROSPECT_ON_REFUSAL, code)) return false;
  const res = r.body.result && typeof r.body.result === 'object' ? r.body.result : {};
  if (res.memberId || res.agreementNumber) return false;
  const o = agreementOutcome(r);
  return o.state === 'error' && !o.fix;
}

export function agreementOutcome(r) {
  if (r.timedOut || r.http === 0) return { state: 'check' };                 // may have gone through: staff check, no retry
  if (!r.body || typeof r.body !== 'object') return { state: 'check' };      // unreadable reply, even with a 200
  const st = r.body.status || {};
  const code = String(st.messageCode || '');
  const result = r.body.result || {};
  if (r.ok && (code === 'API-MEM-MEM-0000' || (!code && String(st.message).toLowerCase() === 'success'))) {
    const memberId = String(result.memberId || ''); const agreementNumber = String(result.agreementNumber || '');
    // "Created" needs ABC's own proof: a member id or an agreement number. Without either, staff check it.
    if (!memberId && !agreementNumber) return { state: 'check', code: code || 'success_without_ids' };
    return { state: 'created', memberId, agreementNumber };
  }
  if (code === 'API-MEM-MEM-0018') {                                          // name mismatch or minor: staff finish it
    return { state: 'queued', code, memberId: String(result.memberId || ''), agreementNumber: String(result.agreementNumber || '') };
  }
  if (code === 'API-MEM-DT-0020') return { state: 'plan_changed', code };   // stale hash: nothing created (CREATE-AGR p11)
  // A refusal of the request itself (a listed code; ABC may send it with a 4xx or inside a 200): nothing was created,
  // so the lock is released. fix: 'details' (with the field) or 'payment' when the person can put it right; otherwise
  // no fix, and the page sends them to the front desk.
  if (refusedBeforeCreate(code)) {
    if (FIX_FIELD[code]) return { state: 'error', code, fix: 'details', field: FIX_FIELD[code] };
    if (FIX_PAYMENT.has(code)) return { state: 'error', code, fix: 'payment' };
    return { state: 'error', code };
  }
  return { state: 'check', code };                                           // unknown code, 4xx or 5xx: staff check
}

// Everything the review screen shows for a plan, as one string. The browser sends back the one it showed; the server
// compares it with a fresh copy from ABC right before the sale, so any change (not only "due today") stops the sale.
export function planSummary(p) {
  return JSON.stringify([
    p.planId, p.dueToday.total, p.dueToday.lines.map((l) => [l.name, l.total, l.tax]),
    p.dues.map((d) => [d.name, d.amount, d.firstDue, d.payments, d.recurring]),
    p.addons.map((a) => [a.name, a.amount, a.firstDue, a.payments, a.recurring, a.held]),
    p.fees.map((f) => [f.name, f.amount, f.due, f.recurring]),
    p.renewal ? [p.renewal.term, p.renewal.amount, p.renewal.frequency] : null,
    p.termMonths, p.term, p.frequency, p.firstDueDate, p.totalContractValue, p.additionalMembers,
  ]);
}

// A New Year plan: named in an offer's planIds (either gym's, unless one offer is given) or named like one. Sold only
// inside the dates (sellable below).
export function isPromoPlan(p, promo = null) {
  return (promo ? [promo] : NEW_YEAR_OFFERS).some((o) => Object.values(o.planIds).some((byOffer) => Object.values(byOffer).includes(p.planId))) || NEW_YEAR_NAME.test(p.name || '');
}

// sellablePlan, further down: the plan the person may buy right now. A regular plan must be on the gym's list
// (ALLOWED_PLANS); a New Year plan only while the offer is switched on and not over, and matched to its offer card.
// The plans each gym sells online: an explicit list of ABC plan ids, nothing else (Chief of Staff, 2026-12-16).
// ABC's POST /members/agreements takes any plan id with its fresh planValidation hash, so the site sells HYPE's
// existing in-club plans; no new plans are made in ABC. Never promo or old-deal plans, never Wayne's "Family MTM"
// (ABC shows $1,090 a month, a setup error), never the shared $40 plans at Wayne (Jamal: Wayne sells Wayne Only).
// Prices, fees and terms still come only from ABC's GET /clubs/plans/{planId}, read fresh before every sale.
// tab: which Single / Couple / Family / Senior tab shows it. minAge: youngest age for everyone on the plan.
export const SENIOR_MIN_AGE = 59;
// WITHDRAWN: plans taken off online joining entirely, the one switch (Jamal, 2026-12-20: "Take the veteran price off
// the site"). A plan here is dropped from ALLOWED_PLANS, EXPECTED and OPEN_PLANS below, so it is never read from ABC,
// listed, quoted or sold: a sale for it gets plan_unavailable like any plan not on the gym's list, before any POST.
// Its lines below stay as they were (tab, guard price, counsel's note). Bringing one back: delete its line here, and
// for Veteran also put back the /join/ veteran link and its "who" words (git: the commit that added this list);
// tests/withdrawn-plans.test.mjs fails until both are done.
export const WITHDRAWN_PLANS = Object.freeze({
  '9554': Object.freeze({ '47ef7942120d4c12812bfcfdcb4afb63': 'Veteran Individual - 12 Months Term' }),
});
export const isWithdrawn = (club, planId) => Object.prototype.hasOwnProperty.call(WITHDRAWN_PLANS[String(club)] || {}, String(planId || ''));
const withoutWithdrawn = (table) => Object.fromEntries(Object.entries(table)
  .map(([club, ids]) => [club, Object.fromEntries(Object.entries(ids).filter(([id]) => !isWithdrawn(club, id)))]));
export const ALLOWED_PLANS = withoutWithdrawn({
  // Dearborn Heights. Singles: the 3 plans on ABC's online list (prep/56). The rest: research/abc-dh-all-plans-2026-12-16.json.
  '9554': {
    d088fd4dbd01421ab41bedb627535d01: { tab: 'single' },   // Individual MTM
    '52148a47fd584eebb15e7406b05cacd5': { tab: 'single' },  // individual - 12 Month Term
    ea7670c254c646068e9b641c197f3cc0: { tab: 'single' },   // Individual 1 Year PIF
    '47ef7942120d4c12812bfcfdcb4afb63': { tab: 'single' },  // Veteran Individual - 12 Months Term
    '70175f9996d440ef96e903305cc96e16': { tab: 'single' },  // Individual - One Month
    // Individual +1 (12 Month Term acaeec54..., MTM a72f7d39..., Paid In Full 3eda6abe...): taken off this list
    // (CTO, 2026-12-17). Jamal's decision, 2026-12-16, chose "Show only Couple": Me + 1 is never offered online, and
    // the site prints no price for it, so the price guard (EXPECTED below) could not check it.
    '4b6afc41172043bba62f3908097a35ca': { tab: 'senior', minAge: SENIOR_MIN_AGE },   // Senior - 12 Months Term
    '29181d62d3da4e20bd8c3ca1b9f12dc6': { tab: 'senior', minAge: SENIOR_MIN_AGE },   // Senior MTM
    '510e63b5c47d4d31b992ed3bb484a437': { tab: 'senior', minAge: SENIOR_MIN_AGE },   // Senior - Paid In Full
    f3cbe1005c3c405eb6b2f0794b501e29: { tab: 'senior', minAge: SENIOR_MIN_AGE },     // Senior Couple - 12 Months Term
    '67b9788f0dc844bc92d2ec3aba3feea4': { tab: 'senior', minAge: SENIOR_MIN_AGE },   // Senior Couple MTM
    '7fefbf1a84f64bcabb6454b939f865d5': { tab: 'senior', minAge: SENIOR_MIN_AGE },   // Senior Couple - Paid In Full
    '29174b883efe4ceb8a7e1c5a10f37c18': { tab: 'couple' },  // Couple - 12 Months Term
    d8351cb661544f1d828c695b55cc5ab9: { tab: 'couple' },   // Couple MTM
    '0c15892cb5754468abb81c794eef58d4': { tab: 'couple' },  // Couple - Paid In Full
    '5be264942bb1471c8dbb35f548b82790': { tab: 'family' },  // Family - 12 Months Term
    '92aa717568f0424cb62070335daf0a14': { tab: 'family' },  // Family MTM
    '83d30f303d4e48979f7416035c95b87a': { tab: 'family' },  // Family - Paid In Full
  },
  // Wayne: its own Wayne Only plans (research/abc-wayne-all-plans-2026-12-16.json).
  '9553': {
    '93e8f8d6052c42bc9c45f8cd637407df': { tab: 'single' },  // Wayne Only Individual - 12 Month Term
    dbfe1592a94946ac9d1409cc9528ee27: { tab: 'single' },   // Wayne Only Individual - MTM
    d678bbe4525c438d84f1841fd2b48f1c: { tab: 'single' },   // Wayne Only Individual - PIF
    af7ef0b9a58e4b748e3ca99a5c948207: { tab: 'couple' },   // Wayne Only Couple - 12 Months Term
    '94dc5725d95247d091682782050089f1': { tab: 'family' },  // Wayne Only Family - 12 Months Term
    c39dee8a27a3438abee810b7b06bf67a: { tab: 'senior', minAge: SENIOR_MIN_AGE },   // Wayne Only Senior - 12 Months Term
  },
  // ABC sandbox (test site only, sandboxOn). research/abc-9003-zero-due-plan-details-2026-12-16.json.
  // Stage 1: "!! test Ignite Cash Plan with Zero due": Cash, $0.00 down, $0.00 total, no schedules. Nothing is billed,
  // so no card step (noCardPlan). Stage 2 plans (installment, $0 down, later dues) are NOT listed: their renewal is
  // "None" with no price, which the site's end-of-term rule refuses, and they bill later through a real merchant
  // account. Adding one needs the CTO's ruling first.
  '9003': {
    '214748b78d1a4c0d91c23579e42a8a43': { tab: 'single', sandbox: true },   // !! test Ignite Cash Plan with Zero due
    // Stage 2 (General Counsel's choice, 2026-12-17): "! nadia 0409 open with dp0". Open, $0 today, $120 a month
    // recurring from 01/16/2027, no fee, renewal null (research/abc-9003-zero-due-plan-details-2026-12-16.json).
    // pay:'mtm' (CTO): read as month to month, honored ONLY for a sandbox club (withServerFields); its name says
    // neither. Cancelled by hand in ABC by 2026-12-30 (Chief of Staff, with Jamal's go).
    '5a89d5418be04ad48f747e39494be8da': { tab: 'single', sandbox: true, pay: 'mtm' },
  },
});
// PRICE GUARD (CTO, 2026-12-17, after HYPE's 12-month Individual plan read $0.10 in ABC): a regular plan is offered
// online only while ABC's dues equal the price the site prints for it. ONE table, keyed by club and plan id; every
// ALLOWED_PLANS id outside the sandbox has an entry (tested), so a new plan can never go unguarded.
//   tier:    the typed monthly price is the site's own, read from server/membership-tiers.mjs (one copy).
//   monthly: a guard-only price in cents, used for checking only and shown nowhere.
//   none:    the site prints no monthly price for this plan (pay in full, one month), so it is never offered online
//            through the guard, whatever its own switch says.
// Exact match, not a tolerance: the typed price is what counsel and Jamal approved. New Year plans skip the typed
// check (their price is the offer card's) and keep the $5 floor; the sandbox club skips both (test site only).
//
// Pay in full (6 ids) and One Month (1 id): FAIL CLOSED (CTO, 2026-12-17). With JOIN_PIF_ENABLED or
// JOIN_ONE_MONTH_ENABLED on, they are still not offered and are refused before any POST. Turning either on needs:
//   1. an expected due-today amount per plan, confirmed by Jamal or HYPE (as with Veteran), checked here;
//   2. the pay-in-full lockers rule (a plan whose "Lockers Paid In Full" line is above $0 or unreadable is hidden,
//      or HYPE removes the line in ABC);
//   3. counsel's holds lifted;
//   then a code change here, not only a variable.
const NO_TYPED_PRICE = 'no price printed on the site';
export const EXPECTED = withoutWithdrawn({
  '9554': {
    d088fd4dbd01421ab41bedb627535d01: { yearly: true, tier: 'Individual' },      // Individual MTM
    '52148a47fd584eebb15e7406b05cacd5': { yearly: true, tier: 'Individual' },     // individual - 12 Month Term
    ea7670c254c646068e9b641c197f3cc0: { none: NO_TYPED_PRICE },    // Individual 1 Year PIF
    // Veteran: guard-only (CTO, 2026-12-17). ABC read 2026-12-16, before the 12-17 test change; confirm with HYPE.
    '47ef7942120d4c12812bfcfdcb4afb63': { yearly: true, monthly: 3200 },          // Veteran Individual - 12 Months Term
    '70175f9996d440ef96e903305cc96e16': { none: NO_TYPED_PRICE },  // Individual - One Month
    '4b6afc41172043bba62f3908097a35ca': { yearly: true, tier: 'Senior (59+)' },   // Senior - 12 Months Term
    '29181d62d3da4e20bd8c3ca1b9f12dc6': { yearly: true, tier: 'Senior (59+)' },   // Senior MTM
    '510e63b5c47d4d31b992ed3bb484a437': { none: NO_TYPED_PRICE },  // Senior - Paid In Full
    f3cbe1005c3c405eb6b2f0794b501e29: { yearly: true, tier: 'Senior Couple' },   // Senior Couple - 12 Months Term
    '67b9788f0dc844bc92d2ec3aba3feea4': { yearly: true, tier: 'Senior Couple' },  // Senior Couple MTM
    '7fefbf1a84f64bcabb6454b939f865d5': { none: NO_TYPED_PRICE },  // Senior Couple - Paid In Full
    '29174b883efe4ceb8a7e1c5a10f37c18': { yearly: true, tier: 'Adult Couple' },   // Couple - 12 Months Term
    d8351cb661544f1d828c695b55cc5ab9: { yearly: true, tier: 'Adult Couple' },    // Couple MTM
    '0c15892cb5754468abb81c794eef58d4': { none: NO_TYPED_PRICE },  // Couple - Paid In Full
    '5be264942bb1471c8dbb35f548b82790': { yearly: true, tier: 'Family' },         // Family - 12 Months Term
    '92aa717568f0424cb62070335daf0a14': { yearly: true, tier: 'Family' },         // Family MTM
    '83d30f303d4e48979f7416035c95b87a': { none: NO_TYPED_PRICE },  // Family - Paid In Full
  },
  '9553': {
    '93e8f8d6052c42bc9c45f8cd637407df': { yearly: true, tier: 'Individual' },     // Wayne Only Individual - 12 Month Term
    dbfe1592a94946ac9d1409cc9528ee27: { yearly: true, tier: 'Individual' },      // Wayne Only Individual - MTM
    d678bbe4525c438d84f1841fd2b48f1c: { none: NO_TYPED_PRICE },    // Wayne Only Individual - PIF
    af7ef0b9a58e4b748e3ca99a5c948207: { yearly: true, tier: 'Adult Couple' },    // Wayne Only Couple - 12 Months Term
    '94dc5725d95247d091682782050089f1': { yearly: true, tier: 'Family' },         // Wayne Only Family - 12 Months Term
    c39dee8a27a3438abee810b7b06bf67a: { yearly: true, tier: 'Senior (59+)' },    // Wayne Only Senior - 12 Months Term
  },
});
export const PRICE_FLOOR_CENTS = 500;   // under $5 a month: never offered online (CTO)
// ABC's name for the first month's dues inside today's payment, on both gyms' MTM and 12-month plans (research reads
// 2026-12-16). When a plan has this line it must equal the typed price too; the dues schedules are checked either way.
export const FIRST_MONTH_LINE = /^first month( dues)?$/i;

// The typed monthly price for a plan, in cents, or null when the site prints none.
export function expectedCents(club, planId) {
  const e = (EXPECTED[club] || {})[planId];
  if (!e || e.none) return null;
  if (Number.isInteger(e.monthly)) return e.monthly;
  const gym = CLUBS[club] && CLUBS[club].id;
  const t = (MEMBERSHIP_TIERS[gym] || []).find((x) => x.name === e.tier);
  return t && Number.isInteger(t.eft) ? t.eft * 100 : null;
}

// Fee date range (General Counsel, 2026-12-17): a yearly fee whose ABC date is already past, or more than 12 months
// after the sign-up day (Detroit time, the real day, never the preview's test date), is stale data, not a real next
// charge: the plan is off, reason fee_date_range. Checked on every fee whose saved shape keeps ABC's year: the June 1
// rule ('first', its year) and pay in full's anniversary fee (ABC's date as sent). The January 1 rule keeps no year in
// the saved plan shape (adding one would change the plan cache version), so its range is checked on the sale's fresh
// read instead (feeDateRangeOffRaw, server/join.js), before any POST.
const ABC_YMD = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const ymdNum = (y, m, d) => y * 10000 + m * 100 + d;
function outOfRange(y, m, d, today) {
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  if (!t) return true;   // no readable day: can't say the date is a real next charge
  const due = ymdNum(y, m, d); const lo = ymdNum(+t[1], +t[2], +t[3]); const hi = ymdNum(+t[1] + 1, +t[2], +t[3]);
  return due < lo || due > hi;
}
export function feeDateRangeOff(p, today) {
  return ((p && p.fees) || []).some((f) => {
    if (f.off) return false;   // already off by name or date (feeOff)
    if (f.rule === 'first') return outOfRange(f.year, f.month, f.day, today);
    if (f.rule === 'anniversary') { const m = ABC_YMD.exec(String(f.due || '')); return !m || outOfRange(+m[3], +m[1], +m[2], today); }
    return false;
  });
}
// The same rule on ABC's raw plan (the sale's fresh read): every applied club fee, any name.
export function feeDateRangeOffRaw(raw, today) {
  return (Array.isArray(raw && raw.clubFees) ? raw.clubFees : []).filter((f) => f && f.feeApply !== false).some((f) => {
    const m = ABC_YMD.exec(String(f.feeDueDate || '')); return !m || outOfRange(+m[3], +m[1], +m[2], today);
  });
}

// Is this request the test site (preview)? The same signal the sandbox lock uses: the preview flag AND the test
// site's own host. The live site has neither, so nothing set on live can make it count as the preview (CTO).
export function previewSite(env, request) {
  if (!env || env.JOIN_PREVIEW !== 'true' || !request) return false;
  let host = ''; try { host = new URL(request.url).hostname; } catch { return false; }
  return PREVIEW_HOST.test(host);
}

// OPEN PLANS (technical reviewer, 2026-12-19, ruling B; replaces COVERED_PLANS and the agreement link, which fell away
// under sign-in-store). The plans each gym sells online: an explicit list of ABC plan ids, each with counsel's one-line
// note. A plan HYPE adds in ABC tomorrow never sells online by itself: anything not here is not_open (off outside the
// preview; on the preview only reported). Every other check still applies on top (missing yearly fee, fee dates, the
// price guard, kindOff, ages). Adding a plan back is a one-entry change with counsel's note, in its own reviewed
// commit (tests/open-plans.test.mjs fails on an entry without a note, and on any of the plans left out below).
// LEFT OUT, by id, each with a test: every One Month plan; every Pay in full plan; the six Dearborn Heights plans with
// no yearly fee in ABC (individual - 12 Month Term, Couple - 12 Months Term, Couple MTM, Family - 12 Months Term, Senior
// MTM, Senior Couple MTM: HYPE fixes them in ABC first); Wayne Only Family - 12 Months Term, until its rule is settled.
// New Year plans are not listed either, so none sells online until one is added here.
// Notes: the plan's name and kind only. Confirmed by the legal reviewer, 2026-12-19, with one change (Veteran: "one
// veteran, 12-month term").
// WITHDRAWN_PLANS (above) are dropped from this list too; each gym's list stays frozen.
const frozenLists = (t) => Object.freeze(Object.fromEntries(Object.entries(t).map(([club, ids]) => [club, Object.freeze(ids)])));
export const OPEN_PLANS = frozenLists(withoutWithdrawn({
  '9554': Object.freeze({
    d088fd4dbd01421ab41bedb627535d01: 'Individual MTM: one person, month to month.',
    '47ef7942120d4c12812bfcfdcb4afb63': 'Veteran Individual - 12 Months Term: one veteran, 12-month term.',
    '4b6afc41172043bba62f3908097a35ca': 'Senior - 12 Months Term: one person 59 or over, 12-month term.',
    f3cbe1005c3c405eb6b2f0794b501e29: 'Senior Couple - 12 Months Term: two people 59 or over, 12-month term.',
    '92aa717568f0424cb62070335daf0a14': 'Family MTM: a family under the site\'s Family rule, month to month.',
  }),
  '9553': Object.freeze({
    '93e8f8d6052c42bc9c45f8cd637407df': 'Wayne Only Individual - 12 Month Term: one person, 12-month term.',
    dbfe1592a94946ac9d1409cc9528ee27: 'Wayne Only Individual - MTM: one person, month to month.',
    af7ef0b9a58e4b748e3ca99a5c948207: 'Wayne Only Couple - 12 Months Term: two people, 12-month term.',
    c39dee8a27a3438abee810b7b06bf67a: 'Wayne Only Senior - 12 Months Term: one person 59 or over, 12-month term.',
  }),
}));
// Front desk pass mode only (Jamal, 2026-12-27: "Whatever's in ABC is in ABC"): the six Dearborn Heights plans left
// out of OPEN_PLANS ONLY because ABC has no yearly fee on them are open too; the page shows legal's yearly
// fee line on them (server/join-flow.mjs deskFeeLine). Card mode never reads this list. Every other left-out
// plan stays out (One Month, Pay in full, Veteran, New Year, Wayne Only Family until its rule is settled).
export const DESK_OPEN_PLANS = frozenLists({
  '9554': Object.freeze({
    '52148a47fd584eebb15e7406b05cacd5': 'individual - 12 Month Term: one person, 12-month term.',
    '29174b883efe4ceb8a7e1c5a10f37c18': 'Couple - 12 Months Term: two people, 12-month term.',
    d8351cb661544f1d828c695b55cc5ab9: 'Couple MTM: two people, month to month.',
    '5be264942bb1471c8dbb35f548b82790': 'Family - 12 Months Term: a family under the site\'s Family rule, 12-month term.',
    '29181d62d3da4e20bd8c3ca1b9f12dc6': 'Senior MTM: one person 59 or over, month to month.',
    '67b9788f0dc844bc92d2ec3aba3feea4': 'Senior Couple MTM: two people 59 or over, month to month.',
  }),
});
const isDeskOpen = (club, planId) => Object.prototype.hasOwnProperty.call(DESK_OPEN_PLANS[String(club)] || {}, String(planId || '')) && !isWithdrawn(club, planId);
export const openNote = (club, planId) => ((OPEN_PLANS[String(club)] || {})[String(planId || '')]) || '';
export const isOpenPlan = (club, planId) => typeof openNote(club, planId) === 'string' && openNote(club, planId).trim() !== '';
// Test seam only (tests/join.test.mjs): the older tests exercise the other guards and the sale with every plan open;
// the not_open tests put the real list back. Nothing in the site calls this; no env value, request or setting can
// reach it (tests/worker-upload.test.mjs).
let openForTests = null;
export function setOpenForTests(fn) { openForTests = typeof fn === 'function' ? fn : null; }
const isOpen = (club, planId) => (openForTests ? openForTests(club, planId) === true : isOpenPlan(club, planId));

// Every reason a plan's prices, yearly fee or agreement keep it off online, each { reason, report? }. report: true
// marks a reason that only reports (on the preview) and does not take the plan off. opts: { preview, today }.
function priceChecks(p, club, promo = promoFor(club), opts = {}) {
  if (!p) return [{ reason: 'no_plan' }];
  if (CLUBS[club] && CLUBS[club].sandbox) return [];
  // not_open (OPEN_PLANS): off whenever the request is not the preview; on the preview only reported, like fee_missing.
  const agr = isOpen(club, p.planId) || (opts && opts.deskPass === true && isDeskOpen(club, p.planId)) ? []
    : [opts && opts.preview === true ? { reason: 'not_open', report: true } : { reason: 'not_open' }];
  const today = (opts && opts.today) || detroitDate(new Date());
  const range = feeDateRangeOff(p, today) ? [{ reason: 'fee_date_range' }] : [];
  const dues = (p.dues || []).map((d) => d.amount);
  const floor = dues.some((a) => !Number.isInteger(a) || a < PRICE_FLOOR_CENTS) ? [{ reason: 'floor' }] : [];
  // A New Year plan is on no open list. In pass mode its own gate (promoSellable) decides, for the typed ids only.
  if (isPromoPlan(p, promo)) return [...floor, ...range, ...(opts && opts.deskPass === true && deskPromoId(club, p.planId, promo) ? [] : agr)];
  const e = (EXPECTED[club] || {})[p.planId];
  const want = expectedCents(club, p.planId);
  if (want === null) return [{ reason: e ? 'no_typed_price' : 'no_expected' }, ...agr];
  const out = [];
  if (!dues.length) out.push({ reason: 'no_dues' });
  if (dues.some((a) => a !== want)) out.push({ reason: 'monthly' });
  const first = ((p.dueToday && p.dueToday.lines) || []).filter((l) => FIRST_MONTH_LINE.test(String((l && l.name) || '').trim()));
  if (first.some((l) => l.total !== want)) out.push({ reason: 'first_month' });
  // fee_missing (CTO and counsel, 2026-12-17): a plan expected to carry the yearly fee shows none under a known name.
  // On live it is off (never shown fee-free); on the preview it is only reported, so the test site keeps working
  // while HYPE finishes its ABC edits. Front desk pass mode (opts.deskPass; Jamal, 2026-12-27: "Whatever's in ABC is in
  // ABC"): only reported too, and the page shows legal's yearly fee line on such a plan
  // (server/join-flow.mjs deskFeeLine). Card mode keeps the rule.
  if (e && e.yearly) {
    const known = (f) => YEARLY_FEE_RULES.includes(f.rule) || YEARLY_FEE_RULES.includes((FEE_RULES[f.name] || {}).rule);
    if (!((p.fees || []).some((f) => f && known(f) && Number.isInteger(f.amount) && f.amount > 0))) {
      out.push(opts && (opts.preview === true || opts.deskPass === true) ? { reason: 'fee_missing', report: true } : { reason: 'fee_missing' });
    }
  }
  return [...out, ...floor, ...range, ...agr];
}

// Why a plan is off online ([] when it passes). Report-only reasons don't count. Reads the parsed plan only.
export function priceOff(p, club, promo = promoFor(club), opts = {}) {
  return priceChecks(p, club, promo, opts).filter((x) => !x.report);
}

// The log entry: ids and numbers only (cents), never personal data. reasons: what takes it off; report: what is only
// reported (the key is there only when something is).
export function priceOffLog(p, club, opts = {}) {
  const first = ((p && p.dueToday && p.dueToday.lines) || []).find((l) => FIRST_MONTH_LINE.test(String((l && l.name) || '').trim()));
  const all = priceChecks(p, club, promoFor(club), opts);
  const report = all.filter((x) => x.report).map((x) => x.reason);
  return {
    planId: String((p && p.planId) || ''), reasons: all.filter((x) => !x.report).map((x) => x.reason), ...(report.length ? { report } : {}),
    abc: { first: first ? first.total : null, monthly: ((p && p.dues) || []).map((d) => d.amount), terms: Boolean(p && p.hasTerms) },   // terms: ABC sent agreement text (information only)
    typed: expectedCents(club, p && p.planId),
  };
}

// The sandbox club is open only on the test site: its own switch and the preview flag (both "true"; the live site has
// neither) AND a request to the test site's own host (CTO lock: a stray setting on live still can't open it).
export const PREVIEW_HOST = /^(hypeathletics\.xrev\.co|hype-athletics-preview\.[a-z0-9-]+\.workers\.dev)$/i;
export function sandboxReachable(env, request) {
  if (!env || env.JOIN_SANDBOX !== 'true' || env.JOIN_PREVIEW !== 'true' || !request) return false;
  let host = ''; try { host = new URL(request.url).hostname; } catch { return false; }
  return PREVIEW_HOST.test(host);
}
// The key gate (CTO, required before a card is involved): JOIN_SANDBOX_KEY, a Worker secret Jamal enters himself
// (never in the repo), 32 characters or more. The request must carry the same value in the x-hype-sandbox-key header
// or the hype_sandbox_key cookie (the sandbox page sets that cookie from the address's #key=..., which never reaches
// a server or a referrer). Shorter or missing secret: the sandbox stays shut.
export const SANDBOX_KEY_HEADER = 'x-hype-sandbox-key';
export const SANDBOX_KEY_COOKIE = 'hype_sandbox_key';
export const SANDBOX_KEY_MIN = 32;
function cookieOf(request, name) {
  const raw = String((request.headers && request.headers.get('cookie')) || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return ''; } }
  }
  return '';
}
export function sandboxKeyOk(env, request) {
  const want = String((env && env.JOIN_SANDBOX_KEY) || '');
  if (want.length < SANDBOX_KEY_MIN || !request || !request.headers) return false;
  const got = String(request.headers.get(SANDBOX_KEY_HEADER) || cookieOf(request, SANDBOX_KEY_COOKIE) || '');
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);   // same time for any mismatch
  return diff === 0;
}
// Open only with every lock: switches, test host, and the key.
export const sandboxOn = (env, request) => sandboxReachable(env, request) && sandboxKeyOk(env, request);
// The ids that name a sandbox club (number or page id). The live Pages function refuses these before anything runs.
export const SANDBOX_CLUB_IDS = Object.keys(CLUBS).filter((k) => CLUBS[k].sandbox).flatMap((k) => [k, CLUBS[k].id]);
// Sandbox writes: their own switch (CTO). HYPE's gyms keep needing ABC_AGREEMENTS_ENABLED, which stays off during the
// sandbox test, so a sandbox test can never open sales at 9553 or 9554.
export const sandboxWritesOn = (env) => Boolean(env && env.JOIN_SANDBOX_WRITES === 'true');
// A sandbox plan that bills nothing, today or later: sold without a card step (ABC's guide: billing details are
// required only when a down payment is due, code 0021, or recurring payments are due, code 0022).
export const noCardPlan = (club, plan) => Boolean(CLUBS[club] && CLUBS[club].sandbox && plan
  && (plan.dueToday.total || 0) === 0 && !hasRecurring(plan) && !(plan.fees || []).some((f) => (f.amount || 0) > 0)
  && plan.totalContractValue === 0);   // cents; null (unreadable) is not $0
// ABC's salesperson for online sign-ups (salesPersonId on POST /members/agreements: "The GUID for the salesperson
// associated with this agreement"; valid ids from GET /{club}/employees/salespersons, read-only). Some HYPE plans
// (the Couple, Family, Senior and Senior Couple paid-in-full plans, 2026-12-16) require it. Set per gym in the
// Cloudflare variable JOIN_SALESPERSON_MAP; which employee gets online sales is HYPE's decision. Unset: those plans
// keep 'salesPersonId' in unknownRequired and are not offered online.
export function onlineSalesperson(env, club) {
  let map = {};
  try { map = JSON.parse(String((env && env.JOIN_SALESPERSON_MAP) || '{}')) || {}; } catch { map = {}; }
  const id = String(map[club] || '').trim();
  return /^[0-9a-f]{32}$/i.test(id) ? id : '';
}
// The plan as the site can fill it: with a salesperson set for the gym, ABC's salesPersonId requirement is met by
// the server, so it is no longer "unknown". Nothing else changes.
export function withServerFields(plan, env, club) {
  // Sandbox only (CTO): a list entry's `pay` sets how the page reads the plan, and an open plan shows no term length.
  // Never for HYPE's gyms, whatever their list entries say.
  const e = plan && CLUBS[club] && CLUBS[club].sandbox ? allowedEntry(club, plan.planId) : null;
  if (e && e.pay) {
    plan = { ...plan, sandboxPay: e.pay, termMonths: e.pay === 'mtm' ? null : plan.termMonths };
    // The list's summary is made before this; remake it so the sale's summary check sees the same plan the page did.
    if ('summary' in plan) plan.summary = planSummary(plan);
  }
  if (!plan || !plan.fields || !onlineSalesperson(env, club)) return plan;
  const unknownRequired = plan.fields.unknownRequired.filter((c) => String(c).toLowerCase() !== 'salespersonid');
  return unknownRequired.length === plan.fields.unknownRequired.length ? plan : { ...plan, fields: { ...plan.fields, unknownRequired } };
}

export const allowedEntry = (club, planId) => (ALLOWED_PLANS[club] || {})[planId] || null;

// Insurance-paid memberships (Silver-type plans): never shared with Meta (skipped:insurance) and never uploaded to
// Google (ads_upload_ok 0) (General Counsel P4, Meta 1(h)(iv)). None of the plans above is one today (2026-12-16).
// A plan counts if its list entry says insurance: true, or its ABC name looks like an insurance program.
const INSURANCE_NAME = /insurance|silver\s*(sneakers|&?\s*fit)|renew\s*active|tivity|optum|medicare|medicaid|prime\s*fitness|active\s*&?\s*fit/i;
export const isInsurancePlan = (club, plan) => Boolean((allowedEntry(club, plan && plan.planId) || {}).insurance)
  || INSURANCE_NAME.test(String((plan && plan.name) || ''));
// NO GOOGLE AUDIENCE (General Counsel P4): no Google Ads audience or remarketing list is ever built on plan_tab
// "senior" or on an insurance plan. The GA4 purchase carries plan_tab, plan_type and plan_term for reporting
// (purchaseParams in server/join-flow.mjs); Meta and Google Ads get value, currency and the event id only.
// Nor from the /programs/ youth pages or the programs age filters (General Counsel, 2026-12-16): GA4 still runs
// there, but no Google Ads audience or remarketing list may ever be built from those visits or filter choices.
export const clubAllows = (club, p) => Boolean(p && allowedEntry(club, p.planId));

// Plan kinds kept off online by their own switch (General Counsel, 2026-12-17): One Month, until counsel passes its key
// terms. opts.oneMonth comes from JOIN_ONE_MONTH_ENABLED (server/join.js oneMonthEnabled), off everywhere. The switch
// only lifts this one lock: the fee, frequency and kind rules and the salesperson check still apply.
export const kindSwitchedOff = (p, opts = {}) => payOf(p) === 'onemonth' && !(opts && opts.oneMonth === true);

export function sellablePlan(plans, planId, club, today, promo = promoFor(club), opts = {}) {
  const p = plans.find((x) => x.planId === planId);
  if (!p) return null;
  if (kindSwitchedOff(p, opts)) return null;   // One Month off unless switched on
  if (feeOff(p).length) return null;   // a fee name or date not on counsel's list: off until reviewed
  if (freqOff(p).length) return null;  // billed anything but Monthly: off at every club
  if (kindOff(p).length) return null;  // the name's kind disagrees with ABC's open-or-fixed term
  // ABC's dues differ from the site's typed price, under $5, no yearly fee (off outside the preview), or a stale fee date.
  // And not on OPEN_PLANS (not_open, off outside the preview).
  if (priceOff(p, club, promo, { preview: opts && opts.preview === true, deskPass: opts && opts.deskPass === true, today: opts && opts.feeToday }).length) return null;
  // Regular plans: only ids on the gym's list. New Year plans never sit on that list: they pass only through the
  // offer's own gate below (switched on, inside the dates, amounts and term matched to the flyer).
  // New Year plans: never by card, on any site. In pass mode, through the last day, the ones promoSellable names, each
  // with its offer's name (planTitle: "Individual, New Year special") and Family with the site's own 5 more people.
  if (isPromoPlan(p, promo)) {
    const o = promoSellable(plans, club, today, promo, opts).find((x) => x.planId === planId);
    return o ? { ...p, offerName: o.name, offerKey: o.key, ...(o.key === 'family' ? { additionalMembers: FAMILY_EXTRA } : {}) } : null;
  }
  return clubAllows(club, p) ? p : null;
}

// ---------------------------------------------------------------- Prospect ("start your membership", staff finish payment)

// POST /prospects with a fixed field list (prep/42 build rules). sendEmail stays "false". Field placement read in ABC's
// saved spec, 2026-12-28 (research/abc-api-spec-2026-12-15/members.json): email and mobilePhone under `personal`
// (ProspectPersonalRestBody), beginDate and campaignId under `agreement` (ProspectAgreementRestBody), note.text beside
// them (ProspectDetails). campaignId used to sit beside `agreement`, where the spec has no such field. Not yet proven
// by a real create at any club.
// today: the Detroit date when not given, so an evening sign-up isn't dated tomorrow (CTO, 2026-12-28).
export function buildProspectBody({ member, campaignId, note = '', today = new Date(`${detroitDate()}T12:00:00Z`) }) {
  const personal = { firstName: member.firstName, lastName: member.lastName, sendEmail: 'false' };
  if (member.email) personal.email = member.email;
  if (member.cellPhone) personal.mobilePhone = member.cellPhone;
  const agreement = { beginDate: today.toISOString().slice(0, 10) };
  if (campaignId) agreement.campaignId = String(campaignId);
  return { prospects: [{ prospect: { personal, agreement, ...(note ? { note: { text: String(note) } } : {}) } }] };
}

// What ABC really said to a POST /prospects (CTO, 2026-12-28), the one reading for a pass and a tour request. A 200 can
// carry an error, so only ABC's own "success" counts (or no message at all), and only with a valid id is the person there:
// added; no_id (yes, but no id to find them by: staff look before adding); timeout; failed.
export const abcSaidYes = (r) => {
  const said = String((r && r.body && r.body.status && r.body.status.message) || '').toLowerCase();
  return Boolean(r && r.ok) && (!said || said === 'success');
};
export function prospectOutcome(r) {
  const http = r && Number.isInteger(r.http) ? r.http : null;
  if (!abcSaidYes(r)) return { state: r && r.timedOut ? 'timeout' : 'failed', http, id: '' };
  const out = (r.body && r.body.result) || {};
  const one = (Array.isArray(out.prospects) && out.prospects[0]) || {};
  const id = String(out.memberId || out.prospectId || one.memberId || one.prospectId || '');   // the spec's Result has memberId
  return /^[0-9a-f]{32}$/i.test(id) ? { state: 'added', http, id } : { state: 'no_id', http, id: '' };
}

// ---------------------------------------------------------------- Sample data (preview without ABC keys)

// Built from the live pull on 2026-12-15 (prep/56). Line-item names are not in that file, so they are generic here.
// Shown only when no ABC key is set, and always labeled "sample" in the page.
// It carries no yearly fee on purpose (CTO, 2026-12-17): SAMPLE feeds the plan-shape hash test, so changing it moves
// PLAN_CACHE_VERSION (server/joinstore.js) and empties the saved plan lists until the next ABC refresh. Without the
// fee its plans are off for fee_missing outside the test site. Tests that need the June 1 fee wrap these details with
// withYearly (tests/join.test.mjs) and feed them through the stubbed ABC read.
export const SAMPLE = {
  plans: [
    { planName: 'Individual MTM', planId: 'd088fd4dbd01421ab41bedb627535d01' },
    { planName: 'individual - 12 Month Term', planId: '52148a47fd584eebb15e7406b05cacd5' },
    { planName: 'Individual 1 Year PIF', planId: 'ea7670c254c646068e9b641c197f3cc0' },
  ],
  detail: {
    d088fd4dbd01421ab41bedb627535d01: {
      planName: 'Individual MTM', planId: 'd088fd4dbd01421ab41bedb627535d01', membershipType: 'Individual', agreementTerm: 'Open',
      scheduleFrequency: 'Monthly', firstDueDate: '01/15/2027', onlineSignupAllowedPaymentMethods: 'ALL', totalContractValue: '179.00',
      downPaymentTotalAmount: '139.00', downPayments: [{ name: 'Enrollment', total: '99.00' }, { name: 'First month', total: '40.00' }],
      schedules: [
        { profitCenter: 'Dues', scheduleAmount: '40.00', scheduleDueDate: '01/15/2027', numberOfPayments: '1', recurring: true, addon: false },
        { profitCenter: 'Locker', scheduleAmount: '12.00', recurring: true, addon: true, defaultChecked: false },
        { profitCenter: 'Cc fee', scheduleAmount: '3.00', recurring: true, addon: true, defaultChecked: false },
      ],
      agreementTerms: '', planValidation: 0,
    },
    '52148a47fd584eebb15e7406b05cacd5': {
      planName: 'individual - 12 Month Term', planId: '52148a47fd584eebb15e7406b05cacd5', membershipType: 'Individual', agreementTerm: 'Installment',
      termInMonths: 12, scheduleFrequency: 'Monthly', firstDueDate: '01/15/2027', expirationDate: '12/15/2027', onlineSignupAllowedPaymentMethods: 'ALL',
      totalContractValue: '569.00', downPaymentTotalAmount: '89.00', downPayments: [{ name: 'Enrollment', total: '49.00' }, { name: 'First month', total: '40.00' }],
      schedules: [
        { profitCenter: 'Dues', scheduleAmount: '40.00', scheduleDueDate: '01/15/2027', numberOfPayments: '11', recurring: false, addon: false },
        { profitCenter: 'Locker', scheduleAmount: '12.00', recurring: true, addon: true, defaultChecked: false },
        { profitCenter: 'Cc fee', scheduleAmount: '3.00', recurring: true, addon: true, defaultChecked: false },
      ],
      renewalInformation: { term: 'Month to month', paymentAmount: '40.00', renewalFrequency: 'Monthly' },
      agreementTerms: '', planValidation: 0,
    },
    ea7670c254c646068e9b641c197f3cc0: {
      planName: 'Individual 1 Year PIF', planId: 'ea7670c254c646068e9b641c197f3cc0', membershipType: 'Individual', agreementTerm: 'Paid in full',
      termInMonths: 12, expirationDate: '12/15/2027', onlineSignupAllowedPaymentMethods: 'ALL', totalContractValue: '529.00',
      downPaymentTotalAmount: '489.00', downPayments: [{ name: 'Enrollment', total: '49.00' }, { name: 'Dues, 12 months', total: '400.00' }, { name: 'Annual fee', total: '40.00' }],
      schedules: [], agreementTerms: '', planValidation: 0,
    },
  },
  // HYPE's club settings (minor age, card name match) were not in the pull, so the sample leaves them empty.
  club: {},
};
