// "Next at HYPE" from LeagueApps: the shape both sides agree on (server/events.js writes it, the home page reads it).
// Shared by the Worker and the page, so it ships to the browser: no keys, no internal data (CTO standing rule).
//
// HYPE has two LeagueApps sites, each read and saved on its own (CTO): a site with no key, or whose read failed and
// whose last good list is too old, gives null, and the page keeps its hand-kept programs for that gym.
//
// The /api/events reply: { sites: { 'dearborn-heights': Item[] | null, wayne: Item[] | null } }
// One item: { id, kind, title, start, fee }
//   id     LeagueApps' numeric program id (digits only, as a string)
//   kind   'leagues' | 'camps' | 'events' (the path LeagueApps uses for that program type)
//   title  HYPE's own program name, plain text, at most 120 characters
//   start  first day, YYYY-MM-DD, Detroit date
//   fee    an exact "$N" / "$N.NN" from LeagueApps, or null: no price shown. "Free" is never shown (held 2026-12-17
//          until Jamal says whether it may ever be shown automatically; LeagueApps said FREE for an event he says is
//          not free). Prices come only from LeagueApps (Jamal, 2026-12-17).
// Links are never taken from the source or from this reply (CTO): the page rebuilds each one from the gym's site,
// the kind and the id, on the exact host below.

export const SITES = Object.freeze([
  Object.freeze({ id: '55429', gym: 'dearborn-heights', host: 'hypedearborn.leagueapps.com' }),
  Object.freeze({ id: '55430', gym: 'wayne', host: 'hypewayne.leagueapps.com' }),
]);
export const GYMS = Object.freeze(SITES.map((s) => s.gym));
export const KINDS = Object.freeze(['leagues', 'camps', 'events']);
export const MAX_ITEMS = 200;
export const MAX_TITLE = 120;
export const MAX_FIELD = 200;
export const FEE_RE = /^\$\d{1,5}(\.\d{2})?$/;

const ITEM_KEYS = ['id', 'kind', 'title', 'start', 'fee', 'txFee'];   // txFee optional
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// The registration link, rebuilt: https://<the gym's exact host>/<kind>/<id>. null for anything not on the lists.
export function laLink(gym, kind, id) {
  const site = SITES.find((s) => s.gym === gym);
  if (!site || !KINDS.includes(kind) || !/^\d{1,12}$/.test(String(id))) return null;
  return `https://${site.host}/${kind}/${id}`;
}

// The LeagueApps program id in a hand-kept registration link (src/data/programs.ts url), only when the link is on that
// gym's own host: "https://hypedearborn.leagueapps.com/camps/5114207-winter-break…" -> "5114207". Else null.
export function laIdOf(url, gym) {
  const site = SITES.find((s) => s.gym === gym);
  if (!site || typeof url !== 'string') return null;
  const m = url.match(/^https?:\/\/([a-z0-9.-]+)\/(?:[^/?#]+\/)*?(\d{4,12})(?:-[^/?#]*)?(?:[/?#]|$)/i);
  return m && m[1].toLowerCase() === site.host ? m[2] : null;
}

// A program's LeagueApps id (CTO, 2026-12-17): its explicit `laId` when it has one (registration-off programs keep
// their id with no link, so the reader never brings them back as bare rows with a Register button), else the id in
// its link. The explicit id is only taken alone: 4 to 12 digits, and only on a program with no link.
export function laIdFor(p, gym) {
  if (!p || typeof p !== 'object') return null;
  if (own(p, 'laId')) return !p.url && typeof p.laId === 'string' && /^\d{4,12}$/.test(p.laId) ? p.laId : null;
  return laIdOf(p.url, gym);
}

// Merge, never replace (CTO, 2026-12-17). The reader's list for a gym is matched to the hand-kept programs by
// LeagueApps id:
// - a match keeps the hand-kept item (its own page, photo, ages, Details link, featured place). Only its price may
//   change: prices come only from LeagueApps (Jamal), so the shown price becomes the reader's exact one, or none when
//   LeagueApps gives none readable or says free. Never the hand-typed price over a readable LeagueApps one.
// - a reader item matching a hand-kept program that is not shown here (past the shown 24, or not dated) is not added:
//   that program is already on the site.
// - only reader items matching nothing are added, as bare rows.
// - hand-kept items the reader did not return stay as they are (a skipped item never makes a program disappear).
// - the transaction-fee note (counsel, 2026-12-17) follows the source too: when the reader's item carries its checked
//   txFee flag, that flag decides; when it carries none, the hand-kept flag stays. No price, no note.
// hand: the shown hand-kept items, in order: [{ gym, id (LeagueApps id or null), fee (shown price or null), tx (the
// hand-kept txFee flag) }]. known: every hand-kept LeagueApps id per gym: { gym: string[] }. byGym: checkEvents(...).
// Returns { price: [{ index, fee, tx }] (only where the shown price or its note changes), add: [{ gym, item }] }.
export function mergeEvents(hand, known, byGym) {
  const price = [];
  const add = [];
  for (const g of GYMS) {
    const list = byGym && byGym[g];
    if (!Array.isArray(list)) continue;   // null: this gym is untouched
    const byId = new Map(list.map((it) => [it.id, it]));
    hand.forEach((h, index) => {
      if (!h || h.gym !== g || !h.id || !byId.has(h.id)) return;
      const it = byId.get(h.id);
      const fee = it.fee ?? null;
      const handFee = h.fee || null;
      const handTx = handFee ? h.tx === true : false;
      const tx = fee ? (typeof it.txFee === 'boolean' ? it.txFee : h.tx === true) : false;
      if (fee !== handFee || tx !== handTx) price.push({ index, fee, tx });
    });
    const have = new Set([...((known && known[g]) || []), ...hand.filter((h) => h && h.gym === g && h.id).map((h) => h.id)]);
    for (const it of list) if (!have.has(it.id)) add.push({ gym: g, item: it });
  }
  return { price, add };
}

// One item, checked. Returns a clean copy or null; never repairs a value.
export function checkItem(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  if (Object.keys(x).some((k) => !ITEM_KEYS.includes(k))) return null;
  if (typeof x.id !== 'string' || !/^\d{1,12}$/.test(x.id)) return null;
  if (!KINDS.includes(x.kind)) return null;
  if (typeof x.title !== 'string' || !x.title.trim() || x.title.length > MAX_TITLE || /[<>]/.test(x.title)) return null;
  if (typeof x.start !== 'string' || !DATE_RE.test(x.start)) return null;
  if (!(x.fee === null || (typeof x.fee === 'string' && FEE_RE.test(x.fee) && !/^\$0+(\.0+)?$/.test(x.fee)))) return null;
  // The transaction-fee flag: optional; if present, a real boolean beside a price, else the item is bad.
  if (own(x, 'txFee') && (typeof x.txFee !== 'boolean' || x.fee === null)) return null;
  return { id: x.id, kind: x.kind, title: x.title, start: x.start, fee: x.fee, ...(own(x, 'txFee') ? { txFee: x.txFee } : {}) };
}

// Price mismatches (CTO, 2026-12-17): the home block shows LeagueApps' price while a program's own page keeps the
// hand-typed fee, so where they differ the site shows two prices for one program. This lists each one so programs.ts
// gets corrected. programs: programs.ts entries ({ slug, location, url, fee, feeNote }); byGym: { gym: Item[] | null }
// (checked items from the saved read). A program is compared only when its LeagueApps id is in that gym's read.
// Returns { mismatch: [{ slug, gym, id, hand, note, leagueapps }], unread: [{ slug, gym, id }] }:
// - mismatch: hand fee differs from LeagueApps' exact price (leagueapps null: none readable, or free). Every hand fee
//   with a note ("/month", a drop-in or sibling rate) that differs is in it, with the note shown, since the note may
//   describe the old price.
// - unread: programs with a LeagueApps link on a gym that was read, but not in the read (past, private or skipped).
// - txFee: programs with a price on both sides where the reader's transaction-fee flag (when it has one) differs from
//   programs.ts `txFee` (counsel and CTO, 2026-12-17): [{ slug, gym, id, hand, leagueapps }] (booleans).
export function priceMismatches(programs, byGym) {
  const mismatch = []; const unread = []; const txFee = [];
  for (const p of programs || []) {
    const gym = p && p.location;
    const list = byGym && byGym[gym];
    if (!Array.isArray(list)) continue;
    const id = laIdFor(p, gym);
    if (!id) continue;
    const it = list.find((x) => x && x.id === id);
    if (!it) { unread.push({ slug: p.slug, gym, id }); continue; }
    const hand = p.fee || null;
    const la = it.fee ?? null;
    if (hand !== la) mismatch.push({ slug: p.slug, gym, id, hand, note: p.feeNote || null, leagueapps: la });
    if (hand && la && typeof it.txFee === 'boolean' && it.txFee !== (p.txFee === true)) {
      txFee.push({ slug: p.slug, gym, id, hand: p.txFee === true, leagueapps: it.txFee });
    }
  }
  return { mismatch, unread, txFee };
}

// A whole /api/events reply, checked by the page. Returns { gym: Item[] | null } for both gyms; a gym whose part is
// missing, not a list, or too long gives null (keep the hand-kept list). A bad item is dropped on its own.
export function checkEvents(d) {
  const out = Object.fromEntries(GYMS.map((g) => [g, null]));
  if (!d || typeof d !== 'object' || Array.isArray(d) || !d.sites || typeof d.sites !== 'object') return out;
  for (const g of GYMS) {
    const list = own(d.sites, g) ? d.sites[g] : null;
    if (Array.isArray(list) && list.length <= MAX_ITEMS) out[g] = list.map(checkItem).filter(Boolean);
  }
  return out;
}
