// Records, locks and limits for the online sign-up (server/join.js). Cloudflare D1, binding JOIN_DB.
// Table layout: deploy/join-schema.sql. KV is not used: it is not atomic, and the double-charge lock must be.
//
// What is kept, per attempt: the Pay Page transaction id (not a card number; it only names ABC's stored payment),
// club, plan, the main member's name, email and mobile (staff need them to follow up), the outcome and ABC's
// agreement number; where they came from (UTMs, ad click ids, referrer, first page, GA client id, Meta cookies,
// consent) and SHA-256 of the email and phone normalized Google's way, for a later Data Manager upload.
// No card or bank details, no extra people's details, no birthday or address.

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

// The same 14 fields the lead forms keep (server/lead.js SOURCE_FIELDS), saved by the site on the first page.
export const SOURCE_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'referrer', 'landing_page', 'first_seen'];
// Read on the join page itself: GA client id (from the _ga cookie), Meta's _fbc and _fbp cookies, consent, page path.
export const PAGE_FIELDS = ['ga_client_id', 'fbc', 'fbp', 'consent_ad_user_data', 'consent_ad_personalization', 'page_path'];

const printable = (v, max) => String(v ?? '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, max);
// Allow-listed keys only, printable text only, length-capped. Anything else the browser sends is dropped.
export function cleanTracking(source, page) {
  const s = source && typeof source === 'object' ? source : {};
  const p = page && typeof page === 'object' ? page : {};
  const out = {};
  for (const k of SOURCE_FIELDS) out[k] = printable(s[k], k === 'referrer' ? 300 : 200);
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
         email_hash = '', email_sha256 = '', phone_sha256 = '', updated_at = ?2
       WHERE created_at < ?1 AND state NOT IN ('pending', 'check')
         AND (first_name != '' OR last_name != '' OR email != '' OR phone != '' OR email_hash != ''
              OR IFNULL(email_sha256, '') != '' OR IFNULL(phone_sha256, '') != '')`,
  ).bind(cutoff, now.toISOString()).run();
}

export async function startAttempt(db, { tx, draftTx = '', club, planId, member, dueToday, source = {}, tracking = {}, now = new Date() }) {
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
    email_sha256: await hashOrEmpty(adsEmail(member.email)), phone_sha256: await hashOrEmpty(adsPhone(member.cellPhone)),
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
const PLAN_CACHE_MS = 60 * 60 * 1000;
// TEMPORARY (CTO, 2026-12-16): the plan cache logs its D1 errors for a wrangler tail on the test site. These errors
// are about the plan table only, never member data. Remove the two console.error lines once the cache is confirmed.
export async function readPlanCache(db, club, now = new Date()) {
  let row;
  try { row = await db.prepare('SELECT saved_at, data FROM join_plan_cache WHERE club = ?1').bind(club).first(); }
  catch (e) { console.error('plancache read error', club, String(e && e.message)); throw e; }
  if (!row || now.getTime() - Date.parse(row.saved_at) > PLAN_CACHE_MS) return null;
  try { return JSON.parse(row.data); } catch { return null; }
}
export async function writePlanCache(db, club, data, now = new Date()) {
  if (JSON.stringify(data).includes('planValidation')) return false;   // never store a hash
  try {
    await db.prepare('INSERT INTO join_plan_cache (club, saved_at, data) VALUES (?1, ?2, ?3) ON CONFLICT(club) DO UPDATE SET saved_at = ?2, data = ?3')
      .bind(club, now.toISOString(), JSON.stringify(data)).run();
  } catch (e) { console.error('plancache write error', club, String(e && e.message)); throw e; }
  return true;
}

// Opaque id for the analytics sale event (CTO): a salted hash of the Pay Page id, cut to 20 characters. It can't be
// turned back into the Pay Page id, the ABC agreement number or the member id.
export const opaqueSaleId = async (tx, salt = '') => (await sha256(`hype-join-event:${salt}:${tx}`)).slice(0, 20);

// Result of the ABC source note (added, timeout, failed), saved after the reply.
export async function saveNoteResult(db, tx, result, now = new Date()) {
  await db.prepare('UPDATE join_attempts SET note_state = ?2, updated_at = ?3 WHERE tx = ?1').bind(tx, String(result), now.toISOString()).run();
}

export async function finishAttempt(db, tx, outcome, now = new Date()) {
  await db.prepare(
    `UPDATE join_attempts SET state = ?2, code = ?3, agreement_number = ?4, member_id = ?5, updated_at = ?6 WHERE tx = ?1`,
  ).bind(tx, outcome.state, outcome.code || '', outcome.agreementNumber || '', outcome.memberId || '', now.toISOString()).run();
}

// Counters: per visitor per hour, and ABC requests per Detroit day. Returns the new count.
export async function bump(db, key) {
  const row = await db.prepare(
    'INSERT INTO join_counters (k, n) VALUES (?1, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n',
  ).bind(key).first();
  return Number(row && row.n) || 0;
}
export const visitorKey = async (request, action, now = new Date()) =>
  `ip:${(await sha256(request.headers.get('CF-Connecting-IP') || 'unknown')).slice(0, 24)}:${action}:${now.toISOString().slice(0, 13)}`;

// Staff alert for every attempt that needs a person (check, queued) and every sale (created), so the day's sign-ups
// can be matched against ABC. Fixed wording, no new copy. Goes only to JOIN_ALERT_TO, which needs Jamal's go
// (who receives it). Sent through Resend, the same service the lead forms use.
// No ABC agreement number in the email (CTO): staff find the sign-up in ABC by name, email and the Pay Page reference.
export async function alertStaff(env, { state, club, clubName, planName, member, code, tx, sourceLabel, heard }) {
  const to = String(env.JOIN_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  const key = env.LEAD_RESEND_API_KEY || env.RESEND_API_KEY;
  if (!to.length || !key) return false;
  const what = {
    created: 'New online membership. Please match it in ABC.',
    queued: 'Online sign-up waiting in ABC for staff to finish (name on card did not match, or a minor).',
    check: 'Online sign-up result unknown. Check ABC before anyone tries again. The card may or may not have been charged.',
  }[state] || `Online sign-up: ${state}`;
  const lines = [
    what, '',
    `Club: ${clubName} (${club})`, `Plan: ${planName}`,
    `Name: ${member.firstName} ${member.lastName}`, `Email: ${member.email || ''}`, `Mobile: ${member.cellPhone || ''}`,
    code ? `ABC code: ${code}` : '',
    sourceLabel ? `Came from: ${sourceLabel}` : '',
    heard ? `Heard about us: ${heard}` : '',
    `Pay Page reference: ${String(tx).slice(-8)}`,
  ].filter((l) => l !== '');
  const test = env.JOIN_PREVIEW === 'true' ? '[TEST] ' : '';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.LEAD_FROM || 'HYPE Website <onboarding@resend.dev>', to, subject: `${test}Online sign-up: ${state}`, text: lines.join('\n') }),
    });
    return res.ok;
  } catch { return false; }
}
