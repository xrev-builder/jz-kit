// One switch for every silent clip on the site: the home page's phone hero video (HomePage.astro), home page B's
// desktop hero wall (home-b/HeroWall.astro) and the facility tour's clips (FacilityTour.astro).
//
// CLIPS_IGNORE_REDUCED_MOTION = true: clips play even when the visitor's device asks for reduced motion (Jamal,
// 2026-12-18, chose "Play for everyone": his own PC has Windows animation effects off, so he saw stills everywhere).
// Every clip keeps its pause button, shown the moment it plays (WCAG 2.2.2, counsel's item A2). Save-Data still means
// stills only, and a clip that fails to load leaves its still. Counsel is asked to confirm; the Chief of Staff holds
// the publish for the ruling.
// false: the old rule, stills only under reduced motion (no clip downloaded, no button).
//
// The pages pass motionQuery(...) to the controllers as their reducedMotion, and put data-motion="always" on the
// clip's container when the switch is on, so their "hide under reduced motion" CSS does not apply.
export const CLIPS_IGNORE_REDUCED_MOTION = true;

// The reduced-motion query a clip controller should obey: none when the switch is on.
export function motionQuery(query, ignore = CLIPS_IGNORE_REDUCED_MOTION) {
  return ignore ? null : query;
}

// The container attribute: "always" when the switch is on, else none.
export function motionAttr(ignore = CLIPS_IGNORE_REDUCED_MOTION) {
  return ignore ? 'always' : undefined;
}
