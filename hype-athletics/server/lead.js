// Website leads: tour requests, insurance checks and rental inquiries.
// Shared by the production Pages Function (functions/api/lead.js) and the preview Worker (deploy/worker.js).
//
// What it does with each lead
//   1. Emails a staff alert (the one staff email design, server/joinstore.js staffEmailHtml).
//   2. Optionally posts the lead as JSON to a webhook (a sheet, a tracker).
//   3. Optionally emails the person a confirmation. OFF unless LEAD_AUTOREPLY = "true".
//
// Environment
//   LEAD_RESEND_API_KEY  Resend.com key that sends the email. The ONE key name for every email the site sends (lead
//                        forms, join alerts, day pass); there is no other name (CTO, 2026-12-18).
//   LEAD_FROM            verified sender, e.g. "HYPE Website <web@hypeathletics.org>"
//   LEAD_ALERT_TO        comma list. When set, EVERY alert goes to these addresses and nowhere else.
//                        Use it for testing and for the standing alert list.
//   LEAD_TO_TOUR, LEAD_TO_INSURANCE, LEAD_TO_RENTAL_DH, LEAD_TO_RENTAL_WAYNE
//                        per-kind recipients, used only when LEAD_ALERT_TO is not set
//   LEAD_WEBHOOK_URL     optional JSON webhook
//   LEAD_AUTOREPLY       "true" sends the confirmation email to the person. Leave unset until the copy is approved.
//   LEAD_TEST            "true" marks every email "TEST" (preview), and sends every email only to LEAD_ALERT_TO. With
//                        LEAD_TEST on and LEAD_ALERT_TO empty, every lead is refused (503 not_configured), nothing sent.
//   TURNSTILE_SECRET     optional spam check (pair with PUBLIC_TURNSTILE_SITE_KEY at build). Every form that posts here
//                        gets the widget and sends its token through src/components/LeadTurnstile.astro and
//                        src/lib/lead-post.ts.
//   SITE_URL             used for the logo and links in emails (default https://hypeathletics.org)
//   JOIN_DB, JOIN_EVENT_SALT  the per-visitor limit below: counted in the join database's join_counters (one row per
//                        salted visitor hash and UTC hour, key ip:<hash>:lead:<YYYY-MM-DDTHH>; the counter purge deletes
//                        ip: rows after 2 days). Without both, leads are not counted (logged as lead-limit-off).
//   TOUR_TO_ABC     "true" also adds each accepted TOUR request to ABC as one prospect (tourToAbc below). Off
//                        everywhere by default; it writes to HYPE's ABC, so on only with Jamal's go. Never on the test site.
//   ABC_APP_ID, ABC_APP_KEY, ABC_DAILY_CAP, ABC_SALE_RESERVE, JOIN_CAMPAIGN_MAP   as in server/join.js, for that prospect
//
// With no key and no webhook the endpoint answers 503 and the form shows call/email buttons instead.

import { bump, bumpBelow, readCounter, visitorKey, replyToFor, staffEmailHtml, phonePretty, phoneTel, mailHref } from './joinstore.js';
import { abcPost, buildProspectBody, campaignFor, detroitDate } from './abc.js';
import { nameForAbc } from './join-flow.mjs';

// Leads per visitor (CTO, 2026-12-18): at most this many an hour, and this many in any 24 hours. Over either: 429,
// before the spam check and before any email or webhook.
export const LEAD_LIMITS = Object.freeze({ hour: 5, day: 10 });
const HOUR_MS = 3600 * 1000;

// true when this visitor is over a limit. Counts this request first (so refused tries count too). The day total is
// the sum of this visitor's hourly rows for the last 24 hours (the current hour and the 23 before it).
export async function leadOverLimit(request, env, now = new Date()) {
  const db = env && env.JOIN_DB;
  if (!db || !env.JOIN_EVENT_SALT) {   // never an unsalted IP hash (CTO); not counted, and said so in the log
    try { console.log('lead-limit-off', JSON.stringify({ db: Boolean(db), salt: Boolean(env && env.JOIN_EVENT_SALT) })); } catch { /* logging only */ }
    return false;
  }
  try {
    const key = await visitorKey(request, 'lead', now, env.JOIN_EVENT_SALT);
    const n = await bump(db, key);
    if (n > LEAD_LIMITS.hour) return true;
    const from = key.slice(0, -13) + new Date(now.getTime() - 23 * HOUR_MS).toISOString().slice(0, 13);
    const row = await db.prepare('SELECT SUM(n) AS n FROM join_counters WHERE k >= ?1 AND k <= ?2').bind(from, key).first();
    return Number(row && row.n) > LEAD_LIMITS.day;
  } catch {
    try { console.log('lead-limit-error', '{}'); } catch { /* logging only */ }
    return false;   // a database error never stops a lead
  }
}

const DEFAULT_TO = {
  tour: (env) => env.LEAD_TO_TOUR,
  insurance: (env) => env.LEAD_TO_INSURANCE || env.LEAD_TO_TOUR,
  'rental:dearborn-heights': (env) => env.LEAD_TO_RENTAL_DH,
  'rental:wayne': (env) => env.LEAD_TO_RENTAL_WAYNE,
  'rental:belle-isle': (env) => env.LEAD_TO_RENTAL_WAYNE,
};
const FIELDS = ['kind', 'name', 'phone', 'email', 'location', 'insurer', 'when', 'eventType', 'date', 'guests', 'time', 'message', 'option', 'page'];
// option: no form sends it any more (the New Year waitlist, removed 2026-12-27 before it was ever live). It is dropped from
// every post; its column (waitlist_option) stays in the table, always NULL.
// Where the person came from. Filled in by the site (src/components/Analytics.astro), never typed by the visitor.
// utm_id, ad_network, ad_device, ad_match (2026-12-19): kept in the webhook's source object like the other tags; the
// staff email shows the same lines as before.
const SOURCE_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'ad_network', 'ad_device', 'ad_match', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'referrer', 'landing_page', 'first_seen'];

const LOCATION_NAMES = { 'dearborn-heights': 'Dearborn Heights', wayne: 'Wayne', 'belle-isle': 'Belle Isle' };
const gymName = (loc) => (loc === 'belle-isle' ? 'Belle Isle' : LOCATION_NAMES[loc] ? `HYPE ${LOCATION_NAMES[loc]}` : '');
// happened: what the person did ("... at HYPE Wayne." is added when the form named a gym). next: what staff do now.
const KIND = {
  tour: { tag: 'Tour request', happened: 'They asked for a tour', next: 'Please call them to set a time.' },
  insurance: { tag: 'Insurance check', happened: 'They asked if their insurance or fitness program covers a membership', next: 'Please call them to confirm their coverage.' },
  rental: { tag: 'Rental inquiry', happened: 'They asked about renting space', next: 'Please reply with availability and pricing.' },
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const digits = (s) => String(s || '').replace(/\D/g, '');

/** Plain-words label for where the lead came from. */
export function sourceLabel(src = {}) {
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  if (src.gclid || src.gbraid || src.wbraid) return 'Google Ads';
  if (src.fbclid && /paid|cpc|ads?/i.test(src.utm_medium || '')) return 'Facebook or Instagram ad';
  if (src.msclkid) return 'Microsoft Ads';
  if (src.ttclid) return 'TikTok ad';
  if (src.utm_source) return [src.utm_source, src.utm_medium].filter(Boolean).join(' / ');
  if (src.fbclid) return 'Facebook or Instagram';
  const ref = host(src.referrer);
  if (!ref) return 'Came straight to the site';
  if (/google\./.test(ref)) return 'Google search';
  if (/bing\.|duckduckgo\.|yahoo\./.test(ref)) return 'Search (' + ref + ')';
  if (/instagram\.|facebook\.|fb\.|t\.co$|tiktok\.|youtube\./.test(ref)) return 'Social (' + ref + ')';
  if (/chatgpt\.|openai\.|perplexity\.|claude\.ai|gemini\.google|copilot\./.test(ref)) return 'AI assistant (' + ref + ')';
  return 'Link from ' + ref;
}

function detailRows(lead) {
  const rows = [];
  const add = (label, value) => { if (value) rows.push([label, value]); };
  add('Gym', gymName(lead.location) || lead.location);
  add('Insurance or program', lead.insurer);
  add('Best time to visit', lead.when);
  add('Event type', lead.eventType);
  add('Preferred date', lead.date);
  add('Guests or players', lead.guests);
  add('Start and end time', lead.time);
  add('Message', lead.message);
  return rows;
}

const FONT_HEAD = "'Barlow Condensed','Arial Narrow','Roboto Condensed',Arial,sans-serif";
const FONT_BODY = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const RED = '#e1062c';

// The person's confirmation only (confirmEmail, off unless LEAD_AUTOREPLY). Staff alerts use staffEmailHtml.
function shell({ site, preheader, test, inner, footer }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>HYPE Athletics</title></head>
<body style="margin:0;padding:0;background:#efeeea;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#efeeea;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;">
${test ? `<tr><td style="background:#fff3c4;color:#5c4400;font:600 12px ${FONT_BODY};letter-spacing:.04em;text-align:center;padding:8px 12px;">TEST from the preview site. Not a real lead.</td></tr>` : ''}
<tr><td style="background:#0a0a0a;padding:22px 28px;border-bottom:4px solid ${RED};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td><img src="${esc(site)}/email/logo.png" width="118" alt="HYPE Athletics" style="display:block;border:0;height:auto;max-width:118px;color:#ffffff;font:700 20px ${FONT_HEAD};"></td>
    <td align="right" style="font:600 12px ${FONT_BODY};letter-spacing:.14em;text-transform:uppercase;color:#bdbdb7;">Website</td>
  </tr></table>
</td></tr>
${inner}
<tr><td style="padding:18px 28px 24px;border-top:1px solid #e7e5df;font:400 12px/1.5 ${FONT_BODY};color:#8f8f89;">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

const button = (href, label, primary) =>
  `<a href="${esc(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:12px 20px;border-radius:8px;font:700 15px ${FONT_HEAD};letter-spacing:.06em;text-transform:uppercase;text-decoration:none;${primary ? `background:${RED};color:#ffffff;` : 'background:#ffffff;color:#0a0a0a;border:1px solid #cfcdc6;'}">${esc(label)}</a>`;

/** Staff alert email. Returns { subject, html, text }. */
export function alertEmail(lead, src, env = {}) {
  const test = env.LEAD_TEST === 'true';
  const k = KIND[lead.kind];
  const where = LOCATION_NAMES[lead.location] || '';
  const subject = `${test ? '[TEST] ' : ''}New ${k.tag.toLowerCase()}: ${lead.name}${where ? ' · ' + where : ''}`;
  const rows = detailRows(lead);
  const source = sourceLabel(src);
  const srcBits = [];
  if (src.utm_campaign) srcBits.push(['Campaign', src.utm_campaign]);
  if (src.utm_content) srcBits.push(['Ad or post', src.utm_content]);
  if (src.utm_term) srcBits.push(['Search term', src.utm_term]);
  if (src.landing_page) srcBits.push(['First page seen', src.landing_page]);
  if (lead.page) srcBits.push(['Form was on', lead.page]);

  const at = gymName(lead.location);
  const todo = `${k.happened}${at ? ` at ${at}` : ''}. ${k.next}`;
  const tel = phoneTel(lead.phone);
  const mail = mailHref(lead.email);
  const note = lead.email ? 'Reply to this email to write to them.' : 'They left no email address, so please call.';
  const html = staffEmailHtml({ what: k.tag, name: lead.name, todo, test,
    buttons: [[`Call ${phonePretty(lead.phone)}`, tel && `tel:${tel}`], ['Text', tel && `sms:${tel}`], ['Email', mail]],
    rows: [['Phone', lead.phone ? phonePretty(lead.phone) : '', tel && `tel:${tel}`], ['Email', lead.email, mail], ...rows],
    more: { title: 'Where they came from', rows: [['Source', source], ...srcBits] }, note }, env);
  const text = [`${k.tag}: ${lead.name}`, todo, lead.phone ? `Phone: ${phonePretty(lead.phone)}` : '', lead.email ? `Email: ${lead.email}` : '', ...rows.map(([l, v]) => `${l}: ${v}`), `Where they came from: ${source}`, ...srcBits.map(([l, v]) => `${l}: ${v}`), note].filter(Boolean).join('\n');
  return { subject, html, text };
}

/** Confirmation to the person. DRAFT COPY: not sent unless LEAD_AUTOREPLY = "true". */
export function confirmEmail(lead, env = {}) {
  const site = (env.SITE_URL || 'https://hypeathletics.org').replace(/\/$/, '');
  const test = env.LEAD_TEST === 'true';
  const first = lead.name.split(/\s+/)[0];
  const where = LOCATION_NAMES[lead.location] || '';
  const COPY = {
    tour: {
      subject: 'We got your tour request',
      head: `You're in, ${first}.`,
      body: `Thanks for asking to see HYPE${where ? ' ' + where : ''}. Someone from our team will call or text you to lock in a time${lead.when ? ` (you picked: ${lead.when.toLowerCase()})` : ''}.`,
      next: ['Bring anyone who would join with you.', 'Have questions about plans or programs? Ask us on the tour.'],
    },
    insurance: {
      subject: 'We got your insurance question',
      head: `Thanks, ${first}.`,
      body: `We'll call you to confirm what ${lead.insurer ? lead.insurer : 'your plan'} covers at HYPE${where ? ' ' + where : ''}.`,
      next: ['Have your insurance or program card handy when we call.', 'Please do not email member ID numbers. We will take them by phone or at the front desk.'],
    },
    rental: {
      subject: 'We got your rental inquiry',
      head: `Thanks, ${first}.`,
      body: `Our rental coordinator will reply with availability and pricing${where ? ' for ' + where : ''}.`,
      next: ['Have your date, hours and head count ready.', 'Tell us about catering or extra courts when we call.'],
    },
  }[lead.kind];
  const phone = lead.location === 'wayne' || lead.location === 'belle-isle' ? ['+17347217400', '(734) 721-7400'] : ['+13134360043', '(313) 436-0043'];
  const inner = `
<tr><td style="padding:30px 28px 6px;">
  <div style="font:700 36px/1.05 ${FONT_HEAD};text-transform:uppercase;color:#0a0a0a;">${esc(COPY.head)}</div>
  <div style="font:400 16px/1.55 ${FONT_BODY};color:#3a3a37;margin-top:10px;">${esc(COPY.body)}</div>
</td></tr>
<tr><td style="padding:14px 28px 4px;">
  <div style="font:700 12px ${FONT_BODY};letter-spacing:.14em;text-transform:uppercase;color:${RED};">Before we talk</div>
  ${COPY.next.map((n) => `<div style="font:400 15px/1.5 ${FONT_BODY};color:#3a3a37;margin-top:6px;">&bull; ${esc(n)}</div>`).join('')}
</td></tr>
<tr><td style="padding:20px 28px 28px;">
  ${button('tel:' + phone[0], 'Call ' + phone[1], true)}
  ${button(site + '/membership/', 'See memberships', false)}
</td></tr>`;
  const footer = `You are getting this because you sent a request on the HYPE Athletics website. HYPE Athletics Community, 23302 W. Warren Ave., Dearborn Heights, MI 48127.`;
  const html = shell({ site, preheader: COPY.body, test, inner, footer });
  return { subject: (test ? '[TEST] ' : '') + COPY.subject, html, text: [COPY.head, COPY.body, ...COPY.next.map((n) => '- ' + n), `Call ${phone[1]}`].join('\n') };
}

// LEAD_TEST on and nowhere test email may go: every lead is refused (handleLead).
export const testWithoutInbox = (env) => env.LEAD_TEST === 'true' && list(env.LEAD_ALERT_TO).length === 0;

function recipients(lead, env) {
  const all = list(env.LEAD_ALERT_TO);
  if (all.length) return all;
  const pick = lead.kind === 'rental' ? DEFAULT_TO[`rental:${lead.location}`] || DEFAULT_TO['rental:dearborn-heights'] : DEFAULT_TO[lead.kind];
  return list(pick(env));
}

// The lead's own record (Jamal, 2026-12-27: "The site needs to keep the forms themselves"): one lead_submissions row per
// accepted post, written before any email, NULL for every field the form did not send. The form's names map to these
// columns (when, date, time and option are SQL words, so they get longer names).
export const LEAD_COLUMN = Object.freeze({ kind: 'kind', location: 'location', name: 'name', phone: 'phone', email: 'email',
  insurer: 'insurer', when: 'when_wanted', eventType: 'event_type', date: 'event_date', guests: 'guests', time: 'event_time',
  message: 'message', option: 'waitlist_option', page: 'page' });
const storeError = (kind, step, e) => {
  // No personal fields: the form kind, the step and the database's own error text only.
  try { console.log('lead-store-error', JSON.stringify({ kind, step, error: String((e && e.message) || e).slice(0, 120) })); } catch {}
};
export async function saveLead(env, lead, src, now = new Date()) {
  const row = { id: crypto.randomUUID(), created_at: now.toISOString() };
  for (const k of FIELDS) row[LEAD_COLUMN[k]] = lead[k] ?? null;
  for (const k of SOURCE_FIELDS) row[k] = src[k] ?? null;
  row.source_label = sourceLabel(src) || null;
  row.send_status = 'pending';
  const cols = Object.keys(row);
  try {
    if (!env.JOIN_DB) throw new Error('no JOIN_DB binding');
    await env.JOIN_DB.prepare(`INSERT INTO lead_submissions (${cols.join(', ')}) VALUES (${cols.map((_, i) => `?${i + 1}`).join(', ')})`)
      .bind(...cols.map((c) => row[c])).run();
    return row.id;
  } catch (e) { storeError(lead.kind, 'insert', e); return null; }
}
async function saveLeadSend(env, id, kind, { ok, status }, now = new Date()) {
  if (!id) return;
  try {
    await env.JOIN_DB.prepare('UPDATE lead_submissions SET send_status = ?2, send_http = ?3, sent_at = ?4 WHERE id = ?1')
      .bind(id, ok ? 'sent' : 'failed', status ?? null, ok ? now.toISOString() : null).run();
  } catch (e) { storeError(kind, 'send_status', e); }
}

// ---------------------------------------------------------------- A tour request as one ABC prospect (2026-12-28)
// Tour requests only; insurance and rental requests never go to ABC. Off unless TOUR_TO_ABC is exactly "true" with
// live ABC keys, and never on the test site. It runs after the staff email is accepted, in waitUntil, so it can't slow or
// change the visitor's answer. The lead's own row is saved first and claimed once (prospect_state from NULL to 'sending'),
// so there is one try per request, never a retry. No saved row, or a database without the new columns: nothing goes to ABC.
// The row's prospect_state: added (ABC gave an id), no_id (ABC said yes without one), timeout, failed (see prospect_http:
// 401 means our key may not do it), cap (ABC's daily cap less the sign-ups' reserve), day_cap (TOUR_ABC_PER_DAY),
// age (18 or over not confirmed), name (no last name, or one ABC can't take), gym (not one of the two gyms).
export const TOUR_ABC_PER_DAY = 100;
const TOUR_CLUB = Object.freeze({ 'dearborn-heights': '9554', wayne: '9553' });
const TOUR_ABC_TIMEOUT_MS = 8000;
export const tourToAbc = (env) => Boolean(env && env.TOUR_TO_ABC === 'true' && env.ABC_APP_ID && env.ABC_APP_KEY)
  && env.ABC_MOCK !== 'true' && env.LEAD_TEST !== 'true' && env.JOIN_PREVIEW !== 'true';
const plainText = (v, max = 80) => String(v ?? '').replace(/[^A-Za-z0-9 .,'&/_-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// What staff read on the prospect. The person's typed message is left out (it can hold anything, health details too): it
// is in the staff email. No search term and no click id either.
export function tourNote(lead, src = {}) {
  const parts = [['Best time to visit', lead.when], ['Came from', sourceLabel(src)], ['Campaign', src.utm_campaign], ['Ad or post', src.utm_content]];
  return ['Asked for a tour on the website.', ...parts.map(([l, v]) => [l, plainText(v)]).filter(([, v]) => v).map(([l, v]) => `${l}: ${v}.`)].join(' ');
}
async function tourProspect(env, lead, src, adult, now) {
  if (!adult) return { state: 'age' };
  const club = Object.prototype.hasOwnProperty.call(TOUR_CLUB, lead.location) ? TOUR_CLUB[lead.location] : '';
  if (!club) return { state: 'gym' };
  const [first = '', ...rest] = String(lead.name).trim().split(/\s+/);
  const firstName = nameForAbc(first); const lastName = nameForAbc(rest.join(' '));
  if (!firstName || !lastName) return { state: 'name' };
  const day = detroitDate(now);
  // Sign-ups come first: a tour stops before the calls the ABC cap keeps for them. The same defaults as server/join.js.
  const cap = Number(env.ABC_DAILY_CAP) || 1500;
  if (await readCounter(env.JOIN_DB, `abc:${day}`) >= cap - Math.min(Number(env.ABC_SALE_RESERVE) || 200, cap)) return { state: 'cap' };
  if (await bumpBelow(env.JOIN_DB, `abc:tour:${day}`, TOUR_ABC_PER_DAY) === null) return { state: 'day_cap' };
  const phone = digits(lead.phone).replace(/^1(?=\d{10}$)/, '');
  const r = await abcPost(env, club, '/prospects', buildProspectBody({ member: { firstName, lastName, email: lead.email, cellPhone: phone },
    campaignId: campaignFor(src, env).campaignId, note: tourNote(lead, src), today: new Date(`${day}T12:00:00Z`) }), TOUR_ABC_TIMEOUT_MS);
  const http = Number.isInteger(r.http) ? r.http : null;
  // A 200 can still carry an error (server/abc.js abcGet): only ABC's own "success" counts.
  const said = String((r.body && r.body.status && r.body.status.message) || '').toLowerCase();
  if (!r.ok || (said && said !== 'success')) return { state: r.timedOut ? 'timeout' : 'failed', http };
  const out = (r.body && r.body.result) || {};
  const id = String(out.memberId || out.prospectId || '');   // the spec's Result has memberId
  return /^[0-9a-f]{32}$/i.test(id) ? { state: 'added', http, id } : { state: 'no_id', http };
}
// Never throws. Logs the gym, the state and the HTTP status only.
async function sendTourToAbc(env, id, lead, src, adult, now = new Date()) {
  try {
    const c = await env.JOIN_DB.prepare("UPDATE lead_submissions SET prospect_state = 'sending' WHERE id = ?1 AND prospect_state IS NULL").bind(id).run();
    if (!(c && c.meta && c.meta.changes === 1)) return;
  } catch (e) { storeError(lead.kind, 'prospect_claim', e); return; }
  let res;
  try { res = await tourProspect(env, lead, src, adult, now); } catch { res = { state: 'failed' }; }
  try { console.log('lead-tour-prospect', JSON.stringify({ location: TOUR_CLUB[lead.location] || '', state: res.state, http: res.http ?? null })); } catch { /* logging only */ }
  try {
    await env.JOIN_DB.prepare('UPDATE lead_submissions SET prospect_state = ?2, prospect_http = ?3, prospect_id = ?4 WHERE id = ?1').bind(id, res.state, res.http ?? null, res.id || null).run();
  } catch (e) { storeError(lead.kind, 'prospect_state', e); }
}

// Resend's answer: { ok, status } (status 0 when there was no answer).
async function sendEmailResult(env, args) {
  try {
    const res = await sendEmail(env, args);
    return { ok: res.ok, status: Number(res.status) || 0 };
  } catch { return { ok: false, status: 0 }; }
}

async function sendEmail(env, { to, subject, html, text, replyTo }) {
  const key = env.LEAD_RESEND_API_KEY;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    // reply_to is never empty (CTO, 2026-12-27): the visitor's email on the staff alert, else info@hypeathletics.org
    // (the visitor's own confirmation always gets that one).
    body: JSON.stringify({ from: env.LEAD_FROM || 'HYPE Website <onboarding@resend.dev>', to, reply_to: replyToFor(replyTo), subject, html, text }),
  });
  return res;
}

// ctx: the Worker's, for waitUntil (the ABC prospect runs after the reply).
export async function handleLead(request, env, ctx) {
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  let data;
  try { data = await request.json(); } catch { return json(400, { error: 'bad_json' }); }
  if (data.company) return json(200, { ok: true });                     // honeypot: pretend success for bots

  const lead = {};
  for (const k of FIELDS) if (data[k] != null && data[k] !== '') lead[k] = String(data[k]).slice(0, k === 'message' ? 2000 : 200).trim();
  if (!KIND[lead.kind]) return json(400, { error: 'bad_kind' });
  delete lead.option;
  if (!lead.name || digits(lead.phone).length < 10) return json(422, { error: 'missing_fields' });
  if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) delete lead.email;

  const src = {};
  const rawSrc = data.source && typeof data.source === 'object' ? data.source : {};
  for (const k of SOURCE_FIELDS) if (rawSrc[k] != null && rawSrc[k] !== '') src[k] = String(rawSrc[k]).slice(0, 300).trim();

  // The preview (LEAD_TEST) with no LEAD_ALERT_TO: refused before anything is counted or sent (CTO, 2026-12-18), the
  // same rule as server/daypass.js. Otherwise the alert would fall back to the LEAD_TO_* addresses and the confirmation
  // to the typed address. Same answer as an unconfigured endpoint, so the form shows its call/email fallback.
  if (testWithoutInbox(env)) return json(503, { error: 'not_configured' });

  if (await leadOverLimit(request, env)) return json(429, { error: 'slow_down' });

  if (env.TURNSTILE_SECRET) {
    const token = data['cf-turnstile-response'];
    const v = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token || '', remoteip: request.headers.get('CF-Connecting-IP') || '' }),
    }).then((r) => r.json()).catch(() => ({ success: false }));
    if (!v.success) return json(403, { error: 'challenge_failed' });
  }

  // Kept first (2026-12-27): past the honeypot, validation, rate limit and Turnstile, before any email. A failed save
  // is logged and the email still goes: never lose both. The answer to the visitor does not change.
  const leadId = await saveLead(env, lead, src);

  const key = env.LEAD_RESEND_API_KEY;
  const to = recipients(lead, env);
  const canEmail = !!key && to.length > 0;
  if (!canEmail) await saveLeadSend(env, leadId, lead.kind, { ok: false, status: null });
  if (!canEmail && !env.LEAD_WEBHOOK_URL) return json(503, { error: 'not_configured' });

  const jobs = [];
  if (canEmail) {
    const a = alertEmail(lead, src, env);
    jobs.push(sendEmailResult(env, { to, subject: a.subject, html: a.html, text: a.text, replyTo: lead.email })
      .then(async (r) => { await saveLeadSend(env, leadId, lead.kind, r); return r.ok; }));
  }
  if (env.LEAD_WEBHOOK_URL) {
    jobs.push(fetch(env.LEAD_WEBHOOK_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...lead, source: src, sourceLabel: sourceLabel(src), receivedAt: new Date().toISOString() }),
    }).then((r) => r.ok));
  }
  const results = await Promise.allSettled(jobs);
  const delivered = results.some((r) => r.status === 'fulfilled' && r.value === true);
  if (!delivered) return json(502, { error: 'delivery_failed' });

  // The tour request as an ABC prospect, only for an accepted request (one the visitor may send again never goes twice).
  // adult: the form's own "18 or over" answer; without it nothing goes to ABC (no form sends it yet, 2026-12-28).
  if (lead.kind === 'tour' && leadId && tourToAbc(env)) {
    const work = sendTourToAbc(env, leadId, lead, src, data.adult === true || data.adult === 'true');
    let handed = false;
    try { if (ctx && typeof ctx.waitUntil === 'function') { ctx.waitUntil(work); handed = true; } } catch { handed = false; }
    if (!handed) await work;
  }

  // Confirmation to the person: only when switched on, and never allowed to fail the request.
  if (key && env.LEAD_AUTOREPLY === 'true' && lead.email) {
    const c = confirmEmail(lead, env);
    const confirmTo = env.LEAD_TEST === 'true' && list(env.LEAD_ALERT_TO).length ? list(env.LEAD_ALERT_TO) : [lead.email];
    await sendEmail(env, { to: confirmTo, subject: c.subject, html: c.html, text: c.text }).catch(() => false);
  }
  return json(200, { ok: true });
}
