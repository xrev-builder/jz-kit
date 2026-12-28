// Records, locks and limits for the online sign-up (server/join.js). Cloudflare D1, binding JOIN_DB.
// Table layout: deploy/join-schema.sql. KV is not used: it is not atomic, and the double-charge lock must be.
//
// What is kept, per attempt: the Pay Page transaction id (not a card number; it only names ABC's stored payment),
// club, plan, the main member's name, email and mobile (staff need them to follow up), the outcome and ABC's
// agreement number; where they came from (UTMs, ad click ids, referrer, first page, GA client id, Meta cookies,
// consent) and SHA-256 of the email and phone normalized Google's way, for a later Data Manager upload.
// No card or bank details, no birthday or address. Extra people: only on a front desk pass, names and ages (people).

import { STAFF_SIGN_LINE, MEMBER_EMAIL_SUBJECT } from './join-flow.mjs';
import { PAY_LINE, fullName, personWord, FAMILY_CHECK_LINE, FAMILY_BRING_LINE, ABSENT_PEOPLE_LINE } from './join-flow.mjs';   // everyone on a front desk pass

const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE_STATES = ['pending', 'created', 'queued', 'check'];   // an "error" (confirmed before any charge) may retry

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const emailKey = (email) => sha256(String(email || '').trim().toLowerCase());

// ---------------------------------------------------------------- Source and ad data kept with each sign-up
// Jamal, 2026-12-16: every sign-up carries its hidden fields and UTMs to ABC and to our marketing records, and later
// to Google's Data Manager API. Nothing is sent to Google or Meta from here; this only stores it.

// The same 18 fields the lead forms keep (server/lead.js SOURCE_FIELDS), saved by the site on the first page.
// utm_id, ad_network, ad_device, ad_match (technical reviewer's ruling 4, 2026-12-19): attribution tags only, stored
// in join_attempts like the utm_ ones and never sent to Meta or Google Ads.
export const SOURCE_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'ad_network', 'ad_device', 'ad_match', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'referrer', 'landing_page', 'first_seen'];
// Read on the join page itself: GA client id (from the _ga cookie), Meta's _fbc and _fbp cookies, consent, page path.
export const PAGE_FIELDS = ['ga_client_id', 'fbc', 'fbp', 'consent_ad_user_data', 'consent_ad_personalization', 'page_path'];

const printable = (v, max) => String(v ?? '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, max);
// Ad click ids are kept EXACTLY or dropped, never cut or cleaned (CTO; Meta: "do not apply any modifications"):
// up to 500 visible characters with no spaces, otherwise empty.
const CLICK_IDS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid'];
const clickId = (v) => { const s = String(v ?? ''); return /^[\x21-\x7E]{1,500}$/.test(s) ? s : ''; };
// Allow-listed keys only, printable text only, length-capped. Anything else the browser sends is dropped.
export function cleanTracking(source, page) {
  const s = source && typeof source === 'object' ? source : {};
  const p = page && typeof page === 'object' ? page : {};
  const out = {};
  for (const k of SOURCE_FIELDS) out[k] = CLICK_IDS.includes(k) ? clickId(s[k]) : printable(s[k], k === 'referrer' ? 300 : 200);
  out.ga_client_id = /^\d{1,12}\.\d{1,12}$/.test(String(p.ga_client_id || '')) ? String(p.ga_client_id) : '';
  out.fbc = /^fb\.\d\.\d{10,16}\.[A-Za-z0-9_-]{1,255}$/.test(String(p.fbc || '')) ? String(p.fbc) : '';
  out.fbp = /^fb\.\d\.\d{10,16}\.\d{1,25}$/.test(String(p.fbp || '')) ? String(p.fbp) : '';
  for (const k of ['consent_ad_user_data', 'consent_ad_personalization']) out[k] = ['granted', 'denied'].includes(p[k]) ? p[k] : '';
  out.page_path = /^\/[A-Za-z0-9/_-]{0,100}$/.test(String(p.page_path || '')) ? String(p.page_path) : '';
  return out;
}
// Which ad click id came with them, by type only (the id itself stays in our records).
export const clickIdType = (t) => ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid'].filter((k) => t && t[k]).join(', ');

// Google's normalization before hashing (Data Manager API / Customer Match): email trimmed and lower-cased, and for
// gmail.com and googlemail.com the dots before the @ removed; phone in E.164 (+1 and 10 digits here).
// GOOGLE ONLY (CTO): these hashes must never be reused for Meta or anyone else. Meta's rules differ (I believe Meta
// does not remove Gmail dots; unverified, check Meta's docs first); a Meta upload builds its own hash from the email.
export function adsEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  const at = e.lastIndexOf('@'); if (at < 1) return '';
  const local = e.slice(0, at); const domain = e.slice(at + 1);
  return `${/^(gmail|googlemail)\.com$/.test(domain) ? local.replace(/\./g, '') : local}@${domain}`;
}
export function adsPhone(phone) {
  let d = String(phone || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? `+1${d}` : '';
}
export const hashOrEmpty = async (v) => (v ? sha256(v) : '');

// The note added to the new member in ABC: where they came from, in one line. Ad click ids by type only.
export function sourceNote(t, { label = '', channel = '', heard = null } = {}) {
  const utm = ['source', 'medium', 'campaign', 'content', 'term'].map((k) => (t[`utm_${k}`] ? `${k}=${t[`utm_${k}`]}` : '')).filter(Boolean).join(', ');
  return [
    'Online sign-up (website).',
    heard ? `Heard about us: ${heard.text}.` : 'Heard about us: not answered.',
    label ? `Website source: ${label}${channel ? ` (${channel})` : ''}.` : '',
    utm ? `UTM: ${utm}.` : '',
    clickIdType(t) ? `Ad click id: ${clickIdType(t)}.` : '',
  ].filter(Boolean).join(' ').slice(0, 1000);
}

// ABC member UDFs (user-defined fields) answer 401 for our key today, one of the items pending with ABC. When they
// open, these are the values to write; nothing calls this yet.
export function udfValuesFor(t, heard) {
  return { utm_source: t.utm_source, utm_medium: t.utm_medium, utm_campaign: t.utm_campaign, heard: heard ? heard.label : '' };
}

// Start an attempt. Returns { ok: true } or { ok: false, reason: 'duplicate_tx' | 'recent_signup' }.
// The INSERT on the transaction id (PRIMARY KEY) is the lock: a second request with the same id fails here and
// never reaches ABC.
// Name, email, phone and their hashes are kept for 1 year, then cleared; the source and ad data stay (Jamal,
// 2026-12-16). Rows still pending or waiting on a staff check are skipped until they are settled (CTO).
// Runs with each new sign-up and weekly from the Worker's Cron Trigger (deploy/worker.js scheduled).
// Ad ids and hashes are saved for every sign-up whatever the consent state ("Save for everyone"); the consent columns
// stay so a later upload can filter on them.
const KEEP_CONTACT_DAYS = 365;
export async function purgeOldContacts(db, now = new Date()) {
  const cutoff = new Date(now.getTime() - KEEP_CONTACT_DAYS * DAY_MS).toISOString();
  await db.prepare(
    `UPDATE join_attempts SET first_name = '', last_name = '', email = '', phone = '',
         email_hash = '', email_sha256 = '', phone_sha256 = '', people = NULL, updated_at = ?2
       WHERE created_at < ?1 AND state NOT IN ('pending', 'check')
         AND (first_name != '' OR last_name != '' OR email != '' OR phone != '' OR email_hash != ''
              OR IFNULL(email_sha256, '') != '' OR IFNULL(phone_sha256, '') != '' OR people IS NOT NULL)`,
  ).bind(cutoff, now.toISOString()).run();
  await purgeOldCounters(db, now);
  // A limited offer's slots hold hashes of an email and a phone: the same 1 year.
  try { await db.prepare('DELETE FROM offer_slots WHERE taken_at < ?1').bind(cutoff).run(); } catch { /* a database not yet migrated has no such table */ }
  // The lead forms' rows (lead_submissions, 2026-12-27): the same 1 year for the personal fields; the form's other
  // answers, the source tags and the send result stay. Its own try: a database not yet migrated has no such table.
  try {
    await db.prepare(
      `UPDATE lead_submissions SET name = NULL, phone = NULL, email = NULL, insurer = NULL, message = NULL
         WHERE created_at < ?1 AND (name IS NOT NULL OR phone IS NOT NULL OR email IS NOT NULL OR insurer IS NOT NULL OR message IS NOT NULL)`,
    ).bind(cutoff).run();
  } catch (e) {
    try { console.log('lead-store-error', JSON.stringify({ step: 'purge', error: String((e && e.message) || e).slice(0, 120) })); } catch {}
  }
}

// Counter rows (CTO): ip: rows (per visitor, per hour) go after 2 days; abc: and plancache_ rows (per day) after 90.
// The date is read from the end of the key: ip:<hash>:<action>:YYYY-MM-DDTHH, abc:YYYY-MM-DD, plancache_<what>:YYYY-MM-DD.
// ISO dates compare correctly as text.
const KEEP_IP_DAYS = 2;
const KEEP_DAILY_DAYS = 90;
export async function purgeOldCounters(db, now = new Date()) {
  const ipCut = new Date(now.getTime() - KEEP_IP_DAYS * DAY_MS).toISOString().slice(0, 13);
  const dayCut = new Date(now.getTime() - KEEP_DAILY_DAYS * DAY_MS).toISOString().slice(0, 10);
  await db.prepare(
    `DELETE FROM join_counters
       WHERE (k LIKE 'ip:%' AND substr(k, -13) < ?1)
          OR ((k LIKE 'abc:%' OR k LIKE 'plancache\\_%' ESCAPE '\\') AND substr(k, -10) < ?2)`,
  ).bind(ipCut, dayCut).run();
}

// terms (technical reviewer, 2026-12-19, rulings C and D): { version, label, agreedAt, emailText }: the key-terms
// wording version the page showed and the server checked, its readable label, when the box was ticked (the sale's
// time), and the member email's text built from the key terms shown (plan terms only, no personal details), so the
// follow-up can retry the email word for word.
// planName: the plan's name as ABC gave it, kept for alerts sent later (plan_name).
// The Pay Page accountTypes values the page may ask for (server/abc.js safePayPageUrl uses the same rule).
export const PAY_ACCOUNT_TYPES = /^(card|eft|card,eft)$/;
export async function startAttempt(db, { tx, draftTx = '', club, planId, planName = '', member, dueToday, source = {}, tracking = {}, terms = {}, payType = '', payAccountTypes = '', payDraftType = '', now = new Date() }) {
  // The purge runs with every new sign-up (simple, no scheduler). It never blocks a sign-up.
  try { await purgeOldContacts(db, now); } catch { /* tried again with the next sign-up */ }
  const eh = await emailKey(member.email);
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  const t = cleanTracking(tracking.source, tracking.page);
  const row = {
    tx, draft_tx: draftTx || null,   // NULL when there is no bank draft (UNIQUE allows many NULLs, never two equal ids)
    created_at: now.toISOString(), updated_at: now.toISOString(), club, plan_id: planId, email_hash: eh, state: 'pending',
    first_name: member.firstName || '', last_name: member.lastName || '', email: member.email || '', phone: member.cellPhone || '',
    due_today: dueToday ?? null,
    channel: source.channel || '', source_label: source.label || '', campaign_id: source.campaignId || '',
    heard: source.heard || '', heard_other: source.heardOther || '',
    ...t,   // the 14 source fields (utm_campaign included) and the 6 page fields
    // Decided on the server in join.js, never taken from cleanTracking.
    gpc: tracking.gpc ? 1 : 0,          // Global Privacy Control
    opt_out: tracking.optOut ? 1 : 0,   // "Your privacy choices" cookie hype_dns=1
    has_minor: tracking.minor ? 1 : 0,  // someone on the agreement under 18
    ads_upload_ok: adsUploadOk(tracking, t),   // the future Google Data Manager upload takes ONLY rows with 1
    email_sha256: await hashOrEmpty(adsEmail(member.email)), phone_sha256: await hashOrEmpty(adsPhone(member.cellPhone)),
    terms_version: String(terms.version || ''), terms_label: String(terms.label || ''),
    terms_agreed_at: String(terms.agreedAt || ''), confirm_text: String(terms.emailText || ''),
    plan_name: String(planName || '').slice(0, 200),
    // The Pay Page's paymentType exactly as its message gave it, cut to 40 (technical reviewer, 2026-12-21), and the
    // accountTypes the page asked the Pay Page for ('' unless card, eft or card,eft). Kept from the start, so a row
    // keeps them whatever ABC answers.
    pay_type: String(payType ?? '').slice(0, 40),
    pay_account_types: PAY_ACCOUNT_TYPES.test(String(payAccountTypes ?? '')) ? String(payAccountTypes) : '',
    // The second Pay Page pass's paymentType (monthly dues: bank draft, or a card with JOIN_CARD_DRAFT_SECOND_PASS),
    // as sent, cut to 40; '' when there was no second pass (2026-12-21).
    pay_draft_type: String(payDraftType ?? '').slice(0, 40),
  };
  if (!row.utm_campaign && source.utmCampaign) row.utm_campaign = source.utmCampaign;
  const cols = Object.keys(row);   // column names come from this code only, never from the browser
  const n = cols.length;
  // One statement (CTO): the 24-hour repeat check and the insert together, so two requests can't both pass the check.
  // Inserts nothing (changes = 0) when a live sign-up for the same email, club and plan exists in the last 24 hours.
  const sql = `INSERT INTO join_attempts (${cols.join(', ')})
    SELECT ${cols.map((_, i) => `?${i + 1}`).join(', ')}
    WHERE NOT EXISTS (SELECT 1 FROM join_attempts WHERE email_hash = ?${n + 1} AND club = ?${n + 2} AND plan_id = ?${n + 3}
      AND created_at > ?${n + 4} AND state IN (${LIVE_STATES.map((s) => `'${s}'`).join(',')}))`;
  let res;
  try {
    res = await db.prepare(sql).bind(...cols.map((c) => row[c]), eh, club, planId, since).run();
  } catch (e) {
    if (/unique|constraint/i.test(String(e && e.message))) return { ok: false, reason: 'duplicate_tx' };
    throw e;
  }
  if (!res || !res.meta || res.meta.changes !== 1) return { ok: false, reason: 'recent_signup' };
  return { ok: true };
}

// The gym's plan list, shared by every Worker for 60 minutes (CTO), so plan browsing stays well under the ABC cap.
// Hash-free: normalized plans carry no planValidation. A sale still re-reads its plan from ABC and compares.
// 6 hours (CTO, 2026-12-16): every sale re-reads its plan from ABC and compares, so a slightly old viewing price is safe.
export const PLAN_CACHE_MS = 6 * 60 * 60 * 1000;
// Bump this whenever plan parsing changes (normalizePlan, planFields, FIELD_MAP, ALLOWED_PLANS, tabs). The cached
// rows are parsed plans, so after a deploy an old row would serve old parsing for up to an hour; a new version is
// a new key, so old rows are never read again. (2: ABC's homeNumber read as the second phone, 2026-12-16.
// 3: the pay-in-full "PIF ANNUAL FEE" shown as the flyer's yearly fee, due June 1. 4: that override removed again, 2026-12-16.)
// 5: yearly fee due January 1 (ABC's date), 2026-12-16.
// 6: fees parsed through counsel's exact-name list (rule, month, day, dayLabel, off), a92f36d, 2026-12-16.
// 7: the Locker add-on held (HELD_ADDONS gains 'locker'), 1228caf, 2026-12-17. A v6 list says held: false for Locker.
// 8: the New Year offer switched on (2026-12-27): a list saved before it has none of its plans and would hide the offer for
// up to 6 hours. The parsing is the same, so the hash below is too.
export const PLAN_CACHE_VERSION = 8;
// SHA-256 of normalizePlan over the saved real plans and the built-in sample (tests/join.test.mjs 'plan shape').
// A parser change moves it and fails that test until PLAN_CACHE_VERSION is bumped and this is updated (CTO).
export const PLAN_SHAPE_HASH = '42c27f4798a9668c42d43d4a204e96dcd8e18e12ec773371b90b214c2c1e3e8c';   // version 7
// A gym whose own New Year offer came later than version 8 has a letter after the version, so only that gym's saved list is
// read again. Wayne (2026-12-28): 'b' has its three New Year plans on the test site. When Wayne is switched on for the
// real site, move it to 'c' in the same release: a list saved while it was off has none of them and would hide the offer
// for up to 6 hours (tests/new-year-wayne.test.mjs).
export const GYM_LIST_EDITION = Object.freeze({ '9553': 'b' });
export const planCacheKey = (club) => `${club}:v${PLAN_CACHE_VERSION}${GYM_LIST_EDITION[club] || ''}`;
// anyAge: the last saved list whatever its age, for viewing only when ABC is down or the day's cap is near (CTO).
export async function readPlanCache(db, club, now = new Date(), { anyAge = false } = {}) {
  const row = await db.prepare('SELECT saved_at, data FROM join_plan_cache WHERE club = ?1').bind(planCacheKey(club)).first();
  if (!row || (!anyAge && now.getTime() - Date.parse(row.saved_at) > PLAN_CACHE_MS)) return null;
  // savedAt: when this copy was saved (the deploy warm-up prints it, so a deploy's ABC cost is visible). A fresh ABC
  // read has none. Never written back: only a fresh read is saved.
  try { const d = JSON.parse(row.data); return d && typeof d === 'object' && !Array.isArray(d) ? { ...d, savedAt: String(row.saved_at || '') } : d; } catch { return null; }
}
// The saved plan list only if it is no older than maxAgeMs (the in-page join tools' prices; server/join.js /prices).
// Fail-closed (CTO): a missing or unreadable save time, or one more than 5 minutes in the future, means no list.
export async function readPlanCacheMaxAge(db, club, maxAgeMs, now = new Date()) {
  const row = await db.prepare('SELECT saved_at, data FROM join_plan_cache WHERE club = ?1').bind(planCacheKey(club)).first();
  const saved = row && typeof row.saved_at === 'string' ? Date.parse(row.saved_at) : NaN;
  const age = now.getTime() - saved;
  if (!Number.isFinite(saved) || age > maxAgeMs || age < -5 * 60 * 1000) return null;
  try { return JSON.parse(row.data); } catch { return null; }
}
// A counter's value without changing it (0 when missing).
export async function readCounter(db, key) {
  const row = await db.prepare('SELECT n FROM join_counters WHERE k = ?1').bind(key).first();
  return Number(row && row.n) || 0;
}

// Another sign-up in the last 24 hours with the same mobile, or the same first and last name, at any gym and on any
// plan (CTO: a second agreement is allowed at launch, but the staff alert flags it). Count only, for the alert.
export async function recentSimilar(db, { tx, phone, firstName, lastName, now = new Date() }) {
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM join_attempts WHERE tx != ?1 AND created_at > ?2
       AND ((?3 != '' AND phone = ?3) OR (?4 != '' AND lower(first_name) = ?4 AND lower(last_name) = ?5))`,
  ).bind(tx, since, String(phone || ''), String(firstName || '').toLowerCase(), String(lastName || '').toLowerCase()).first();
  return Number(row && row.n) || 0;
}

// Reconciliation (CTO): rows still 'pending', 'check' or 'queued' (0018, waiting on staff in ABC) after 10 minutes that have not been looked up yet, oldest
// first, one per run by default (reconcileStale). Each is looked up at ABC once (recon_at set), never re-sent.
export const RECON_AFTER_MS = 10 * 60 * 1000;
export async function staleAttempts(db, now = new Date(), limit = 5) {
  const cut = new Date(now.getTime() - RECON_AFTER_MS).toISOString();
  const r = await db.prepare(
    `SELECT tx, created_at, club, plan_id, state, first_name, last_name, email, phone FROM join_attempts
       WHERE state IN ('pending', 'check', 'queued') AND created_at < ?1 AND recon_at IS NULL ORDER BY created_at LIMIT ?2`,
  ).bind(cut, limit).all();
  return (r && r.results) || [];
}
// The lookup's result. found: ABC has the agreement (state created). none / unknown: state 'check', still locked,
// for staff (CTO: never auto-release a lock unless ABC confirms no agreement exists).
export async function markReconciled(db, tx, { result, state, agreementNumber = '', memberId = '', now = new Date() }) {
  await db.prepare(
    `UPDATE join_attempts SET recon_at = ?2, recon_result = ?3, state = ?4,
         agreement_number = CASE WHEN ?5 != '' THEN ?5 ELSE agreement_number END,
         member_id = CASE WHEN ?6 != '' THEN ?6 ELSE member_id END, updated_at = ?2
       WHERE tx = ?1 AND recon_at IS NULL`,
  ).bind(tx, now.toISOString(), result, state, agreementNumber, memberId).run();
}
export async function writePlanCache(db, club, data, now = new Date()) {
  if (JSON.stringify(data).includes('planValidation')) return false;   // never store a hash
  await db.prepare('INSERT INTO join_plan_cache (club, saved_at, data) VALUES (?1, ?2, ?3) ON CONFLICT(club) DO UPDATE SET saved_at = ?2, data = ?3')
    .bind(planCacheKey(club), now.toISOString(), JSON.stringify(data)).run();
  return true;
}

// Opaque id for the analytics sale event (CTO): a salted hash of the Pay Page id, cut to 20 characters. It can't be
// turned back into the Pay Page id, the ABC agreement number or the member id.
export const opaqueSaleId = async (tx, salt = '') => (await sha256(`hype-join-event:${salt}:${tx}`)).slice(0, 20);

// Result of the ABC source note (added, timeout, failed), saved after the reply.
// JOIN_REFUSED_TO_PROSPECT (2026-12-27): one prospect try per sale, ever. The row is claimed first by moving
// prospect_state from NULL to 'sending' in one statement; a row with any prospect_state is never claimed again.
// prospect_state then holds the result (added, timeout, failed, cap): no personal fields, so a watcher can read it.
export async function claimProspect(db, tx) {
  const r = await db.prepare("UPDATE join_attempts SET prospect_state = 'sending' WHERE tx = ?1 AND prospect_state IS NULL").bind(tx).run();
  return Boolean(r && r.meta && r.meta.changes === 1);
}
export async function saveProspectResult(db, tx, { state, http = null, id = '' }, now = new Date()) {
  await db.prepare('UPDATE join_attempts SET prospect_state = ?2, prospect_http = ?3, prospect_id = ?4, updated_at = ?5 WHERE tx = ?1')
    .bind(tx, String(state), Number.isInteger(http) ? http : null, /^[0-9a-f]{32}$/i.test(String(id || '')) ? String(id) : '', now.toISOString()).run();
}

// ---------------------------------------------------------------- front desk pass (Jamal, 2026-12-27)
// "give them something where they can just give it to the front desk and they could charge them from there and give a
// membership card and be on their way immediately." No card online: one join_attempts row, state 'desk_pass', keyed
// by the page's request id (tx = 32 hex, made once per pass on the page), so a double click or a resent request gets
// the same pass, never a second ABC call or alert. Plain columns, like every other row; purged after 1 year with them.
// The code: 8 characters from 31 (no 0, 1, I, L, O), XXXX-XXXX, from crypto.getRandomValues, nothing personal in it.
export const PASS_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PASS_CODE_RE = /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/;
export function newPassCode() {
  const out = [];
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && out.length < 8) out.push(PASS_ALPHABET[b % 31]);   // 248 = 8 x 31: no bias
  }
  return `${out.slice(0, 4).join('')}-${out.slice(4).join('')}`;
}
export const DESK_PASS_STATE = 'desk_pass';
// The other people on the pass, as the row keeps them (join_attempts.people): names, ages on the sign-up day and, on a
// Family plan, that the same-address box was ticked. Never a birth date. NULL when there is nobody else.
export const peopleJson = (member) => ((member.others || []).length ? JSON.stringify({
  people: member.others.map((p) => ({ first: p.firstName, last: p.lastName, age: p.age })), ...(member.family ? { same_address_ticked: true } : {}) }) : null);
// 'saved', or 'exists' when a row with this request id is already there (then readDeskPass gives its pass).
// tracking: as on a card sign-up (startAttempt): the source and page fields through cleanTracking, and the server's own
// answers. ads_upload_ok is 0 too when the person's own age isn't known. The row stays a LEAD (state desk_pass): an
// upload must never read it as a purchase.
export async function startDeskPass(db, args) {
  const row = await deskPassRow(args);
  const cols = Object.keys(row);
  const r = await db.prepare(`INSERT INTO join_attempts (${cols.join(', ')}) VALUES (${cols.map((_, i) => `?${i + 1}`).join(', ')}) ON CONFLICT(tx) DO NOTHING`)
    .bind(...cols.map((c) => row[c])).run();
  return r && r.meta && r.meta.changes === 1 ? 'saved' : 'exists';
}
async function deskPassRow({ tx, club, planId, planName, dueToday, code, member, source = {}, tracking = {}, now = new Date() }) {
  const t = cleanTracking(tracking.source, tracking.page);
  return {
    ...t, people: peopleJson(member),
    gpc: tracking.gpc ? 1 : 0, opt_out: tracking.optOut ? 1 : 0, has_minor: tracking.minor ? 1 : 0,
    ads_upload_ok: tracking.ageUnknown === false ? adsUploadOk(tracking, t) : 0,
    email_sha256: await hashOrEmpty(adsEmail(member.email)), phone_sha256: await hashOrEmpty(adsPhone(member.cellPhone)),
    tx, created_at: now.toISOString(), updated_at: now.toISOString(), club, plan_id: planId, plan_name: String(planName || '').slice(0, 200),
    email_hash: await emailKey(member.email), state: DESK_PASS_STATE,
    first_name: member.firstName || '', last_name: member.lastName || '', email: member.email || '', phone: member.cellPhone || '',
    due_today: Number.isInteger(dueToday) ? dueToday : null, pass_code: code,
    channel: source.channel || '', source_label: source.label || '', campaign_id: source.campaignId || '',
    heard: source.heard || '', heard_other: source.heardOther || '', utm_campaign: t.utm_campaign || source.utmCampaign || '',
  };
}

// ---------------------------------------------------------------- a limited offer's pass (Jamal, 2026-12-27: the first 100)
// A slot still counts: never freed (?6 is ''), marked as kept by staff, or younger than the cutoff (abc.js slotCutoff).
const SLOT_LIVE = "(?6 = '' OR kept_at IS NOT NULL OR taken_at >= ?6)";
// THE CLAIM, one statement (CTO, 2026-12-27): it counts and takes together, and SQLite runs one write after another, so
// two requests can never both take the last slot. Nothing is taken when the offer is full, or when this request, this
// email or this phone already has a slot. ?1 offer, ?2 tx, ?3 email hash, ?4 phone hash, ?5 now, ?6 cutoff, ?7 limit.
export const CLAIM_SLOT_SQL = `INSERT INTO offer_slots (offer, tx, email_hash, phone_hash, taken_at)
  SELECT ?1, ?2, ?3, ?4, ?5
  WHERE (SELECT COUNT(*) FROM offer_slots WHERE offer = ?1 AND ${SLOT_LIVE}) < ?7
    AND NOT EXISTS (SELECT 1 FROM offer_slots WHERE offer = ?1 AND (tx = ?2 OR ((email_hash = ?3 OR phone_hash = ?4) AND ${SLOT_LIVE})))
    AND NOT EXISTS (SELECT 1 FROM join_attempts WHERE tx = ?2)`;
// The pass and its slot are one transaction (D1 batch: if either fails, neither stays), and the row is written only when
// the claim took this request's slot. -> 'saved'; 'exists' (this request already has its pass); 'duplicate' (the email
// or phone has a slot); 'full'. A database error throws: the caller treats it as closed.
export async function startOfferPass(db, args, { offer, limit, cutoff = '' }) {
  const row = await deskPassRow(args);
  const cols = Object.keys(row); const n = cols.length;
  const eh = await sha256(adsEmail(row.email)); const ph = await sha256(adsPhone(row.phone));
  const [slot, saved] = await db.batch([
    db.prepare(CLAIM_SLOT_SQL).bind(offer, row.tx, eh, ph, row.created_at, cutoff, limit),
    db.prepare(`INSERT INTO join_attempts (${cols.join(', ')}) SELECT ${cols.map((_, i) => `?${i + 1}`).join(', ')}
      WHERE EXISTS (SELECT 1 FROM offer_slots WHERE offer = ?${n + 1} AND tx = ?${n + 2}) ON CONFLICT(tx) DO NOTHING`).bind(...cols.map((c) => row[c]), offer, row.tx),
  ]);
  if (slot.meta.changes === 1 && saved.meta.changes === 1) return 'saved';
  if (await readDeskPass(db, row.tx)) return 'exists';
  // Only to say why: the claim above has already decided.
  const twin = await db.prepare('SELECT 1 AS n FROM offer_slots WHERE offer = ?1 AND (email_hash = ?2 OR phone_hash = ?3) AND (?4 = \'\' OR kept_at IS NOT NULL OR taken_at >= ?4) LIMIT 1').bind(offer, eh, ph, cutoff).first();
  return twin ? 'duplicate' : 'full';
}
// How many slots are taken, for showing the offer or its closed line. Throws on a database error (shown as closed).
export async function offerTaken(db, offer, cutoff = '') {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM offer_slots WHERE offer = ?1 AND (?2 = '' OR kept_at IS NOT NULL OR taken_at >= ?2)").bind(offer, cutoff).first();
  if (!r || !Number.isInteger(Number(r.n))) throw new Error('offer count');
  return Number(r.n);
}
// Which spot this request took (2026-12-28): how many counted slots there are up to and including its own, in the order
// SQLite wrote them (rowid), so two passes at the same moment never read the same number. 0 when it has none. A spot freed
// by staff lowers the later numbers, so 80 or 100 can come round again.
export async function offerSpot(db, offer, tx, cutoff = '') {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM offer_slots WHERE offer = ?1 AND (?3 = '' OR kept_at IS NOT NULL OR taken_at >= ?3) AND rowid <= (SELECT rowid FROM offer_slots WHERE offer = ?1 AND tx = ?2)").bind(offer, tx, cutoff).first();
  return Number(r && r.n) || 0;
}
// The pass a request id already has (a double click): only a desk_pass row, only the fields the pass shows (the name
// and email on the pass: Jamal, 2026-12-27).
export async function readDeskPass(db, tx) {
  return db.prepare(`SELECT pass_code, club, plan_name, due_today, first_name, last_name, email, people FROM join_attempts WHERE tx = ?1 AND state = '${DESK_PASS_STATE}'`).bind(tx).first();
}

// The staff alert for a pass (legal reviewer, 2026-12-27: "Due at sign-up", the same words as the pass). abc: what
// became of the ABC prospect: noted (made, with the plan and amount in its notes), added (made, the note did not save),
// failed, cap, timeout, or off (not tried: the test site, or no ABC keys). No code anywhere (Jamal, 2026-12-27: the desk
// finds them by name).
export const DESK_ABC_LINE = Object.freeze({
  noted: 'yes, the plan and amount are in the prospect\'s notes',
  added: 'yes, but the note with the plan and amount did not save',
  failed: 'no, ABC did not take it: add them by hand',
  cap: 'no, ABC did not take it: add them by hand',
  timeout: 'unknown, ABC did not answer: check ABC before adding them',
  no_id: 'unknown, ABC gave no record number: check ABC before adding them',
  off: 'not tried (test site)',
});
// Everyone else on the pass (Jamal, 2026-12-27), one line each: "Ann Jones, adult" or "Sam Jones, child, age 9"; on a
// Family pass each with the check HYPE asked for. Empty when there is nobody else. Labels are letters only, so both
// staff email designs show each line as a row.
export function whoElseLines(member) {
  const others = (member && member.others) || [];
  if (!others.length) return [];
  const check = member.family ? `. ${FAMILY_CHECK_LINE}` : '';
  return [`Who else is on it: ${others.length} more ${others.length === 1 ? 'person' : 'people'}`,
    ...others.map((p) => `Also on it: ${fullName(p)}, ${personWord(p)}${check}`),
    ...(member.family ? ['Same address: they ticked that everyone is family and lives at the same address'] : []),
    ...(member.family && ABSENT_PEOPLE_LINE ? [`If someone is absent: ${ABSENT_PEOPLE_LINE}`] : [])];
}
// startsOn: a limited offer's pass only, when its membership can start (server/abc.js offerWords).
// spot, spots (2026-12-28): a New Year pass only, which of the offer's spots it took; left out when it isn't known.
export function deskPassAlertLines({ clubName, planName, due, member, submitted, abc, startsOn = '', spot = 0, spots = 0 }) {
  return [
    'Someone asked to join online and will pay at the front desk. Nobody has been charged. Please call them.',
    `Name: ${member.firstName} ${member.lastName}`, `Email: ${member.email || ''}`, `Mobile: ${member.cellPhone || ''}`,
    `Gym: HYPE ${clubName}`, `Plan: ${planName}`,
    `Due at sign-up, as shown to them: ${due}`,
    `Submitted: ${submitted}`,
    ...(spot > 0 && spots > 0 ? [`New Year spot ${spot} of ${spots}`] : []),
    ...(startsOn ? [`Membership can start: ${startsOn}`] : []),
    ...whoElseLines(member),
    `In ABC as a prospect: ${DESK_ABC_LINE[abc] || DESK_ABC_LINE.failed}`,
    'Reply to this email to write to them.',
  ];
}
export async function alertDeskPass(env, args) {
  const to = String(env.JOIN_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  const key = env.LEAD_RESEND_API_KEY;
  if (!to.length || !key) return { sent: 0, status: 0 };
  const lines = deskPassAlertLines(args);
  const test = env.JOIN_PREVIEW === 'true' ? '[TEST] ' : '';
  try {
    const res = await resendPost(key, { from: env.LEAD_FROM || 'HYPE Website <onboarding@resend.dev>', to, reply_to: replyToFor(args.member && args.member.email),
      subject: `${test}Online sign-up: ${args.member.firstName} ${args.member.lastName}, HYPE ${args.clubName}`, text: lines.join('\n'), html: deskPassAlertHtml(args, env) });
    return { sent: res.ok ? 1 : 0, status: Number(res.status) || 0 };
  } catch { return { sent: 0, status: 0 }; }
}
// The offer's two count alerts (2026-12-28), to JOIN_ALERT_TO, when the pass that takes that spot is saved: at
// OFFER_READY_AT and at the last spot. One try, no names in it. Returns null when this is neither spot, else { sent, status }.
export const OFFER_READY_AT = 80;
// gym: the offer's own (Wayne: 'HYPE Wayne'), named so nobody pauses the other gym's ads; '' for Dearborn Heights.
export const offerCountLine = (spot, spots, gym = '') => (spot > 0 && spot === spots ? `Pause the ${gym ? `${gym} ` : ''}New Year ads and switch ${gym ? 'that' : 'the'} offer off`
  : spot === OFFER_READY_AT && spot < spots ? `Get ready to pause the ${gym ? `${gym} ` : ''}ads` : '');
export async function alertOfferCount(env, { spot = 0, spots = 0, gym = '' }) {
  const line = offerCountLine(spot, spots, gym);
  if (!line) return null;
  const to = String(env.JOIN_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  const key = env.LEAD_RESEND_API_KEY;
  if (!to.length || !key) return { sent: 0, status: 0 };
  const test = env.JOIN_PREVIEW === 'true';
  const taken = `${spot} of ${spots} New Year spots${gym ? ` at ${gym}` : ''} are taken.`;
  try {
    const res = await resendPost(key, { from: env.LEAD_FROM || 'HYPE Website <onboarding@resend.dev>', to, reply_to: replyToFor(''),
      subject: `${test ? '[TEST] ' : ''}${line}`, text: `${line}\n${taken}`, html: staffEmailHtml({ what: 'New Year offer', name: line, todo: taken, test }, env) });
    return { sent: res.ok ? 1 : 0, status: Number(res.status) || 0 };
  } catch { return { sent: 0, status: 0 }; }
}

export async function saveNoteResult(db, tx, result, now = new Date()) {
  await db.prepare('UPDATE join_attempts SET note_state = ?2, updated_at = ?3 WHERE tx = ?1').bind(tx, String(result), now.toISOString()).run();
}
// One send per sale, ever (General Counsel): before calling Meta, claim the row by moving meta_state from empty to
// 'sending' in one statement. A row that already has any meta_state (a skip like skipped:optout, a result, or a send in
// progress) can never be claimed, so no retry, replay or later job can send it.
export async function claimMetaSend(db, tx, now = new Date()) {
  const r = await db.prepare("UPDATE join_attempts SET meta_state = 'sending', updated_at = ?2 WHERE tx = ?1 AND meta_state IS NULL")
    .bind(tx, now.toISOString()).run();
  return Boolean(r && r.meta && r.meta.changes === 1);
}
// Writes only an empty state (a skip decided now) or 'sending' (the result of our own send). A saved skip or result
// is final and is never overwritten.
export async function saveMetaResult(db, tx, result, now = new Date()) {
  await db.prepare("UPDATE join_attempts SET meta_state = ?2, updated_at = ?3 WHERE tx = ?1 AND (meta_state IS NULL OR meta_state = 'sending')")
    .bind(tx, String(result), now.toISOString()).run();
}

// ---------------------------------------------------------------- Meta Conversions API (server only)
// Meta's own normalization (checked in Meta's "Customer information parameters" docs, 2026-12-16): email trimmed and
// lower-cased, nothing else (Gmail dots KEPT, unlike Google); phone digits only, leading zeros removed, with the
// country code (here: 10-digit US numbers get a leading 1), no "+". Both SHA-256. fbc, fbp, IP and user agent are
// sent unhashed, as Meta requires. Separate from the Google hashes: never mix the two.
export const META_API_VERSION = 'v27.0';   // latest per Meta's Graph API changelog, 2026-12-16
const META_TIMEOUT_MS = 8000;
export const metaEmail = (email) => String(email || '').trim().toLowerCase();
export function metaPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10) d = `1${d}`;
  return /^1\d{10}$/.test(d) ? d : '';
}

// No _fbc cookie (no pixel on /join/) but a saved fbclid: build fbc ourselves. Meta's "fbp and fbc parameters" page
// (developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc, read 2026-12-16): format
// "version.subdomainIndex.creationTime.fbclid"; "If you're generating this field on a server, and not saving an _fbc
// cookie, use the value 1"; creationTime in milliseconds, "the timestamp when you first observed or received this
// fbclid value"; and "ClickID value is case sensitive - do not apply any modifications". Our first_seen is when the
// site saved the source with this fbclid. Meta asks for the most recent fbclid; the site keeps the first one for up to
// 90 days, so this can be an older click (a known limit, still better than none).
export function fbcFromClick(t = {}) {
  const id = String(t.fbclid || '');
  const ms = Date.parse(String(t.first_seen || ''));
  if (!/^[A-Za-z0-9_-]{1,500}$/.test(id) || !Number.isFinite(ms)) return '';
  return `fb.1.${ms}.${id}`;
}

// The page address for Meta: scheme, host and path only, never a query string or fragment (General Counsel P3: they
// can carry plan names, promo codes or emails). Anything unreadable becomes ''.
export function bareUrl(u) {
  try { const x = new URL(String(u || '')); return /^https?:$/.test(x.protocol) ? `${x.origin}${x.pathname}` : ''; } catch { return ''; }
}

// Returns what happened: sent, rejected, timeout, failed, or skipped:<why>. Never throws for a missing setup.
// Only these go to Meta (General Counsel, prep/61 and prep/61d):
// - the event: Purchase, time, the opaque event_id, and the page URL (scheme, host and path only)
// - custom_data: value and currency (USD), nothing else
// - user_data, SHA-256 hashed after Meta's normalization: email, mobile phone, first name, last name, city, state,
//   ZIP (first 5 digits), country ("us") and the ABC member id (external_id). Hashed only here, when sent; no copy
//   of name, city, state or ZIP is stored for ads.
// - user_data, unhashed as Meta requires: fbc, fbp, IP address, user agent
// Never sent: street address, date of birth, gender, the plan or its type, the form's typed text (the "How did you
// hear" Other text included), the Pay Page id, the ABC agreement number, or the member id unhashed.
// Consent, US opt-out (Jamal chose B, 2026-12-16; legal is double-checking before launch): sent UNLESS the visitor
// said no (consent_ad_user_data 'denied', e.g. from a "Do not sell or share my info" choice) or the browser sends
// Global Privacy Control. A blank or unknown answer counts as allowed.
// One rule for every ad platform (General Counsel): no sharing for a sale with GPC, the privacy-choices opt-out,
// consent denied, or anyone under 18. Meta checks it before each call; Google's upload filters on ads_upload_ok.
// FUTURE GOOGLE UPLOAD (not built; CTO): take ONLY rows with ads_upload_ok = 1 AND created_at in the last 90 days.
// A later opt-out (by email, phone or at the desk) sets ads_upload_ok = 0 with deploy/optout-by-email.sh (staff only).
export const adsUploadOk = (tracking = {}, clean = {}) =>
  (tracking.gpc || tracking.optOut || tracking.minor || tracking.insurance || clean.consent_ad_user_data === 'denied') ? 0 : 1;

// META_CAPI_ENABLED is off by default and stays off until General Counsel answers (CTO, 2026-12-16).
// Meta's normalization for customer information parameters, before hashing (prep/61d). Empty means "don't send".
export const metaName = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
export const metaCity = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const metaState = (s) => { const v = String(s || '').toLowerCase().replace(/[^a-z]/g, ''); return /^[a-z]{2}$/.test(v) ? v : ''; };
export const metaZip = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length >= 5 ? d.slice(0, 5) : ''; };
// General Counsel's PASS set (prep/61d), restored 2026-12-19 (technical reviewer re-ruled after Jamal's direction):
// hashed email, phone, first and last name, city, state, ZIP and country, plus fbc, fbp, IP and user agent.
// No external_id is sent: ABC's member id never goes, and no other id is needed.
export const META_USER_FIELDS = ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'zp', 'country', 'fbc', 'fbp', 'client_ip_address', 'client_user_agent'];

// The two events (never both for one row: each claims the row's meta_state once):
//   Purchase               a sale ABC created, with value and currency.
export async function sendMetaPurchase(env, { value, ...args }) {
  // value: the amount paid today (saleValue in server/join-flow.mjs), passed in by the sale. Unreadable: nothing is sent.
  const ok = typeof value === 'number' && Number.isFinite(value) && value >= 0;
  return sendMetaEvent(env, { ...args, eventName: 'Purchase', refuse: ok ? '' : 'no_value', custom: ok ? { value: Math.round(value * 100) / 100, currency: 'USD' } : null });
}
//   CompleteRegistration   a new front desk pass (Jamal, 2026-12-27). Nothing was paid, so never "Purchase" and no value
//                          or any other custom_data. user_data is less than a sale's: hashed email, phone, first and last
//                          name, and fbc, fbp, IP and user agent. No place or country.
export const META_PASS_FIELDS = ['em', 'ph', 'fn', 'ln', 'fbc', 'fbp', 'client_ip_address', 'client_user_agent'];
export const sendMetaRegistration = (env, args) => sendMetaEvent(env, { ...args, eventName: 'CompleteRegistration', only: META_PASS_FIELDS, custom: null, refuse: '' });

// The switch, the opt-out rules, the hashing, the claim and the one try, for both. Not exported: an event is one of the
// two above.
async function sendMetaEvent(env, { eventName, custom, refuse, only = META_USER_FIELDS, eventId, member, tracking = {}, gpc = false, optOut = false, minor = false, insurance = false, ip = '', userAgent = '', sourceUrl = '', claim = null, now = new Date() }) {
  if (String(env.META_CAPI_ENABLED || '').toLowerCase() !== 'true') return 'skipped:disabled';
  if (!env.META_PIXEL_ID || !env.META_CAPI_TOKEN) return 'skipped:not_configured';
  if (!/^\d{5,20}$/.test(String(env.META_PIXEL_ID))) return 'skipped:bad_pixel_id';
  if (minor) return 'skipped:minor';
  if (insurance) return 'skipped:insurance';
  if (gpc) return 'skipped:gpc';
  if (optOut) return 'skipped:optout';
  if (tracking.consent_ad_user_data === 'denied') return 'skipped:denied';
  if (refuse) return `skipped:${refuse}`;
  if (!/^[0-9a-f]{20}$/.test(String(eventId || ''))) return 'skipped:no_event_id';
  // A sale: exactly META_USER_FIELDS (a pass: only META_PASS_FIELDS of them, cut below): the paying adult's email, phone, first and last name, city, state, ZIP (5 digits) and
  // country, each normalized the Meta way and SHA-256 hashed here, at send time, and read only from the sign-up being
  // sent (nothing new is stored for ads); fbc, fbp, the client IP and user agent. Never street, birthday, gender, plan
  // or ABC's member id.
  const user = {};
  const m = member || {};
  const em = metaEmail(m.email); if (em) user.em = [await sha256(em)];
  const ph = metaPhone(m.cellPhone); if (ph) user.ph = [await sha256(ph)];
  const fn = metaName(m.firstName); if (fn) user.fn = [await sha256(fn)];
  const ln = metaName(m.lastName); if (ln) user.ln = [await sha256(ln)];
  const a = m.address || {};   // validateMember keeps the address under member.address (only when the plan asks)
  const ct = metaCity(a.city); if (ct) user.ct = [await sha256(ct)];
  const stt = metaState(a.state); if (stt) user.st = [await sha256(stt)];
  const zp = metaZip(a.zipCode); if (zp) user.zp = [await sha256(zp)];
  user.country = [await sha256('us')];   // always sent (Meta), hashed (General Counsel)
  const fbc = tracking.fbc || fbcFromClick(tracking);
  if (fbc) user.fbc = fbc;
  if (tracking.fbp) user.fbp = tracking.fbp;
  if (ip) user.client_ip_address = ip;
  if (userAgent) user.client_user_agent = String(userAgent).slice(0, 512);
  for (const k of Object.keys(user)) if (!only.includes(k)) delete user[k];
  const body = {
    data: [{
      event_name: eventName, event_time: Math.floor(now.getTime() / 1000), event_id: eventId,
      action_source: 'website', event_source_url: bareUrl(sourceUrl), user_data: user,
      ...(custom ? { custom_data: custom } : {}),
    }],
    // The token goes in the POST body, not the URL, so it never shows in URL logs.
    access_token: env.META_CAPI_TOKEN,
  };
  if (env.META_TEST_EVENT_CODE) body.test_event_code = String(env.META_TEST_EVENT_CODE);   // Events Manager test tab
  // The row must be claimed (claimMetaSend) right before the call; no claim, no send.
  if (claim) {
    let ok = false;
    try { ok = await claim(); } catch { ok = false; }
    if (!ok) return 'skipped:already_handled';
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), META_TIMEOUT_MS);
  try {
    const r = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${env.META_PIXEL_ID}/events`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal,
    });
    return r.ok ? 'sent' : `rejected:${r.status}`;
  } catch (e) {
    return e && e.name === 'AbortError' ? 'timeout' : 'failed';
  } finally { clearTimeout(timer); }
}

export async function finishAttempt(db, tx, outcome, now = new Date()) {
  await db.prepare(
    `UPDATE join_attempts SET state = ?2, code = ?3, agreement_number = ?4, member_id = ?5, updated_at = ?6 WHERE tx = ?1`,
  ).bind(tx, outcome.state, outcome.code || '', outcome.agreementNumber || '', outcome.memberId || '', now.toISOString()).run();
}

// ABC's reply shape for a sign-up it did not create (server/join.js replyRecord, already masked): its own UPDATE, apart
// from finishAttempt, so a database without the reply_* columns yet still records the outcome (technical reviewer,
// 2026-12-21). Created rows never get these; they stay NULL.
export async function saveReplyRecord(db, tx, rec) {
  const r = rec && typeof rec === 'object' ? rec : {};
  await db.prepare('UPDATE join_attempts SET reply_code = ?2, reply_message = ?3, reply_keys = ?4, reply_http = ?5, reply_timed_out = ?6 WHERE tx = ?1')
    .bind(tx, String(r.code || ''), String(r.message || ''), String(r.keys || ''), Number.isInteger(r.http) ? r.http : null, r.timedOut ? 1 : 0).run();
}

// +1 only while the count is under limit (the ABC meter's read count, CTO 2026-12-18). Returns the new count, or null
// at the limit: the DO UPDATE's WHERE fails, nothing is counted and RETURNING gives no row. A first row (no conflict) is
// inserted as 1, so a limit under 1 is refused before the statement.
export async function bumpBelow(db, key, limit) {
  if (!(Number(limit) >= 1)) return null;
  const row = await db.prepare(
    'INSERT INTO join_counters (k, n) VALUES (?1, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1 WHERE n < ?2 RETURNING n',
  ).bind(key, Number(limit)).first();
  return row ? Number(row.n) : null;
}

// Counters: per visitor per hour, and ABC requests per Detroit day. Returns the new count.
export async function bump(db, key) {
  const row = await db.prepare(
    'INSERT INTO join_counters (k, n) VALUES (?1, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n',
  ).bind(key).first();
  return Number(row && row.n) || 0;
}
// The IP is hashed WITH the secret salt (CTO): an unsalted IPv4 hash can be reversed by trying every address.
// The key ends in the UTC hour (YYYY-MM-DDTHH); the purge reads that to delete rows older than 2 days.
export const visitorKey = async (request, action, now = new Date(), salt = '') =>
  `ip:${(await sha256(`hype-join-ip:${salt}:${request.headers.get('CF-Connecting-IP') || 'unknown'}`)).slice(0, 24)}:${action}:${now.toISOString().slice(0, 13)}`;

// Staff alert for every attempt that needs a person (check, queued) and every sale (created), so the day's sign-ups
// can be matched against ABC. Fixed wording, no new copy. Goes only to JOIN_ALERT_TO, which needs Jamal's go
// (who receives it). Sent through Resend, the same service the lead forms use.
// No ABC agreement number in the email (CTO): staff find the sign-up in ABC by name, email and the Pay Page reference.
// Returns { sent: 1 | 0, status }: status is Resend's HTTP status, 0 when there was no answer (or nothing was tried for
// want of a key or a recipient). Resend's reply body is never read or kept. One key name: LEAD_RESEND_API_KEY.
// confirmFailed (technical reviewer, 2026-12-19, ruling D): the member's confirmation email did not go at the sale; the
// alert says so (CONFIRM_RETRY_LINE). State 'confirm_failed': the follow-up's last try failed too. Both lines are the
// builder's words, NOT YET CONFIRMED by counsel (sent to the Chief of Staff, 2026-12-19).
export const CONFIRM_RETRY_LINE = 'The member\'s confirmation email with their terms did not go out. The website will try again.';
export const CONFIRM_FAILED_LINE = 'The website could not send this member the email with the terms they agreed to online. Please contact the member.';
// Every Resend call (the staff alert and the member email) is cut off after EMAIL_TIMEOUT_MS (technical reviewer,
// 2026-12-19): both run inside the sale's waitUntil, member email first, so a hanging Resend must never use up the time
// the staff alert needs. Tests may shorten it (setEmailTimeoutForTests), never lengthen it.
export const EMAIL_TIMEOUT_MS = 8000;
let emailTimeoutMs = EMAIL_TIMEOUT_MS;
export function setEmailTimeoutForTests(ms) { emailTimeoutMs = Number.isInteger(ms) && ms > 0 && ms <= EMAIL_TIMEOUT_MS ? ms : EMAIL_TIMEOUT_MS; }
async function resendPost(key, payload) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), emailTimeoutMs);
  try {
    return await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
  } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- HTML emails (Jamal, 2026-12-19, 18:00)
// "The emails look very ugly. Make them more aesthetically pleasing and hype branded." LAYOUT ONLY. Each email goes as
// multipart: the plain text exactly as before, and an HTML part rendered FROM that same text (the member email from the
// stored confirm_text, so a retry sends the same pair). Every visible word of the HTML is the text's own, in order;
// the only additions are the member email's gym footer (EMAIL_CLUBS: the site's club data, src/data/site.ts) and the
// logo's alt text "HYPE Athletics" (seen only when images are blocked). Layout changes only how text is shown: "- "
// list markers become bullets; uppercase is CSS. One remote image (SITE_URL/email/logo.png, on a black band in light
// and dark mode), no tracking, no third-party links; the only link is the gym's tel: number, as on the confirmation
// page. tests/join-email-html.test.mjs; scripts/render-join-emails.mjs writes them to files without sending.
export const EMAIL_CLUBS = {
  '9554': { name: 'HYPE Dearborn Heights', street: '23302 W. Warren Ave.', city: 'Dearborn Heights', region: 'MI', zip: '48127', phone: '(313) 436-0043', phoneHref: '+13134360043' },
  '9553': { name: 'HYPE Wayne', street: '4635 Howe Rd.', city: 'Wayne', region: 'MI', zip: '48184', phone: '(734) 721-7400', phoneHref: '+17347217400' },
};
const E_RED = '#e1062c';
const E_HEAD = "'Barlow Condensed','Arial Narrow','Roboto Condensed',Arial,sans-serif";
const E_BODY = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const escH = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const emailSite = (env) => {
  const s = String((env && env.SITE_URL) || '').trim().replace(/\/+$/, '');
  // An https origin only: host labels of letters, digits and inner hyphens, dot-separated; no path, query, fragment,
  // port or sign-in part. One bare trailing slash is dropped above. Anything else: the real site.
  return /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(s) ? s : 'https://hypeathletics.org';
};
// The gym line under the member email: "HYPE Wayne · 4635 Howe Rd., Wayne, MI 48184 · (734) 721-7400". '' when unknown.
export const memberEmailFooterText = (club) => {
  const c = EMAIL_CLUBS[String(club || '')];
  return c ? `${c.name} · ${c.street}, ${c.city}, ${c.region} ${c.zip} · ${c.phone}` : '';
};
// Dark mode: clients that honour prefers-color-scheme (Apple Mail, iOS) get these; Outlook.com uses [data-ogsc]. The logo
// sits on a black band in every mode, so it is never white on white.
// Design (2026-12-19, "as clear concise and simple as possible"): one white column, no panels or tinted boxes. A
// single red rule marks the line to act on.
const DARK_CSS = '@media (prefers-color-scheme: dark){.hx-bg{background:#0f0f0f!important}.hx-card{background:#181818!important}'
  + '.hx-tx{color:#f3f3f0!important}.hx-mu{color:#a8a8a2!important}.hx-line{border-color:#2e2e2b!important}}'
  + '[data-ogsc] .hx-tx{color:#f3f3f0!important}[data-ogsc] .hx-mu{color:#a8a8a2!important}';
const E_INK = '#141414';
const E_MUTED = '#66665f';
const E_RULE = '#e6e4de';
const E_PAD = '32px';
function emailShell(site, inner, footer = '') {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>HYPE Athletics</title>'
    + `<style>:root{color-scheme:light dark;supported-color-schemes:light dark}${DARK_CSS}</style></head>\n`
    + '<body class="hx-bg" style="margin:0;padding:0;background:#f2f1ee;">\n'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hx-bg" style="background:#f2f1ee;"><tr><td align="center" style="padding:24px 12px;">\n'
    + '<table role="presentation" width="600" cellpadding="0" cellspacing="0" class="hx-card" style="width:100%;max-width:600px;background:#ffffff;">\n'
    + `<tr><td style="background:#0a0a0a;padding:20px ${E_PAD};"><img src="${escH(site)}/email/logo.png" width="118" alt="HYPE Athletics" style="display:block;border:0;height:auto;max-width:118px;color:#ffffff;font:700 16px ${E_HEAD};"></td></tr>\n`
    + inner
    + (footer ? `<tr><td style="padding:0 ${E_PAD} 28px;"><div class="hx-line hx-mu" style="border-top:1px solid ${E_RULE};padding-top:16px;font:400 13px/1.5 ${E_BODY};color:${E_MUTED};">${footer}</div></td></tr>\n` : '<tr><td style="font-size:0;line-height:0;height:12px;">&nbsp;</td></tr>\n')
    + '</table></td></tr></table></body></html>';
}
// Member email, round 2 (Jamal, 2026-12-19: "Why even show price. Leave it at checkout. Don't make price the star of the
// show."). The action comes first: the "Next step:" paragraph sits right under the logo, its first sentence as the lead
// line (the largest text in the email), the rest of it as a normal paragraph. "Key terms" follows as a quiet reference
// list at body size: every amount is still there (the email is the member's record of the terms), none is enlarged or
// bold. Layout only: every word of the text is shown, in the text's order inside each of the two parts.
const E_LEAD_PX = 19;
const E_TERM_PX = 14;
// The fees item ("...: a; b; c. Your dues can also go up...") as [the fees, the sentence after them]: the closing
// sentence is its own bullet (owner-approved break; the stored text gets it later, and then this finds nothing to split).
const splitItem = (t) => {
  const parts = t.split('; ');
  if (parts.length < 3) return [t];
  const m = /^(.*?\.) ([A-Z].*)$/.exec(parts[parts.length - 1]);
  return m ? [[...parts.slice(0, -1), m[1]].join('; '), m[2]] : [t];
};
// A list item. One that lists several things apart with "; " (the "Other fees" item) shows one to a line, with a
// little space between them: line breaks only, every word and semicolon still there and in order.
const itemHtml = (t) => {
  const parts = t.split('; ');
  if (parts.length < 3) return escH(t);
  return parts.map((p, i) => `<div style="${i ? 'padding-top:5px;' : ''}">${escH(p)}${i < parts.length - 1 ? ';' : ''}</div>`).join('');
};
const bulletRow = (t) => `<tr><td width="16" valign="top" style="padding:9px 0 0;"><div style="width:4px;height:4px;background:#a3a19a;border-radius:4px;font-size:0;line-height:0;"></div></td>`
  + `<td class="hx-tx" style="padding:0 0 9px;font:400 ${E_TERM_PX}px/1.55 ${E_BODY};color:${E_INK};">${itemHtml(t)}</td></tr>`;
const para = (t, pad = `14px ${E_PAD} 0`) => `<tr><td class="hx-tx" style="padding:${pad};font:400 15px/1.6 ${E_BODY};color:${E_INK};">${escH(t)}</td></tr>\n`;
const ROW_LINE = /^(.+?): (\$\S+)(?: \((.*)\))?$/;
const NEXT = 'Next step: ';

/** The member email's HTML part, from its plain text (memberEmailText, or the stored confirm_text on a retry). */
export function memberEmailHtml(text, { club, env } = {}) {
  const blocks = String(text).split('\n\n');
  const at = blocks.findIndex((b) => b.startsWith(NEXT));
  let inner = '';
  // 1. The action: from the "Next step:" paragraph to the end of the text, in order. "Next step:" bold and inline at
  // the start of its sentence (CoS, 2026-12-19: as a heading, the body began with a lowercase "bring", which read as
  // broken). The first sentence is the lead line beside the red rule; what follows it is ordinary paragraphs, whether
  // the text breaks after that sentence or not.
  if (at >= 0) {
    const [first, ...more] = blocks.slice(at).flatMap((b) => b.split('\n')).filter((l) => l !== '');
    const cut = first.indexOf('. ');
    const lead = cut < 0 ? first : first.slice(0, cut + 1);
    const rest = cut < 0 ? [] : [first.slice(cut + 2)];
    inner += `<tr><td style="padding:30px ${E_PAD} 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-left:3px solid ${E_RED};padding:1px 0 1px 16px;">`
      + `<div class="hx-tx" style="font:400 ${E_LEAD_PX}px/1.45 ${E_BODY};color:${E_INK};"><b style="font-weight:700;">Next step:</b> ${escH(lead.slice(NEXT.length))}</div>`
      + '</td></tr></table></td></tr>\n';
    for (const l of [...rest, ...more]) inner += para(l);
  }
  // 2. The reference: everything before it. "Key terms" is a small quiet label; the amount rows and the "- " items are
  // one plain list at the same size and weight.
  for (const block of at >= 0 ? blocks.slice(0, at) : blocks) {
    const lines = block.split('\n');
    if (lines[0] !== 'Key terms') { for (const l of lines) inner += para(l); continue; }
    inner += `<tr><td style="padding:28px ${E_PAD} 0;"><div class="hx-line hx-mu" style="border-top:1px solid ${E_RULE};padding-top:18px;font:700 12px/1.2 ${E_BODY};text-transform:uppercase;letter-spacing:.14em;color:${E_MUTED};">Key terms</div></td></tr>\n`;
    let list = '';
    const flush = () => { if (list) { inner += `<tr><td style="padding:12px ${E_PAD} 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${list}</table></td></tr>\n`; list = ''; } };
    for (const l of lines.slice(1)) {
      if (l.startsWith('- ')) list += splitItem(l.slice(2)).map(bulletRow).join('');
      else if (ROW_LINE.test(l)) list += bulletRow(l);
      else { flush(); inner += para(l); }
    }
    flush();
  }
  inner += '<tr><td style="font-size:0;line-height:0;height:18px;">&nbsp;</td></tr>\n';
  const c = EMAIL_CLUBS[String(club || '')];
  const footer = c ? `<b class="hx-tx" style="color:${E_INK};">${escH(c.name)}</b> · ${escH(`${c.street}, ${c.city}, ${c.region} ${c.zip}`)} · <a href="tel:${escH(c.phoneHref)}" class="hx-mu" style="color:${E_MUTED};text-decoration:underline;">${escH(c.phone)}</a>` : '';
  return emailShell(emailSite(env), inner, footer);
}

/** The staff alert's HTML part, from its own lines (staffAlertLines): the first line as the heading, counsel's and the
 * retry sentences beside a red rule (staff act on them), "Label: value" lines as a plain list. Every line, in order;
 * no footer. */
export function staffAlertHtml(lines, env) {
  const [head, ...rest] = lines;
  let inner = `<tr><td class="hx-tx" style="padding:28px ${E_PAD} 6px;font:700 22px/1.3 ${E_BODY};color:#0a0a0a;">${escH(head)}</td></tr>\n`;
  let table = '';
  const flush = () => { if (table) { inner += `<tr><td style="padding:14px ${E_PAD} 18px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${table}</table></td></tr>\n`; table = ''; } };
  for (const l of rest) {
    const m = /^([A-Z][A-Za-z ]{0,30}): (.+)$/.exec(l);
    if (m) {
      table += `<tr><td class="hx-line hx-mu" style="padding:9px 16px 9px 0;font:400 14px/1.45 ${E_BODY};color:${E_MUTED};vertical-align:top;border-top:1px solid ${E_RULE};" width="30%">${escH(m[1])}:</td>`
        + `<td class="hx-line hx-tx" style="padding:9px 0;font:600 15px/1.45 ${E_BODY};color:${E_INK};vertical-align:top;border-top:1px solid ${E_RULE};word-break:break-word;">${escH(m[2])}</td></tr>`;
    } else {
      flush();
      inner += `<tr><td style="padding:12px ${E_PAD} 2px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="hx-tx" style="border-left:3px solid ${E_RED};padding:2px 0 2px 16px;font:400 16px/1.55 ${E_BODY};color:${E_INK};">${escH(l)}</td></tr></table></td></tr>\n`;
    }
  }
  flush();
  return emailShell(emailSite(env), inner);
}

// ---------------------------------------------------------------- shared pieces of the front desk pass and staff emails
// (Jamal, 2026-12-27: "the email that sends as confirmation to the customer is good, and to all of us staff is
// professional and branded properly"). The same shell as the member email: logo on black, one white column, dark mode.
// Everything a person typed goes through escH. A link's address is built here, never taken from a form.
// rows: [label, value, href?]. An empty value leaves its row out.
export function emailTable(rows) {
  const cell = `border-top:1px solid ${E_RULE};vertical-align:top;`;
  // An email address: a little smaller, and on a narrow phone it wraps after its "@", never inside ".com".
  const isMail = (href) => String(href || '').startsWith('mailto:');
  const shown = (value, href) => (isMail(href) ? escH(value).replace('@', '@<wbr>') : escH(value));
  const html = rows.filter(([, v]) => String(v ?? '') !== '').map(([label, value, href]) => `<tr><td class="hx-line hx-mu" width="28%" style="padding:10px 12px 10px 0;font:400 14px/1.45 ${E_BODY};color:${E_MUTED};${cell}">${escH(label)}</td>`
    + `<td class="hx-line hx-tx" style="padding:10px 0;font:600 15px/1.45 ${E_BODY};color:${E_INK};${cell}word-break:break-word;white-space:pre-line;">${href ? `<a href="${escH(href)}" class="hx-tx" style="color:${E_INK};text-decoration:underline;${isMail(href) ? 'font-size:14px;' : ''}">${shown(value, href)}</a>` : escH(value)}</td></tr>`).join('');
  return `<tr><td style="padding:20px ${E_PAD} 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${html}</table></td></tr>\n`;
}
// Buttons at least 44 px tall. buttons: [label, href]; the first is the red one.
export function emailButtons(buttons) {
  const html = buttons.filter(([, href]) => href).map(([label, href], i) => `<a href="${escH(href)}"${i ? ' class="hx-tx hx-line"' : ''} style="display:inline-block;margin:0 8px 8px 0;padding:13px 20px;border-radius:8px;font:700 15px/18px ${E_BODY};text-decoration:none;${i ? `color:${E_INK};border:1px solid #cfcdc6;` : `background:${E_RED};color:#ffffff;border:1px solid ${E_RED};`}">${escH(label)}</a>`).join('');
  return html ? `<tr><td style="padding:20px ${E_PAD} 0;">${html}</td></tr>\n` : '';
}
export const phonePretty = (s) => { const d = String(s ?? '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(s ?? ''); };
export const phoneTel = (s) => { const d = String(s ?? '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `+1${d}` : ''; };

export const mailHref = (email) => { const e = String(email ?? '').trim(); return REPLY_EMAIL.test(e) ? `mailto:${encodeURIComponent(e).replace('%40', '@')}` : ''; };

// The one staff email design (2026-12-27): the front desk pass alert here, and the tour, rental and insurance
// alerts (server/lead.js). Top to bottom: what happened, who, what to do next, tap to call or email, the details, and
// (website forms) where they came from.
//   what: a short label; name: the person; todo: one or two sentences; buttons, rows: as above;
//   more: { title, rows } a second table; note: a last quiet line; test: true shows that it is a test.
export function staffEmailHtml({ what, name, todo, buttons = [], rows = [], more = null, note = '', test = false }, env) {
  const inner = (test ? `<tr><td style="background:#fff3c4;color:#5c4400;padding:9px ${E_PAD};font:600 13px/1.4 ${E_BODY};">TEST from the preview site. Not a real person.</td></tr>\n` : '')
    + `<tr><td style="padding:28px ${E_PAD} 0;"><div style="font:700 12px/1.3 ${E_BODY};letter-spacing:.1em;text-transform:uppercase;color:${E_RED};">${escH(what)}</div>`
    + `<div class="hx-tx" style="padding-top:6px;font:700 26px/1.2 ${E_BODY};color:${E_INK};word-break:break-word;">${escH(name)}</div></td></tr>\n`
    + para(todo, `10px ${E_PAD} 0`)
    + emailButtons(buttons)
    + emailTable(rows)
    + (more && more.rows.length ? `<tr><td class="hx-mu" style="padding:22px ${E_PAD} 0;font:700 12px/1.3 ${E_BODY};letter-spacing:.1em;text-transform:uppercase;color:${E_MUTED};">${escH(more.title)}</td></tr>\n${emailTable(more.rows).replace('padding:20px', 'padding:10px')}` : '')
    + '<tr><td style="font-size:0;line-height:0;height:20px;">&nbsp;</td></tr>\n';
  return emailShell(emailSite(env), inner, escH(note));
}
// The pass alert as HTML, from the same lines as its plain text (deskPassAlertLines): the first line is what happened
// and what to do, the last is the note, and every "Label: value" line between them is a row.
export function deskPassAlertHtml(args, env) {
  const lines = deskPassAlertLines(args);
  const m = args.member || {};
  const href = { Email: mailHref(m.email), Mobile: phoneTel(m.cellPhone) && `tel:${phoneTel(m.cellPhone)}` };
  const rows = lines.slice(1, -1).map((l) => { const i = l.indexOf(': '); return i < 0 ? ['', l] : [l.slice(0, i), l.slice(i + 2)]; })
    .filter(([label]) => label !== 'Name').map(([label, v]) => [label, label === 'Mobile' ? phonePretty(v) : v, href[label]]);
  return staffEmailHtml({ what: 'Online sign-up', name: `${m.firstName} ${m.lastName}`, todo: lines[0],
    buttons: [[`Call ${phonePretty(m.cellPhone)}`, href.Mobile], ['Email', href.Email]], rows, note: lines[lines.length - 1], test: env.JOIN_PREVIEW === 'true' }, env);
}

// ---------------------------------------------------------------- the front desk pass, emailed to the person
// Off unless DESK_PASS_EMAIL is "true" (deploy-live.py HYPE_LIVE_DESK_PASS_EMAIL). The words are passed by the legal
// reviewer as written (2026-12-27): change none without them.
export const DESK_PASS_SUBJECT = 'Your HYPE front desk pass';
// Each gym's directions link, as on the site (src/data/site.ts mapsUrl).
export const CLUB_MAPS = Object.freeze({
  '9554': 'https://www.google.com/maps/search/?api=1&query=23302+W+Warren+Ave+Dearborn+Heights+MI+48127',
  '9553': 'https://www.google.com/maps/search/?api=1&query=4635+Howe+Rd+Wayne+MI+48184',
});
// others: everyone else on the pass, by name only. family: what to bring for a Family plan (FAMILY_BRING_LINE).
const deskPassParts = ({ club, firstName, lastName, planName, due, others = [], family = false, payLine = PAY_LINE }) => {
  const c = EMAIL_CLUBS[String(club || '')];
  return {
    c, maps: CLUB_MAPS[String(club || '')], hi: `Hi ${firstName},`,
    lead: `You're almost in. Show this at the ${c.name} front desk and we'll finish your membership.`,
    rows: [['Name', `${firstName} ${lastName}`], ...(others.length ? [['Also on this membership', others.map(fullName).join(', ')]] : []), ['Gym', c.name], ['Plan', planName], ['Due at sign-up', due]],
    // payLine: a limited offer has its own (server/abc.js offerWords); every other pass has PAY_LINE.
    notes: [`Nothing has been charged. ${payLine}`, family ? FAMILY_BRING_LINE : 'Bring a photo ID.'],
    address: `${c.street}, ${c.city}, ${c.region} ${c.zip}`,
  };
};
/** The pass email's plain text. */
export function deskPassEmailText(args) {
  const p = deskPassParts(args);
  return [p.hi, p.lead, p.rows.map(([l, v]) => `${l}: ${v}`).join('\n'), ...p.notes, `${p.c.name}\n${p.address}\n${p.c.phone}\nDirections: ${p.maps}`].join('\n\n');
}
/** The same words as HTML. */
export function deskPassEmailHtml(args, env) {
  const p = deskPassParts(args);
  const inner = para(p.hi, `30px ${E_PAD} 0`)
    + `<tr><td style="padding:14px ${E_PAD} 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="hx-tx" style="border-left:3px solid ${E_RED};padding:1px 0 1px 16px;font:400 ${E_LEAD_PX}px/1.45 ${E_BODY};color:${E_INK};">${escH(p.lead)}</td></tr></table></td></tr>\n`
    + emailTable(p.rows)
    + p.notes.map((n) => para(n)).join('')
    + emailButtons([['Directions', p.maps]])
    + `<tr><td style="font-size:0;line-height:0;height:18px;">&nbsp;</td></tr>\n`;
  const footer = `<b class="hx-tx" style="color:${E_INK};">${escH(p.c.name)}</b><br>${escH(p.address)}<br><a href="tel:${escH(p.c.phoneHref)}" class="hx-mu" style="color:${E_MUTED};text-decoration:underline;">${escH(p.c.phone)}</a>`;
  return emailShell(emailSite(env), inner, footer);
}
// One send, never retried. Replies go to HYPE's own address. Returns { sent, status } like the other emails; never throws.
export async function sendDeskPassEmail(env, args) {
  const addr = String((args && args.email) || '').trim();
  const key = env.LEAD_RESEND_API_KEY;
  const testSite = env.JOIN_PREVIEW === 'true';
  const from = String(env.LEAD_FROM || '').trim() || (testSite ? 'HYPE Website <onboarding@resend.dev>' : '');
  if (!addr || !key || !from || !EMAIL_CLUBS[String(args.club || '')]) return { sent: 0, status: 0 };
  try {
    const res = await resendPost(key, { from, to: [addr], reply_to: REPLY_FALLBACK, subject: `${testSite ? '[TEST] ' : ''}${DESK_PASS_SUBJECT}`, text: deskPassEmailText(args), html: deskPassEmailHtml(args, env) });
    return { sent: res.ok ? 1 : 0, status: Number(res.status) || 0 };
  } catch { return { sent: 0, status: 0 }; }
}

/** The staff alert's lines, exactly as its plain text (one line each, no blank lines). */
// JOIN_REFUSED_TO_PROSPECT (2026-12-27): the alert's one line when a prospect was tried after a definite refusal.
export const prospectAlertLine = (p) => `In ABC as a prospect: ${p === 'added' ? 'yes' : p === 'timeout' ? 'unknown (ABC did not answer)' : 'no'}. Check ABC for any charge before contacting the person.`;
export function staffAlertLines({ state, club, clubName, planName, member, code, tx, sourceLabel, heard, similar = 0, confirmFailed = false, prospect }) {
  const what = {
    created: 'New online membership. Please match it in ABC.',
    queued: 'Online sign-up waiting in ABC for staff to finish (name on card did not match, or a minor).',
    check: 'Online sign-up result unknown. Check ABC before anyone tries again. The card may or may not have been charged.',
    error: 'ABC refused an online sign-up as sent (code below), so the website let the person correct it and try again. Please make sure nothing was created or charged in ABC.',
    // Reconciliation (the 15-minute check of sign-ups left unsettled)
    recon_found: 'An unsettled online sign-up IS in ABC (found by the website\'s follow-up check). The website did not confirm it to the member. Please contact them.',
    recon_none: 'Not found by the website\'s automatic check. It may still exist (for example, a returning member). Check ABC by the member\'s name before anyone tries again.',
    recon_unknown: 'The website could not check an unsettled online sign-up with ABC. Please check ABC by hand and contact the member before anyone tries again.',
    confirm_failed: CONFIRM_FAILED_LINE,
  }[state] || `Online sign-up: ${state}`;
  return [
    what, '',
    // Counsel's sign-in-store sentence for staff (2026-12-19), on every sale.
    ...(state === 'created' ? [STAFF_SIGN_LINE] : []),
    ...(state === 'created' && confirmFailed === true ? [CONFIRM_RETRY_LINE] : []),
    `Club: ${clubName} (${club})`, `Plan: ${planName}`,
    `Name: ${member.firstName} ${member.lastName}`, `Email: ${member.email || ''}`, `Mobile: ${member.cellPhone || ''}`,
    code ? `ABC code: ${code}` : '',
    // Only when a prospect was tried for this sale (prospect is null when the row was already claimed: no line).
    typeof prospect === 'string' ? prospectAlertLine(prospect) : '',
    sourceLabel ? `Came from: ${sourceLabel}` : '',
    heard ? `Heard about us: ${heard}` : '',
    similar > 0 ? `Note: ${similar} other online sign-up${similar === 1 ? '' : 's'} with the same mobile or name in the last 24 hours. Check for a duplicate.` : '',
    `Pay Page reference: ${String(tx).slice(-8)}`,
  ].filter((l) => l !== '');
}

// reply_to on site emails (CTO, 2026-12-27, when live LEAD_FROM became the interim hype@xrev.co sender): never empty.
// The visitor's or member's email when it reads as one, else HYPE's own address, so no reply lands on the sender.
export const REPLY_FALLBACK = 'info@hypeathletics.org';
const REPLY_EMAIL = /^[^\s@<>,"]+@[^\s@<>,"]+\.[^\s@<>,"]+$/;
export const replyToFor = (email) => {
  const e = String(email ?? '').trim();
  return e.length <= 254 && REPLY_EMAIL.test(e) ? e : REPLY_FALLBACK;
};

export async function alertStaff(env, args) {
  const to = String(env.JOIN_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  const key = env.LEAD_RESEND_API_KEY;
  if (!to.length || !key) return { sent: 0, status: 0 };
  const lines = staffAlertLines(args);
  const test = env.JOIN_PREVIEW === 'true' ? '[TEST] ' : '';
  try {
    const res = await resendPost(key, { from: env.LEAD_FROM || 'HYPE Website <onboarding@resend.dev>', to, reply_to: replyToFor(args.member && args.member.email), subject: `${test}Online sign-up: ${args.state}`, text: lines.join('\n'), html: staffAlertHtml(lines, env) });
    const status = Number(res.status) || 0;
    return { sent: res.ok ? 1 : 0, status };
  } catch { return { sent: 0, status: 0 }; }
}

// The member's confirmation email (General Counsel's sign-in-store wording, 2026-12-19; Jamal: the member's email comes
// from the site, ABC's own agreement email is off). To the member's own address, only for a sale ABC created:
// counsel's subject, then text: memberEmailText (server/join-flow.mjs) of the key terms box exactly as the checkout
// showed it, built once by the Worker at the sale and kept on our record (confirm_text) so a retry sends the same words.
// Plain text plus its HTML layout (multipart); no agreement number, member id or Pay Page id. "[TEST] " before the subject on the test site, as the
// staff alert. Returns { sent, status } like alertStaff; it never changes the sale's outcome. The sender: LEAD_FROM;
// the test site's fallback only when JOIN_PREVIEW is on (a real sale is refused earlier without a HYPE sender).
// HTML part (2026-12-19): memberEmailHtml of the same text, with the gym footer for club; the text part is unchanged.
export async function sendMemberConfirm(env, { to, text, club }) {
  const addr = String(to || '').trim();
  const key = env.LEAD_RESEND_API_KEY;
  const testSite = env.JOIN_PREVIEW === 'true';
  const from = String(env.LEAD_FROM || '').trim() || (testSite ? 'HYPE Website <onboarding@resend.dev>' : '');
  if (!addr || !key || !text || !from) return { sent: 0, status: 0 };
  const test = testSite ? '[TEST] ' : '';
  try {
    const res = await resendPost(key, { from, to: [addr], subject: `${test}${MEMBER_EMAIL_SUBJECT}`, text: String(text), html: memberEmailHtml(String(text), { club, env }) });
    return { sent: res.ok ? 1 : 0, status: Number(res.status) || 0 };
  } catch { return { sent: 0, status: 0 }; }
}

// Retrying the member email (technical reviewer, 2026-12-19, ruling D): rows ABC created whose confirmation email has
// not gone (confirm_sent 0, or never tried because the work after the reply was cut off), at least 10 minutes old and
// at most 3 days, not found by the follow-up lookup, with the text kept, and fewer than CONFIRM_TRIES tries in all
// (the sale's own try counts). Oldest first, a few per 15-minute run. No ABC call.
export const CONFIRM_TRIES = 3;
export async function unsentConfirms(db, now = new Date(), limit = 2) {
  const cut = new Date(now.getTime() - RECON_AFTER_MS).toISOString();
  const floor = new Date(now.getTime() - 3 * DAY_MS).toISOString();
  const r = await db.prepare(
    `SELECT tx, club, plan_id, plan_name, first_name, last_name, email, phone, confirm_text, confirm_tries FROM join_attempts
       WHERE state = 'created' AND COALESCE(confirm_sent, 0) = 0 AND recon_at IS NULL AND confirm_text IS NOT NULL
         AND confirm_text != '' AND COALESCE(confirm_tries, 0) < ?1 AND created_at < ?2 AND created_at > ?3
       ORDER BY created_at LIMIT ?4`,
  ).bind(CONFIRM_TRIES, cut, floor, limit).all();
  return (r && r.results) || [];
}

// What became of an email about one sign-up (CTO, 2026-12-18): <which>_sent 1 or 0 and Resend's HTTP status, never its
// body. Only the names on this list have columns (deploy/join-schema.sql): the staff alert and the member's
// confirmation email ('confirm', 2026-12-19; existing databases: deploy/join-migrate.sh).
export const EMAIL_RECORDS = Object.freeze(['alert', 'confirm']);
export async function saveEmailResult(db, tx, which, { sent, status } = {}) {
  if (!EMAIL_RECORDS.includes(which)) throw new Error(`no email record named ${which}`);
  const s = Number(status);
  // The member email also counts its tries (confirm_tries), for the bounded retry (unsentConfirms).
  const tries = which === 'confirm' ? ', confirm_tries = COALESCE(confirm_tries, 0) + 1' : '';
  await db.prepare(`UPDATE join_attempts SET ${which}_sent = ?2, ${which}_status = ?3${tries} WHERE tx = ?1`)
    .bind(tx, sent === 1 ? 1 : 0, Number.isInteger(s) && s >= 0 && s < 1000 ? s : 0).run();
}
