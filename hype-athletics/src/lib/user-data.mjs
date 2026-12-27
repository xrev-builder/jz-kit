// user_data: the ONE name for a person's email and phone on this site (Jamal, 2026-12-19: "a universal ... data layer
// variable ... so across the site, anytime we add new forms or signups or anything, Google Tag Manager can always
// identify when to pick up an email"). Technical reviewer's rulings A, 1, 2 and 7 (2026-12-19; the HYPE folder's
// research/tracking-build-brief-technical-reviewer-rulings-2026-12-19.md).
//
// THE RULE: every present and future form sends its email and phone to the data layer through sendWithUserData()
// here, under the name user_data, and nowhere else (a test fails on any other user_data push in src/). A form with
// an email or phone field that doesn't is on the named skip list in tests/build-user-data-forms.test.mjs, with its
// reason, and marks itself data-user-data="skip:<reason>"; a form that does marks itself data-user-data="helper".
//
// - Fields (Google's format): email, phone_number, and the address set first_name, last_name, city, region,
//   postal_code, country 'US', all or none. Never the street. Raw values; Tag Manager hashes them (manual mode).
// - Order: { user_data }, the event(s), { user_data: undefined }. The GA4 and Google Ads tags both read it.
// - THE HELPER REFUSES BY ITSELF (the event still goes, without user_data) on: Global Privacy Control, the
//   privacy-choices opt-out, a never-ad page, the page's ad answer not allowing it (ads_ok for forms, ads_conv_ok for
//   the /join/ sale), and the caller's facts: minor, insurance, senior. Every fact must be given as true or false;
//   anything else counts as "maybe" and refuses, so a new form can't forget one.
import { NEVER_AD_PAGES, pagePath } from './pixel-pages.mjs';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

// Google's normalization: email trimmed and lowercased; US phone as E.164 (+1 and ten digits).
export function normEmail(v) {
  const e = String(v ?? '').trim().toLowerCase();
  return EMAIL.test(e) && e.length <= 254 ? e : '';
}
export function normPhone(v) {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return /^[2-9]\d{9}$/.test(d) ? `+1${d}` : '';
}
const word = (v) => String(v ?? '').trim().slice(0, 100);
const zip = (v) => { const m = /^(\d{5})(?:-?\d{4})?$/.exec(String(v ?? '').trim()); return m ? m[1] : ''; };
const region = (v) => { const r = String(v ?? '').trim().toUpperCase(); return /^[A-Z]{2}$/.test(r) ? r : ''; };

// { email, phone, firstName, lastName, city, region, zip } -> user_data, or null when there is no email or phone.
export function userData(p = {}) {
  const out = {};
  const email = normEmail(p.email);
  const phone = normPhone(p.phone);
  if (email) out.email = email;
  if (phone) out.phone_number = phone;
  const a = { first_name: word(p.firstName), last_name: word(p.lastName), city: word(p.city), region: region(p.region), postal_code: zip(p.zip), country: 'US' };
  if (a.first_name && a.last_name && a.city && a.region && a.postal_code) out.address = a;
  return out.email || out.phone_number ? out : null;
}

// The moments that may carry user_data, and the page ad answer each needs (Analytics.astro's window.hypeAdAnswer).
// join_lead (Chief of Staff, 2026-12-27): a lead made on /join/ (the front desk pass, the New Year waitlist). /join/ is
// not an ad page, so its ads_ok is always false by design; it answers ads_conv_ok, as the sale does. Only on /join/.
export const MOMENTS = Object.freeze({ sale: 'ads_conv_ok', lead: 'ads_ok', join_lead: 'ads_conv_ok' });
export const MOMENT_PAGES = Object.freeze({ join_lead: '/join/' });
export const FACTS = Object.freeze(['minor', 'insurance', 'senior']);

// Why user_data may not go, or '' when it may. env: the page's window (tests pass a fake one).
export function refusal(env, moment, facts) {
  const need = MOMENTS[moment];
  if (!need) return 'moment';
  if (env?.navigator?.globalPrivacyControl === true) return 'gpc';
  let optedOut = false;
  try { optedOut = env?.hypeConsent?.().ad_user_data === 'denied'; } catch { optedOut = true; }
  if (optedOut) return 'optout';
  const path = env?.location?.pathname;
  if (typeof path !== 'string' || NEVER_AD_PAGES.has(pagePath(path))) return 'never_ad_page';
  if (MOMENT_PAGES[moment] && pagePath(path) !== pagePath(MOMENT_PAGES[moment])) return 'moment_page';
  let answer = null;
  try { answer = env?.hypeAdAnswer?.(); } catch { answer = null; }
  if (!answer || answer[need] !== true) return 'ad_answer';
  for (const f of FACTS) {
    if (!facts || typeof facts[f] !== 'boolean') return `${f}_unknown`;
    if (facts[f]) return f;
  }
  return '';
}

// Push the event(s) with the person's user_data around them, or the event(s) alone when the helper refuses or there is
// no usable email or phone. Returns true when user_data went. events: data-layer objects, each with its event name.
export function sendWithUserData(env, { moment, facts, person, events }) {
  const dl = env?.dataLayer;
  if (!dl || typeof dl.push !== 'function') return false;
  const ud = refusal(env, moment, facts) ? null : userData(person);
  if (ud) dl.push({ user_data: ud });
  for (const e of events) dl.push(e);
  if (ud) dl.push({ user_data: undefined });
  return !!ud;
}

// The lead forms' kinds that may carry it (never insurance).
export const LEAD_KINDS = Object.freeze(['tour', 'rental']);
