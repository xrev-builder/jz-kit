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
//   alt    what is in the photo, checked by eye; never says the people are in the program. Passed by counsel for the
//          first twelve (2026-12-17); rows marked NEW are new copy for counsel.
// Every key must also be on ON_SITE_APPROVED (src/data/share-photos.ts: the share list plus volleyball,
// martial-arts, boxing and football, which counsel allows here on-site only, 2026-12-17); the page drops any that is
// not (fail-closed).
//
// Not here, on purpose:
//   basketball-camp: also in HYPE's media library; recorded as stock in prep/30-site-photo-needs.md (2026-12-04).
//   pickleball, gymnastics: recorded as stock in prep/30-site-photo-needs.md (the pickleball one shows padel);
//     source not traced. All held the same way until counsel rules.
//   team-huddle: players' last names are readable on their jerseys (minors).
//   dh-exterior, wayne-exterior: the two files show the same building; which gym it is needs checking.
//   summer-camp: an outdoor camp photo with no program it clearly matches.
export const PHOTOS = [
  // People
  { key: 'dh-training', kind: 'people', ages: 'adult', team: null, gym: 'dearborn-heights', sports: ['speed-strength'],
    alt: 'People training on cable machines at HYPE Dearborn Heights' },
  { key: 'dh-gym', kind: 'people', ages: 'adult', team: null, gym: 'dearborn-heights', sports: ['speed-strength'],
    alt: 'A turf lane with sleds beside the strength floor at HYPE Dearborn Heights' }, // NEW
  { key: 'wayne-weights', kind: 'people', ages: 'adult', team: null, gym: 'wayne', sports: ['speed-strength'],
    alt: 'The weight room under the HYPE Athletics sign at HYPE Wayne' }, // NEW
  { key: 'team-elite', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball', 'basketball-training'],
    alt: 'A HYPE Elite basketball team and coach in uniform' },
  { key: 'team-aau', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball', 'basketball-training'],
    alt: 'A HYPE Elite youth basketball team and coaches on a court' }, // NEW
  { key: 'team-aau-2', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball', 'basketball-training'],
    alt: 'A HYPE Elite youth basketball team holding trophies' }, // NEW
  { key: 'team-girls', kind: 'people', ages: 'youth', team: 'HYPE Elite', gym: null, sports: ['basketball', 'basketball-training'],
    alt: 'A HYPE Elite girls basketball team and coach holding trophies' }, // NEW
  // People, on-site only (not in share images; see share-photos.ts)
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
  // Facility, general (any program at that gym)
  { key: 'dh-courts', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: null,
    alt: 'Hardwood courts with the HYPE logo under a row of flags' }, // NEW
  { key: 'dh-new-courts', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: null,
    alt: 'Hardwood courts with the HYPE logo at center court' },
  { key: 'dh-courts-wide', kind: 'facility', ages: null, team: null, gym: 'dearborn-heights', sports: null,
    alt: 'A wide view of the courts at HYPE Dearborn Heights' }, // NEW
  { key: 'wayne-courts', kind: 'facility', ages: null, team: null, gym: 'wayne', sports: null,
    alt: 'Courts under red roof trusses at HYPE Wayne' },
  { key: 'wayne-track', kind: 'facility', ages: null, team: null, gym: 'wayne', sports: null,
    alt: 'The indoor track at HYPE Wayne' },
  { key: 'wayne-gym', kind: 'facility', ages: null, team: null, gym: 'wayne', sports: null,
    alt: 'The Wayne fitness floor under the HYPE Athletics sign' },
  { key: 'belle-isle', kind: 'facility', ages: null, team: null, gym: 'belle-isle', sports: null,
    alt: 'The Athletic Field sign and ball diamonds on Belle Isle' },
];

// Photo keys that must never be placed in the section (see the list above).
export const HELD = ['basketball-camp', 'pickleball', 'gymnastics',
  'team-huddle', 'dh-exterior', 'wayne-exterior', 'summer-camp'];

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
  if (photo.kind === 'facility') return true;
  if (photo.kind !== 'people') return false;
  if (!photo.ages || ageGroup(prog.range) !== photo.ages) return false;
  if (photo.team) return (TEAM_PROGRAMS[photo.team] || []).includes(prog.slug);
  return true;
}

// The photos a program may use, best first: people photos for its sport, then facility photos for its sport, then
// its gym's general facility photos. `approved` (ON_SITE_APPROVED) drops anything not on that list.
export function candidates(prog, approved) {
  const ok = PHOTOS.filter((p) => allowed(p, prog) && (!approved || approved.has(p.key)));
  const rank = (p) => (p.kind === 'people' ? 0 : p.sports ? 1 : 2);
  return ok.map((p, i) => [rank(p), i, p.key]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

// One photo per shown item, in display order: each takes its first candidate not already used by an earlier item;
// if all of its candidates are taken, its first candidate (a repeat); with no candidates, null (the dark card).
export function assign(lists) {
  const used = new Set();
  return lists.map((c) => {
    const pick = c.find((k) => !used.has(k)) ?? c[0] ?? null;
    if (pick) used.add(pick);
    return pick;
  });
}
