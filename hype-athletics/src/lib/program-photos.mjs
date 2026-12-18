// Home "Next at HYPE" photos: which of HYPE's own photos may sit beside which program, and which one each shown
// item gets. Plain JS so the page, the browser script and the tests all use the same table and rules.
//
// One row per photo (General Counsel's rules, 2026-12-17):
//   kind   'people' or 'facility'. Facility photos may go beside any program (limited here to their own gym, and to
//          the sports they show when `sports` is set).
//   ages   for people photos: 'youth' (only beside programs entirely under 18) or 'adult' (only beside programs
//          entirely 18 and over). A program with unknown or mixed ages never gets a people photo.
//   team   a named HYPE team shown in the photo, or null. A named-team photo goes only beside that team's own
//          programs, listed in TEAM_PROGRAMS (empty until counsel or Jamal names them: so today never).
//   gym    the gym the photo was taken in (location id), or null if it is not tied to one.
//   sports the sports (site.ts sport ids) the photo may illustrate, or null for any (a facility's general photo).
//   alt    what is in the photo, checked by eye; never says the people are in the program. All passed by counsel
//          (2026-12-17).
//   big    false: never on the big card, rows only (basketball-camp: the gym in it is not HYPE's, so the big card
//          prefers HYPE's own court photos). Leave it out for true.
// Every key must also be on ON_SITE_APPROVED (src/data/share-photos.ts: the share list plus ON_SITE_ONLY, the photos
// counsel allows on the site but not in share images, 2026-12-17); the page drops any that is not (fail-closed).
// To place or hold a photo, add or remove its row (one line each way).
//
// Not here, on purpose (HELD below):
//   pickleball: it shows padel, so it fails "same sport" beside any pickleball program (counsel 2026-12-17).
//   summer-camp: likely HYPE's own; no current program it matches.
//   wayne-exterior: it shows the Dearborn Heights building under a Wayne name.
export const PHOTOS = [
  // People
  { key: 'dh-training', kind: 'people', ages: 'adult', team: null, gym: 'dearborn-heights', sports: ['speed-strength'],
    alt: 'People training on cable machines at HYPE Dearborn Heights' },
  { key: 'dh-gym', kind: 'people', ages: 'adult', team: null, gym: 'dearborn-heights', sports: ['speed-strength'],
    alt: 'A turf lane with sleds beside the strength floor at HYPE Dearborn Heights' },
  { key: 'wayne-weights', kind: 'people', ages: 'adult', team: null, gym: 'wayne', sports: ['speed-strength'],
    alt: 'The weight room under the HYPE Athletics sign at HYPE Wayne' },
  { key: 'team-elite', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball', 'basketball-training'],
    alt: 'A HYPE Elite basketball team and coach in uniform' },
  { key: 'team-aau', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball', 'basketball-training'],
    alt: 'A HYPE Elite youth basketball team and coaches on a court' },
  { key: 'team-aau-2', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball', 'basketball-training'],
    alt: 'A HYPE Elite youth basketball team holding trophies' },
  { key: 'team-girls', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball', 'basketball-training'],
    alt: 'A HYPE Elite girls basketball team and coach holding trophies' },
  // People, on-site only (not in share images; see share-photos.ts)
  // team-huddle: HYPE's file aau05, the same set as the four team photos, so treated as named team HYPE Elite
  // (counsel 2026-12-17); unplaced while TEAM_PROGRAMS is empty.
  { key: 'team-huddle', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball'],
    alt: 'A coach talking with a basketball team on the court' },
  { key: 'basketball-camp', kind: 'people', ages: 'youth', team: null, gym: null, sports: ['basketball'], big: false,
    alt: 'Two kids playing basketball on an indoor court' },
  { key: 'gymnastics', kind: 'people', ages: 'youth', team: null, gym: null, sports: ['gymnastics'],
    alt: 'Young gymnasts sitting on a mat beside a row of hoops' },
  { key: 'volleyball', kind: 'people', ages: 'youth', team: null, gym: null, sports: ['volleyball'],
    alt: 'Volleyball players shaking hands under the net' },
  { key: 'martial-arts', kind: 'people', ages: 'youth', team: null, gym: null, sports: ['martial-arts'],
    alt: 'A young martial artist in a white uniform, mid-kick' },
  { key: 'boxing', kind: 'people', ages: 'youth', team: null, gym: null, sports: ['boxing'],
    alt: 'A young boxer in black gloves throwing a punch' },
  { key: 'football', kind: 'people', ages: 'adult', team: null, gym: null, sports: ['football'],
    alt: 'Football players lined up on a turf field' },
  // Facility, for a sport
  { key: 'dh-turf', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: ['soccer', 'football'],
    alt: 'The indoor turf field at HYPE Dearborn Heights' },
  { key: 'dh-soccer-field', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: ['soccer', 'football'],
    alt: 'The indoor turf soccer field' },
  { key: 'dh-weight-room', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: ['speed-strength'],
    alt: 'Free weights and benches under hexagon lights in the weight room' },
  { key: 'wayne-turf', kind: 'facility', ages: null, team: null, gym: 'wayne', sports: ['speed-strength'],
    alt: 'Turf area with battle ropes' },
  { key: 'dh-exterior', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: ['family-events'],
    alt: 'The front entrance of HYPE Dearborn Heights' },
  // Facility, general (any program at that gym)
  { key: 'dh-courts', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: null,
    alt: 'Hardwood courts with the HYPE logo under a row of flags' },
  { key: 'dh-new-courts', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: null,
    alt: 'Hardwood courts with the HYPE logo at center court' },
  { key: 'dh-courts-wide', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: null,
    alt: 'A wide view of the courts at HYPE Dearborn Heights' },
  { key: 'wayne-courts', kind: 'facility', ages: null, team: null, gym: 'wayne', sports: null,
    alt: 'Courts under red roof trusses at HYPE Wayne' },
  { key: 'wayne-track', kind: 'facility', ages: null, team: null, gym: 'wayne', sports: null,
    alt: 'The indoor track at HYPE Wayne' },
  { key: 'wayne-gym', kind: 'facility', ages: null, team: null, gym: 'wayne', sports: null,
    alt: 'The Wayne fitness floor under the HYPE Athletics sign' },
  { key: 'belle-isle', kind: 'facility', ages: null, team: null, gym: 'belle-isle', sports: null,
    alt: 'The Athletic Field sign and ball diamonds on Belle Isle' },
  // One program's own photo (kind 'program'): placed only beside the programs it names, and first for them.
  // daddy-daughter-dance: licensed stock, NOT taken at HYPE. Pexels photo 9814362 by Veta Mellis,
  // https://www.pexels.com/photo/a-man-and-a-young-girl-near-the-glass-window-9814362/, under the Pexels license (free
  // use; license text and screenshots in research/stock-photo-daddy-daughter-dance-2026-12-17/). Silhouettes, no
  // recognizable face. Counsel PASS 2026-12-17 on the site and in share images; alt is counsel's, exactly.
  { key: 'daddy-daughter-dance', kind: 'program', ages: null, team: null, gym: null, sports: ['family-events'],
    // No program has this slug since 2026-12-18 (the dance is a coming-soon event in src/data/site.ts, which names this
    // photo key itself); kept so the photo can never be placed beside any other program.
    programs: ['daddy-daughter-dance-2027'],
    alt: 'Silhouettes of a man and a girl in a dress dancing by a window' },
];

// Photo keys that must never be placed in the section (see the list above), even if a row is added for one by
// mistake. 'safe' too (source and license unknown).
export const HELD = ['pickleball', 'summer-camp', 'wayne-exterior', 'safe'];

// A named team's own programs, by program slug. Empty: nobody has named them yet, so no named-team photo is placed.
export const TEAM_PROGRAMS = { 'HYPE Elite': [] };

export const photoByKey = Object.fromEntries(PHOTOS.map((p) => [p.key, p]));

// The program's age group from its age range [lo, hi] (programs.ts ageRange), or null when unknown or mixed.
export function ageGroup(range) {
  if (!Array.isArray(range) || range.length !== 2) return null;
  const [lo, hi] = range;
  if (hi <= 17) return 'youth';
  if (lo >= 18) return 'adult';
  return null;
}

// Counsel's rules: may this photo sit beside this program? prog: { slug, sport, location, range }.
export function allowed(photo, prog) {
  if (!photo || !prog || HELD.includes(photo.key)) return false;
  if (photo.gym && photo.gym !== prog.location) return false;
  if (photo.sports && !photo.sports.includes(prog.sport)) return false;
  if (photo.kind === 'program') return Array.isArray(photo.programs) && photo.programs.includes(prog.slug);
  if (photo.kind === 'facility') return true;
  if (photo.kind !== 'people') return false;
  if (!photo.ages || ageGroup(prog.range) !== photo.ages) return false;
  if (photo.team) return (TEAM_PROGRAMS[photo.team] || []).includes(prog.slug);
  return true;
}

// The photos a program may use, best first: its own photo (kind 'program'), then people photos for its sport, then
// facility photos for its sport, then its gym's general facility photos. `approved` (ON_SITE_APPROVED) drops anything not on that list.
export function candidates(prog, approved) {
  const ok = PHOTOS.filter((p) => allowed(p, prog) && (!approved || approved.has(p.key)));
  const rank = (p) => (p.kind === 'program' ? -1 : p.kind === 'people' ? 0 : p.sports ? 1 : 2);
  return ok.map((p, i) => [rank(p), i, p.key]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

// The same list for the big card: without rows-only photos (big: false).
export function bigCandidates(prog, approved) {
  return candidates(prog, approved).filter((k) => photoByKey[k].big !== false);
}

// One photo per shown item, in display order: each takes its first candidate not already used by an earlier item;
// if all of its candidates are taken, its first candidate (a repeat); with no candidates, null (the dark card).
// Callers pass the big card's list (bigCandidates) for the first shown item and candidates for the rows.
export function assign(lists) {
  const used = new Set();
  return lists.map((c) => {
    const pick = c.find((k) => !used.has(k)) ?? c[0] ?? null;
    if (pick) used.add(pick);
    return pick;
  });
}
