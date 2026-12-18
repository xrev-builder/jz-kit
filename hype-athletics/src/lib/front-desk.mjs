// Front-desk state (CTO, 2026-12-17; launch item): what the site shows for a gym when nothing can be sold online.
// Data-driven, never a switch: it shows whenever /api/join/prices has no prices for that gym, for any reason (no
// agreement, a stale or missing saved list, ABC down or failing, a reply that fails its check). Failing toward the
// phone is safe. Used by the membership picker (src/components/AbcPlanPicker.astro) and /join/ (src/pages/join.astro).
//
// Counsel's exact words, 2026-12-17 (relayed by the Chief of Staff). Gym name, phone, address and hours come from
// src/data/site.ts. In this state nothing may show an online price, "due today", a fee sentence, "Join online",
// "sign up online", the words for "soon", any reason (ABC down, agreement pending) or any promo.
export const FRONT_DESK_TITLE = 'Join at the front desk';             // membership card line; /join/ with both gyms
export const frontDeskGymTitle = (name) => `Join at HYPE ${name}`;     // /join/ heading, one gym
export const kindAtDeskTitle = (kind, name) => `${kind} memberships at HYPE ${name} are sold at the front desk`;   // /join/, a kind this gym doesn't sell online
export const FRONT_DESK_LINE = 'Visit or call our front desk to join.';
export const CALL_TO_JOIN = 'Call to join';                           // picker button and sticky bar
export const callPhone = (phone) => `Call ${phone}`;                  // /join/ buttons
// The hours line labels (counsel, 2026-12-17): "usual", because with no holiday data the site can't claim it's open.
export const HOURS_TODAY_LABEL = 'Today’s usual hours';   // the site's curly apostrophe (typography; CoS)
export const HOURS_WEEK_LABEL = 'Hours';

// /join/'s plan read on a gym pick (CTO, 2026-12-17). The server's ABC reads each have a 20 s limit (READ_TIMEOUT_MS
// in server/abc.js) and one retry on a 5xx or network error (abcGet), so /api/join/plans can take about 40 s to answer;
// the page waits a little longer than that, so it never gives up on a reply that is about to arrive.
export const PLANS_TIMEOUT_MS = 45000;
// Reads the plans once. { state: 'ok', data } | { state: 'failed' } (not 200, bad JSON, network) | { state: 'timeout' }.
// onSlow: called once if there is no answer after slowMs (the "taking longer" line); never after the read has ended.
export const PLANS_SLOW_MS = 10000;
export async function readPlansReply(fetchFn, url, ms = PLANS_TIMEOUT_MS, { onSlow = null, slowMs = PLANS_SLOW_MS } = {}) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer;
  const slow = onSlow && slowMs < ms ? setTimeout(() => onSlow(), slowMs) : null;
  const late = new Promise((res) => { timer = setTimeout(() => { ctl?.abort(); res({ state: 'timeout' }); }, ms); });
  const read = (async () => {
    try {
      const r = await fetchFn(url, ctl ? { signal: ctl.signal } : {});
      if (!r.ok) return { state: 'failed' };
      return { state: 'ok', data: await r.json() };
    } catch { return { state: 'failed' }; }
  })();
  try { return await Promise.race([read, late]); } finally { clearTimeout(timer); if (slow) clearTimeout(slow); }
}
// The slow line, counsel's exact words (2026-12-17, the CTO's draft passed as written): under the loading placeholder,
// the read keeps going. The phone comes from site.ts, shown as printed, with a tel: link of digits only.
export const slowLineText = (phone) => `Taking longer than usual. You can also call ${phone} to join.`;
// The page's live region (/join/ [data-live]) after a plans read starts or ends (CTO): '' if it still holds the slow
// sentence for any gym's phone, so the next slow read is announced again; anything else (a step label, "Creating your
// membership…") is kept, the way errorAfterTerms clears only its own line.
export const liveAfterPlans = (current, phones) =>
  ((phones || []).some((p) => current === slowLineText(p)) ? '' : current);
// The visible line is plain text (no role, no aria-live): the one announcement goes through [data-live].
export function slowLine(gym) {
  const [before, after] = slowLineText('\u0000').split('\u0000');
  return `<p class="fd-slow" data-fd-slow>${esc(before)}<a href="${esc(telHref(gym))}" data-fd-call>${esc(gym.phone)}</a>${esc(after)}</p>`;
}
// One number per attempt (as the tour photos do): a reply is used only if it belongs to the latest attempt, so a late
// answer can never swap the card while someone is reading it.
export function attempts() {
  let n = 0;
  return { next: () => ++n, current: (id) => id === n };
}

// prices: what checkPrices gave for the gym (null when unreadable, failed or timed out). No prices: the front-desk state.
export const frontDeskOn = (prices) => !prices || typeof prices !== 'object' || Object.keys(prices).length === 0;

// Today's hours from the site's own hours list ([{ days: 'Monday – Friday', time }, { days: 'Saturday – Sunday', time }]).
// '' when the list doesn't say for today.
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// The gym's weekday (0 = Sunday), in Detroit time, whatever the visitor's own clock or time zone says (CTO).
export function detroitDay(date = new Date()) {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', weekday: 'long' }).format(date);
    const i = DAY_NAMES.indexOf(name);
    if (i >= 0) return i;
  } catch { /* no time-zone data: the visitor's own day */ }
  return date.getDay();
}
export function hoursToday(hours, date = new Date()) {
  const d = detroitDay(date);
  const list = Array.isArray(hours) ? hours : [];
  const hit = list.find((h) => {
    const days = String((h && h.days) || '');
    if (days.includes(DAY_NAMES[d])) return true;
    // A range like "Monday – Friday": the day falls inside it.
    const m = /^(\w+)\s*[–-]\s*(\w+)$/.exec(days.trim());
    if (!m) return false;
    const a = DAY_NAMES.indexOf(m[1]); const b = DAY_NAMES.indexOf(m[2]);
    if (a < 0 || b < 0) return false;
    return a <= b ? d >= a && d <= b : d >= a || d <= b;
  });
  return hit ? String(hit.time || '') : '';
}
// The hours line (counsel): today's hours, or the weekly hours when today is unknown. '' only with no hours at all.
export function hoursLine(hours, date = new Date()) {
  const today = hoursToday(hours, date);
  if (today) return `${HOURS_TODAY_LABEL}: ${today}`;
  const week = (Array.isArray(hours) ? hours : []).filter((h) => h && h.days && h.time).map((h) => `${h.days}: ${h.time}`);
  return week.length ? `${HOURS_WEEK_LABEL}: ${week.join('. ')}` : '';
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// tel: links carry digits only (a leading + kept); the button shows the number as printed (CTO).
export const telHref = (gym) => `tel:${String((gym && gym.phoneHref) || '').replace(/[^\d+]/g, '')}`;
export const addressOf = (gym) => [gym.street, [gym.city, [gym.region, gym.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(', ');

const callButton = (gym) => `<p><a class="btn btn-primary" href="${esc(telHref(gym))}" data-fd-call>${esc(callPhone(gym.phone))}</a></p>`;
const addrLine = (gym) => `<p class="fd-addr"><a href="${esc(gym.mapsUrl)}" target="_blank" rel="noopener">${esc(addressOf(gym))}</a></p>`;
const hoursP = (gym, date) => { const h = hoursLine(gym.hours, date); return h ? `<p class="fd-hours small">${esc(h)}</p>` : ''; };

// The front-desk card for one gym. place 'picker': "Join at the front desk", the line, the phone as a tel: link,
// address (map link), hours; the picker's own button says "Call to join". place 'join': "Join at HYPE {gym}" as a
// heading, the line, a "Call {phone}" button, address, hours.
// retry (/join/, the plan read timed out): a "Try again" button too, the label the agreement panel already uses.
export const TRY_AGAIN = 'Try again';
export function frontDeskCard(gym, { date = new Date(), place = 'picker', retry = false } = {}) {
  if (place === 'join') {
    const again = retry ? `<p><button type="button" class="btn btn-secondary" data-fd-retry>${esc(TRY_AGAIN)}</button></p>` : '';
    return `<div class="front-desk" data-front-desk="${esc(gym.id)}"><h3 class="fd-title h4">${esc(frontDeskGymTitle(gym.name))}</h3>`
      + `<p class="fd-line">${esc(FRONT_DESK_LINE)}</p>${callButton(gym)}${again}${addrLine(gym)}${hoursP(gym, date)}</div>`;
  }
  return `<div class="front-desk" data-front-desk="${esc(gym.id)}"><p class="fd-title h4">${esc(FRONT_DESK_TITLE)}</p>`
    + `<p class="fd-line">${esc(FRONT_DESK_LINE)}</p><p class="fd-phone"><a href="${esc(telHref(gym))}" data-fd-call>${esc(gym.phone)}</a></p>`
    + `${addrLine(gym)}${hoursP(gym, date)}</div>`;
}
// /join/ before anyone picks, both gyms in this state: one heading, then each gym's card.
export const frontDeskBoth = (gyms, opts = {}) =>
  `<h3 class="fd-both-title h4">${esc(FRONT_DESK_TITLE)}</h3>` + gyms.map((g) => frontDeskCard(g, { ...opts, place: 'join' })).join('');
// /join/, the gym sells some kinds online but not the one chosen (counsel): the kind, the line, "Call {phone}".
export const kindAtDeskCard = (kind, gym) =>
  `<div class="front-desk" data-front-desk-kind="${esc(gym.id)}"><h3 class="fd-title h4">${esc(kindAtDeskTitle(kind, gym.name))}</h3>`
  + `<p class="fd-line">${esc(FRONT_DESK_LINE)}</p>${callButton(gym)}</div>`;
