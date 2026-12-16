// Online sign-up API for /join/: /api/join/{plans|terms|paypage|agreement|prospect}.
// Used by functions/api/join/[action].js (Pages) and deploy/worker.js (preview).
//
// Switches (Cloudflare variables; every one is off unless set to "true"):
//   JOIN_ENABLED            the API answers at all (preview: on; production: off until Jamal's go)
//   ABC_APP_ID, ABC_APP_KEY ABC keys, encrypted secrets only. With no keys the API serves the labeled sample plans.
//   ABC_MOCK                force the sample plans even when keys are set
//   ABC_PPS_ID              HYPE's Pay Page id (default in server/abc.js); ABC_PAYPAGE_OFF="true" hides the Pay Page
//   ABC_AGREEMENTS_ENABLED  create real agreements (a real sale on a real card; needs Jamal's go)
//   ABC_PROSPECTS_ENABLED   "start your membership" without paying online (needs Jamal's go)
//   ABC_CAMPAIGN_ID         optional ABC campaign id for web sign-ups (lead source)
//   TURNSTILE_SECRET        spam check on the two write steps, when set
// Never logs or returns member details, transaction ids or ABC keys.

import {
  CLUBS, SAMPLE, abcGet, abcPost, normalizePlan, decodeTerms, validateMember, normalizeTransactionId,
  payPageUrl, buildAgreementBody, agreementOutcome, buildProspectBody, AgreementInputError, SUPPORTED_FIELDS,
} from './abc.js';

const on = (env, k) => env[k] === 'true';
const live = (env) => Boolean(env.ABC_APP_ID && env.ABC_APP_KEY) && !on(env, 'ABC_MOCK');
const json = (status, data) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});
const CACHE_SECONDS = 600;   // every ABC request is a billed hit (prep/54); plans change rarely, hashes are never cached

function clubFrom(v) {
  const n = String(v || '');
  if (CLUBS[n]) return n;
  const byId = Object.keys(CLUBS).find((k) => CLUBS[k].id === n);
  return byId || null;
}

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
  const r = await abcGet(env, club, `/clubs/plans/${encodeURIComponent(planId)}`);
  return r.ok && r.body ? r.body.paymentPlan || null : null;
}

async function loadPlans(env, club) {
  if (!live(env)) {
    return { sample: true, settings: clubSettings(SAMPLE.club), plans: SAMPLE.plans.map((p) => normalizePlan(SAMPLE.detail[p.planId])).filter(Boolean) };
  }
  return cached(`plans-${club}`, async () => {
    const [c, list] = await Promise.all([abcGet(env, club, '/clubs'), abcGet(env, club, '/clubs/plans')]);
    if (!list.ok) return { error: 'abc_unavailable' };
    const items = (list.body && list.body.plans) || [];
    const details = await Promise.all(items.slice(0, 12).map((p) => planDetail(env, club, p.planId)));
    return {
      sample: false,
      settings: clubSettings(c.ok && c.body ? c.body.club : {}),
      plans: details.map(normalizePlan).filter((p) => p && p.planId),
    };
  });
}

function clubSettings(c) {
  const o = (c && c.online) || {};
  return {
    minorAge: o.minors && o.minors.minorAge ? Number(o.minors.minorAge) || null : null,
    allowMinors: o.minors ? String(o.minors.allowMinors) === 'true' : null,
    minorMessage: (o.minors && o.minors.minorDisclaimer) || '',
    requireNameMatch: o.ccNames ? String(o.ccNames.requireCCNameMatch) === 'true' : null,
  };
}

async function turnstileOk(request, env, token) {
  if (!env.TURNSTILE_SECRET) return true;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token || '', remoteip: request.headers.get('CF-Connecting-IP') || '' }),
    });
    return Boolean((await r.json()).success);
  } catch { return false; }
}

async function readBody(request) {
  if (request.method !== 'POST') return null;
  if (Number(request.headers.get('content-length') || 0) > 20000) return null;
  try { return await request.json(); } catch { return null; }
}

export async function handleJoin(request, env, action) {
  if (!on(env, 'JOIN_ENABLED')) return json(404, { error: 'not_found' });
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
    return json(200, { club, clubName: info.name, ...data });
  }

  // GET /api/join/terms?club=9554&plan=<planId>: the agreement terms exactly as ABC returns them.
  if (action === 'terms') {
    if (request.method !== 'GET') return json(405, { error: 'method' });
    const club = clubFrom(url.searchParams.get('club'));
    const planId = String(url.searchParams.get('plan') || '');
    if (!club || !CLUBS[club].online || !/^[0-9a-f]{32}$/i.test(planId)) return json(400, { error: 'input' });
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
    if (!on(env, 'ABC_AGREEMENTS_ENABLED') || !live(env)) return json(503, { error: 'not_enabled' });
    if (!(await turnstileOk(request, env, body.turnstile))) return json(403, { error: 'verify' });
    const planId = String(body.planId || '');
    if (!/^[0-9a-f]{32}$/i.test(planId)) return json(400, { error: 'plan' });
    const tx = normalizeTransactionId(body.payment && body.payment.transactionId);
    if (!tx) return json(400, { error: 'payment' });

    // Fresh plan and hash right before the sign-up (never cached, never taken from the browser).
    const raw = await planDetail(env, club, planId);
    const plan = normalizePlan(raw);
    if (!plan || raw.planValidation === undefined || raw.planValidation === null) return json(502, { error: 'abc_unavailable' });
    if (plan.fields.unknownRequired.length) return json(409, { error: 'needs_staff' });
    // The person saw a price; if ABC's due-today total changed since, show the new summary instead of charging.
    if (Number(body.shownDueToday) !== plan.dueToday.total) return json(409, { error: 'plan_changed', plan });

    const v = validateMember(body.member || {}, plan.fields.required);
    if (!v.ok) return json(400, { error: 'member', fields: v.errors });

    // Check the Pay Page token with ABC first (GUIDE p9 item 4), including the card name match. This GET is still
    // off for HYPE's key (401, 2026-12-16): then skip it and rely on the agreement result (a name mismatch comes
    // back as queued, API-MEM-MEM-0018). A clear "bad token" answer (400/404) still stops the sign-up.
    const t = await abcGet(env, club, `/members/paypage/transactiondetails/${tx}`);
    if (!t.ok && (t.http === 400 || t.http === 404)) return json(400, { error: 'payment' });
    const td = (t.ok && t.body && t.body.result) || {};
    const holderFirst = String(td.firstName || td.accountHolderFirstName || '').trim().toLowerCase();
    const holderLast = String(td.lastName || td.accountHolderLastName || '').trim().toLowerCase();
    if (holderFirst && holderLast && (holderFirst !== v.member.firstName.toLowerCase() || holderLast !== v.member.lastName.toLowerCase())) {
      return json(409, { error: 'name_mismatch' });
    }

    let agreement;
    try {
      agreement = buildAgreementBody({
        plan, hash: raw.planValidation, member: v.member, addons: Array.isArray(body.addons) ? body.addons : [],
        payment: { transactionId: tx, paymentType: body.payment.paymentType }, campaignId: env.ABC_CAMPAIGN_ID,
      });
    } catch (e) {
      if (e instanceof AgreementInputError) return json(400, { error: e.message });
      throw e;
    }
    const outcome = agreementOutcome(await abcPost(env, club, '/members/agreements', agreement));
    const status = outcome.state === 'created' ? 200 : outcome.state === 'error' ? 422 : 202;
    return json(status, { ...outcome, memberId: undefined });   // the member id stays with ABC and staff
  }

  // POST /api/join/prospect: "start your membership"; staff finish payment. Off until Jamal's go.
  if (action === 'prospect') {
    if (!on(env, 'ABC_PROSPECTS_ENABLED') || !live(env)) return json(503, { error: 'not_enabled' });
    if (!(await turnstileOk(request, env, body.turnstile))) return json(403, { error: 'verify' });
    const v = validateMember(body.member || {}, ['firstName', 'lastName', 'email', 'cellPhone']);
    if (!v.ok) return json(400, { error: 'member', fields: v.errors });
    const r = await abcPost(env, club, '/prospects', buildProspectBody({ member: v.member, campaignId: env.ABC_CAMPAIGN_ID }));
    return r.ok ? json(200, { state: 'prospect' }) : json(r.timedOut ? 202 : 502, { state: r.timedOut ? 'check' : 'error' });
  }

  return json(404, { error: 'not_found' });
}

export { SUPPORTED_FIELDS };
