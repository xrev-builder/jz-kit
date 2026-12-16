// Records, locks and limits for the online sign-up (server/join.js). Cloudflare D1, binding JOIN_DB.
// Table layout: deploy/join-schema.sql. KV is not used: it is not atomic, and the double-charge lock must be.
//
// What is kept, per attempt: the Pay Page transaction id (not a card number; it only names ABC's stored payment),
// club, plan, the main member's name, email and mobile (staff need them to follow up), the outcome and ABC's
// agreement number. No card or bank details, no extra people's details, no birthday or address.

const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE_STATES = ['pending', 'created', 'queued', 'check'];   // an "error" (confirmed before any charge) may retry

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const emailKey = (email) => sha256(String(email || '').trim().toLowerCase());

// Start an attempt. Returns { ok: true } or { ok: false, reason: 'duplicate_tx' | 'recent_signup' }.
// The INSERT on the transaction id (PRIMARY KEY) is the lock: a second request with the same id fails here and
// never reaches ABC.
export async function startAttempt(db, { tx, club, planId, member, dueToday, source = {}, now = new Date() }) {
  const eh = await emailKey(member.email);
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  const recent = await db.prepare(
    `SELECT 1 FROM join_attempts WHERE email_hash = ?1 AND club = ?2 AND plan_id = ?3 AND created_at > ?4
       AND state IN (${LIVE_STATES.map((s) => `'${s}'`).join(',')}) LIMIT 1`,
  ).bind(eh, club, planId, since).first();
  if (recent) return { ok: false, reason: 'recent_signup' };
  try {
    await db.prepare(
      `INSERT INTO join_attempts (tx, created_at, updated_at, club, plan_id, email_hash, state, first_name, last_name, email, phone, due_today, channel, source_label, utm_campaign, campaign_id, heard, heard_other)
       VALUES (?1, ?2, ?2, ?3, ?4, ?5, 'pending', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`,
    ).bind(tx, now.toISOString(), club, planId, eh, member.firstName || '', member.lastName || '', member.email || '', member.cellPhone || '', dueToday ?? null,
      source.channel || '', source.label || '', source.utmCampaign || '', source.campaignId || '', source.heard || '', source.heardOther || '').run();
  } catch (e) {
    if (/unique|constraint/i.test(String(e && e.message))) return { ok: false, reason: 'duplicate_tx' };
    throw e;
  }
  return { ok: true };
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
export async function alertStaff(env, { state, club, clubName, planName, member, agreementNumber, code, tx, sourceLabel, heard }) {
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
    agreementNumber ? `ABC agreement number: ${agreementNumber}` : '', code ? `ABC code: ${code}` : '',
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
