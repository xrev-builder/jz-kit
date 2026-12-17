// Online sign-up API for /join/: /api/join/{plans|terms|paypage|agreement|prospect}.
// Used by functions/api/join/[action].js (Pages) and deploy/worker.js (preview).
//
// Switches (Cloudflare variables; every one is off unless set to "true"):
//   JOIN_ENABLED            the API answers at all (preview: on; production: off until Jamal's go)
//   ABC_APP_ID, ABC_APP_KEY ABC keys, encrypted secrets only. With no keys the API serves the labeled sample plans.
//                           With keys, JOIN_DB is required too (daily cap on ABC requests, per-visitor limits).
//   ABC_MOCK                force the sample plans even when keys are set
//   ABC_PPS_ID              HYPE's Pay Page id (default in server/abc.js); ABC_PAYPAGE_OFF="true" hides the Pay Page
//   ABC_AGREEMENTS_ENABLED  create real agreements (a real sale on a real card; needs Jamal's go). Refused unless
//                           JOIN_DB, TURNSTILE_SECRET, JOIN_ALERT_TO and the Resend key are all set.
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
//   JOIN_AGREEMENT_URL      https link to HYPE's online membership agreement (HYPE's attorney writes it). The sign-up
//                           step refuses (409 needs_staff) until it is set (General Counsel, 2026-12-16).
//   JOIN_PIF_ENABLED        "true" offers and sells pay in full online. Off: hidden until a test join in ABC shows
//                           whether a second $40 yearly fee is charged (General Counsel final, 2026-12-16).
// Never logs or returns member details, transaction ids or ABC keys.

import {
  CLUBS, SAMPLE, abcGet, abcPost, normalizePlan, decodeTerms, validateMember, normalizeTransactionId,
  payPageUrl, buildAgreementBody, validateSecondaries, promoState, detroitDate, agreementOutcome, buildProspectBody,
  AgreementInputError, SUPPORTED_FIELDS, planSummary, isPromoPlan, sellablePlan, clubAllows, allowedEntry, isInsurancePlan, ALLOWED_PLANS, NEW_YEAR_2027, minAgeOf, ageOn, campaignFor, readHeard,
  onlineSalesperson, withServerFields,
} from './abc.js';
import { termEndKnown, payOf, pifRenewalMonthly } from './join-flow.mjs';   // shared with the page (src/lib/join-flow.mjs re-exports it)
import { sourceLabel } from './lead.js';
import { startAttempt, finishAttempt, saveNoteResult, saveMetaResult, sendMetaPurchase, sendMetaTestPurchase, claimMetaSend,readPlanCache, writePlanCache, opaqueSaleId, bump, visitorKey, alertStaff, cleanTracking, sourceNote } from './joinstore.js';

const on = (env, k) => env[k] === 'true';
const live = (env) => Boolean(env.ABC_APP_ID && env.ABC_APP_KEY) && !on(env, 'ABC_MOCK');
const json = (status, data) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});
const CACHE_SECONDS = 600;   // every ABC request is a billed hit (prep/54); plans change rarely, hashes are never cached
const MAX_BODY = 20000;
// Requests per visitor per hour, by step.
const VISITOR_LIMITS = { plans: 60, terms: 60, paypage: 20, agreement: 5, prospect: 5 };

class CapReached extends Error {}

function clubFrom(v) {
  const n = String(v || '');
  if (CLUBS[n]) return n;
  const byId = Object.keys(CLUBS).find((k) => CLUBS[k].id === n);
  return byId || null;
}

// Today in Detroit. JOIN_TEST_DATE is honored only on the preview Worker (JOIN_PREVIEW), never on hypeathletics.org.
// The date for the New Year offer gate ONLY (preview may set JOIN_TEST_DATE). Counters, the ABC daily cap and the
// purge always use the real date (detroitDate() or new Date()).
function todayFor(env) {
  if (on(env, 'JOIN_PREVIEW') && /^\d{4}-\d{2}-\d{2}$/.test(env.JOIN_TEST_DATE || '')) return env.JOIN_TEST_DATE;
  return detroitDate();
}

// Counts one ABC request against the daily cap before it is made.
async function abcBudget(env) {
  const n = await bump(env.JOIN_DB, `abc:${detroitDate()}`);
  if (n > (Number(env.ABC_DAILY_CAP) || 1500)) throw new CapReached();
}
const get = async (env, club, path) => { await abcBudget(env); return abcGet(env, club, path); };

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
async function planDetail(env, club, planId) {
  if (!live(env)) return SAMPLE.detail[planId] || null;
  const r = await get(env, club, `/clubs/plans/${encodeURIComponent(planId)}`);
  return r.ok && r.body ? r.body.paymentPlan || null : null;
}

// The club's current online plans, as ABC lists them (shared in D1 for 60 minutes). Each carries `summary`: what the review
// screen shows, sent back with the sale so any change stops it.
// A short, safe label for an error (letters, digits and _ only): D1 error text about the plan table, never member data.
const errReason = (e) => String((e && e.message) || 'unknown').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 60);

// The cached list, then what the server itself fills (the online salesperson, if set). Applied on every read, so a
// change to JOIN_SALESPERSON_MAP takes effect at once, never waiting on the plan cache.
async function loadPlans(env, club) {
  const d = await loadPlansCached(env, club);
  return d && Array.isArray(d.plans) ? { ...d, plans: d.plans.map((p) => withServerFields(p, env, club)) } : d;
}

async function loadPlansCached(env, club) {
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
  try { const hit = await readPlanCache(env.JOIN_DB, club); if (hit) return hit; } catch (e) { await note(`err:read:${errReason(e)}`); }
  const fresh = await readPlansFromAbc();
  if (!fresh.error) {
    try { await note((await writePlanCache(env.JOIN_DB, club, fresh)) ? 'write' : 'skip:hash'); }
    catch (e) { await note(`err:write:${errReason(e)}`); }
  }
  return fresh;
  async function readPlansFromAbc() {
    // Each listed plan read by id (GET /clubs/plans/{planId}); in-club plans are not in ABC's default online list.
    // Plus any New Year plan ids set for this gym (empty today); those sell only through the offer's own gate.
    const promoIds = Object.values(NEW_YEAR_2027.planIds[club] || {}).filter((id) => /^[0-9a-f]{32}$/i.test(String(id)));
    const ids = [...new Set([...Object.keys(ALLOWED_PLANS[club] || {}), ...promoIds])].slice(0, 24);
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

// The link to the online membership agreement (HYPE's attorney writes it; empty now). It reaches the page through
// the plans response (settings) and must be set before any online sale. Cancelling needs no setting: the page always
// shows HYPE's own terms (join-flow.mjs CANCEL_LINE).
export const agreementUrl = (env) => { const u = String((env && env.JOIN_AGREEMENT_URL) || '').trim(); return /^https:\/\/[^\s<>"]+$/i.test(u) ? u : ''; };
export const launchTermsReady = (env) => Boolean(agreementUrl(env));
// Pay in full online: off unless JOIN_PIF_ENABLED is "true".
export const pifEnabled = (env) => Boolean(env && env.JOIN_PIF_ENABLED === 'true');

// What is missing before real agreements may run. Empty: ready.
export function agreementBlockers(env) {
  const miss = [];
  if (minAgeOf(env) === null) miss.push('min_age');   // Jamal sets the age rule before launch
  if (!live(env)) miss.push('abc_keys');
  if (!env.JOIN_DB) miss.push('join_db');
  if (!env.TURNSTILE_SECRET) miss.push('turnstile');
  if (!env.JOIN_ALERT_TO || !(env.LEAD_RESEND_API_KEY || env.RESEND_API_KEY)) miss.push('staff_alerts');
  if (!env.JOIN_EVENT_SALT) miss.push('event_salt');   // never hash an IP or a sale id unsalted (CTO)
  return miss;
}

const NOTE_TIMEOUT_MS = 8000;   // the ABC note runs after the reply; the CTO's limit is 10 s

// ctx: the Worker or Pages Function context, for waitUntil (work that finishes after the reply). Optional in tests.
// POST /api/join/meta-test (preview only): one synthetic Purchase to Meta's Test events tab.
// 404 unless PREVIEW_ENV is "true" AND META_TEST_EVENT_CODE is set (never in the production config); 401 unless the
// X-Meta-Test header matches the META_TEST_KEY secret; 1 per minute. Reads no request body. Returns
// { result, eventId } only, never the token or Meta's reply.
const hashEq = async (a, b) => {
  const h = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`hype-meta-test:${s}`)))].join(',');
  return (await h(a)) === (await h(b));   // compare hashes, so the time taken says nothing about the key
};
async function metaTest(request, env) {
  const key = String(env.META_TEST_KEY || '');
  // A short or missing key turns the route off (CTO: the 401 path has no rate limit, so the key must be 32+ chars).
  if (env.PREVIEW_ENV !== 'true' || !String(env.META_TEST_EVENT_CODE || '').trim() || key.length < 32) return json(404, { error: 'not_found' });
  if (request.method !== 'POST') return json(405, { error: 'method' });
  if (!(await hashEq(String(request.headers.get('X-Meta-Test') || ''), key))) return json(401, { error: 'unauthorized' });
  if (!env.JOIN_DB) return json(503, { error: 'not_configured' });   // no rate limit, no send
  if ((await bump(env.JOIN_DB, `metatest:${new Date().toISOString().slice(0, 16)}`)) > 1) return json(429, { error: 'slow_down' });
  const { result, eventId } = await sendMetaTestPurchase(env);
  return json(result.startsWith('skipped') ? 503 : 200, { result, eventId });
}

export async function handleJoin(request, env, action, ctx) {
  if (action === 'meta-test') return metaTest(request, env);   // its own gate (preview only), before anything else
  if (!on(env, 'JOIN_ENABLED')) return json(404, { error: 'not_found' });
  // Live ABC or a database means IPs and sale ids get hashed: refuse without the secret salt (CTO), never unsalted.
  if ((live(env) || env.JOIN_DB) && !env.JOIN_EVENT_SALT) return json(503, { error: 'not_configured' });
  if (live(env) && !env.JOIN_DB) return json(503, { error: 'not_configured' });   // no cap, no limits: no ABC calls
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

async function route(request, env, action, ctx) {
  const url = new URL(request.url);

  // GET /api/join/plans?club=9554
  if (action === 'plans') {
    if (request.method !== 'GET') return json(405, { error: 'method' });
    const club = clubFrom(url.searchParams.get('club'));
    if (!club) return json(400, { error: 'club' });
    const info = CLUBS[club];
    if (!info.online) return json(200, { club, clubName: info.name, blocked: info.blockedReason || 'closed', plans: [] });
    const data = await loadPlans(env, club);
    if (data.error) return json(502, { error: data.error });
    // New Year offer: dates checked here on the server, Detroit time. New Year plans are listed only when their card
    // matched them inside the dates; outside, only the regular plans.
    const promo = promoState(data.plans, club, todayFor(env));
    const offered = new Set(promo.active ? promo.offers.map((o) => o.planId).filter(Boolean) : []);
    const plans = data.plans.filter((p) => !isPromoPlan(p) || offered.has(p.planId));
    // minAge: the site's own age rule (JOIN_MIN_AGE), not ABC's ("1 and under" at both gyms).
    return json(200, { club, clubName: info.name, ...data, settings: { ...data.settings, minAge: minAgeOf(env), agreementUrl: agreementUrl(env), pifEnabled: pifEnabled(env) }, plans, promo });
  }

  // GET /api/join/terms?club=9554&plan=<planId>: the agreement terms exactly as ABC returns them.
  if (action === 'terms') {
    if (request.method !== 'GET') return json(405, { error: 'method' });
    const club = clubFrom(url.searchParams.get('club'));
    const planId = String(url.searchParams.get('plan') || '');
    if (!club || !CLUBS[club].online || !/^[0-9a-f]{32}$/i.test(planId)) return json(400, { error: 'input' });
    if (!allowedEntry(club, planId)) return json(404, { error: 'plan' });   // only plans this gym sells
    const raw = live(env) ? await cached(`terms-${club}-${planId}`, async () => {
      const p = await planDetail(env, club, planId);
      return p ? { b64: p.agreementTerms || '' } : { error: 'plan' };
    }) : { b64: '' };
    if (raw.error) return json(404, { error: 'plan' });
    return json(200, { html: decodeTerms(raw.b64), sample: !live(env) });
  }

  const body = await readBody(request);
  if (!body) return json(400, { error: 'input' });
  const club = clubFrom(body.club);
  if (!club || !CLUBS[club].online) return json(400, { error: 'club' });

  // POST /api/join/paypage: ABC's Pay Page address, built from HYPE's ppsId (ABC sent it 2026-12-16; one for both
  // clubs). Loading the page charges nothing. ABC_PAYPAGE_OFF="true" hides it again.
  if (action === 'paypage') {
    if (on(env, 'ABC_PAYPAGE_OFF')) return json(503, { error: 'paypage_not_ready' });
    const u = payPageUrl(env.ABC_PPS_ID, body.accountTypes);
    return u ? json(200, { url: u }) : json(502, { error: 'paypage_unavailable' });
  }

  // POST /api/join/agreement: create the membership. One attempt only, never retried.
  if (action === 'agreement') {
    if (!on(env, 'ABC_AGREEMENTS_ENABLED') || agreementBlockers(env).length) return json(503, { error: 'not_enabled' });
    // Launch guard (General Counsel, 2026-12-16): no online sale until the online agreement link is set. Online
    // joiners must be able to read the agreement they sign.
    if (!launchTermsReady(env)) return json(409, { error: 'needs_staff' });
    if (!(await turnstileOk(request, env, body.turnstile))) return json(403, { error: 'verify' });
    const planId = String(body.planId || '');
    if (!/^[0-9a-f]{32}$/i.test(planId)) return json(400, { error: 'plan' });
    const tx = normalizeTransactionId(body.payment && body.payment.transactionId);
    if (!tx) return json(400, { error: 'payment' });

    // Only a plan in the club's current online list, and a New Year plan only inside its dates.
    const list = await loadPlans(env, club);
    if (list.error) return json(502, { error: list.error });
    const listed = sellablePlan(list.plans, planId, club, todayFor(env));
    if (!listed) return json(409, { error: 'plan_unavailable' });
    // Pay in full: only with JOIN_PIF_ENABLED on, and with the group's month-to-month renewal price known. Otherwise
    // it isn't offered on the page, and isn't sold either.
    if (payOf(listed) === 'pif' && (!pifEnabled(env) || pifRenewalMonthly(list.plans, listed) == null)) return json(409, { error: 'needs_staff' });

    // Fresh plan and hash right before the sign-up (never cached, never taken from the browser).
    const raw = await planDetail(env, club, planId);
    const plan = withServerFields(normalizePlan(raw), env, club);
    if (!plan || raw.planValidation === undefined || raw.planValidation === null) return json(502, { error: 'abc_unavailable' });
    if (plan.fields.unknownRequired.length || plan.secondaryFields.unknownRequired.length) return json(409, { error: 'needs_staff' });
    // The page only offers plans whose end-of-term terms are known (src/lib/join-flow.mjs termEndKnown); the server
    // refuses the others too, so a hand-made request can't buy one.
    if (!termEndKnown(plan)) return json(409, { error: 'needs_staff' });
    // The person saw a summary; if anything in it changed since (amounts, dates, fees, term), show the new one.
    if (String(body.shownSummary || '') !== planSummary(plan)) return json(409, { error: 'plan_changed', plan: { ...plan, summary: planSummary(plan) } });

    const v = validateMember(body.member || {}, plan.fields.required);
    if (!v.ok) return json(400, { error: 'member', fields: v.errors });
    // Under the site's minimum age: a parent or guardian signs up with them at the front desk.
    const age = ageOn(body.member && body.member.birthday, detroitDate());
    const minAge = minAgeOf(env);
    if (minAge !== null && (age === null || age < minAge)) return json(400, { error: 'too_young', minAge });
    const sec = validateSecondaries(body.secondaries, plan);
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
        payment: { transactionId: tx, paymentType: body.payment.paymentType, draft: body.payment.draft || undefined },
        campaignId: source.campaignId,
        salesPersonId: onlineSalesperson(env, club) || undefined,   // HYPE's online salesperson, when set
      });
    } catch (e) {
      if (e instanceof AgreementInputError) return json(400, { error: e.message });
      throw e;
    }

    // ABC budget first (CTO): if today's cap is reached, stop here, before any record or lock exists.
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
    const draftTx = body.payment.draft ? normalizeTransactionId(body.payment.draft.transactionId) : '';
    const lock = await startAttempt(env.JOIN_DB, { tx, draftTx, club, planId, member: v.member, dueToday: plan.dueToday.total, source, tracking });
    if (!lock.ok) return json(202, { state: 'check', reason: lock.reason });

    const outcome = agreementOutcome(await abcPost(env, club, '/members/agreements', agreement));
    try { await finishAttempt(env.JOIN_DB, tx, outcome); } catch { /* the alert below still goes out */ }
    // Staff alert first (CTO), so a slow note can never delay it.
    if (['created', 'queued', 'check'].includes(outcome.state)) {
      await alertStaff(env, {
        state: outcome.state, club, clubName: CLUBS[club].name, planName: plan.name, member: v.member,
        code: outcome.code, tx, sourceLabel: source.label, heard: heard ? heard.text : '',
      });
    }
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
    if (outcome.state === 'created' && /^[0-9a-f]{32}$/i.test(outcome.memberId || '')) {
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
    if (outcome.state === 'created') {
      await later((async () => {
        let result = 'failed';
        try {
          result = await sendMetaPurchase(env, {
            eventId, value: (plan.dueToday.total || 0) / 100, member: v.member, memberId: outcome.memberId || '', tracking: clean, gpc, optOut, minor, insurance,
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
    const report = outcome.state === 'created'
      ? { eventId, channel: source.channel || '', sourceLabel: source.label || '', heard: heard ? heard.label : '' }
      : undefined;
    return json(status, { ...outcome, memberId: undefined, report });   // the member id stays with ABC and staff
  }

  // POST /api/join/prospect: "start your membership"; staff finish payment. Off until Jamal's go.
  if (action === 'prospect') {
    if (!on(env, 'ABC_PROSPECTS_ENABLED') || !live(env)) return json(503, { error: 'not_enabled' });
    if (!(await turnstileOk(request, env, body.turnstile))) return json(403, { error: 'verify' });
    const v = validateMember(body.member || {}, ['firstName', 'lastName', 'email', 'cellPhone']);
    if (!v.ok) return json(400, { error: 'member', fields: v.errors });
    await abcBudget(env);
    const r = await abcPost(env, club, '/prospects', buildProspectBody({ member: v.member, campaignId: (readHeard(body.heard) || {}).campaignId || campaignFor(body.source, env).campaignId }));
    return r.ok ? json(200, { state: 'prospect' }) : json(r.timedOut ? 202 : 502, { state: r.timedOut ? 'check' : 'error' });
  }

  return json(404, { error: 'not_found' });
}

export { SUPPORTED_FIELDS };
