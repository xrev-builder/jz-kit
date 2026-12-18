// The home page's media set, whole and ungated (page B's; Jamal, 2026-12-18: "We're going to go with home page b.
// That's the winner"). src/data/site.ts gates it by the media ledger (src/lib/home-gate.mjs) and exports the result
// as homeBPhotos; the types are in src/data/home-b.ts (historical name). Plain .mjs so the Node tests read the real
// set. Counsel's standing rules for these photos are at the top of src/data/home-b.ts.
// Do not change or reuse these without counsel's ruling through the Chief of Staff.

export const HOME_B_KEYS = ['dh-courts-people', 'dh-weights-people', 'dh-cardio-people', 'wayne-gym-people'];
// Clips and stills from HYPE's photographer's reels (Chief of Staff's cuts, 2026-12-18, data/drive-media/
// photographer-video-picks-2026-12-18/cuts-for-home-b/), all filmed at HYPE Dearborn Heights during spring 2026
// camps, so no alt says winter camp. General Counsel passed both clips (the courts clip is the second cut, md5
// df64bb9e..., confirmed) and all seven stills for page B on the test site, 2026-12-18, with conditions: the same pause
// control and stills as the women-only gym clip; the camp still never on a Wayne-only card; nothing says winter camp;
// test site, page B only (live use, share images and ads each go back to counsel). dh-turf-camp-goal is in the repo for a one-line swap of the turf
// still if counsel prefers it; it is used nowhere today. dh-turf-camp-run is not in the repo (a replica jersey with a
// pro player's name and number).
// Then: the cardio and strength clips' stills (their first frames), counsel 2026-12-18 14:36; and the desktop hero's
// background picture. dh-cardio-people stays in HOME_B_KEYS (preview-only) but page B no longer shows it.
export const HOME_B_MEDIA_KEYS = ['dh-courts-camp-wide', 'dh-turf-camp-wide', 'dh-turf-camp-goal', 'dh-courts-camp-shot', 'wayne-courts-camp-game', 'dh-cardio-clip-still', 'dh-strength-turf-clip-still', 'dh-strength-floor-hero-background'];
// dh-martial-arts-clip.mp4 plays over dh-martial-arts-studio, which is already a site photo (not in HOME_B_MEDIA_KEYS).
export const HOME_B_CLIPS = ['dh-courts-clip.mp4', 'dh-turf-clip.mp4', 'dh-martial-arts-clip.mp4', 'dh-cardio-clip.mp4', 'dh-strength-turf-clip.mp4'];
// The desktop hero wall's lighter versions of the same three clips (Chief of Staff, 2026-12-18: 540 x 960, re-encoded
// frame for frame, 2.8 MB together against 5.7 MB; the panels are at most 270 CSS px wide, 540 on a 2x screen).
// Counsel passed them for the hero, labels "Basketball", "Soccer", "Martial Arts" (2026-12-18 14:36): never a share
// image, the instructor never named, nothing calls the footage the winter camp.
export const HOME_B_HERO_CLIPS = ['dh-courts-clip-hero-540.mp4', 'dh-turf-clip-hero-540.mp4', 'dh-martial-arts-clip-hero-540.mp4'];

export const HOME_MEDIA = {
  hero: {
    // 1500 x 1080: softer than the current hero on a big screen; accepted for the comparison, never upscaled.
    // posTall: the hero in a tall shape (a tablet held upright), keeping the shooter in frame.
    0: { src: 'dh-courts-people', pos: 'center 70%', posTall: '15% center', widths: [750, 1200, 1500] },
    // facilities-2026-12-14/A4107287.jpg, 2048 x 1152; the person stands right of the headline, as placed.
    1: { src: 'dh-weights-people', pos: 'center 60%' },
  },
  tour: {
    // A clip (Jamal, 2026-12-18: "if you have videos or something that you can use for that card"), its still under
    // it. The 1080 x 1920 still gives the 16:10 stage a 1080 px band, softer on a big screen; never upscaled
    // (widths stop at 1080). 55%: the camp line and the wall stay in frame in both stages (Chief of Staff's crop
    // check). The clip takes the same positions.
    courts: { photo: 'dh-courts-camp-wide', alt: 'A line of kids holding basketballs on a court at HYPE Dearborn Heights',
      position: 'center 55%', positionWide: 'center 55%', widths: [640, 960, 1080], video: '/video/dh-courts-clip.mp4' },
    // The same for the indoor turf (Jamal: "if you have any videos or action shots of them on the indoor turf, use
    // that instead"). 60%: goal, players and lines in frame in both stages. Swap to 'dh-turf-camp-goal' (alt 'A
    // young player shooting at goal on the indoor turf at HYPE Dearborn Heights', 'center 50%') if counsel passes it.
    // A clip over the studio's own still (unchanged: alt, position, widths as on site.ts spaces). From HYPE's own
    // "May 2025/Taekwondo 1.mp4" (18.57-20.97 s and 12.64-13.63 s), cut and scaled only; the second cut, without
    // quick cuts. Counsel passed it for page B, test site only, 2026-12-18, on the condition that the instructor is
    // named nowhere on this slide.
    studio: { photo: 'dh-martial-arts-studio', alt: 'A student jumps to kick a pad held by a coach in the martial arts studio',
      position: 'center 35%', widths: [640, 960, 1080], video: '/video/dh-martial-arts-clip.mp4' },
    turf: { photo: 'dh-turf-camp-wide', alt: 'Kids playing soccer on the indoor turf at HYPE Dearborn Heights',
      position: 'center 60%', positionWide: 'center 60%', widths: [640, 960, 1080], video: '/video/dh-turf-clip.mp4' },
    // Wide clips from HYPE's only landscape reel (Chief of Staff's cuts, 2026-12-18; counsel passed both 14:36, test
    // site and live on the page B terms; alts must not say "member"). The camera slides, so each plays forward then
    // backward (no jump where it loops); the plain 2 s loops are never used. Each still is its clip's first frame,
    // 1920 x 1080, full-bleed as before. The cardio clip replaces dh-cardio-people on this slide. Phone crops (checked
    // on the 375 px screenshots): 56% keeps the man on the treadmill in frame; 55% keeps both the seated person and
    // the man with the kettlebell (45% cut him off the right edge).
    fitness: { photo: 'dh-cardio-clip-still', alt: 'A man walking on a treadmill on the Dearborn Heights cardio floor',
      position: '56% center', positionWide: 'center', widths: [640, 960, 1400, 1920], video: '/video/dh-cardio-clip.mp4' },
    strength: { photo: 'dh-strength-turf-clip-still', alt: 'People training on the turf lane of the Dearborn Heights strength floor',
      position: '55% center', positionWide: 'center', widths: [640, 960, 1400, 1920], video: '/video/dh-strength-turf-clip.mp4' },
    // photographer-picks-2026-12-18/A4100775.jpg. BEFORE ANY LIVE USE Jamal or HYPE confirms this gym is Wayne
    // (counsel's condition, 2026-12-18). Phone crop 60%: the players in the middle of the court stay in frame.
    'wayne-courts': { photo: 'wayne-gym-people', alt: 'A youth basketball session on the court at HYPE Wayne',
      position: '60% center', positionWide: 'center' },
  },
  // The Winter Break Basketball Camp cards (Jamal: "And same for the winter basketball camp card"): an action still
  // from the camp footage. Filmed at Dearborn Heights, so only its two Dearborn Heights sessions; the Wayne camp keeps
  // its picture. Only one card at a time gets it (no photo repeats among the shown cards; the second session takes
  // its next photo). 72%: the boy stays in frame on the wide big card and the square row picture.
  next: [
    { key: 'dh-courts-camp-shot', alt: 'A boy watching his shot drop toward the hoop on a court at HYPE Dearborn Heights',
      position: 'center 72%', programs: ['winter-break-basketball-camp-1', 'winter-break-basketball-camp-2'] },
    // The Wayne camp card (the big one Jamal was looking at): a frame from HYPE's photographer's Wayne spring break
    // camp reel, cropped by the Chief of Staff (never the uncropped wayne-courts-camp-game-full-frame.jpg). 1080 x 810:
    // the card's 1200 width is never built (Photo drops widths over the source). 35%: heads near the top edge, the
    // ball in; on the 16:9 phone card the ball's lower edge is trimmed.
    { key: 'wayne-courts-camp-game', alt: 'Kids playing a basketball game on the court at HYPE Wayne',
      position: 'center 35%', programs: ['wayne-winter-break-camp'] },
  ],
  // The desktop hero wall (Chief of Staff's brief, 2026-12-18): the three passed clips, each over its own still.
  // Labels are words the site already uses. The panels are 9:16 like the clips; the studio still (4:5) is cropped
  // at its sides to fit. The clips are the 540 x 960 hero versions (HOME_B_HERO_CLIPS).
  wall: [
    { label: 'Basketball', still: 'dh-courts-camp-wide', clip: '/video/dh-courts-clip-hero-540.mp4' },
    { label: 'Soccer', still: 'dh-turf-camp-wide', clip: '/video/dh-turf-clip-hero-540.mp4' },
    { label: 'Martial Arts', still: 'dh-martial-arts-studio', clip: '/video/dh-martial-arts-clip-hero-540.mp4' },
  ],
  // Jamal, 2026-12-18: "can we get a picture of the new updated gym in the background of the hero or something
  // other than a black screen". The remodeled strength floor under the hexagon lights: the same shot and frame
  // counsel passed for the strength slide (source 2.14 s), full size, 1920 x 1080 (Chief of Staff's cut,
  // md5 7d070faa). Counsel passed it for the hero, test and live, no crop needed (2026-12-18). Decorative (alt ""),
  // darkened under the words, desktop only, never a share image.
  heroBackground: { photo: 'dh-strength-floor-hero-background', position: 'center 35%' },
};
