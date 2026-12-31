// Online sign-up API for /join/: /api/join/{plans|paypage|agreement|prospect|version}.
// Used by functions/api/join/[action].js (Pages) and deploy/worker.js (preview).
//
// Switches (Cloudflare variables; every one is off unless set to "true"):
//   JOIN_ENABLED            the API answers at all (preview: on; production: off until Jamal's go)
//   ABC_APP_ID, ABC_APP_KEY ABC keys, encrypted secrets only. With no keys the API serves the labeled sample plans.
//                           With keys, JOIN_DB is required too (daily cap on ABC requests, per-visitor limits).
//   ABC_MOCK                force the sample plans even when keys are set
//   ABC_PPS_ID              HYPE's Pay Page id (default in server/abc.js); ABC_PAYPAGE_OFF="true" hides the Pay Page
//   ABC_AGREEMENTS_ENABLED  create real agreements (a real sale on a real card; needs Jamal's go). Refused unless
//                           JOIN_DB, TURNSTILE_SECRET, JOIN_ALERT_TO and the Resend key (LEAD_RESEND_API_KEY) are all set.
//   ABC_PROSPECTS_ENABLED   "start your membership" without paying online (needs Jamal's go)
//   ABC_CAMPAIGN_ID         ABC campaign id for web sign-ups with no better match (lead source)
//   JOIN_CAMPAIGN_MAP       JSON: visitor channel -> ABC campaign id, e.g. {"google_ads":"...","meta_ads":"..."}
//                           (channels in server/abc.js CHANNELS; ids from GET /clubs/campaigns)
//   ABC_DAILY_CAP           most ABC requests per Detroit day (default 1500)
//   JOIN_DB                 D1 binding: double-charge lock, attempt records, counters (deploy/join-schema.sql)
//   JOIN_ALERT_TO           staff who get the sign-up alerts (comma list; who it is needs Jamal's go)
//   JOIN_PREVIEW            "true" only on the preview Worker. Marks alerts [TEST] and allows JOIN_TEST_DATE.
//   JOIN_TEST_DATE          preview only: pretend today is this date (YYYY-MM-DD) to show the New Year offer
//   TURNSTILE_SECRET        spam check on the two write steps
//   JOIN_MIN_AGE            youngest age that may join online without a parent or guardian (Jamal sets it; real
//                           sales stay off while it is unset)
//   LEAD_FROM               the sender of the staff alert and the member's confirmation email. Outside the test site
//                           a real sale is refused (503, before any ABC call) unless it is on @hypeathletics.org
//                           (technical reviewer, 2026-12-19: no onboarding@resend.dev fallback in production).
//   (JOIN_AGREEMENT_URL is no longer read: the agreement is signed in store; the tick and the key-terms version
//   (server/join-flow.mjs termsVersion) are checked instead. Technical reviewer, 2026-12-19, ruling A.)
//   JOIN_PIF_ENABLED        "true" offers and sells pay in full online. Off: hidden until a test join in ABC shows
//                           whether a second $40 yearly fee is charged (General Counsel final, 2026-12-16).
// Never logs or returns member details, transaction ids or ABC keys.

import {
  CLUBS, SAMPLE, abcGet, abcPost, normalizePlan, validateMember, normalizeTransactionId,
  payPageUrl, buildAgreementBody, validateSecondaries, promoState, promoSellable, offerWords, slotCutoff, promoOn, promoOver, detroitDate, agreementOutcome, buildProspectBody, prospectOutcome, abcSaidYes, definiteRefusal,
  AgreementInputError, PAY_TYPE_CARD, PAY_TYPE_BANK, hasRecurring, SUPPORTED_FIELDS, planSummary, isPromoPlan, sellablePlan, clubAllows, allowedEntry, isInsurancePlan, ALLOWED_PLANS, NEW_YEAR_2027, NEW_YEAR_OFFERS, promoFor, minAgeOf, ageOn, campaignFor, readHeard,
  onlineSalesperson, withServerFields, abcGetOnce, agreementSwitches, sandboxOn, sandboxReachable, sandboxKeyOk, sandboxWritesOn, noCardPlan, feeOff, freqOff, kindOff, kindSwitchedOff,
  priceOff, priceOffLog, previewSite, feeDateRangeOffRaw, CapReached, setAbcMeter, SANDBOX_CLUB_IDS,
} from './abc.js';
import { termEndKnown, payOf, pifRenewalMonthly, priceRows, feeParts, FAMILY_ADULT_STOP_LINE, saleValue, keyTerms, memberEmailText, termsVersion, TERMS_LABEL, money, planTitle, peopleCheck, isFamilyPlan, fullName, passName, nameLine, nameForAbc } from './join-flow.mjs';   // shared with the page (src/lib/join-flow.mjs re-exports it)
import { sourceLabel } from './lead.js';
import { startAttempt, finishAttempt, saveReplyRecord, claimProspect, saveProspectResult,saveNoteResult, saveMetaResult, sendMetaPurchase, claimMetaSend, readPlanCache, readPlanCacheMaxAge, writePlanCache,
  readCounter, recentSimilar, staleAttempts, markReconciled, opaqueSaleId, bump, bumpBelow, visitorKey, alertStaff, sendMemberConfirm, saveEmailResult, cleanTracking, sourceNote, adsUploadOk, unsentConfirms, CONFIRM_TRIES,
  newPassCode, startDeskPass, startOfferPass, offerTaken, readDeskPass, alertDeskPass, sendDeskPassEmail, sendMetaRegistration, offerSpot, alertOfferCount } from './joinstore.js';

const on = (env, k) => env[k] === 'true';
const live = (env) => Boolean(env.ABC_APP_ID && env.ABC_APP_KEY) && !on(env, 'ABC_MOCK');
const json = (status, data) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});
const CACHE_SECONDS = 600;   // every ABC request is a billed hit (prep/54); plans change rarely, hashes are never cached
const MAX_BODY = 20000;

// The LIVE site never serves ABC's sandbox club (CTO lock): true when a request names it, in the address or the body.
// Used by production before handleJoin runs, whatever the settings say: deploy/worker.js (production Worker,
// deploy/deploy-live.py) and functions/api/join (the Pages version). The sandbox exists only on the test site's Worker.
export async function namesSandbox(request) {
  let url; try { url = new URL(request.url); } catch { return false; }
  if (SANDBOX_CLUB_IDS.includes(String(url.searchParams.get('club') || ''))) return true;
  if (request.method !== 'POST' || !request.body) return false;
  try {
    const text = await request.clone().text();
    if (text.length > MAX_BODY) return false;   // refused by handleJoin anyway
    const b = JSON.parse(text);
    return Boolean(b && typeof b === 'object' && SANDBOX_CLUB_IDS.includes(String(b.club || '')));
  } catch { return false; }
}
// Requests per visitor per hour, by step.
// prospect (the front desk pass, CTO 2026-12-27): 60 an hour for every request, replays included, counted before the
// pass is looked up; NEW passes have their own caps on top (PASS_PER_HOUR, PASS_PER_DAY). Generous because people
// signing up on a gym's Wi-Fi share one address.
const VISITOR_LIMITS = { plans: 60, terms: 60, paypage: 20, agreement: 5, prospect: 60 };
export const PASS_PER_HOUR = 10;
export const PASS_PER_DAY = 20;

// The sandbox club (9003) exists only when sandboxOn(env, request): the test site's host, JOIN_PREVIEW and
// JOIN_SANDBOX. Otherwise it's unknown.
function clubFrom(v, env, request) {
  const n = String(v || '');
  const k = CLUBS[n] ? n : Object.keys(CLUBS).find((c) => CLUBS[c].id === n) || null;
  if (k && CLUBS[k].sandbox && !sandboxOn(env, request)) return null;
  return k;
}
// The refusal for a club the request may not use. The sandbox club with its switches on and the test host but without
// the key (CTO key gate): 404, as if it didn't exist. Everything else: 400 club.
function noClub(v, env, request, error = 'club') {
  const n = String(v || '');
  const k = CLUBS[n] ? n : Object.keys(CLUBS).find((c) => CLUBS[c].id === n) || null;
  if (k && CLUBS[k].sandbox && sandboxReachable(env, request) && !sandboxKeyOk(env, request)) return json(404, { error: 'not_found' });
  return json(400, { error });
}

// Today in Detroit. JOIN_TEST_DATE is honored only on the preview Worker (JOIN_PREVIEW), never on hypeathletics.org.
// The date for the New Year offer gate ONLY (preview may set JOIN_TEST_DATE). Counters, the ABC daily cap and the
// purge always use the real date (detroitDate() or new Date()).
function todayFor(env) {
  if (on(env, 'JOIN_PREVIEW') && /^\d{4}-\d{2}-\d{2}$/.test(env.JOIN_TEST_DATE || '')) return env.JOIN_TEST_DATE;
  return detroitDate();
}

// The ABC daily cap (a spend ceiling: every ABC request is billed).
const abcCap = (env) => Number(env.ABC_DAILY_CAP) || 1500;
// The last calls of the day's cap kept for sales (CTO: 200 of 1500); plan refreshes stop before them (the step-level
// checks in loadPlansCached and refreshPlanLists).
const saleReserve = (env) => Math.min(Number(env.ABC_SALE_RESERVE) || 200, abcCap(env));
const abcKey = () => `abc:${detroitDate()}`;

// The count itself (CTO, 2026-12-18): server/abc.js calls this right before every real ABC fetch, retries included,
// so the cap counts every billed hit, once. A read is a conditional +1 held to the full cap (no row at the cap: not
// counted, not fetched); a write is an unconditional +1 and is never refused here. No database: not counted (abc.js
// then refuses a read and lets a write through with a log line).
export async function meterAbc(env, { write }) {
  const db = env && env.JOIN_DB;
  if (!db) return false;
  if (write) { await bump(db, abcKey()); return true; }
  return (await bumpBelow(db, abcKey(), abcCap(env))) !== null;
}
setAbcMeter(meterAbc);

// The step-level gate (counts nothing; the fetch counts): today's cap already reached, so stop before the step starts.
// For a sale this runs before any record or lock exists (CTO).
async function abcBudget(env) {
  const used = await readCounter(env.JOIN_DB, abcKey());
  if (used >= abcCap(env)) throw new CapReached();
}
const get = (env, club, path) => abcGet(env, club, path);

async function cached(key, fn) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const req = new Request(`https://join-cache.internal/${key}`);
  if (cache) { const hit = await cache.match(req); if (hit) return hit.json(); }
  const data = await fn();
  if (cache && data && !data.error) {
    await cache.put(req, new Response(JSON.stringify(data), { headers: { 'cache-control': `max-age=${CACHE_SECONDS}` } }));
  }
  return data;
}

// Raw plan detail from ABC (includes planValidation). Server use only.
// The test Worker only (JOIN_PREVIEW): a New Year plan id is read with ignorePlanAvailabilityWindow=true, so the test
// site sees HYPE's plans before they start on 2027-01-01 (ABC spec: "return all active plans - including those from the
// past and future"). Never on the real site, where those plans are read only inside their own dates.
// The real site too while the offer is on (2026-12-27): ABC starts those plans on 2027-01-01 and leaves them out before
// that day without this flag. A read only; no agreement is ever made with one (sellablePlan).
const windowFlag = (env, club, planId) => (promoIdsFor(club, env).includes(planId) ? '?ignorePlanAvailabilityWindow=true' : '');
async function planDetail(env, club, planId) {
  if (!live(env)) return SAMPLE.detail[planId] || null;
  const r = await get(env, club, `/clubs/plans/${encodeURIComponent(planId)}${windowFlag(env, club, planId)}`);
  return r.ok && r.body ? r.body.paymentPlan || null : null;
}

// The club's current online plans, as ABC lists them (shared in D1 for 60 minutes). Each carries `summary`: what the review
// screen shows, sent back with the sale so any change stops it.
// A short, safe label for an error (letters, digits and _ only): D1 error text about the plan table, never member data.
const errReason = (e) => String((e && e.message) || 'unknown').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 60);

// The cached list, then what the server itself fills (the online salesperson, if set). Applied on every read, so a
// change to JOIN_SALESPERSON_MAP takes effect at once, never waiting on the plan cache.
async function loadPlans(env, club) {
  const got = await loadPlansCached(env, club);
  // staleReason is internal (the scheduled refresh's); it never reaches a reply.
  const d = got && typeof got === 'object' && 'staleReason' in got ? (({ staleReason, ...rest }) => rest)(got) : got;
  // A saved list may be older than the current gym list (e.g. a plan withdrawn since, server/abc.js WITHDRAWN_PLANS):
  // every row is re-checked against it here, the same rule as a fresh read, before any reply or off-list is built from it.
  return d && Array.isArray(d.plans) ? { ...d, plans: d.plans.filter((p) => p && (clubAllows(club, p) || isPromoPlan(p))).map((p) => withServerFields(p, env, club)) } : d;
}

// The plan ids one ABC read of a gym asks for: its listed plans plus the New Year plan ids, at most 24. The New Year
// ids only while the offer is switched on for this Worker (the real site: `enabled`; the test Worker: JOIN_PREVIEW and
// `previewEnabled`), so the real site spends no ABC call on them while it is off. On the real site also not after the
// offer's last day: every read is billed.
// One read costs 1 + this many ABC calls (/clubs and each plan).
// Each gym has its own offer (promoFor), so one gym's switch never costs a read at the other.
const inPromoDates = (promo, env) => { const t = todayFor(env || {}); return (!promo.start || t >= promo.start) && !promoOver(promo, t); };
const promoIdsFor = (club, env) => (promoOn(promoFor(club), { preview: Boolean(env && env.JOIN_PREVIEW === 'true') })
  && (Boolean(env && env.JOIN_PREVIEW === 'true') || inPromoDates(promoFor(club), env))
  ? Object.values(promoFor(club).planIds[club] || {}).filter((id) => /^[0-9a-f]{32}$/i.test(String(id))) : []);
function planIdsFor(club, env) {
  return [...new Set([...Object.keys(ALLOWED_PLANS[club] || {}), ...promoIdsFor(club, env)])].slice(0, 24);
}

async function loadPlansCached(env, club, { force = false } = {}) {
  // Only the plans on this gym's list (ALLOWED_PLANS in server/abc.js), each with its tab, age rule and summary.
  const withSummary = (plans) => plans.filter((p) => clubAllows(club, p) || isPromoPlan(p))
    .map((p) => { const e = allowedEntry(club, p.planId) || {}; return { ...p, tab: e.tab || null, minAge: e.minAge || null, summary: planSummary(p) }; });
  if (!live(env)) {
    return { sample: true, settings: clubSettings(SAMPLE.club), plans: withSummary(SAMPLE.plans.map((p) => normalizePlan(SAMPLE.detail[p.planId])).filter(Boolean)) };
  }
  // No database (local dev): the 10-minute edge cache, as before.
  if (!env.JOIN_DB) return cached(`plans-${club}`, readPlansFromAbc);
  // Shared list in D1 (60 minutes, every Worker). It is the only shared cache for plans: the edge cache used to sit
  // in front of it and answer first (copies even outlive a deploy), so D1 was never reached and stayed empty.
  // A database error just means reading ABC; the reason is counted (join_counters plancache_err:<reason>, no
  // personal data) so a silent failure shows up.
  const note = (what) => bump(env.JOIN_DB, `plancache_${what}:${detroitDate()}`).catch(() => 0);   // real date, never the test date
  // force (the scheduled refresh): skip the saved copy and read ABC, with every rule below unchanged.
  if (!force) { try { const hit = await readPlanCache(env.JOIN_DB, club); if (hit) return hit; } catch (e) { await note(`err:read:${errReason(e)}`); } }
  // The last saved list, whatever its age, for VIEWING only (CTO): when ABC is down, the day's cap is reached, or
  // only the sales reserve is left. A sale still re-reads its plan and hash from ABC, so it is refused if ABC can't
  // answer (busy or abc_unavailable), never sold off this list.
  // staleReason (internal; loadPlans strips it from the /plans reply): 'budget' when ABC was not read or stopped for the
  // day's cap or the sale reserve, 'abc' when ABC's read failed. The scheduled refresh stops on 'budget' (CTO).
  const saved = async (why) => {
    await note(`stale:${why}`);
    const staleReason = why === 'abc' ? 'abc' : 'budget';
    try { const s = await readPlanCache(env.JOIN_DB, club, new Date(), { anyAge: true }); return s ? { ...s, stale: true, staleReason } : null; } catch { return null; }
  };
  // Keep the last SALE_RESERVE calls of the day's cap for sales: past that, no plan refreshes.
  let used = 0;
  try { used = await readCounter(env.JOIN_DB, `abc:${detroitDate()}`); } catch { used = 0; }
  if (used >= abcCap(env) - saleReserve(env)) { const s = await saved('reserve'); if (s) return s; throw new CapReached(); }
  let fresh;
  try { fresh = await readPlansFromAbc(); } catch (e) {
    if (e instanceof CapReached) { const s = await saved('cap'); if (s) return s; }
    throw e;
  }
  if (fresh.error) return (await saved('abc')) || fresh;
  if (!fresh.error) {
    try { await note((await writePlanCache(env.JOIN_DB, club, fresh)) ? 'write' : 'skip:hash'); }
    catch (e) { await note(`err:write:${errReason(e)}`); }
  }
  return fresh;
  async function readPlansFromAbc() {
    // Each listed plan read by id (GET /clubs/plans/{planId}); in-club plans are not in ABC's default online list.
    // Plus any New Year plan ids set for this gym (empty today); those sell only through the offer's own gate.
    const ids = planIdsFor(club, env);
    const [c, ...details] = await Promise.all([get(env, club, '/clubs'), ...ids.map((id) => planDetail(env, club, id))]);
    if (!details.some(Boolean)) return { error: 'abc_unavailable' };
    return {
      sample: false,
      settings: clubSettings(c.ok && c.body ? c.body.club : {}),
      plans: withSummary(details.filter((d) => d && d.active !== false).map(normalizePlan).filter((p) => p && p.planId)),
    };
  }
}

function clubSettings(c) {
  const o = (c && c.online) || {};
  return {
    requireNameMatch: o.ccNames ? String(o.ccNames.requireCCNameMatch) === 'true' : null,
  };
}

async function turnstileOk(request, env, token) {
  if (!env.TURNSTILE_SECRET) return false;   // write steps never run without the spam check
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token || '', remoteip: request.headers.get('CF-Connecting-IP') || '' }),
    });
    return Boolean((await r.json()).success);
  } catch { return false; }
}

// Body read as text and capped, whatever content-length says, then parsed.
async function readBody(request) {
  if (request.method !== 'POST' || !request.body) return null;
  const reader = request.body.getReader();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { try { await reader.cancel(); } catch { /* ignore */ } return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size); let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  try { const v = JSON.parse(new TextDecoder().decode(all)); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

// The member's confirmation email sender (technical reviewer, 2026-12-19, ruling D): outside the test site a real sale
// needs the Resend key and a LEAD_FROM on @hypeathletics.org ("HYPE <join@hypeathletics.org>" or the bare address);
// no fallback sender. The test site keeps its own sender.
export const HYPE_SENDER_RE = /^(?:[^<>@]*<)?[A-Za-z0-9._%+-]+@hypeathletics\.org>?$/;
export const memberEmailReady = (env, testSite) => Boolean(env && env.LEAD_RESEND_API_KEY)
  && (testSite === true || HYPE_SENDER_RE.test(String((env && env.LEAD_FROM) || '').trim()));
// Pay in full online: off unless JOIN_PIF_ENABLED is "true".
export const pifEnabled = (env) => Boolean(env && env.JOIN_PIF_ENABLED === 'true');
// Card for the monthly dues on a second Pay Page pass (technical reviewer, 2026-12-21, after the live "0106" replies):
// off unless JOIN_CARD_DRAFT_SECOND_PASS is exactly "true". The page is told through /plans settings.
export const cardDraftSecondPass = (env) => Boolean(env && env.JOIN_CARD_DRAFT_SECOND_PASS === 'true');
// Safety net (2026-12-27; writes to HYPE's ABC, so on only with Jamal's go): after a DEFINITE refusal of the sale
// (server/abc.js PROSPECT_ON_REFUSAL, definiteRefusal), add the person to ABC as a prospect, once per sale. Off unless
// JOIN_REFUSED_TO_PROSPECT is exactly "true". It never changes the sale's outcome or the visitor's screen.
export const refusedToProspect = (env) => Boolean(env && env.JOIN_REFUSED_TO_PROSPECT === 'true');

// The prospect try for one refused sale: claim the row (once per tx), then the daily cap gate, then one POST
// /prospects with exactly the fields the prospect endpoint sends (buildProspectBody: names, email, mobile, campaign;
// no card data, no Pay Page id), 8 seconds at most, never retried. Returns the state for the staff alert, or null
// when the row was already claimed. Never throws.
async function prospectAfterRefusal(env, club, tx, member, campaignId) {
  try {
    if (!(await claimProspect(env.JOIN_DB, tx))) return null;
  } catch { return null; }   // no column yet (before the migration) or no row: nothing sent
  let res = { state: 'failed', http: null, id: '' };
  try {
    await abcBudget(env);
    const r = await abcPost(env, club, '/prospects', buildProspectBody({ member, campaignId }), NOTE_TIMEOUT_MS);
    const out = (r && r.body && r.body.result) || {};
    const id = out.prospectId || out.memberId || (Array.isArray(out.prospects) && out.prospects[0] && (out.prospects[0].prospectId || out.prospects[0].memberId)) || '';
    res = { state: r && r.ok ? 'added' : r && r.timedOut ? 'timeout' : 'failed', http: r && Number.isInteger(r.http) ? r.http : null, id: String(id || '') };
  } catch (e) { res = { state: e instanceof CapReached ? 'cap' : 'failed', http: null, id: '' }; }
  try { console.log('join-prospect', JSON.stringify({ club, state: res.state, http: res.http })); } catch { /* logging only */ }
  try { await saveProspectResult(env.JOIN_DB, tx, res); } catch { /* the log line stands */ }
  return res.state;
}
// The front desk pass (2026-12-27). On the real site: ABC_PROSPECTS_ENABLED and ABC_PAYPAGE_OFF "true" with
// ABC_AGREEMENTS_ENABLED off (deploy-live.py release --joining-prospects), so no card form can load. On the test site
// JOIN_DESK_PASS_PREVIEW (with JOIN_PREVIEW) shows it without any ABC write. The plans reply tells the page
// (settings.deskPass), which then goes from details straight to the pass step.
export const deskPassOn = (env) => Boolean(env) && ((on(env, 'ABC_PROSPECTS_ENABLED') && on(env, 'ABC_PAYPAGE_OFF') && !on(env, 'ABC_AGREEMENTS_ENABLED'))
  || (env.JOIN_PREVIEW === 'true' && on(env, 'JOIN_DESK_PASS_PREVIEW')));
// Meta's age rule for a pass (Jamal, 2026-12-31: sign-up completions must reach Meta; Family plans were skipped before).
// Only the person signing up is in the event, so only their age decides: known and 18 or over, or nothing is sent. Nobody
// else on the plan, no child, no count of people and no plan name is ever in it.
export const buyerMinorOrUnknown = (age) => !Number.isInteger(age) || age < 18;
// New passes per visitor (CTO, 2026-12-27): PASS_PER_HOUR in this clock hour, PASS_PER_DAY over the last 24 hourly
// counters. The salted visitor key (visitorKey, 'pass'), never the request id; counted only when allowed.
async function passBudget(env, request, now = new Date()) {
  const salt = env.JOIN_EVENT_SALT || '';
  try {
    const key = await visitorKey(request, 'pass', now, salt);
    const from = await visitorKey(request, 'pass', new Date(now.getTime() - 23 * 3600e3), salt);
    const hour = await readCounter(env.JOIN_DB, key);
    const row = await env.JOIN_DB.prepare('SELECT SUM(n) AS n FROM join_counters WHERE k >= ?1 AND k <= ?2').bind(from, key).first();
    const day = Number(row && row.n) || 0;
    if (hour >= PASS_PER_HOUR || day >= PASS_PER_DAY) return false;
    await bump(env.JOIN_DB, key);
  } catch {
    // A database error never stops a pass here; the save step below handles a database that is down.
    try { console.log('join-pass-limit-error', '{}'); } catch { /* logging only */ }
  }
  return true;
}
// ABC is written only on the real site with live keys: never on the test site.
export const abcProspectWrites = (env) => on(env, 'ABC_PROSPECTS_ENABLED') && live(env) && env.JOIN_PREVIEW !== 'true';
// What the page shows: the code, first name, gym, plan and amount due (cents). Nothing else from the row.
// The pass shows "First Last" and the email under it (Jamal, 2026-12-27). Only in this reply to the person who typed
// them: never in a URL, an event or a log line.
// people: the others' names from the saved row (a repeat of the request; the first reply has none, the page has them).
const namesOnRow = (row) => { try { return JSON.parse(row.people).people.map((p) => fullName({ firstName: p.first, lastName: p.last })); } catch { return []; } };
export const deskPassReply = (row) => ({ state: 'pass', pass: { ...(row.people ? { people: namesOnRow(row) } : {}), code: String(row.pass_code || ''), firstName: String(row.first_name || ''),
  lastName: String(row.last_name || ''), email: String(row.email || ''), club: String(row.club || ''), clubName: (CLUBS[row.club] || {}).name || '', plan: String(row.plan_name || ''), dueToday: Number(row.due_today) || 0 } });
// How long the pass reply waits to learn whether the person's email was accepted (tests shorten it).
export const PASS_EMAIL_WAIT_MS = 2500;
let passEmailWaitMs = PASS_EMAIL_WAIT_MS;
export function setPassEmailWaitForTests(ms) { passEmailWaitMs = Number.isInteger(ms) && ms > 0 && ms <= PASS_EMAIL_WAIT_MS ? ms : PASS_EMAIL_WAIT_MS; }
// The ABC prospect for a pass, then one note with the plan and amount (POST /prospects/{id}/notes, body
// { note: { text } }, ABC's "Add Prospect Notes"). No code anywhere a person reads (Jamal, 2026-12-27: "They can just go
// in there and be like, I signed up online. Great, what's your name?"). Each call on the cap, at most 8 seconds, never
// retried. Returns noted, added, no_id, failed, cap or timeout; saved on the row when the row exists. Never throws.
async function deskProspect(env, club, tx, member, campaignId, { planName, due }, rowSaved) {
  let res = { state: 'failed', http: null, id: '' };
  // ABC takes plain letters only: the name converted here, for ABC alone. A name that can't be (another alphabet) is not
  // sent: 'failed', so the staff email says to add them by hand.
  const plain = { ...member, firstName: nameForAbc(member.firstName), lastName: nameForAbc(member.lastName) };
  try {
    if (!plain.firstName || !plain.lastName) throw new Error('name');
    await abcBudget(env);
    const r = await abcPost(env, club, '/prospects', buildProspectBody({ member: plain, campaignId }), NOTE_TIMEOUT_MS);
    res = prospectOutcome(r);
  } catch (e) { res = { state: e instanceof CapReached ? 'cap' : 'failed', http: null, id: '' }; }
  let note = '';
  if (res.state === 'added') {
    try {
      await abcBudget(env);
      const n = await abcPost(env, club, `/prospects/${res.id}/notes`, { note: { text: `Signed up online. Plan: ${planName}. ${(member.others || []).length ? `Also on it: ${member.others.map((p) => nameForAbc(fullName(p)) || fullName(p)).join(', ')}. ` : ''}Due at sign-up, as shown online: ${due}. Nothing was charged online.` } }, NOTE_TIMEOUT_MS);
      note = abcSaidYes(n) ? 'added' : n && n.timedOut ? 'timeout' : 'failed';
    } catch (e) { note = e instanceof CapReached ? 'cap' : 'failed'; }
    if (note === 'added') res = { ...res, state: 'noted' };
  }
  try { console.log('join-desk-prospect', JSON.stringify({ club, state: res.state, http: res.http, note })); } catch { /* logging only */ }
  if (rowSaved) {
    try { await saveProspectResult(env.JOIN_DB, tx, res); } catch { /* the log line stands */ }
    if (note) { try { await saveNoteResult(env.JOIN_DB, tx, note); } catch { /* the log line stands */ } }
  }
  return res.state;
}
// One Month plans (General Counsel, 2026-12-17): off online until counsel passes their key terms. Off unless
// JOIN_ONE_MONTH_ENABLED is "true" (set nowhere): hidden from the plans reply, 409 on the card step and the sale.
// HOLD (General Counsel, 2026-12-17): nobody turns this on until (1) ABC is shown not to bill the recurring $40 yearly
// fee after the pass expires (the key terms say "nothing is charged after that"), (2) HYPE says whether a one-month
// buyer should owe the $40 at all, (3) counsel passes the rendered page, and (4) Jamal says go.
export const oneMonthEnabled = (env) => Boolean(env && env.JOIN_ONE_MONTH_ENABLED === 'true');
// Passed to sellablePlan and kindSwitchedOff. preview: the test site (previewSite: flag AND host), where a missing
// yearly fee only reports (CTO, 2026-12-17); it needs the request, so callers without one get the live rule.
const kindSwitches = (env, request) => ({ oneMonth: oneMonthEnabled(env), preview: previewSite(env, request) });
// Front desk pass mode's plan list and its submit (Jamal, 2026-12-27: "Whatever's in ABC is in ABC"): a plan with no
// yearly fee in ABC is listed and accepted (fee_missing only reported). Never the card step or the agreement, which
// keep kindSwitches; never /prices.
const deskSwitches = (env, request) => ({ ...kindSwitches(env, request), deskPass: deskPassOn(env) });

// What is missing before real agreements may run. Empty: ready.
export function agreementBlockers(env) {
  const miss = [];
  if (minAgeOf(env) === null) miss.push('min_age');   // Jamal sets the age rule before launch
  if (!live(env)) miss.push('abc_keys');
  if (!env.JOIN_DB) miss.push('join_db');
  if (!env.TURNSTILE_SECRET) miss.push('turnstile');
  if (!env.JOIN_ALERT_TO || !env.LEAD_RESEND_API_KEY) miss.push('staff_alerts');   // one key name (CTO, 2026-12-18)
  if (!env.JOIN_EVENT_SALT) miss.push('event_salt');   // never hash an IP or a sale id unsalted (CTO)
  return miss;
}

// The sandbox run log (test site only). What ABC answered: HTTP status, ABC's code and message (cut to 200
// characters), the key names of `result`, and whether a member id and agreement number came back, never their values.
export function replyShape(r) {
  const b = (r && r.body && typeof r.body === 'object') ? r.body : null;
  const st = (b && b.status) || {};
  const res = (b && b.result && typeof b.result === 'object') ? b.result : {};
  return {
    http: r ? r.http : null, timedOut: Boolean(r && r.timedOut),
    messageCode: String(st.messageCode || ''), message: String(st.message || '').slice(0, 200),
    resultKeys: Object.keys(res).sort(), hasMemberId: Boolean(res.memberId), hasAgreementNumber: Boolean(res.agreementNumber),
  };
}
// What ABC answered for a sign-up it did NOT create (technical reviewer, 2026-12-21, after two live sign-ups came back
// with a bare "0106" and the live site kept no log): logged as one line and kept on the join_attempts row (reply_*).
// ABC's code; its message with email-like text, ids and runs of 6 or more digits (spaces, dots, dashes, brackets and +
// between them allowed) masked, then cut to 200 characters; the result key names, sorted; the HTTP status; timedOut.
// Never names, contact details, member or agreement ids, or any value from `result`.
export const REPLY_MESSAGE_MAX = 200;
export function maskReplyText(s, max = REPLY_MESSAGE_MAX) {
  return String(s == null ? '' : s).slice(0, 2000)
    .replace(/[^\s@]+@[^\s@]+/g, '[email]')
    .replace(/\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/gi, '[id]')
    .replace(/\d(?:[\s().+-]*\d){5,}/g, '[number]')
    .slice(0, max);
}
export function replyRecord(r) {
  const b = (r && r.body && typeof r.body === 'object') ? r.body : null;
  const st = (b && b.status && typeof b.status === 'object') ? b.status : {};
  const res = (b && b.result && typeof b.result === 'object' && !Array.isArray(b.result)) ? b.result : {};
  const http = Number(r && r.http);
  return {
    // ABC's code as sent when it is only [A-Za-z0-9._-], up to 40; anything else is stored as '' (technical reviewer,
    // 2026-12-21: not masked, so a numeric code like '123456' stays readable).
    code: /^[A-Za-z0-9._-]{1,40}$/.test(String(st.messageCode ?? '')) ? String(st.messageCode) : '',
    message: maskReplyText(st.message),
    keys: Object.keys(res).filter((k) => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k)).sort().slice(0, 20).join(','),
    http: r && Number.isInteger(http) && http >= 0 && http < 1000 ? http : null,
    timedOut: r && r.timedOut ? 1 : 0,
  };
}
// What we sent: the Pay Page id format, the birthday format (digits shown as 9), the schedule names and which billing
// slots were filled. No names, contact details or ids.
export function sentShape(body) {
  const pay = (body && body.payPageBillingInfo) || null;
  const ids = pay ? Object.values(pay).flatMap((o) => Object.values(o || {})).map(String) : [];
  const bday = String(((body && body.agreementContactInfo) || {}).birthday || '');
  return {
    billing: pay ? Object.keys(pay).sort() : 'none',
    payPageIdFormat: !ids.length ? 'none' : ids.every((t) => /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(t)) ? 'dashes' : 'no dashes',
    birthdayFormat: bday ? bday.replace(/\d/g, '9') : 'none',
    schedules: Array.isArray(body && body.schedules) ? body.schedules : [],
  };
}

// Counsel's question for the sandbox run: did ABC's card page post a message back, and with which field names? The
// sandbox page counts the messages and keeps the key names only (never values); here they are cut to safe words.
export function cardPageShape(r) {
  const o = r && typeof r === 'object' ? r : {};
  const n = Number(o.messages);
  const keys = Array.isArray(o.keys) ? o.keys.map(String).filter((k) => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k)).slice(0, 20) : [];
  return { messages: Number.isInteger(n) && n >= 0 && n < 1000 ? n : null, keys: [...new Set(keys)].sort() };
}

export const AGREEMENT_TIMEOUT_MS = 25000;   // CTO, 2026-12-16; ABC has taken up to 45 s (prep/54), so slow ones become 'check'
const NOTE_TIMEOUT_MS = 8000;   // the ABC note runs after the reply; the CTO's limit is 10 s

// GET /api/join/version (CTO, 2026-12-18): which build answers, for the deploy's check that the new Worker is the one
// serving. Answered before every switch (JOIN_ENABLED, the salt, the database), with no ABC call and no database
// read, never cached. build is the commit id the deploy set (JOIN_BUILD_ID, the full 40-character hash), else ""
// (the deploy's check fails on ""). Its x-abc-calls is always 0.
export const BUILD_ID_RE = /^[0-9a-f]{40}$/;
// termsVersion: the key-terms wording version this Worker accepts (server/join-flow.mjs), for deploy-live.py
// --joining-on, which refuses unless it equals the build stamp's (the page and the Worker agree).
async function versionReply(request, env) {
  const id = String((env && env.JOIN_BUILD_ID) || '');
  const res = request.method === 'GET' || request.method === 'HEAD' ? json(200, { build: BUILD_ID_RE.test(id) ? id : '', termsVersion: await termsVersion() }) : json(405, { error: 'method' });
  res.headers.set('x-abc-calls', '0');
  return res;
}

// ctx: the Worker or Pages Function context, for waitUntil (work that finishes after the reply). Optional in tests.
// Every reply carries x-abc-calls: the ABC fetches THIS request made (server/abc.js raises env.abcTally right before
// each one, the same moment the daily cap counts it), as a bare integer, nothing else (CTO: no gym, timing or error
// detail). Each request gets its own copy of env holding its own tally. Work handed to waitUntil after the reply (the
// note) is not in the header; the cap still counts it.
export async function handleJoin(request, env, action, ctx) {
  if (action === 'version') return versionReply(request, env);
  const tally = { n: 0 };
  const res = await handleJoinCounted(request, { ...env, abcTally: tally }, action, ctx);
  const out = new Response(res.body, res);   // a fresh copy, so its headers can always be set
  out.headers.set('x-abc-calls', String(tally.n));
  return out;
}

async function handleJoinCounted(request, env, action, ctx) {
  if (!on(env, 'JOIN_ENABLED')) return json(404, { error: 'not_found' });
  // Live ABC or a database means IPs and sale ids get hashed: refuse without the secret salt (CTO), never unsalted.
  if ((live(env) || env.JOIN_DB) && !env.JOIN_EVENT_SALT) return json(503, { error: 'not_configured' });
  if (live(env) && !env.JOIN_DB) return json(503, { error: 'not_configured' });   // no cap, no limits: no ABC calls
  // The card paths shut, answered before anything else (CTO, 2026-12-27; the --joining-prospects release probes):
  // no counter, no row, no lock, no Turnstile, no ABC call. The same answers the steps give further on.
  if (action === 'paypage' && on(env, 'ABC_PAYPAGE_OFF')) return json(503, { error: 'paypage_not_ready' });
  if (action === 'agreement' && !on(env, 'ABC_AGREEMENTS_ENABLED') && !sandboxWritesOn(env)) return json(503, { error: 'not_enabled' });
  try {
    if (env.JOIN_DB && VISITOR_LIMITS[action]) {
      const n = await bump(env.JOIN_DB, await visitorKey(request, action, new Date(), env.JOIN_EVENT_SALT || ''));
      if (n > VISITOR_LIMITS[action]) return json(429, { error: 'slow_down' });
    }
    return await route(request, env, action, ctx);
  } catch (e) {
    if (e instanceof CapReached) return json(503, { error: 'busy' });
    throw e;
  }
}

// The plans the checkout lists: none whose fee, billing frequency or kind is off, none switched off, and New Year
// plans only while their offer runs. One copy, used by /plans and /prices, so a page can't quote a plan /join/ hides.
function listedPlans(env, plans, { off, offFreq, offKind, offPrice = [], offered }) {
  const offIds = new Set([...off, ...offFreq, ...offKind, ...offPrice].map((x) => x.planId));
  return plans.filter((p) => !offIds.has(p.planId) && !kindSwitchedOff(p, kindSwitches(env)) && (!isPromoPlan(p) || offered.has(p.planId)));
}

// How old a saved plan list may be and still give prices on the in-page join tools: 24 hours, preview and live
// (CTO, 2026-12-17). Older, or no readable save time: no price.
const PRICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PRICE_CACHE_SECONDS = 300;
const PRICE_EMPTY_CACHE_SECONDS = 30;   // an answer with no prices
const PRICE_CLUBS = ['9554', '9553'];   // HYPE's two gyms, exactly; the sandbox and anything else get 400

// GET /api/join/prices?club=9554 (CTO, 2026-12-17): what the in-page join tools quote. It reads only the plan list
// the checkout already saved in D1 and NEVER calls ABC; no saved list (or one older than 24 hours) means no prices,
// and the page shows none. Not counted per visitor: a page view writes nothing.
async function pricesFor(env, club, now = new Date(), request = null) {
  const info = CLUBS[club];
  if (!info || !info.online) return { club, prices: [] };
  let data = null;
  if (!live(env)) data = await loadPlansCached(env, club);   // sample plans, no ABC call
  else {
    try { data = await readPlanCacheMaxAge(env.JOIN_DB, club, PRICE_MAX_AGE_MS, now); } catch { data = null; }
  }
  if (!data || data.error || !Array.isArray(data.plans)) return { club, prices: [] };
  // A saved list can be up to 24 hours old, older than a deploy that changed the rules (CTO): this gym's list is
  // applied again, so a plan taken off ALLOWED_PLANS is never quoted from an older save. Then the fields the server
  // adds on every read (as loadPlans does for /plans), so "can /join/ sell it" is decided the same.
  data = { ...data, plans: data.plans.filter((p) => p && (clubAllows(club, p) || isPromoPlan(p))).map((p) => withServerFields(p, env, club)) };
  const offOf = (fn, k) => data.plans.map((p) => ({ planId: p.planId, [k]: fn(p) })).filter((x) => x[k].length);
  const promo = promoState(data.plans, club, todayFor(env), undefined, { preview: previewSite(env, request) });
  const offered = new Set(promo.active ? promo.offers.map((o) => o.planId).filter(Boolean) : []);
  const plans = listedPlans(env, data.plans, { off: offOf(feeOff, 'fees'), offFreq: offOf(freqOff, 'freq'), offKind: offOf(kindOff, 'kind'), offPrice: offOf((p) => priceOff(p, club, undefined, kindSwitches(env, request)), 'price'), offered })
    .filter((p) => !offered.has(p.planId));   // the regular card, as /join/ shows it under any offer card
  // A due-today line name not on the known list (KNOWN_TODAY_LINES) is logged for review, server side only: the
  // reply never carries it, and that plan's enrollment fee is shown without an amount (counsel).
  const unknownLines = [...new Set(plans.flatMap((p) => feeParts(p).unknown))].map((n) => n.slice(0, 80));
  if (unknownLines.length) { try { console.log('join-today-line-unknown', JSON.stringify({ club, names: unknownLines })); } catch { /* logging only */ } }
  return { club, prices: priceRows(plans, { pif: pifEnabled(env) }) };
}

// The New Year offer as the page and the home banner show it (Jamal, 2026-12-27: online only, the first 100).
//   open   its plans can be picked: { title, tag, line, feeLine, payLine, finePrint, accessLine (Wayne only), offers:[{ key, name, priceLine, planId }] }
//   full   every slot is taken: title and the closed line. Checked again by the claim itself (startOfferPass).
//   ended  after its last day, for an offer that has one (the New Year offer has none).
//   off    not switched on, another gym, not pass mode, no plan in ABC matches, or the count can't be read (closed).
// open: planId -> the plan as sold. Never calls ABC: `plans` is the list the caller already has.
async function limitedOffer(env, club, request, plans) {
  const none = (offer) => ({ offer, open: new Map() });
  const promo = promoFor(club); const g = deskSwitches(env, request); const today = todayFor(env); const w = offerWords(promo);
  if (!g.deskPass || !promoOn(promo, g) || !promo.clubs.includes(club)) return none({ state: 'off' });
  if (promoOver(promo, today)) return none({ state: 'ended', title: promo.title, message: w.ended });
  const open = new Map(promoSellable(plans, club, today, promo, g)
    .map((o) => [o.planId, sellablePlan(plans, o.planId, club, today, promo, g)]).filter(([, p]) => p));
  if (!open.size) return none({ state: 'off' });
  let taken;
  try { taken = await offerTaken(env.JOIN_DB, promo.id, slotCutoff(promo)); } catch { return none({ state: 'off' }); }
  if (taken >= promo.limit) return none({ state: 'full', title: promo.title, message: w.full });
  const planOf = (key) => ([...open.values()].find((p) => p.offerKey === key) || {}).planId || null;
  return { open, offer: { state: 'open', title: promo.title, tag: w.tag, line: w.line, feeLine: w.fee, payLine: w.pay, finePrint: promo.finePrint, ...(promo.access ? { accessLine: promo.access } : {}),
    offers: promo.offers[club].map((o) => ({ key: o.key, name: o.name, priceLine: o.priceLine, planId: planOf(o.key) })) } };
}
const OFFER_CACHE_SECONDS = 30;

async function route(request, env, action, ctx) {
  const url = new URL(request.url);

  // GET /api/join/offer: for the home banner. The state and, when full, its line; no plans, no count. Reads the saved plan
  // list and one count, never ABC; one edge copy per site for 30 seconds, so a busy home page costs the database little.
  // No club: Dearborn Heights. ?club=9553: Wayne's own offer, with its own edge copy. Anything else: 400.
  if (action === 'offer') {
    if (request.method !== 'GET') return json(405, { error: 'method' });
    const asked = url.searchParams.getAll('club');
    const club = asked.length ? asked[0] : NEW_YEAR_2027.clubs[0];
    if (asked.length > 1 || !NEW_YEAR_OFFERS.some((o) => o.clubs.includes(club))) return json(400, { error: 'club' });
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const host = /^[a-z0-9.-]{1,100}(:\d{1,5})?$/.test(url.host.toLowerCase()) ? url.host.toLowerCase() : 'unknown-host';
    const key = new Request(`https://join-cache.internal/offer/${host}${club === NEW_YEAR_2027.clubs[0] ? '' : `/${club}`}`);
    if (cache) { const hit = await cache.match(key); if (hit) return hit; }
    let saved = null;
    try { saved = env.JOIN_DB ? await readPlanCache(env.JOIN_DB, club, new Date(), { anyAge: true }) : null; } catch { saved = null; }
    const plans = saved && Array.isArray(saved.plans) ? saved.plans.map((p) => withServerFields(p, env, club)) : [];
    const { offer } = await limitedOffer(env, club, request, plans);
    const res = new Response(JSON.stringify({ state: offer.state, ...(offer.state === 'full' ? { message: offer.message } : {}) }), {
      status: 200, headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${OFFER_CACHE_SECONDS}` } });
    if (cache) await cache.put(key, res.clone());
    return res;
  }

  if (action === 'prices') {
    if (request.method !== 'GET') return json(405, { error: 'method' });
    const raw = url.searchParams.getAll('club');
    if (raw.length !== 1 || !PRICE_CLUBS.includes(raw[0])) return json(400, { error: 'club' });
    const club = raw[0];
    // One edge-cache entry per site and gym, whatever else is in the address, so query junk can't fill the cache and
    // a test-site answer can never be served on the live site (CTO): the host is part of the key.
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const host = /^[a-z0-9.-]{1,100}(:\d{1,5})?$/.test(url.host.toLowerCase()) ? url.host.toLowerCase() : 'unknown-host';
    const key = new Request(`https://join-cache.internal/prices/${host}/${club}`);
    if (cache) { const hit = await cache.match(key); if (hit) return hit; }
    // An empty answer (no saved list yet, e.g. right after a plan-cache version bump) is kept only briefly, so it
    // fixes itself as soon as /join/ saves a list (CTO, 2026-12-17).
    const body = await pricesFor(env, club, new Date(), request);
    const maxAge = Array.isArray(body.prices) && body.prices.length ? PRICE_CACHE_SECONDS : PRICE_EMPTY_CACHE_SECONDS;
    const res = new Response(JSON.stringify(body), {
      status: 200, headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}` },
    });
    if (cache) await cache.put(key, res.clone());
    return res;
  }

  // GET /api/join/plans?club=9554
  if (action === 'plans') {
    if (request.method !== 'GET') return json(405, { error: 'method' });
    const club = clubFrom(url.searchParams.get('club'), env, request);
    if (!club) return noClub(url.searchParams.get('club'), env, request);
    const info = CLUBS[club];
    if (!info.online) return json(200, { club, clubName: info.name, blocked: info.blockedReason || 'closed', plans: [] });
    const data = await loadPlans(env, club);
    if (data.error) return json(502, { error: data.error });
    // The limited offer (limitedOffer): while it is open its plans are listed too, each with offerKey, so the page keeps them
    // out of the regular cards; full, ended or off, none is.
    const g = deskSwitches(env, request);   // pass mode: no-yearly-fee plans listed (deskSwitches)
    const { offer, open } = await limitedOffer(env, club, request, data.plans);
    const offered = new Set(open.keys());
    // A plan whose ABC fee isn't on counsel's exact list is left out, and named in feeOff and the Worker log so a
    // renamed fee in ABC can't empty the page silently (General Counsel, 2026-12-16).
    const off = data.plans.map((p) => ({ planId: p.planId, name: p.name, fees: feeOff(p) })).filter((x) => x.fees.length);
    if (off.length) { try { console.log('join-fee-off', JSON.stringify({ club, off })); } catch { /* logging only */ } }
    // Monthly only (CTO and counsel, 2026-12-17): any other billing frequency is left out, named in freqOff, logged.
    const offFreq = data.plans.map((p) => ({ planId: p.planId, name: p.name, freq: freqOff(p) })).filter((x) => x.freq.length);
    if (offFreq.length) { try { console.log('join-freq-off', JSON.stringify({ club, off: offFreq })); } catch { /* logging only */ } }
    // Plan kind from the name must agree with ABC's open-or-fixed term (counsel, 2026-12-16 23:17): named in kindOff, logged.
    const offKind = data.plans.map((p) => ({ planId: p.planId, name: p.name, kind: kindOff(p) })).filter((x) => x.kind.length);
    if (offKind.length) { try { console.log('join-kind-off', JSON.stringify({ club, off: offKind })); } catch { /* logging only */ } }
    // Price guard (CTO, 2026-12-17): ABC's dues must equal the site's typed price (server/abc.js EXPECTED), and never
    // under $5 a month. Left out, named in priceOff (ids and reasons), and logged with the numbers (cents, no person).
    // A missing yearly fee (fee_missing) takes a plan off outside the preview; on the preview it stays listed and is only
    // reported (report: ['fee_missing']), in the reply and the log (CTO, 2026-12-17). The same for not_open (OPEN_PLANS).
    const priceAll = data.plans.map((p) => priceOffLog(p, club, g)).filter((x) => x.reasons.length || x.report);
    if (priceAll.length) { try { console.log('join-price-off', JSON.stringify({ club, off: priceAll })); } catch { /* logging only */ } }
    const offPrice = priceAll.filter((x) => x.reasons.length);
    // noCard: a sandbox plan that bills nothing goes from details straight to the sale, with no card step.
    const plans = listedPlans(env, data.plans, { off, offFreq, offKind, offPrice, offered }).map((p) => open.get(p.planId) || p).map((p) => (noCardPlan(club, p) ? { ...p, noCard: true } : p));
    // minAge: the site's own age rule (JOIN_MIN_AGE), not ABC's ("1 and under" at both gyms).
    return json(200, { club, clubName: info.name, ...data, settings: { ...data.settings, minAge: minAgeOf(env), pifEnabled: pifEnabled(env), cardDraftSecondPass: cardDraftSecondPass(env), deskPass: deskPassOn(env) && !info.sandbox }, plans, offer, feeOff: off, freqOff: offFreq, kindOff: offKind, priceOff: priceAll.map((x) => ({ planId: x.planId, reasons: x.reasons, ...(x.report ? { report: x.report } : {}) })) });
  }

  // (GET /api/join/terms, ABC's online agreement text, was removed 2026-12-19: the agreement is signed in store.)

  const body = await readBody(request);
  if (!body) return json(400, { error: 'input' });
  const club = clubFrom(body.club, env, request);
  if (!club) return noClub(body.club, env, request);
  if (!CLUBS[club].online) return json(400, { error: 'club' });

  // POST /api/join/paypage: ABC's Pay Page address, built from HYPE's ppsId (ABC sent it 2026-12-16; one for both
  // clubs). Loading the page charges nothing. ABC_PAYPAGE_OFF="true" hides it again.
  if (action === 'paypage') {
    if (on(env, 'ABC_PAYPAGE_OFF')) return json(503, { error: 'paypage_not_ready' });
    // The plan is still open online, checked BEFORE the card step (General Counsel, 2026-12-16), so nobody enters a
    // card for a plan they can't buy. From the shared plan list; if that list can't be read, the card step goes
    // ahead and the agreement call checks again (the backstop).
    if (body.planId !== undefined) {
      const pid = String(body.planId || '');
      if (!/^[0-9a-f]{32}$/i.test(pid)) return json(400, { error: 'plan' });
      let list = null;
      try { list = await loadPlans(env, club); } catch { list = null; }
      if (list && !list.error && Array.isArray(list.plans) && !sellablePlan(list.plans, pid, club, todayFor(env), undefined, kindSwitches(env, request))) return json(409, { error: 'plan_unavailable' });
    }
    const u = payPageUrl(env.ABC_PPS_ID, body.accountTypes);
    return u ? json(200, { url: u }) : json(502, { error: 'paypage_unavailable' });
  }

  // POST /api/join/agreement: create the membership. One attempt only, never retried.
  if (action === 'agreement') {
    // A sandbox club sells only with JOIN_SANDBOX_WRITES; HYPE's gyms only with ABC_AGREEMENTS_ENABLED (CTO). During the
    // sandbox test the second stays off, so 9553 and 9554 answer not_enabled with no ABC call.
    const writesOn = CLUBS[club].sandbox ? sandboxWritesOn(env) : on(env, 'ABC_AGREEMENTS_ENABLED');
    if (!writesOn || agreementBlockers(env).length) return json(503, { error: 'not_enabled' });
    // The test site: the same signal the key terms box and the member email use (JOIN_PREVIEW; the page uses its
    // build's preview flag; both are false on the real site, where deploy-live refuses JOIN_PREVIEW).
    const testSite = env.JOIN_PREVIEW === 'true';
    // The member's confirmation email must be able to go out from HYPE's own address (ruling D), before any ABC call.
    if (!memberEmailReady(env, testSite)) return json(503, { error: 'not_enabled' });
    // Sign-in-store gate (technical reviewer, 2026-12-19, ruling A): the box was ticked, and the page showed THIS
    // release's key-terms wording. Otherwise 409 before any ABC call; nothing is created or charged.
    const termsShown = await termsVersion();
    if (body.agreed !== true || String(body.termsVersion || '') !== termsShown) return json(409, { error: 'terms_changed' });
    if (!(await turnstileOk(request, env, body.turnstile))) return json(403, { error: 'verify' });
    const planId = String(body.planId || '');
    if (!/^[0-9a-f]{32}$/i.test(planId)) return json(400, { error: 'plan' });
    let tx = normalizeTransactionId(body.payment && body.payment.transactionId);
    // No card step only for a sandbox plan that bills nothing (checked below, once the plan is read).
    if (!tx && !CLUBS[club].sandbox) return json(400, { error: 'payment' });
    // A Pay Page transaction comes with ABC's paymentType, exactly "Credit Card" or "Bank Account" (technical reviewer,
    // 2026-12-21): anything else is refused here, before any record or ABC call. buildAgreementBody checks it again.
    // A refusal echoes the value received ("got", String, cut to 40) and logs it once with the gym only (technical
    // reviewer, 2026-12-21), so a spelling ABC sends that we don't expect is seen at once. The page never shows "got".
    const payTypeRefused = (which, value) => {
      const got = String(value).slice(0, 40);
      try { console.log('join-paytype-refused', JSON.stringify({ club, got, which })); } catch { /* logging only */ }
      return json(400, { error: which === 'draft' ? 'draft_payment_type' : 'payment_type', got });
    };
    const payment = (body.payment && typeof body.payment === 'object') ? body.payment : {};
    if (tx && ![PAY_TYPE_CARD, PAY_TYPE_BANK].includes(String(payment.paymentType ?? ''))) return payTypeRefused('payment', payment.paymentType);

    // Only a plan in the club's current online list, and a New Year plan only inside its dates.
    const list = await loadPlans(env, club);
    if (list.error) return json(502, { error: list.error });
    // Pay in full: only with JOIN_PIF_ENABLED on, and with the group's month-to-month renewal price known. Otherwise
    // it isn't offered on the page, and isn't sold either. Checked before the list check so the switch refuses for its
    // own reason; with the switch on, the price guard below still refuses it (CTO, 2026-12-17: fail closed).
    const inList = list.plans.find((x) => x.planId === planId);
    if (inList && payOf(inList) === 'pif' && (!pifEnabled(env) || pifRenewalMonthly(list.plans, inList) == null)) return json(409, { error: 'needs_staff' });
    const listed = sellablePlan(list.plans, planId, club, todayFor(env), undefined, kindSwitches(env, request));
    if (!listed) return json(409, { error: 'plan_unavailable' });
    // JOIN_CARD_DRAFT_SECOND_PASS on, an amount due today and monthly dues: the monthly dues need their own (second)
    // Pay Page transaction. Without one: draft_needed, from the saved plan list, before the fresh plan read, any record
    // or any POST. buildAgreementBody checks it again on the fresh plan.
    if (cardDraftSecondPass(env) && tx && ((listed.dueToday && listed.dueToday.total) || 0) > 0 && hasRecurring(listed) && !payment.draft) return json(400, { error: 'draft_needed' });

    // Fresh plan and hash right before the sign-up (never cached, never taken from the browser).
    const raw = await planDetail(env, club, planId);
    const plan = withServerFields(normalizePlan(raw), env, club);
    if (!plan || raw.planValidation === undefined || raw.planValidation === null) return json(502, { error: 'abc_unavailable' });
    // Price guard on the fresh read (CTO, 2026-12-17): if ABC's dues no longer equal the site's typed price (or are under
    // $5), the plan is no longer offered online. plan_unavailable WITHOUT the plan, so a changed price is never put in
    // front of the person as "the new numbers"; nothing is created and nothing is charged.
    // Also the yearly fee and ABC's fee dates against the real day (fee_date_range, every fee name here, the January 1
    // fee included; counsel, 2026-12-17). fee_missing is ENFORCED here on every host, the test site included (CTO,
    // 2026-12-17): a real HYPE agreement is never created for a plan with no yearly fee, whatever the write switches
    // say. Only the listing and the pay page report it on the test site. The sandbox club is unaffected (priceChecks).
    // not_open (OPEN_PLANS) is enforced here the same way, on every host (technical reviewer, 2026-12-19).
    const g = { preview: false };
    const staleFee = !CLUBS[club].sandbox && feeDateRangeOffRaw(raw, detroitDate(new Date()));
    if (priceOff(plan, club, undefined, g).length || staleFee) {
      const entry = priceOffLog(plan, club, g);
      if (staleFee && !entry.reasons.includes('fee_date_range')) entry.reasons.push('fee_date_range');
      try { console.log('join-price-off', JSON.stringify({ club, off: [entry], at: 'sale' })); } catch { /* logging only */ }
      return json(409, { error: 'plan_unavailable' });
    }
    if (plan.fields.unknownRequired.length || plan.secondaryFields.unknownRequired.length) return json(409, { error: 'needs_staff' });
    // The page only offers plans whose end-of-term terms are known (src/lib/join-flow.mjs termEndKnown); the server
    // refuses the others too, so a hand-made request can't buy one.
    if (!termEndKnown(plan)) return json(409, { error: 'needs_staff' });
    // Sandbox, no card: only a plan that bills nothing. Our record still needs a unique key, so the server makes one.
    const noBilling = !tx && noCardPlan(club, plan);
    if (!tx && !noBilling) return json(400, { error: 'payment' });
    if (noBilling) tx = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    // The person saw a summary; if anything in it changed since (amounts, dates, fees, term), show the new one.
    // Dates count too (CTO, 2026-12-16): due dates are disclosed terms, so a page that spans midnight re-confirms.
    if (String(body.shownSummary || '') !== planSummary(plan)) return json(409, { error: 'plan_changed', plan: { ...plan, summary: planSummary(plan) } });

    const v = validateMember(body.member || {}, plan.fields.required);
    if (!v.ok) return json(400, { error: 'member', fields: v.errors });
    // Under the site's minimum age: a parent or guardian signs up with them at the front desk.
    const age = ageOn(body.member && body.member.birthday, detroitDate());
    const minAge = minAgeOf(env);
    if (minAge !== null && (age === null || age < minAge)) return json(400, { error: 'too_young', minAge });
    const sec = validateSecondaries(body.secondaries, plan, 0, detroitDate());
    // Family rule (CTO, 2026-12-17): a second extra adult is not sold online; counsel's stop sentence, before any POST.
    if (sec.errors && sec.errors.secondary === 'extra_adult') return json(400, { error: 'extra_adult', message: FAMILY_ADULT_STOP_LINE });
    if (!sec.ok) return json(400, { error: 'member', fields: sec.errors });
    // Every person's date of birth, and the plan's own age rule (Senior plans: 59 and over, everyone on the plan).
    const others = (Array.isArray(body.secondaries) ? body.secondaries : []).filter((r) => r && (String(r.firstName || '').trim() || String(r.lastName || '').trim()));
    const otherAges = others.map((s) => ageOn(s && s.birthday, detroitDate()));
    if (otherAges.some((a) => a === null)) return json(400, { error: 'member', fields: { secondaryBirthday: 'birthday' } });
    const planMin = (allowedEntry(club, planId) || {}).minAge || null;
    if (planMin && [age, ...otherAges].some((a) => a === null || a < planMin)) return json(400, { error: 'plan_age', minAge: planMin });

    // Where they came from (saved by the site on their first page): one channel, and the ABC campaign it maps to.
    const source = { ...campaignFor(body.source, env), label: sourceLabel(body.source && typeof body.source === 'object' ? body.source : {}), utmCampaign: String((body.source && body.source.utm_campaign) || '').slice(0, 100) };
    // What they told us (optional). An exact match to one of HYPE's ABC campaigns wins over the automatic one.
    const heard = readHeard(body.heard);
    if (heard && heard.campaignId) source.campaignId = heard.campaignId;
    source.heard = heard ? heard.label : '';            // report name, exactly as prep/60 writes it
    source.heardOther = heard ? heard.other : '';
    let agreement;
    try {
      agreement = buildAgreementBody({
        plan, hash: raw.planValidation, member: v.member, secondaries: sec.members, addons: Array.isArray(body.addons) ? body.addons : [],
        payment: { transactionId: tx, paymentType: (body.payment || {}).paymentType, draft: (body.payment || {}).draft || undefined },
        noBilling,
        campaignId: source.campaignId,
        salesPersonId: onlineSalesperson(env, club) || undefined,   // HYPE's online salesperson, when set
        ...agreementSwitches(env),   // ABC_TX_DASHES, ABC_SEND_DUES_SCHEDULES: settled by the one real test join
        cardSecondPass: cardDraftSecondPass(env),   // JOIN_CARD_DRAFT_SECOND_PASS
      });
    } catch (e) {
      if (e instanceof AgreementInputError && e.message === 'payment_type') return payTypeRefused('payment', payment.paymentType);
      if (e instanceof AgreementInputError && e.message === 'draft_payment_type') return payTypeRefused('draft', (payment.draft || {}).paymentType);
      if (e instanceof AgreementInputError) return json(400, { error: e.message });
      throw e;
    }

    // ABC budget first (CTO): if today's cap is reached, stop here, before any record or lock exists. A gate read
    // only: the agreement POST below counts itself (server/abc.js), and a write is never refused at the fetch, so
    // nothing between the lock and the POST counts or can stop the sale.
    // No separate token check: ABC retired GET paypage/transactiondetails ("no longer active", 2026-12-16).
    await abcBudget(env);

    // Double-charge lock: one record per transaction id and per bank-draft transaction id (both UNIQUE), and one live
    // sign-up per email, club and plan a day (checked inside the same INSERT).
    // Global Privacy Control: the Sec-GPC: 1 header on this request, or the page's navigator.globalPrivacyControl.
    const gpc = request.headers.get('Sec-GPC') === '1' || Boolean(body.page && (body.page.gpc === true || body.page.gpc === '1'));
    // "Your privacy choices" opt-out: the first-party cookie hype_dns=1, read here on the server (General Counsel).
    const optOut = /(?:^|;\s*)hype_dns=1(?:;|$)/.test(request.headers.get('Cookie') || '');
    // Anyone on the agreement under 18 by date of birth (General Counsel): no ad sharing for this sale.
    const minor = [age, ...otherAges].some((a) => a !== null && a < 18);
    const insurance = isInsurancePlan(club, plan);   // General Counsel P4: insurance-paid plans are never shared
    const tracking = { source: body.source, page: body.page, gpc, optOut, minor, insurance };   // source/page cleaned in cleanTracking
    const draftTx = body.payment && body.payment.draft ? normalizeTransactionId(body.payment.draft.transactionId) : '';
    // The key terms as shown (the same function the page used) and the member email built from them, kept on our record
    // with the terms version and when they agreed, so the email can be retried word for word (ruling C and D).
    const allowedAddons = new Set(Array.isArray(body.addons) ? body.addons.map(String) : []);
    const kt = keyTerms(plan, { groupPlans: list.plans || [], chosen: plan.addons.filter((a) => !a.held && allowedAddons.has(a.name)), testSite });
    const terms = { version: termsShown, label: TERMS_LABEL, agreedAt: new Date().toISOString(), emailText: memberEmailText(kt) };
    // The Pay Page's paymentType as sent, and the accountTypes the page asked for (checked and cut in startAttempt).
    const payType = typeof (body.payment || {}).paymentType === 'string' ? body.payment.paymentType : '';
    const payAccountTypes = typeof body.accountTypes === 'string' ? body.accountTypes : '';
    const payDraftType = payment.draft && typeof payment.draft.paymentType === 'string' ? payment.draft.paymentType : '';
    const lock = await startAttempt(env.JOIN_DB, { tx, draftTx, club, planId, planName: plan.name, member: v.member, dueToday: plan.dueToday.total, source, tracking, terms, payType, payAccountTypes, payDraftType });
    if (!lock.ok) return json(202, { state: 'check', reason: lock.reason });

    // The ABC call, our record of its outcome and the staff alert are ONE promise, handed to waitUntil before it is
    // awaited (CTO, audit item 1). If the person closes the page mid-call, Cloudflare may cancel work that is not
    // under waitUntil; this keeps going for up to 30 seconds after the disconnect (Cloudflare docs, Context API:
    // "If any Promises have not settled after 30 seconds, they are canceled"). Past that, the row stays 'pending'
    // and the 15-minute follow-up check (reconcileStale) looks it up at ABC and alerts staff.
    let runShape = {};
    const settle = (async () => {
      let outcome; let r = null;
      // 25 seconds, not 60 (CTO): inside the ~30 seconds waitUntil gets after a disconnect. A time-out is 'check'.
      try {
        r = await abcPost(env, club, '/members/agreements', agreement, AGREEMENT_TIMEOUT_MS);
        runShape = replyShape(r);
        outcome = agreementOutcome(r);
      } catch { outcome = { state: 'check' }; }   // never thrown today; if it were, staff check, nobody retries
      try { await finishAttempt(env.JOIN_DB, tx, outcome); } catch { /* the alert below still goes out */ }
      // Not created (check, queued, error, plan_changed, a time-out): ABC's reply shape, masked (replyRecord), as one log
      // line and on the row. Unknown codes stay 'check' (agreementOutcome); nothing here changes the outcome.
      if (outcome.state !== 'created') {
        const rec = replyRecord(r);
        try { console.log('join-reply', JSON.stringify({ club, state: outcome.state, ...rec })); } catch { /* logging only */ }
        try { await saveReplyRecord(env.JOIN_DB, tx, rec); } catch { /* columns missing until the migration: the log line stands */ }
      }
      // JOIN_REFUSED_TO_PROSPECT: a definite refusal only (never check, queued, a time-out or a reply with ids); a
      // sandbox club only with JOIN_SANDBOX_WRITES. Before the staff alert, so the alert can say whether it was made.
      let prospect;
      if (refusedToProspect(env) && outcome.state === 'error' && definiteRefusal(r) && (!CLUBS[club].sandbox || sandboxWritesOn(env))) {
        prospect = await prospectAfterRefusal(env, club, tx, v.member, (heard || {}).campaignId || source.campaignId);
      }
      // The member's confirmation email (counsel's sign-in-store wording, 2026-12-19; ABC's own agreement email is off),
      // only for a sale ABC created, BEFORE the staff alert so the alert can say when it did not go (ruling D). Its
      // result is saved on our record; a failure is logged with no personal data, and the 15-minute follow-up retries
      // it (retryMemberConfirms, at most CONFIRM_TRIES tries in all).
      let confirm = null;
      if (outcome.state === 'created') {
        confirm = { sent: 0, status: 0 };
        try { confirm = await sendMemberConfirm(env, { to: v.member.email, text: terms.emailText, club }); } catch { confirm = { sent: 0, status: 0 }; }
        if (!confirm || confirm.sent !== 1) {
          try { console.log('join-confirm-failed', JSON.stringify({ club, status: (confirm && confirm.status) || 0, tries: 1 })); } catch { /* logging only */ }
        }
        try { await saveEmailResult(env.JOIN_DB, tx, 'confirm', confirm || { sent: 0, status: 0 }); } catch { /* columns missing until the migration: the log line stands */ }
      }
      // Staff alert next (CTO), so a slow note can never delay it. A second sign-up with another email, plan or gym
      // is allowed (CTO), but the alert flags one with the same mobile or name in the last 24 hours.
      // 'error' too (CTO): every lock release is seen by a person, with ABC's code.
      if (['created', 'queued', 'check', 'error'].includes(outcome.state)) {
        let similar = 0;
        try { similar = await recentSimilar(env.JOIN_DB, { tx, phone: v.member.cellPhone, firstName: v.member.firstName, lastName: v.member.lastName }); } catch { similar = 0; }
        let alert = { sent: 0, status: 0 };
        try {
          alert = await alertStaff(env, {
            state: outcome.state, club, clubName: CLUBS[club].name, planName: plan.name, member: v.member,
            code: outcome.code, tx, sourceLabel: source.label, heard: heard ? heard.text : '', similar,
            confirmFailed: Boolean(confirm && confirm.sent !== 1),
            ...(prospect !== undefined ? { prospect } : {}),
          });
        } catch { alert = { sent: 0, status: 0 }; }   // the follow-up check still finds an unsettled row
        // A failed alert is recorded (CTO, 2026-12-18): alert_sent 0 and Resend's status on our row, and one log line
        // with no personal data. Never retried, and it never changes the sale's outcome.
        if (!alert || alert.sent !== 1) {
          try { console.log('join-alert-failed', JSON.stringify({ club, state: outcome.state, status: (alert && alert.status) || 0 })); } catch { /* logging only */ }
        }
        try { await saveEmailResult(env.JOIN_DB, tx, 'alert', alert || { sent: 0, status: 0 }); } catch { /* column missing until the migration: the log line stands */ }
      }
      return outcome;
    })();
    try { if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(settle); } catch { /* awaited below anyway */ }
    const outcome = await settle;
    // Where they came from goes on the new member's ABC record as a note (POST /members/{memberId}/notes, body
    // { note: { text } }): their answer, the website source, UTMs and the ad click id type. One try, never retried,
    // at most 8 seconds, after the answer has gone back to the member (waitUntil). Its result is saved on our record.
    // ABC member UDFs answer 401 today (pending with ABC); once open, write udfValuesFor() here.
    // Work after the reply (waitUntil). Never throws after a charge (CTO): if waitUntil itself fails, it is awaited here.
    const later = async (p) => {
      let handed = false;
      try { if (ctx && typeof ctx.waitUntil === 'function') { ctx.waitUntil(p); handed = true; } } catch { handed = false; }
      if (!handed) await p;
    };
    // One opaque id per sale: the GA4 purchase transaction_id and the Meta event_id (so the two can be matched).
    const eventId = outcome.state === 'created' ? await opaqueSaleId(tx, env.JOIN_EVENT_SALT || '') : '';
    const clean = cleanTracking(body.source, body.page);
    // Queued sign-ups (0018) exist in ABC too, so they get the note when ABC gave a member id (audit low item 7).
    if ((outcome.state === 'created' || outcome.state === 'queued') && /^[0-9a-f]{32}$/i.test(outcome.memberId || '')) {
      const text = sourceNote(clean, { label: source.label, channel: source.channel, heard });
      await later((async () => {
        let result = 'failed';
        try { await abcBudget(env); const r = await abcPost(env, club, `/members/${outcome.memberId}/notes`, { note: { text } }, NOTE_TIMEOUT_MS); result = r && r.ok ? 'added' : r && r.timedOut ? 'timeout' : 'failed'; } catch { result = 'failed'; }
        try { await saveNoteResult(env.JOIN_DB, tx, result); } catch { /* nothing else to do */ }
      })());
    }
    // Meta Conversions API Purchase (Jamal, 2026-12-16: "Yes, full Meta setup"). Server only, one try, after the
    // reply. The opt-outs (GPC, privacy-choices cookie, denied, a minor) are decided here, at purchase time, and the
    // outcome is saved on this order as meta_state. The row is claimed before the call, so it is sent once at most.
    // Never for a sandbox sale: it isn't a HYPE member.
    if (outcome.state === 'created' && !CLUBS[club].sandbox) {
      await later((async () => {
        let result = 'failed';
        try {
          result = await sendMetaPurchase(env, {
            // value: the real amount paid today (saleValue, Jamal 2026-12-19), the same number the page's purchase has.
            eventId, value: saleValue(plan), member: v.member, tracking: clean, gpc, optOut, minor, insurance,
            ip: request.headers.get('CF-Connecting-IP') || '', userAgent: request.headers.get('User-Agent') || '',
            sourceUrl: `${new URL(request.url).origin}${clean.page_path || '/join/'}`,
            claim: () => claimMetaSend(env.JOIN_DB, tx),
          });
        } catch { result = 'failed'; }
        if (result === 'skipped:already_handled') return;   // someone else's state stands; never overwrite it
        try { await saveMetaResult(env.JOIN_DB, tx, result); } catch { /* nothing else to do */ }
      })());
    }
    const status = outcome.state === 'created' ? 200 : outcome.state === 'error' ? 422 : 202;
    // For the page's one analytics sale event (CTO): an opaque id, and report names only. Never a name, email,
    // phone, the typed "Other" words, the ABC agreement number, member id or Pay Page id.
    // No report for a sandbox sale: the page sends no GA4 purchase for it.
    // ads: whether the page may send the ads-only purchase (Meta, Google Ads): the same skips as the Meta server event
    // (GPC, the privacy-choices opt-out, denied consent, a minor, an insurance plan), never the reasons themselves.
    const report = outcome.state === 'created' && !CLUBS[club].sandbox
      ? { eventId, channel: source.channel || '', sourceLabel: source.label || '', heard: heard ? heard.label : '',
        ads: adsUploadOk({ gpc, optOut, minor, insurance }, clean) === 1 }
      : undefined;
    // Sandbox only: the run log that settles the open points (what ABC answered, what we sent), in the reply and in
    // the Worker log (wrangler tail). Shapes and names only, never a person's details.
    if (CLUBS[club].sandbox) {
      const sandboxLog = { ...runShape, outcome: outcome.state, sent: sentShape(agreement), cardPage: cardPageShape(body.sandboxRun) };
      try { console.log('sandbox-join', JSON.stringify(sandboxLog)); } catch { /* logging only */ }
      return json(status, { ...outcome, memberId: undefined, report, sandboxLog });
    }
    return json(status, { ...outcome, memberId: undefined, report });   // the member id stays with ABC and staff
  }

  // POST /api/join/prospect: the front desk pass (Jamal, 2026-12-27). No card: the person gets a pass to show at the
  // desk, staff get an alert to call them, and (real site, ABC_PROSPECTS_ENABLED) ABC gets a prospect with the pass
  // code in its notes. Off unless deskPassOn. The pass shows the plan and the amount due as the cached plan list has
  // them at submit (the same list and summary the page showed), frozen on the row.
  if (action === 'prospect') {
    if (!deskPassOn(env) || CLUBS[club].sandbox) return json(503, { error: 'not_enabled' });
    if (!env.JOIN_DB) return json(503, { error: 'not_configured' });
    const tx = String(body.requestId || '');
    if (!/^[0-9a-f]{32}$/.test(tx)) return json(400, { error: 'input' });
    // The same request again (a double click, a resend): the same pass, nothing sent twice. Before Turnstile, whose
    // token works once. The id is 128 random bits from the page.
    const again = await readDeskPass(env.JOIN_DB, tx);
    if (again) return json(200, deskPassReply(again));
    // The hidden box no person sees (2026-12-31): filled in means a bot. Refused before anything is saved, so no pass, no
    // offer spot, no email, no ABC prospect and no conversion.
    if (body.trap) return json(403, { error: 'verify' });
    if (!(await turnstileOk(request, env, body.turnstile))) return json(403, { error: 'verify' });
    const planId = String(body.planId || '');
    if (!/^[0-9a-f]{32}$/i.test(planId)) return json(400, { error: 'plan' });
    const list = await loadPlans(env, club);
    if (list.error) return json(502, { error: list.error });
    const listed = sellablePlan(list.plans, planId, club, todayFor(env), undefined, deskSwitches(env, request));
    if (!listed) return json(409, { error: 'plan_unavailable' });
    if (String(body.shownSummary || '') !== String(listed.summary || '')) return json(409, { error: 'plan_changed' });
    // The person's own name: any real name, kept as typed (passName); too long says so and points to the front desk. The
    // other fields through validateMember, which reads names in ABC's letters only, so it gets those or a stand-in.
    const typed = body.member || {};
    const names = { firstName: passName('firstName', typed.firstName), lastName: passName('lastName', typed.lastName) };
    const wrong = Object.values(names).filter((n) => n.value && n.problem);
    if (wrong.length) {
      const problem = wrong.some((n) => n.problem === 'format') ? 'format' : 'long';
      return json(400, { error: 'people', code: problem === 'long' ? 'long_name' : 'format', message: nameLine(problem) });
    }
    const v = validateMember({ ...typed, firstName: names.firstName.value && 'Name', lastName: names.lastName.value && 'Name' }, ['firstName', 'lastName', 'email', 'cellPhone']);
    if (!v.ok) return json(400, { error: 'member', fields: v.errors });
    v.member.firstName = names.firstName.value; v.member.lastName = names.lastName.value;
    const minAge = minAgeOf(env);
    // The person's own age: the page sends it worked out (CTO, 2026-12-27); an older open page still sends the date.
    const sentAge = body.member && body.member.age;
    const age = Number.isInteger(sentAge) && sentAge >= 0 && sentAge <= 120 ? sentAge : ageOn(body.member && body.member.birthday, detroitDate());
    if (minAge !== null && age !== null && age < minAge) return json(400, { error: 'too_young', minAge });
    // The page asks for a date of birth on these plans: a request without one didn't come from a filled-in form.
    if (age === null && ((listed.fields && listed.fields.required) || []).includes('birthday')) return json(400, { error: 'member', fields: { birthday: 'birthday' } });
    // Everyone else on the plan (Jamal, 2026-12-27): names and ages, never birth dates. The page's own rule again
    // (peopleCheck): refused in plain words before anything is counted, saved or sent. They travel on the member
    // (v.member.others) to the row, the staff email, the ABC note and the person's own email.
    const check = peopleCheck(listed, body.secondaries, { household: body.household === true });
    if (!check.ok) return json(400, { error: 'people', code: check.code, message: check.message });
    // Senior plans: everyone on the plan is at least the plan's age, as the page checks.
    const planMin = (allowedEntry(club, planId) || {}).minAge || null;
    const ages = [age, ...check.people.map((p) => p.age)];
    if (planMin && ages.some((a) => a === null || a < planMin)) return json(400, { error: 'people', code: 'plan_age', message: `This plan is for members ${planMin} and over. Please go back and choose another plan, or call the front desk.` });
    v.member.others = check.people;
    v.member.family = isFamilyPlan(listed);
    // The ad ids and answers, as a card sign-up saves them (cleaned in startDeskPass). A pass is a lead, never a purchase.
    const tracking = { source: body.source, page: body.page, insurance: isInsurancePlan(club, listed),
      gpc: request.headers.get('Sec-GPC') === '1' || Boolean(body.page && (body.page.gpc === true || body.page.gpc === '1')),
      optOut: /(?:^|;\s*)hype_dns=1(?:;|$)/.test(request.headers.get('Cookie') || ''),
      minor: ages.some((a) => a !== null && a < 18), ageUnknown: age === null };
    const source = { ...campaignFor(body.source, env), label: sourceLabel(body.source && typeof body.source === 'object' ? body.source : {}), utmCampaign: String((body.source && body.source.utm_campaign) || '').slice(0, 100) };
    const heard = readHeard(body.heard);
    if (heard && heard.campaignId) source.campaignId = heard.campaignId;
    source.heard = heard ? heard.label : '';
    source.heardOther = heard ? heard.other : '';
    const planName = planTitle(listed);
    const dueToday = Number.isInteger(listed.dueToday && listed.dueToday.total) ? listed.dueToday.total : 0;
    const now = new Date();
    // New passes per visitor (CTO, 2026-12-27): 10 an hour, 20 in 24 hours. A replay of the same id never gets here.
    if (!(await passBudget(env, request, now))) return json(429, { error: 'slow_down' });
    // An internal id for the row and the page's once-per-tab event; never shown, emailed or sent to ABC (Jamal, 2026-12-27).
    let code = newPassCode();
    let saved = 'failed';
    // A limited offer's plan: its slot and its row are one transaction, and no slot means no pass (startOfferPass). Any
    // database error is "closed": nothing was taken, saved or sent.
    const promo = promoFor(club);   // this gym's own offer: its id, its count, its words
    const passArgs = { tx, club, planId, planName, dueToday, code, member: v.member, source, tracking, now };
    try { saved = listed.offerKey ? await startOfferPass(env.JOIN_DB, passArgs, { offer: promo.id, limit: promo.limit, cutoff: slotCutoff(promo, now) }) : await startDeskPass(env.JOIN_DB, passArgs); }
    catch (e) { try { console.log('join-desk-store-error', JSON.stringify({ club, error: errReason(e) })); } catch { /* logging only */ } }
    if (listed.offerKey && saved !== 'saved' && saved !== 'exists') {
      const why = saved === 'failed' ? 'closed' : saved;   // full, duplicate or closed
      try { console.log('join-offer-refused', JSON.stringify({ club, why })); } catch { /* logging only */ }
      return json(409, { error: 'offer', code: why, message: offerWords(promo)[why] });
    }
    if (saved === 'exists') {   // the same request id won a race: its pass
      const had = await readDeskPass(env.JOIN_DB, tx);
      return had ? json(200, deskPassReply(had)) : json(409, { error: 'input' });
    }
    const clubName = CLUBS[club].name;
    // ABC and the staff alert. Row saved: after the reply (waitUntil), so the person has the pass at once. Row NOT
    // saved (CTO, 2026-12-27): both before answering, and the pass is shown only if staff got the email (2xx) or ABC
    // took the prospect; otherwise 503 and the page shows the call-the-front-desk fallback.
    // The person's own copy of the pass (2026-12-27), only with DESK_PASS_EMAIL "true": one email per new pass (a replay
    // never gets here), only once its row is saved, beside the ABC and staff work so neither waits for the other. Its
    // result goes on the row (confirm_sent, confirm_status); a failure is one log line and never touches the pass.
    // Resolves true only when the email service accepted it.
    const emailPass = async () => {
      if (saved !== 'saved' || !on(env, 'DESK_PASS_EMAIL')) return false;
      let r = { sent: 0, status: 0 };
      try { r = await sendDeskPassEmail(env, { email: v.member.email, club, firstName: v.member.firstName, lastName: v.member.lastName, others: v.member.others, family: v.member.family, planName, due: money(dueToday), ...(listed.offerKey ? { payLine: offerWords(promo).pay } : {}) }); } catch { r = { sent: 0, status: 0 }; }
      if (r.sent !== 1) { try { console.log('join-desk-email-failed', JSON.stringify({ club, status: r.status || 0 })); } catch { /* logging only */ } }
      try { await saveEmailResult(env.JOIN_DB, tx, 'confirm', r); } catch { /* the log line stands */ }
      return r.sent === 1;
    };
    // Meta Conversions API CompleteRegistration (Jamal, 2026-12-27), only with META_CAPI_ENABLED "true": one per new pass
    // whose row is saved (claimed on the row, as a sale's Purchase), server only, never retried, no value. The same
    // opt-outs as a sale; the person signing up must have a known age of 18 or over (buyerMinorOrUnknown).
    // Only the person's own hashed details ever go, never another person's. The result is the row's meta_state.
    const metaEventId = await opaqueSaleId(tx, env.JOIN_EVENT_SALT || '');
    // No ad sharing for this visitor: Global Privacy Control, the privacy choices, or consent denied. Read once, for the
    // server's event and for the id the page gets, so the two always agree.
    const clean = cleanTracking(body.source, body.page);
    const gpc = request.headers.get('Sec-GPC') === '1' || Boolean(body.page && (body.page.gpc === true || body.page.gpc === '1'));
    const optOut = /(?:^|;\s*)hype_dns=1(?:;|$)/.test(request.headers.get('Cookie') || '');
    const tellMeta = async () => {
      if (saved !== 'saved') return;
      let result = 'failed';
      try {
        result = await sendMetaRegistration(env, {
          eventId: metaEventId, member: v.member, tracking: clean, gpc, optOut,
          minor: buyerMinorOrUnknown(age), insurance: isInsurancePlan(club, listed),
          ip: request.headers.get('CF-Connecting-IP') || '', userAgent: request.headers.get('User-Agent') || '',
          sourceUrl: `${new URL(request.url).origin}${clean.page_path || '/join/'}`,
          claim: () => claimMetaSend(env.JOIN_DB, tx),
        });
      } catch { result = 'failed'; }
      if (result === 'skipped:already_handled') return;   // someone else's state stands
      try { await saveMetaResult(env.JOIN_DB, tx, result); } catch { /* nothing else to do */ }
    };
    const toPerson = emailPass();
    const work = (async () => {
      const toMeta = tellMeta();
      const abc = abcProspectWrites(env) ? await deskProspect(env, club, tx, v.member, source.campaignId, { planName, due: money(dueToday) }, saved === 'saved') : 'off';
      // Which spot of a limited offer this pass took (2026-12-28), for the staff email and the two count alerts. A
      // database error only leaves the line out.
      let spot = 0;
      if (listed.offerKey && saved === 'saved') { try { spot = await offerSpot(env.JOIN_DB, promo.id, tx, slotCutoff(promo, now)); } catch { spot = 0; } }
      let mail = { sent: 0, status: 0 };
      try {
        mail = await alertDeskPass(env, { clubName, planName, due: money(dueToday), member: v.member, abc, startsOn: listed.offerKey ? offerWords(promo).startsOn : '', spot, spots: promo.limit,
          submitted: now.toLocaleString('en-US', { timeZone: 'America/Detroit', dateStyle: 'medium', timeStyle: 'short' }) });
      } catch { mail = { sent: 0, status: 0 }; }
      const count = await alertOfferCount(env, { spot, spots: promo.limit, gym: promo.gym });   // never throws; null unless this is a counted spot
      if (count) { try { console.log('join-offer-count', JSON.stringify({ club, spot, alert: count.status })); } catch { /* logging only */ } }
      if (saved === 'saved') { try { await saveEmailResult(env.JOIN_DB, tx, 'alert', mail); } catch { /* the log line stands */ } }
      try { console.log('join-desk-pass', JSON.stringify({ club, saved, abc, alert: mail.status || 0 })); } catch { /* logging only */ }
      await toPerson; await toMeta;   // neither ever throws
      return { abc, mail };
    })();
    if (saved !== 'saved') {
      const { abc, mail } = await work;
      const staffHaveIt = (mail && mail.status >= 200 && mail.status < 300) || abc === 'added' || abc === 'noted';
      if (!staffHaveIt) return json(503, { error: 'not_saved' });
    } else {
      let handed = false;
      try { if (ctx && typeof ctx.waitUntil === 'function') { ctx.waitUntil(work); handed = true; } } catch { handed = false; }
      if (!handed) await work;
    }
    // emailed: the pass screen's line "We also emailed this to you." (legal, 2026-12-27), only when the email service
    // accepted it. The reply waits for that answer, at most PASS_EMAIL_WAIT_MS and only with the switch on; no answer in
    // time means no line (the email itself still goes). A repeat of the same request never says it.
    let emailed = false;
    if (on(env, 'DESK_PASS_EMAIL')) {
      let timer;
      emailed = await Promise.race([toPerson, new Promise((r) => { timer = setTimeout(() => r(false), passEmailWaitMs); })]);
      clearTimeout(timer);
    }
    // ads: whether the page's desk_pass event may carry user_data, decided here as for a sale's report (no minor by
    // the date of birth given, no insurance plan); the page's helper still refuses on GPC and the opt-out. Never the
    // reasons. Only on the first answer: a repeat (double click) sends no event.
    // eventId (2026-12-31), only with ads and no opt-out of any kind: the same opaque id the server's Meta event carries, so Meta counts the page's
    // CompleteRegistration and the server's as one.
    const ads = !isInsurancePlan(club, listed) && age !== null && age >= 18;   // no date of birth: unknown, so no
    return json(200, { ...deskPassReply({ pass_code: code, club, plan_name: planName, due_today: dueToday, first_name: v.member.firstName, last_name: v.member.lastName, email: v.member.email }), ads, ...(ads && !gpc && !optOut && clean.consent_ad_user_data !== 'denied' ? { eventId: metaEventId } : {}), ...(emailed === true ? { emailed: true } : {}) });
  }

  return json(404, { error: 'not_found' });
}

// ---------------------------------------------------------------- follow-up check (audit item 2, CTO's first version)
// Every 15 minutes (Worker cron): sign-ups still 'pending', 'check' or 'queued' after 10 minutes, one per run, each looked up
// at ABC with exactly ONE read (GET /members, members created around the time of the sign-up, held to the cap), then
// marked and sent to staff. Never re-sends the sign-up. Never releases a lock: whatever it finds, the row stays
// locked ('created' when found, 'check' otherwise) and staff decide. A row is looked up once (recon_at).
// The match is done here in memory, on email and last name; nothing about other members is kept or logged.
const RECON_PAGE = 200;   // members per lookup; a full page with no match counts as "unknown", never "none"
const tsAbc = (d) => d.toISOString().replace('T', ' ').replace('Z', '').replace(/\.(\d{3})$/, '.$1000');
// limit 1: one row per 15-minute run until the account's Workers plan (and its Cron CPU limit) is known (CTO).
export async function reconcileStale(env, now = new Date(), limit = 1) {
  if (!env.JOIN_DB || !live(env)) return { checked: 0 };
  const rows = await staleAttempts(env.JOIN_DB, now, limit);
  let checked = 0;
  for (const row of rows) {
    // ABC's time zone for this filter isn't stated in its docs, so the window is a full day either side.
    const t = Date.parse(row.created_at);
    const range = `${tsAbc(new Date(t - 24 * 3600e3))},${tsAbc(new Date(t + 24 * 3600e3))}`;
    // Cap reached at the gate, or at the fetch itself (another request used the last call in between): stop; the next
    // run tries again.
    let r;
    try {
      await abcBudget(env);
      r = await abcGetOnce(env, row.club, `/members?createdTimestampRange=${encodeURIComponent(range)}&size=${RECON_PAGE}`);
    } catch (e) { if (e instanceof CapReached) break; throw e; }
    const members = r.ok && r.body && Array.isArray(r.body.members) ? r.body.members : null;
    const low = (s) => String(s || '').trim().toLowerCase();
    const hit = members && members.find((m) => m && m.personal && row.email && low(m.personal.email) === low(row.email)
      && low(m.personal.lastName) === low(row.last_name));
    const result = hit ? 'found' : members && members.length < RECON_PAGE ? 'none' : 'unknown';
    const agreementNumber = hit && hit.agreement ? String(hit.agreement.agreementNumber || '') : '';
    const memberId = hit ? String(hit.memberId || '') : '';
    try {
      // A queued sign-up stays 'queued' (staff still finish it in ABC); others become 'created' when found, else 'check'.
      const state = row.state === 'queued' ? 'queued' : hit ? 'created' : 'check';
      await markReconciled(env.JOIN_DB, row.tx, { result, state, agreementNumber, memberId, now });
    } catch { continue; }   // not marked: no alert, so staff never get one per run for the same row
    checked += 1;
    try {
      await alertStaff(env, {
        state: `recon_${result}`, club: row.club, clubName: (CLUBS[row.club] || {}).name || row.club, planName: row.plan_id,
        member: { firstName: row.first_name, lastName: row.last_name, email: row.email, cellPhone: row.phone },
        code: agreementNumber ? `agreement ${agreementNumber}` : '', tx: row.tx,
      });
    } catch { /* marked; staff still see it in the record */ }
  }
  return { checked };
}

// The member's confirmation email, retried (technical reviewer, 2026-12-19, ruling D): run with the follow-up check.
// Resend only, no ABC call. The kept text is sent again word for word; after the last allowed try fails, staff get
// one 'confirm_failed' alert. Logs carry the club, Resend's status and the try number, nothing personal.
export async function retryMemberConfirms(env, now = new Date(), limit = 2) {
  if (!env.JOIN_DB) return { tried: 0 };
  const rows = await unsentConfirms(env.JOIN_DB, now, limit);
  let tried = 0;
  for (const row of rows) {
    // This try's number, read from the row as selected, before saving: never from the row after the save.
    const tries = (Number(row.confirm_tries) || 0) + 1;
    let mail = { sent: 0, status: 0 };
    try { mail = await sendMemberConfirm(env, { to: row.email, text: row.confirm_text, club: row.club }); } catch { mail = { sent: 0, status: 0 }; }
    // Not recorded: stop this run (technical reviewer, 2026-12-19). The row would be selected again, so a send that
    // went out would go out again every 15 minutes; the next run tries again only once saving works.
    try { await saveEmailResult(env.JOIN_DB, row.tx, 'confirm', mail || { sent: 0, status: 0 }); } catch {
      try { console.log('join-confirm-save-failed', JSON.stringify({ club: row.club, tries })); } catch { /* logging only */ }
      break;
    }
    tried += 1;
    if (mail && mail.sent === 1) continue;
    try { console.log('join-confirm-failed', JSON.stringify({ club: row.club, status: (mail && mail.status) || 0, tries })); } catch { /* logging only */ }
    if (tries >= CONFIRM_TRIES) {
      try {
        await alertStaff(env, {
          state: 'confirm_failed', club: row.club, clubName: (CLUBS[row.club] || {}).name || row.club, planName: row.plan_name || row.plan_id,
          member: { firstName: row.first_name, lastName: row.last_name, email: row.email, cellPhone: row.phone }, code: '', tx: row.tx,
        });
      } catch { /* the record still shows confirm_sent 0 */ }
    }
  }
  return { tried };
}

// ---------------------------------------------------------------- scheduled plan refresh (CTO, 2026-12-17)
// Keeps both gyms' saved plan lists fresh, so /api/join/prices (which never calls ABC and quotes nothing from a list
// over 24 hours old) doesn't fall to the front-desk card while plans are sellable. Same path as /plans
// (loadPlansCached, force: skip the saved copy), same budget (every ABC fetch counted and held to the cap).
// BUILT, NOT SCHEDULED. Every ABC request is billed and Jamal has not approved scheduled reads: no cron runs this.
// deploy/worker.js calls it only for PLANS_REFRESH_CRON, which is in NO schedule list (tests/plans-refresh.test.mjs
// pins that). The CTO's recommended schedule, once Jamal approves one: once a day about 5 AM Detroit on the real site
// (a Pages project has no cron, so that needs its own small Worker), none on the test site (its 300 cap minus the 200
// sale reserve leaves about 100 reads a day). One refresh of both gyms is about 2 x (1 + plan ids) ABC calls.
// Budget: before each gym, the whole read (1 + its plan ids, ABC calls) must fit under cap minus sale reserve, or
// that gym and the rest are skipped; the sale reserve is never used by a refresh. A failed read keeps the last good
// copy (loadPlansCached writes only a good read) and is logged. Logs carry club and state only.
// 10:05 UTC = 5:05 AM Detroit in winter (EST), 6:05 AM in summer (EDT): Cloudflare crons run in UTC. Not
// '0 10 * * *', which is the events reader's (EVENTS_CRON). NOT set on any Worker.
export const PLANS_REFRESH_CRON = '5 10 * * *';
export const PLANS_REFRESH_CLUBS = ['9554', '9553'];
export async function refreshPlanLists(env, { log = (o) => console.log(JSON.stringify(o)) } = {}) {
  const out = [];
  if (!env.JOIN_DB || !live(env)) { log({ event: 'plans_refresh', state: 'off' }); return out; }
  for (const club of PLANS_REFRESH_CLUBS) {
    let used = 0;
    try { used = await readCounter(env.JOIN_DB, `abc:${detroitDate()}`); } catch { used = Infinity; }   // unknown: don't spend
    const cost = 1 + planIdsFor(club, env).length;
    if (used + cost > abcCap(env) - saleReserve(env)) {
      out.push({ club, state: 'budget' }); log({ event: 'plans_refresh', club, state: 'budget' });
      break;   // the budget is spent for today: no gym after this one either
    }
    let state;
    try {
      const d = await loadPlansCached(env, club, { force: true });
      // kept: ABC's read failed, the last good copy stays. A stale answer for the budget (visitors' reads used it up
      // during this read) is a budget stop, not an ABC failure: no further gym.
      state = !d || d.error ? 'failed' : d.stale ? (d.staleReason === 'budget' ? 'budget' : 'kept') : 'fresh';
    } catch (e) { state = e instanceof CapReached ? 'budget' : 'failed'; }
    out.push({ club, state }); log({ event: 'plans_refresh', club, state });
    if (state === 'budget') break;
  }
  return out;
}

export { SUPPORTED_FIELDS };
