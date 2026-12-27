// The media ledger (CTO's design, 2026-12-18, for page B becoming the home page): every photo, still and clip that
// counsel has passed for the TEST SITE, with the md5 of the file counsel saw, and its status:
//   'test': test site only. integrations/preview-only.mjs removes it from a real-site build and fails the build if any
//           page, script or stylesheet names it or holds a copy (md5); the pages use their fallback instead.
//   'live': counsel passed it for the real site. The note must name the ruling (date and words) and its limits.
// Each counsel ruling is a one-line status change in its own commit, reviewed by the CTO, from the Chief of Staff's
// relay. Never mark an item 'live' without that ruling. Never change a file without changing its md5 here, and a new
// md5 means a new file: back to 'test' until counsel sees it.
//
// kind 'image': a photo in src/assets/photos/<name>.jpg (built as /_astro/<name>.<hash>.<ext>).
// kind 'logo': a logo in src/assets/logos/<name>.jpg (built the same way).
// kind 'video': a clip in public/video/<name>.
//
// Plain .mjs (not .ts) so the build step (integrations/preview-only.mjs) and the Node tests can import it.

/** @typedef {{ kind: 'image' | 'logo' | 'video', name: string, md5: string, what: string, status: 'test' | 'live', note?: string }} MediaEntry */

/** @type {MediaEntry[]} */
export const MEDIA = [
  // The women-only gym clip and its still. DO NOT RELEASE this status change until the Chief of Staff has put Jamal's
  // confirmation of the room in both notes, in place of the bracketed line (counsel's condition, 2026-12-18).
  { kind: 'video', name: 'womens-gym.mp4', md5: '14fb5852e17273846d8ae8b8fe7f9c62', what: 'the women-only gym clip', status: 'live',
    note: 'General Counsel, 2026-12-18: live only once Jamal confirms the room in person. [CONFIRMATION PENDING: wording from the Chief of Staff.] Facility tour slide only, with its pause button. On-site only; never a share image or an ad.' },
  { kind: 'image', name: 'dh-womens-gym', md5: '69eeb3463a6ccf0dbf481302be17fff4', what: 'the women-only gym still', status: 'live',
    note: 'General Counsel, 2026-12-18: live only once Jamal confirms the room in person. [CONFIRMATION PENDING: wording from the Chief of Staff.] Facility tour slide only, the poster of its clip. On-site only; never a share image or an ad.' },
  // Photos with people (photographer's picks 2026-12-18; the courts and cardio photos are counsel's crops).
  // Counsel's live rulings (General Counsel, 2026-12-18, relayed by the Chief of Staff): on-site only (the home page),
  // never a share image or an ad, each with its own limit in its note. Held: wayne-gym-people (until someone confirms
  // the gym is Wayne), dh-turf-camp-goal (unused), wayne-courts-camp-game (until the Wayne gym is confirmed).
  { kind: 'image', name: 'dh-courts-people', md5: '19e7a6f1c99f83fe27a4535c636ac4c5', what: 'the home page B courts photo', status: 'live',
    note: "General Counsel, 2026-12-18: LIVE OK. Counsel's crop confirmed (never the uncropped DSC00592). On-site only; never a share image or an ad." },
  { kind: 'image', name: 'dh-weights-people', md5: '57802dbef8c42e0912b58da4e2ebfc37', what: 'the home page B weight room photo', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. On-site only; never a share image or an ad.' },
  { kind: 'image', name: 'dh-cardio-people', md5: '7e079127b51df9339987792893d81bb1', what: 'the home page B cardio photo', status: 'live',
    note: "General Counsel, 2026-12-18: LIVE OK. Counsel's crop confirmed (never the uncropped A4107275). On-site only; never a share image or an ad." },
  { kind: 'image', name: 'wayne-gym-people', md5: '30504e282f7ca6a02ecec51ae46bcb54', what: 'the home page B Wayne gym photo', status: 'test' },
  // Stills from the photographer's reels (Chief of Staff's cuts, 2026-12-18), the clip stills and the hero background.
  { kind: 'image', name: 'dh-courts-camp-wide', md5: '14a312d90a02052929f437fe8014cfd0', what: 'the home page B courts camp still', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Dearborn Heights only (its tour slide and the hero wall); nothing calls it the winter camp. On-site only; never a share image or an ad.' },
  { kind: 'image', name: 'dh-turf-camp-wide', md5: '5370f31533d6a2f17f0ee33bf777d965', what: 'the home page B turf camp still', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Dearborn Heights only (its tour slide and the hero wall); nothing calls it the winter camp. On-site only; never a share image or an ad.' },
  { kind: 'image', name: 'dh-turf-camp-goal', md5: 'b377acbed659d5e12ef96c75e3fd1deb', what: 'the home page B turf goal still', status: 'test' },
  { kind: 'image', name: 'dh-courts-camp-shot', md5: '90e97ea70213b0d0b9e9f1e57e50a45f', what: 'the home page B camp card still', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Dearborn Heights camp cards only, never a Wayne card; nothing calls it the winter camp. On-site only; never a share image or an ad.' },
  { kind: 'image', name: 'wayne-courts-camp-game', md5: '761ffe03f2361eac661b3d878e60907f', what: 'the home page B Wayne camp card still', status: 'test' },
  { kind: 'image', name: 'dh-cardio-clip-still', md5: '8a171b432e55c83609da06b3461e893e', what: 'the home page B cardio still', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Its tour slide; no alt says "member". On-site only; never a share image or an ad.' },
  { kind: 'image', name: 'dh-strength-turf-clip-still', md5: '9c81a9c9a416592afbb930c9ea1bbb36', what: 'the home page B strength still', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Its tour slide; no alt says "member". On-site only; never a share image or an ad.' },
  { kind: 'image', name: 'dh-strength-floor-hero-background', md5: '7d070faa93e1bd9ab76e9cdcf0b6ee4f', what: 'the home page B desktop hero background (strength floor)', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. The desktop hero background, decorative, no crop needed. On-site only; never a share image or an ad.' },
  // Tour clips (the courts clip is the second cut, without sponsor banners; the martial arts clip the second cut,
  // without quick cuts; cardio and strength play forward then backward).
  { kind: 'video', name: 'dh-courts-clip.mp4', md5: 'df64bb9e4dcce2017b601f3550a0c388', what: 'the home page B courts clip', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Its tour slide, with the pause control; nothing calls it the winter camp. On-site only; never a share image or an ad.' },
  { kind: 'video', name: 'dh-turf-clip.mp4', md5: '343235b2e0df0af29187b0ab0ae59a19', what: 'the home page B turf clip', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Its tour slide, with the pause control; nothing calls it the winter camp. On-site only; never a share image or an ad.' },
  { kind: 'video', name: 'dh-martial-arts-clip.mp4', md5: '1f3ebc3689499cd24b48acd69969c84d', what: 'the home page B martial arts clip', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Its tour slide, with the pause control; the instructor is named nowhere. On-site only; never a share image or an ad.' },
  { kind: 'video', name: 'dh-cardio-clip.mp4', md5: '20e604135351188d3a054fc42064e6ea', what: 'the home page B cardio clip', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Its tour slide, with the pause control. On-site only; never a share image or an ad.' },
  { kind: 'video', name: 'dh-strength-turf-clip.mp4', md5: '471799e8da12420712d6ac8066a0d280', what: 'the home page B strength clip', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Its tour slide, with the pause control. On-site only; never a share image or an ad.' },
  // The hero wall's 540 x 960 versions of the courts, turf and martial arts clips.
  { kind: 'video', name: 'dh-courts-clip-hero-540.mp4', md5: '91897e6ec83b162d5b51caff4e81bcdf', what: 'the home page B hero courts clip', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. The hero wall, label "Basketball", with its pause button; nothing calls it the winter camp. On-site only; never a share image or an ad.' },
  { kind: 'video', name: 'dh-turf-clip-hero-540.mp4', md5: 'a773faf0aecdd25ab30b64acaa4bb025', what: 'the home page B hero turf clip', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. The hero wall, label "Soccer", with its pause button; nothing calls it the winter camp. On-site only; never a share image or an ad.' },
  { kind: 'video', name: 'dh-martial-arts-clip-hero-540.mp4', md5: '8a256d8459853034648a9ea681bd16bc', what: 'the home page B hero martial arts clip', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. The hero wall, label "Martial Arts", with its pause button; the instructor is named nowhere. On-site only; never a share image or an ad.' },
  // The Michigan Wolves HYPE logo on /hype-wolves-soccer/ (sent by HYPE staff, 2026-12-18). Counsel holds it for the real
  // site until HYPE's written OK is in the client folder; until then a real-site page shows no logo (CTO, 2026-12-18).
  { kind: 'logo', name: 'michigan-wolves-hype-logo', md5: '3cdbec0aba785aa16e3c191173226a0e', what: 'the Michigan Wolves HYPE logo', status: 'test' },
  // The phone hero video, on the real site since before the ledger; listed 'live' from the start (never 'test' first,
  // which would pull it off the real site).
  { kind: 'video', name: 'hero-mobile.mp4', md5: '35b451d4b0eab04cf4540ed8d510214e', what: "the phone hero video (HYPE's own weight-room video, Jamal's upload)", status: 'live',
    note: "General Counsel, 2026-12-18: LIVE OK. HYPE's own footage of the new weight room (cut from Jamal's upload hype_new_weight_room_11-17-26_VO3.mov, 2026-12-04); phone hero only, with its pause button. On-site only; never a share image or an ad." },
  // Site pictures already on the real site, listed because each carries a limit a later change could break (counsel,
  // 2026-12-18; notes word for word). Listing them changes no built page.
  { kind: 'image', name: 'dh-sauna', md5: '6956f972108de96c477ca642e7c75715', what: 'the sauna picture (facility tour)', status: 'live',
    note: "General Counsel, 2026-12-17/18: LIVE OK. AI-enhanced version Jamal confirmed in person (16:51, 2026-12-17). 'Steam rooms & saunas' slide only; no label; never reused for any other room. On-site only; never a share image or an ad." },
  { kind: 'image', name: 'after-school-tutoring', md5: '4290ccb30aceda80e5a5f609958aef7f', what: 'the tutoring stock photo, Pexels 5905959 (facility tour)', status: 'live',
    note: 'General Counsel, 2026-12-18: LIVE OK. Stock, unlabelled per Jamal; the alt makes no claim about HYPE; no recognizable face; replace with HYPE\'s own photo when one exists. On-site only; never a share image or an ad.' },
  { kind: 'image', name: 'dh-martial-arts-studio', md5: '1c2a4851645b5662f7bf81fd5237f2f6', what: 'the martial arts studio still (facility tour)', status: 'live',
    note: 'General Counsel, 2026-12-17/18: LIVE OK. Martial arts studio slide, and the poster of the hero wall\'s "Martial Arts" panel (shown before its clip plays and under data saver); the instructor is named nowhere on the page. On-site only; never a share image or an ad.' },
];

// Never in any build, test site included, and never in the ledger (so never 'live'): first cuts and uncropped frames.
// Not in the repo; a file with one of these md5s fails a real-site build (and the built tests check test-site builds).
export const NEVER_MD5 = {
  'f771104e953801746573bf7e1b30f2e3': 'the first cut of the home page B courts clip (sponsor banners, never use)',
  'd5e69b299328b77d88cfbe63931ca246': 'the first cut of the home page B martial arts clip (quick cuts, never use)',
  'e73021460b0e6f21694c45332ff369f1': 'the first cut of the home page B cardio clip (plain loop, never use)',
  'cef16217f2497010593c27bcbe0caaef': 'the first cut of the home page B strength clip (plain loop, never use)',
  '0dbd5ca50cc362bedf5179ea9ee0d8cc': 'the uncropped Wayne camp frame (never use)',
  // The two uncropped originals of counsel's crops (sponsor banners with third parties' names, a face, a phone number
  // and a numbered jersey).
  'b545275b9274aa59a22853032dac08fb': 'the uncropped original DSC00592.jpg of the courts photo (never use)',
  '92d9ff7711ec61c8c0e3be830052fa5b': 'the uncropped original A4107275.jpg of the cardio photo (never use)',
};

// The ledger checks itself on every import, so a build (and every test) stops on a bad entry: a 'live' entry without
// counsel's ruling in its note, a never-use md5, a repeated name or md5, or an unknown status or kind.
export function checkLedger(media = MEDIA) {
  const bad = [];
  const names = new Set(), sums = new Set();
  for (const m of media) {
    if (!['image', 'logo', 'video'].includes(m.kind)) bad.push(`${m.name}: kind ${m.kind}`);
    if (!['test', 'live'].includes(m.status)) bad.push(`${m.name}: status ${m.status}`);
    if (!/^[0-9a-f]{32}$/.test(m.md5)) bad.push(`${m.name}: md5 ${m.md5}`);
    // A ruling over two days reads "General Counsel, 2026-12-17/18: ..." (the sauna's, word for word).
    if (m.status === 'live' && !/General Counsel, \d{4}-\d{2}-\d{2}(\/\d{2})?:/.test(m.note ?? '')) bad.push(`${m.name}: live without counsel's ruling in its note`);
    if (NEVER_MD5[m.md5]) bad.push(`${m.name}: ${NEVER_MD5[m.md5]}`);
    if (names.has(m.name)) bad.push(`${m.name}: listed twice`);
    if (sums.has(m.md5)) bad.push(`${m.name}: md5 listed twice`);
    names.add(m.name); sums.add(m.md5);
  }
  if (bad.length) throw new Error(`media-approvals: ${bad.join('; ')}`);
}
checkLedger();

const byName = new Map(MEDIA.map((m) => [m.name, m]));

// True when the ledger lists this photo key or clip file name (a photo that is not in it is an ordinary site photo).
export function inLedger(name) {
  return byName.has(name);
}

// True when counsel passed this photo key or clip file name for the real site.
export function isLive(name) {
  const m = byName.get(name);
  if (!m) throw new Error(`media-approvals: ${name} is not in the ledger`);
  return m.status === 'live';
}

// Whether a build may show it: a test-site build shows everything in the ledger, a real-site build only 'live' items.
export function mayShow(name, testSite) {
  return Boolean(testSite) || isLive(name);
}

// What a real-site build must not carry: every entry not yet 'live'.
export const notLive = () => MEDIA.filter((m) => m.status !== 'live');
