// "Next at HYPE" reader: HYPE's upcoming programs from LeagueApps' keyed Public API, TEST SITE ONLY.
// Jamal's standing go, 2026-12-17: name, date, price and link only. Conditions (CTO and General Counsel) are listed
// where each is met. The live site never runs this (deploy/deploy-preview.py is the only deploy that binds it).
//
// Flow: a daily cron (EVENTS_CRON, UTC) reads each LeagueApps site ON ITS OWN, keeps HYPE's listing fields only, and
// saves each site's list in the preview-only KV namespace EVENTS. GET /api/events serves the saved lists to the home
// page. Gates, all needed: LEAGUEAPPS_EVENTS_ENABLED='true' (read), LEAGUEAPPS_EVENTS_SHOW='true' (serve), the EVENTS
// binding, and per site its key secret LEAGUEAPPS_KEY_<site id>. Missing any: nothing is read or nothing is served, and
// the page keeps the site's own program list (CTO: never Dearborn Heights only while looking complete; a site with no
// key or a failed read keeps the hand-kept list for that gym).
// Never: keys in a reply or log, descriptions, links from the source, invented fields, retries in a loop, requester
// details in logs.
import { SITES, KINDS, MAX_ITEMS, MAX_TITLE, MAX_FIELD, checkItem } from './events-shape.mjs';

export const LA_API = 'https://public.leagueapps.io/v1/sites';
export const TIMEOUT_MS = 10_000;                 // CTO: a 10-second timeout on the read
export const STALE_MS = 2 * 24 * 3600 * 1000;     // CTO: keep the last good list for 2 days, then show nothing from it
export const EVENTS_CRON = '0 10 * * *';          // once a day, 10:00 UTC (5 or 6 AM in Detroit)
const MAX_RAW = 2000;                             // programs looked at per site per read

// UNVERIFIED (2026-12-17): LeagueApps' documentation pages could not be read, so these field names are the likely ones,
// not checked ones. The read saves the response's FIELD NAMES (never values) to the status record so the Chief of
// Staff can check them before LEAGUEAPPS_EVENTS_SHOW is turned on. Change only this table if they differ.
export const FIELDS = {
  id: ['programId', 'id'],
  title: ['name', 'programName'],
  start: ['startTime', 'startDate'],
  kind: ['type', 'programType'],
  price: ['price', 'cost'],
  free: ['free', 'isFree'],
  state: ['state'],
  hidden: ['private', 'isPrivate', 'deleted'],
};
// LeagueApps listings the reader never shows (Chief of Staff for Jamal, 2026-12-18). 5259743 is still the cooking-class
// listing ("Whisking Up Memories", Jan 11, FREE) that the Daddy Daughter Dance was wrongly tied to; the dance is now a
// "coming soon" event with no listing (src/data/site.ts events). An id comes off this list only on Jamal's word, once
// HYPE's listing is the real dance (and its price, time and gym have been back to General Counsel).
// Kept HERE, in the Worker-only reader, not in server/events-shape.mjs: that module is also bundled into the page
// (src/lib/events-shape.mjs), and no built file may contain this id (counsel, 2026-12-18). Applied when a list is read
// and again when a saved list is served, so a list saved before this change cannot bring it back.
export const HIDDEN_LA_IDS = Object.freeze(['5259743']);
// String(): a saved list or a future parse that keeps the id as a number (5259743) is dropped the same (CTO, 2026-12-18).
export const shown = (it) => Boolean(it) && !HIDDEN_LA_IDS.includes(String(it.id)) && !CHECKOUT_FEE.test(String(it.title ?? ''));

// Words about an extra fee for paying ("transaction fee", "processing fee at checkout", "plus fees"): never on the site
// (Jamal, 2026-12-27: "dont say anything like this on the site again"). No fee field is read from LeagueApps, and a
// listing whose own name says it is not shown. The built site is checked with the same rule (tests/build-share.test.mjs).
// Not caught, on purpose: HYPE's own enrollment, yearly and annual fees. Kept here, not in the module the page bundles.
export const CHECKOUT_FEE = new RegExp([
  String.raw`\b(?:transaction|processing|convenience|handling|booking|checkout|service|platform|card)[\s-]+(?:fees?|charges?|surcharges?)\b`,
  String.raw`\b(?:fees?|charges?|surcharges?)\s+(?:(?:may\s+)?(?:apply|applies|added|due)\s+)?(?:at|on|during)\s+(?:online\s+)?(?:checkout|registration)\b`,
  String.raw`\bplus\s+(?:a\s+)?(?:fees?|surcharges?)\b`,
].join('|'), 'i');

// The response's list of programs: the body itself, or one of these fields.
export const LIST_FIELDS = ['programs', 'results', 'data'];
// LeagueApps program type -> the link path HYPE's existing links use (src/data/programs.ts). Others are skipped.
export const KIND_MAP = { LEAGUE: 'leagues', CAMP: 'camps', EVENT: 'events' };
// Program states that may be listed (includeState values in the docs' search results). Others are skipped.
export const STATES = ['LIVE', 'UPCOMING'];

const own = (o, k) => o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const field = (raw, names) => { for (const n of names) if (own(raw, n)) return raw[n]; return undefined; };
export const detroitDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });

// Fixed mechanical cleanup only (counsel): decode HTML entities and collapse spaces. Nothing is reworded or cut: a
// title that is too long, empty, or holds < or > after decoding is a parse failure (the item is skipped).
const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
export function cleanText(s) {
  if (typeof s !== 'string' || s.length > MAX_FIELD * 4) return null;
  const t = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    return own(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()] : m;
  }).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

// Price: exactly as the source has it, or the item is skipped (CTO, counsel). A number or a "$N" / "N.NN" string
// gives "$N" or "$N.NN"; "Free" only when the source says free (a free flag that is true, or the word Free).
// A zero, a missing price, a range, or any other text: null (skip).
export function priceText(raw) {
  const free = field(raw, FIELDS.free);
  const p = field(raw, FIELDS.price);
  if (free === true) return 'Free';
  if (typeof p === 'string' && /^\s*free\s*$/i.test(p)) return 'Free';
  // Copied exactly as LeagueApps gives it, never reformatted (Jamal, 2026-12-17): "45.00" shows "$45.00", "45" shows
  // "$45". A number keeps its own digits (45 -> "$45"); one that is not whole dollars or exactly two decimals as
  // written (12.5) is skipped rather than padded.
  let digits = null;
  if (typeof p === 'number' && Number.isFinite(p)) digits = String(p);
  else if (typeof p === 'string') { const m = p.trim().match(/^\$?(\d+(?:\.\d+)?)$/); if (m) digits = m[1]; }
  if (digits === null || !/^\d{1,5}(\.\d{2})?$/.test(digits) || !(Number(digits) > 0)) return null;
  return `$${digits}`;
}

// Start: an ISO date or date-time, or epoch milliseconds, as a Detroit date. Anything else: null (skip).
export function startDay(v) {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) { const t = Date.parse(v); return Number.isNaN(t) ? null : detroitDay(t); }
  if (typeof v === 'number' && Number.isFinite(v) && v > 1e12 && v < 1e13) return detroitDay(v);
  return null;
}

// One program from the source -> one item, or null. Only the five listing fields are read; nothing else (no
// description) is ever copied.
export function parseProgram(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  for (const h of FIELDS.hidden) if (raw[h] === true) return null;
  const state = field(raw, FIELDS.state);
  if (state !== undefined && !(typeof state === 'string' && STATES.includes(state.toUpperCase()))) return null;
  const idv = field(raw, FIELDS.id);
  const id = typeof idv === 'number' && Number.isSafeInteger(idv) && idv > 0 ? String(idv) : typeof idv === 'string' && /^\d{1,12}$/.test(idv) ? idv : null;
  const kv = field(raw, FIELDS.kind);
  const kind = typeof kv === 'string' && own(KIND_MAP, kv.toUpperCase()) ? KIND_MAP[kv.toUpperCase()] : null;
  const title = cleanText(field(raw, FIELDS.title));
  const start = startDay(field(raw, FIELDS.start));
  const price = priceText(raw);
  if (!id || !kind || !KINDS.includes(kind) || !title || title.length > MAX_TITLE || !start || !price) return null;
  // "Free" is held (Chief of Staff for Jamal, 2026-12-17): a program LeagueApps marks free is listed with no price.
  const fee = price === 'Free' ? null : price;
  return checkItem({ id, kind, title, start, fee });
}

// The program list in a response body, or null.
export function programList(body) {
  if (Array.isArray(body)) return body;
  for (const f of LIST_FIELDS) if (own(body, f) && Array.isArray(body[f])) return body[f];
  return null;
}

// Field names only (never values), to check the UNVERIFIED table against a real response.
function shapeOf(body, list) {
  const first = list && list.find((x) => x && typeof x === 'object' && !Array.isArray(x));
  return {
    body: Array.isArray(body) ? 'array' : body && typeof body === 'object' ? Object.keys(body).slice(0, 30).sort() : typeof body,
    item: first ? Object.keys(first).slice(0, 60).sort() : [],
  };
}

// Read one site. One request, never retried here (the next daily run is the retry). Returns
// { ok, items, skipped, error, shape }. The key goes only into the request header.
export async function readSite(env, site, { fetchImpl = fetch, now = new Date() } = {}) {
  const key = env[`LEAGUEAPPS_KEY_${site.id}`];
  if (typeof key !== 'string' || !key.trim()) return { ok: false, error: 'no_key' };
  let res;
  try {
    res = await fetchImpl(`${LA_API}/${site.id}/programs/current`, {
      method: 'GET', headers: { 'la-api-key': key.trim(), accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { ok: false, error: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'network' };
  }
  if (!res || res.status !== 200) return { ok: false, error: `http_${res ? res.status : 0}` };
  let body;
  try { body = await res.json(); } catch { return { ok: false, error: 'bad_json' }; }
  const list = programList(body);
  if (!list) return { ok: false, error: 'bad_shape', shape: shapeOf(body, null) };
  const today = detroitDay(now);
  const items = [];
  let skipped = 0;
  for (const raw of list.slice(0, MAX_RAW)) {
    let it = null;
    try { it = parseProgram(raw); } catch { it = null; }   // a parse failure skips that item, never the page
    if (!it) { skipped++; continue; }
    if (!shown(it)) {                                    // a hidden listing (HIDDEN_LA_IDS, or its name): not a parse failure
      // One hidden for its name leaves a trace (CTO, 2026-12-27): the gym's site and the listing's id, never the name.
      if (CHECKOUT_FEE.test(it.title)) console.warn(JSON.stringify({ event: 'events-hidden-fee-words', site: site.id, id: it.id }));
      continue;
    }
    if (it.start < today) continue;                      // past items are dropped (CTO)
    items.push(it);
  }
  // Programs came back but none could be read: the field table is wrong, not "nothing coming up". A failed read, so
  // the gym keeps its hand-kept list instead of showing an empty one.
  const considered = Math.min(list.length, MAX_RAW);
  if (considered > 0 && skipped === considered) return { ok: false, error: 'none_parsed', skipped, shape: shapeOf(body, list) };
  const seen = new Set();
  const out = items.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
    .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title)).slice(0, MAX_ITEMS);
  return { ok: true, items: out, skipped, shape: shapeOf(body, list) };
}

// The daily read: each site on its own. A site that fails keeps its last good list (until it goes stale); the other
// site is not touched by it. Writes EVENTS 'site:<id>' = { readAt, items } on success and 'status' every run.
export async function runEvents(env, opts = {}) {
  if (env.LEAGUEAPPS_EVENTS_ENABLED !== 'true' || !env.EVENTS) return null;
  const now = opts.now || new Date();
  const prevStatus = (await env.EVENTS.get('status', { type: 'json' }).catch(() => null)) || {};
  const status = { at: now.toISOString(), sites: {} };
  for (const site of SITES) {
    const r = await readSite(env, site, { ...opts, now });
    const prev = (prevStatus.sites && prevStatus.sites[site.id]) || {};
    const s = { gym: site.gym, keyed: r.error !== 'no_key', lastTry: now.toISOString(), ok: r.ok, lastOk: prev.lastOk || null, count: prev.count ?? 0 };
    if (r.ok) {
      await env.EVENTS.put(`site:${site.id}`, JSON.stringify({ readAt: now.toISOString(), items: r.items }));
      Object.assign(s, { lastOk: now.toISOString(), count: r.items.length, skipped: r.skipped });
    } else {
      s.error = r.error;
    }
    if (r.shape) s.shape = r.shape;
    s.stale = !s.lastOk || now - Date.parse(s.lastOk) > STALE_MS;
    status.sites[site.id] = s;
    // Log: site, outcome, counts. No key, no program text, nothing about visitors.
    console.log(JSON.stringify({ event: 'events-read', site: site.id, ok: r.ok, count: s.count, skipped: r.skipped ?? 0, error: r.error ?? null }));
    if (s.keyed && s.stale) console.warn(JSON.stringify({ event: 'events-stale', site: site.id, lastOk: s.lastOk }));
  }
  await env.EVENTS.put('status', JSON.stringify(status));
  return status;
}

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin', 'x-robots-tag': 'noindex',
};

// GET /api/events: GET only, same origin only (CTO). Serves each gym's saved list if it is fresh (2 days) and
// showing is on; otherwise null for that gym. Every item is checked again and past ones dropped on the way out.
export async function serveEvents(request, env, { now = new Date() } = {}) {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET' } });
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if ((origin && origin !== url.origin) || (fetchSite && fetchSite !== 'same-origin')) {
    return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: JSON_HEADERS });
  }
  const sites = Object.fromEntries(SITES.map((s) => [s.gym, null]));
  if (env.LEAGUEAPPS_EVENTS_ENABLED === 'true' && env.LEAGUEAPPS_EVENTS_SHOW === 'true' && env.EVENTS) {
    const today = detroitDay(now);
    for (const site of SITES) {
      const key = env[`LEAGUEAPPS_KEY_${site.id}`];
      if (typeof key !== 'string' || !key.trim()) continue;   // no key now: the hand-kept list, even if a list was saved
      let saved = null;
      try { saved = await env.EVENTS.get(`site:${site.id}`, { type: 'json' }); } catch { saved = null; }
      const t = saved && typeof saved.readAt === 'string' ? Date.parse(saved.readAt) : NaN;
      if (!saved || !Array.isArray(saved.items) || Number.isNaN(t) || now - t > STALE_MS || t - now > 5 * 60 * 1000) continue;
      sites[site.gym] = saved.items.slice(0, MAX_ITEMS).map(checkItem).filter((x) => shown(x) && x.start >= today);
    }
  }
  return new Response(JSON.stringify({ sites }), { status: 200, headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' } });
}
