// Enhanced conversions: the person's contact details for Google Tag Manager to hash (technical reviewer's ruling A,
// 2026-12-19; research/tracking-build-brief-technical-reviewer-rulings-2026-12-19.md in the HYPE folder).
// - Fields: email, phone_number, and the address set as a WHOLE (first_name, last_name, postal_code, country 'US') or
//   none of it. Raw values; Tag Manager hashes them. The site stores nothing for this.
// - Sent only with the ad conversion moments, as its own data-layer message right before the ads event and cleared right
//   after it (user_data: undefined), so it is never part of a GA4 event's parameters.
// - Gates: on /join/ the ads purchase only (ads_conv_ok, the server's ads: true, no opt-out, not senior); the tour and
//   rental forms only when ads_ok. Never on a never-ad page (ads_ok/ads_conv_ok are false there), never with Global
//   Privacy Control or an opt-out, never for a minor, an insurance plan or the insurance form, never for senior plans.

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
const name = (v) => String(v ?? '').trim().slice(0, 100);
const zip = (v) => { const m = /^(\d{5})(?:-?\d{4})?$/.exec(String(v ?? '').trim()); return m ? m[1] : ''; };

// { email, phone, firstName, lastName, zip } -> user_data, or null when there is nothing usable.
export function userData(p = {}) {
  const out = {};
  const email = normEmail(p.email);
  const phone = normPhone(p.phone);
  if (email) out.email = email;
  if (phone) out.phone_number = phone;
  const first = name(p.firstName); const last = name(p.lastName); const postal = zip(p.zip);
  if (first && last && postal) out.address = { first_name: first, last_name: last, postal_code: postal, country: 'US' };
  return out.email || out.phone_number ? out : null;
}

// The join page's sale. adsOk: the page pushes ads_purchase (the server's ads: true, which already covers GPC, the
// opt-out, denied consent, a minor and an insurance plan, and the browser shows no opt-out). convOk: the page's
// ads_conv_ok. planTab: 'senior' is skipped (ruling A).
export function saleUserData({ adsOk, convOk, planTab, member }) {
  if (adsOk !== true || convOk !== true || planTab === 'senior' || !member) return null;
  return userData({ email: member.email, phone: member.cellPhone, firstName: member.firstName, lastName: member.lastName, zip: member.zipCode });
}

// The lead forms: tour and rental only (never insurance), only when the page's ads_ok is true. The forms ask one name
// field and no postal code, so the address set never goes; email when given, and the phone.
export const LEAD_KINDS = Object.freeze(['tour', 'rental']);
export function leadUserData({ kind, adsOk, email, phone }) {
  if (adsOk !== true || !LEAD_KINDS.includes(kind)) return null;
  return userData({ email, phone });
}

// Push: user_data, then the event, then the clear. dataLayer is the page's window.dataLayer.
export function pushWithUserData(dataLayer, ud, event) {
  if (ud) dataLayer.push({ user_data: ud });
  dataLayer.push(event);
  if (ud) dataLayer.push({ user_data: undefined });
}
