// Programs that end themselves (Jamal, 2026-12-27: "when a program is done and finished and the date passed ... it
// should immediately know to shut off said program"). One build; the Worker shows each page as a fresh build made
// on today's Detroit date would. Used by the build (integrations/strip-comments.mjs, after the comments are out) and
// by the Worker (deploy/worker.js), so the two can't drift.
//
// The build marks every part of a page whose words depend on the date (src/components/Dated.astro). Each part has a
// SPEC: the days it shows, as inclusive ranges "A~B" joined by ",", where an empty A or B is open ("~2026-12-30":
// up to and including Dec 30; "2026-12-31~": from Dec 31). A part is in one of two forms:
//   shown:  <!--hd:SPEC-->...html...<!--/hd-->
//   folded: <!--hd:SPEC|ESCAPED-->          (the html with every "%" as %25 and every "-" as %2D, so it holds no "-"
//                                            and can't end the comment early; plain text, so gzip shrinks it)
// fold(html, day) puts every part in the form for that day (nested parts too). Comments are not visible, so the page
// reads exactly as the build for that day reads. The folded html went through the build's comment strip first.
//
// Pages that exist only for some days (a program's own page) are listed in DATED_FILE (written by the build):
// { pages: { "programs/x/index.html": SPEC }, llms: { "<line number>": SPEC } }. Outside its days a page answers as
// an unknown address does (404, or the redirect if there is one); the sitemap drops it; llms.txt drops its lines.

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const DATED_FILE = '_dated.json';
// The build's own notes, taken off before anything ships (integrations/strip-comments.mjs): a page's days
// (<!--hd-page:SPEC--> on a program's page) and llms.txt's line days (its last line: <!--hd-lines:{"12":"~2026-12-30"}).
export const PAGE_MARK = /<!--hd-page:([0-9~,-]*)-->/;
export const LINES_MARK = '<!--hd-lines:';
const SPEC_RE = /^(?:\d{4}-\d{2}-\d{2})?~(?:\d{4}-\d{2}-\d{2})?(?:,(?:\d{4}-\d{2}-\d{2})?~(?:\d{4}-\d{2}-\d{2})?)*$/;
// One token: an opening marker (shown, or folded with its escaped html) or a closing marker.
const TOKEN = /<!--hd:([0-9~,-]*?)(?:\|([^-]*))?-->|<!--\/hd-->/g;
export const MARKER = /^<!--(?:hd:[0-9~,-]*?(?:\|[^-]*)?|\/hd)-->$/;
// Every marker in a page, for the tests (no other comment ships).
export const MARKERS = /<!--(?:hd:[0-9~,-]*?(?:\|[^-]*)?|\/hd)-->/g;

// Today in Detroit, as YYYY-MM-DD (the site's day; src/lib/build-date.mjs uses the same).
export function detroitDay(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });
}

export function validSpec(spec) {
  return typeof spec === 'string' && SPEC_RE.test(spec);
}

// True when `day` is inside one of the spec's ranges.
export function visibleOn(spec, day) {
  if (!validSpec(spec)) throw new Error(`dated: bad spec "${spec}"`);
  return spec.split(',').some((r) => {
    const [a, b] = r.split('~');
    return (!a || a <= day) && (!b || day <= b);
  });
}

// Every day on which some spec in this html (shown parts, nested shown parts and folded markers at the top) could
// change: each range's start, and the day after its end. A page whose earliest such day is after today reads as built.
export function changeDays(html) {
  const specs = new Set();   // each spec read once (the Worker runs this on a page's first request)
  for (const m of html.matchAll(TOKEN)) if (m[1] !== undefined) specs.add(m[1]);
  const out = new Set();
  for (const spec of specs) {
    for (const r of spec.split(',')) {
      const [a, b] = r.split('~');
      if (a) out.add(a);
      if (b) out.add(nextDay(b));
    }
  }
  return [...out].sort();
}

export function nextDay(day) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
export function prevDay(day) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// The folded form's escape: "%" and "-" only, so the text holds no "-" (a comment can't end inside it) and reads back
// exactly (decodeURIComponent: the only % sequences in it are %25 and %2D).
export const esc = (s) => s.replace(/%/g, '%25').replace(/-/g, '%2D');
export const unesc = (s) => decodeURIComponent(s);

// Hard stops (Chief of Staff, 2026-12-27): a page with more parts than this, or parts nested deeper, throws, so the
// Worker serves it as built instead of spending its CPU. The site's biggest page has a few hundred parts, nested two deep.
export const MAX_PARTS = 5000;
export const MAX_DEPTH = 8;

const CLOSE = '<!--/hd-->';

// Every part of the page in its form for `day`. Throws on a marker out of place or past a hard stop (the build stops;
// the Worker serves the page as built).
// Linear (CTO, 2026-12-27: 2 ms a page): one pass over the tokens (matchAll, its own place, so the call made on a
// folded part that shows again can't move this loop: the 5e306e7 endless loop). Pieces go into arrays, one per open
// part, and are joined once at the end; nothing already written is sliced again. Only a part that flips is escaped
// or read back: a folded part that stays folded is copied as is, and a shown part that stays shown has its pieces
// moved up unread. Each spec's answer for the day is worked out once (seen). Output: exactly the 6ed0b24 fold's
// (tests/dated.test.mjs keeps that one as the reference).
export function fold(html, day, budget = { parts: 0 }, depth = 0, seen = new Map()) {
  if (!DAY_RE.test(day)) throw new Error(`dated: bad day "${day}"`);
  if (depth > MAX_DEPTH) throw new Error('dated: parts nested too deep');
  const shows = (spec) => {   // throws "bad spec" on the first sight of a bad one, like visibleOn
    let v = seen.get(spec);
    if (v === undefined) { v = visibleOn(spec, day); seen.set(spec, v); }
    return v;
  };
  const root = [];
  const open = [];   // { spec, pieces }
  let top = root;
  let at = 0;
  for (const m of html.matchAll(TOKEN)) {
    if (++budget.parts > MAX_PARTS) throw new Error('dated: too many parts');
    if (open.length + depth > MAX_DEPTH) throw new Error('dated: parts nested too deep');
    if (m.index > at) top.push(html.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[0] === CLOSE) {
      const f = open.pop();
      if (!f) throw new Error('dated: a closing marker with no opening one');
      top = open.length ? open[open.length - 1].pieces : root;
      if (shows(f.spec)) {   // stays shown: its pieces move up unread
        top.push(`<!--hd:${f.spec}-->`);
        for (const x of f.pieces) top.push(x);
        top.push(CLOSE);
      } else top.push(`<!--hd:${f.spec}|${esc(f.pieces.join(''))}-->`);   // flips to folded
    } else if (m[2] !== undefined) {
      if (shows(m[1])) top.push(`<!--hd:${m[1]}-->`, fold(unesc(m[2]), day, budget, depth + open.length + 1, seen), CLOSE);   // flips to shown
      else top.push(m[0]);   // stays folded: as is
    } else {
      shows(m[1]);   // check the spec now, as before
      const f = { spec: m[1], pieces: [] };
      open.push(f);
      top = f.pieces;
    }
  }
  if (open.length) throw new Error('dated: an opening marker with no closing one');
  if (at < html.length) root.push(html.slice(at));
  return root.join('');
}

// The sitemap for `day`: every <url> whose page is outside its days is left out.
export function foldSitemap(xml, pages, day, origin = '') {
  return xml.replace(/<url>[\s\S]*?<\/url>/g, (u) => {
    const loc = /<loc>([^<]*)<\/loc>/.exec(u);
    if (!loc) return u;
    let path;
    try { path = new URL(loc[1]).pathname; } catch { return u; }
    const key = `${path.replace(/^\/+/, '')}${path.endsWith('/') ? 'index.html' : ''}`;
    return pages[key] && !visibleOn(pages[key], day) ? '' : u;
  });
}

// llms.txt for `day`: lines outside their days are left out (line numbers count from 0 in the built file).
export function foldLines(text, lines, day) {
  const all = text.split('\n');
  return all.filter((_, i) => !(lines[i] && !visibleOn(lines[i], day))).join('\n');
}
