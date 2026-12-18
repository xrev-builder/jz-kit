// Front-desk state (CTO, 2026-12-17; launch item): what the site shows for a gym when nothing can be sold online.
// Data-driven, never a switch: it shows whenever /api/join/prices has no prices for that gym, for any reason (no
// agreement, a stale or missing saved list, ABC down, a reply that fails its check). Failing toward the phone is safe.
// Used by the membership picker (src/components/AbcPlanPicker.astro) and /join/ (src/pages/join.astro).
//
// COPY FOR COUNSEL: the four strings below are placeholders for the behavior; counsel's exact lines replace them.
// Never "coming soon online" here (counsel is deciding whether it may be said at all).
export const FRONT_DESK_TITLE = 'Join at the front desk';
export const FRONT_DESK_LINE = 'Our front desk can sign you up today.';   // the line /join/ already used
export const CALL_TO_JOIN = 'Call to join';
export const HOURS_TODAY_LABEL = 'Open today';

// prices: what checkPrices gave for the gym (null when unreadable). No prices at all: the front-desk state.
export const frontDeskOn = (prices) => !prices || typeof prices !== 'object' || Object.keys(prices).length === 0;

// Today's hours from the site's own hours list ([{ days: 'Monday – Friday', time }, { days: 'Saturday – Sunday', time }]).
// '' when the list doesn't say (the line is then left out, never guessed).
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function hoursToday(hours, date = new Date()) {
  const d = date.getDay();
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

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const telHref = (gym) => `tel:${String((gym && gym.phoneHref) || '')}`;
export const addressOf = (gym) => [gym.street, [gym.city, [gym.region, gym.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(', ');

// The front-desk card for one gym: title, the line, phone (tel:), address (map link), today's hours. No price, no
// fee sentence, no "Join online". withCall: a primary "Call to join" button too (/join/; the picker has its own).
export function frontDeskCard(gym, { date = new Date(), withCall = false, heading = 'p' } = {}) {
  const hrs = hoursToday(gym.hours, date);
  const h = heading === 'h3' ? 'h3' : 'p';
  return `<div class="front-desk" data-front-desk="${esc(gym.id)}">
    <${h} class="fd-title h4">${esc(FRONT_DESK_TITLE)}<span class="fd-gym"> · HYPE ${esc(gym.name)}</span></${h}>
    <p class="fd-line">${esc(FRONT_DESK_LINE)}</p>
    <p class="fd-phone"><a href="${esc(telHref(gym))}" data-fd-call>${esc(gym.phone)}</a></p>
    <p class="fd-addr"><a href="${esc(gym.mapsUrl)}" target="_blank" rel="noopener">${esc(addressOf(gym))}</a></p>
    ${hrs ? `<p class="fd-hours small">${esc(HOURS_TODAY_LABEL)}: ${esc(hrs)}</p>` : ''}
    ${withCall ? `<p><a class="btn btn-primary" href="${esc(telHref(gym))}" data-fd-call>${esc(CALL_TO_JOIN)}</a></p>` : ''}
  </div>`;
}
