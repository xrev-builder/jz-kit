// Website leads: tour requests, insurance checks, rental inquiries and the New Year waitlist (/join/).
// Shared by the production Pages Function (functions/api/lead.js) and the preview Worker (deploy/worker.js).
//
// What it does with each lead
//   1. Emails a staff alert (design below matches the site: black, HYPE red, condensed caps).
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
//   LEAD_TO_WAITLIST     optional: the New Year waitlist's recipients; unset, the waitlist goes to LEAD_TO_TOUR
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
//
// With no key and no webhook the endpoint answers 503 and the form shows call/email buttons instead.

import { bump, visitorKey, replyToFor } from './joinstore.js';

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
  // New Year waitlist (/join/): its own list when set, else the tour list.
  'newyear-waitlist': (env) => env.LEAD_TO_WAITLIST || env.LEAD_TO_TOUR,
};
const FIELDS = ['kind', 'name', 'phone', 'email', 'location', 'insurer', 'when', 'eventType', 'date', 'guests', 'time', 'message', 'option', 'page'];
// The waitlist's options, as the New Year offer names them (server/abc.js NEW_YEAR_2027.offers). Anything else: 422.
export const WAITLIST_OPTIONS = Object.freeze(['Individual', 'Couple', 'Family']);
// Where the person came from. Filled in by the site (src/components/Analytics.astro), never typed by the visitor.
// utm_id, ad_network, ad_device, ad_match (2026-12-19): kept in the webhook's source object like the other tags; the
// staff email shows the same lines as before.
const SOURCE_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'ad_network', 'ad_device', 'ad_match', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'referrer', 'landing_page', 'first_seen'];

const LOCATION_NAMES = { 'dearborn-heights': 'Dearborn Heights', wayne: 'Wayne', 'belle-isle': 'Belle Isle' };
const KIND = {
  tour: { tag: 'Tour request', verb: 'wants a tour' },
  insurance: { tag: 'Insurance check', verb: 'asked if their plan covers HYPE' },
  rental: { tag: 'Rental inquiry', verb: 'asked about a rental' },
  // No confirmation email to the person (no approved words for one), whatever LEAD_AUTOREPLY says.
  'newyear-waitlist': { tag: 'New Year waitlist', subject: 'New Year waitlist', verb: 'joined the New Year special waitlist', next: 'Email them when the New Year special opens.', noConfirm: true },
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const digits = (s) => String(s || '').replace(/\D/g, '');
const prettyPhone = (s) => { const d = digits(s).slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(s || ''); };
const telHref = (s) => { const d = digits(s).slice(-10); return d.length === 10 ? `+1${d}` : digits(s); };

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
  add('Center', LOCATION_NAMES[lead.location] || lead.location);
  add('New Year option', lead.option);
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
  const site = (env.SITE_URL || 'https://hypeathletics.org').replace(/\/$/, '');
  const test = env.LEAD_TEST === 'true';
  const k = KIND[lead.kind];
  const where = LOCATION_NAMES[lead.location] || '';
  const subject = `${test ? '[TEST] ' : ''}${k.subject || `New ${k.tag.toLowerCase()}`}: ${lead.name}${where ? ' · ' + where : ''}`;
  const rows = detailRows(lead);
  const source = sourceLabel(src);
  const tr = (label, value) => `<tr><td style="padding:9px 16px 9px 0;font:400 13px ${FONT_BODY};color:#8f8f89;white-space:nowrap;vertical-align:top;border-bottom:1px solid #f0eee9;">${esc(label)}</td><td style="padding:9px 0;font:600 15px/1.4 ${FONT_BODY};color:#141414;border-bottom:1px solid #f0eee9;">${esc(value)}</td></tr>`;
  const srcBits = [];
  if (src.utm_campaign) srcBits.push(['Campaign', src.utm_campaign]);
  if (src.utm_content) srcBits.push(['Ad or post', src.utm_content]);
  if (src.utm_term) srcBits.push(['Search term', src.utm_term]);
  if (src.landing_page) srcBits.push(['First page seen', src.landing_page]);
  if (lead.page) srcBits.push(['Form was on', lead.page]);

  const inner = `
<tr><td style="padding:28px 28px 8px;">
  <div style="font:700 12px ${FONT_BODY};letter-spacing:.14em;text-transform:uppercase;color:${RED};">${esc(k.tag)}</div>
  <div style="font:700 34px/1.05 ${FONT_HEAD};text-transform:uppercase;color:#0a0a0a;margin:6px 0 6px;">${esc(lead.name)}</div>
  <div style="font:400 15px/1.5 ${FONT_BODY};color:#4a4a47;">${esc(k.verb)}${where ? ' at ' + esc(where) : ''}. ${esc(k.next || 'Call back fast, while HYPE is still on their mind.')}</div>
</td></tr>
<tr><td style="padding:16px 28px 6px;">
  ${lead.phone ? button('tel:' + telHref(lead.phone), 'Call ' + prettyPhone(lead.phone), true) : ''}
  ${lead.phone ? button('sms:' + telHref(lead.phone), 'Text', false) : ''}
  ${lead.email ? button('mailto:' + lead.email, 'Email', !lead.phone) : ''}
</td></tr>
<tr><td style="padding:8px 28px 4px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    ${lead.phone ? tr('Phone', prettyPhone(lead.phone)) : ''}
    ${lead.email ? tr('Email', lead.email) : ''}
    ${rows.map(([l, v]) => tr(l, v)).join('')}
  </table>
</td></tr>
<tr><td style="padding:18px 28px 26px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f5f2;border-left:4px solid ${RED};border-radius:6px;"><tr><td style="padding:14px 16px;">
    <div style="font:700 11px ${FONT_BODY};letter-spacing:.14em;text-transform:uppercase;color:#8f8f89;">Where they came from</div>
    <div style="font:700 20px/1.2 ${FONT_HEAD};text-transform:uppercase;color:#0a0a0a;margin-top:4px;">${esc(source)}</div>
    ${srcBits.map(([l, v]) => `<div style="font:400 13px/1.5 ${FONT_BODY};color:#4a4a47;margin-top:2px;">${esc(l)}: <b>${esc(v)}</b></div>`).join('')}
  </td></tr></table>
</td></tr>`;
  const footer = `Sent by the HYPE Athletics website the moment the form was submitted. Reply to this email to write to ${esc(lead.name)}${lead.email ? '' : ' (they left no email, so call or text)'}.`;
  const html = shell({ site, preheader: `${lead.name} ${k.verb}.${lead.phone ? ` ${prettyPhone(lead.phone)}.` : ''} Source: ${source}.`, test, inner, footer });
  const text = [`${k.tag}: ${lead.name}`, lead.phone ? `Phone: ${prettyPhone(lead.phone)}` : '', lead.email ? `Email: ${lead.email}` : '', ...rows.map(([l, v]) => `${l}: ${v}`), `Where they came from: ${source}`, ...srcBits.map(([l, v]) => `${l}: ${v}`)].filter(Boolean).join('\n');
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

export async function handleLead(request, env) {
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  let data;
  try { data = await request.json(); } catch { return json(400, { error: 'bad_json' }); }
  if (data.company) return json(200, { ok: true });                     // honeypot: pretend success for bots

  const lead = {};
  for (const k of FIELDS) if (data[k] != null && data[k] !== '') lead[k] = String(data[k]).slice(0, k === 'message' ? 2000 : 200).trim();
  if (!KIND[lead.kind]) return json(400, { error: 'bad_kind' });
  // The waitlist's mobile number is optional (the legal reviewer, 2026-12-19); one that is given is checked as always.
  const phoneOptional = lead.kind === 'newyear-waitlist' && !lead.phone;
  if (!lead.name || (!phoneOptional && digits(lead.phone).length < 10)) return json(422, { error: 'missing_fields' });
  if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) delete lead.email;
  // The waitlist is for emailing people when the offer opens: a good email and one of the three options are required.
  if (lead.kind === 'newyear-waitlist' && (!lead.email || !WAITLIST_OPTIONS.includes(lead.option))) return json(422, { error: 'missing_fields' });
  if (lead.kind !== 'newyear-waitlist') delete lead.option;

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

  // Confirmation to the person: only when switched on, and never allowed to fail the request.
  if (key && env.LEAD_AUTOREPLY === 'true' && lead.email && !KIND[lead.kind].noConfirm) {
    const c = confirmEmail(lead, env);
    const confirmTo = env.LEAD_TEST === 'true' && list(env.LEAD_ALERT_TO).length ? list(env.LEAD_ALERT_TO) : [lead.email];
    await sendEmail(env, { to: confirmTo, subject: c.subject, html: c.html, text: c.text }).catch(() => false);
  }
  return json(200, { ok: true });
}
