// SHARE-APPROVED PHOTOS (General Counsel and CTO, 2026-12-17). A share image is a copy that leaves HYPE's site:
// platforms cache it and it travels in texts and posts HYPE cannot take back. So a share image may only use a photo
// named here. Fail-closed: a page photo not on this list uses the fixed fallback, and anything not on the list fails
// the build. A page's own photo is not affected; only its share image.
// People photos are on the list only by name, each because HYPE's photo releases cover share images and social
// (Jamal, 2026-12-17). Adding another people photo needs counsel's OK through the Chief of Staff.
const RELEASED = 'people photo, covered by HYPE\'s photo releases, Jamal 2026-12-17';
export const SHARE_APPROVED: Record<string, string> = {
  // Facilities, or people too distant or turned away to recognize (checked by eye).
  'dh-courts': 'facility', 'dh-courts-wide': 'facility', 'dh-courts-flags': 'facility (two distant figures on the balcony)',
  // dh-courts-flags-wide: HYPE photographer file A4107358, sponsor-banner strip cropped off (counsel PASS 2026-12-17).
  'dh-courts-flags-wide': 'facility (two very small distant figures on the far balcony)',
  'dh-new-courts': 'facility', 'dh-turf': 'facility', 'dh-soccer-field': 'facility', 'dh-weight-room': 'facility',
  'dh-fitness': 'facility', 'dh-exterior': 'facility',
  'wayne-courts': 'facility', 'wayne-turf': 'facility', 'wayne-track': 'facility', 'wayne-gym': 'facility',
  'wayne-hall': 'facility', 'belle-isle': 'facility',
  meals: 'food only',
  // People photos used on HYPE's own pages.
  'team-aau': RELEASED, 'team-aau-2': RELEASED, 'team-elite': RELEASED, 'team-girls': RELEASED,
  'summer-camp': RELEASED,
  'dh-training': RELEASED, 'dh-gym': RELEASED, 'dh-equipment': RELEASED, 'wayne-weights': RELEASED,
  // Licensed stock, NOT taken at HYPE: Pexels photo 9814362 by Veta Mellis, Pexels license (research/
  // stock-photo-daddy-daughter-dance-2026-12-17/). Silhouettes, no recognizable face. Counsel PASS 2026-12-17 for the
  // site and share images, for the Daddy Daughter Dance only.
  'daddy-daughter-dance': 'licensed stock (Pexels 9814362, Veta Mellis), silhouettes, counsel 2026-12-17',
  // Not here, on purpose: 'safe' (source and license unknown; the S.A.F.E. page uses dh-exterior), and staff headshots.
  // Also not here (General Counsel, 2026-12-17): 'volleyball', 'martial-arts', 'boxing', 'football', 'basketball-camp',
  // 'gymnastics', 'pickleball': in HYPE's own site media library (checked 2026-12-17); not yet confirmed as HYPE's own
  // photo or stock licensed for social use; on-site use only. They go into no share image until HYPE confirms what
  // they are. Do not re-add them here.
  // 'team-huddle' (counsel, 2026-12-17): likely minors with last names readable on their jerseys; a child's face plus
  // a readable last name plus the gym would travel with every share. On-site use only.
  // 'after-school-tutoring' (counsel, 2026-12-17): licensed stock (Pexels 5905959), NOT taken at HYPE; site only, on
  // the facility tour. Never in a share image. Do not add it here. (Its "Stock photo" label was removed on Jamal's word,
  // 2026-12-18, and must not come back: src/data/site.ts.)
  // 'dh-martial-arts-studio': a still from HYPE's own video; facility tour only, never a share image (counsel,
  // 2026-12-17).
  // 'dh-womens-gym': a still from HYPE's own women's gym video, the poster of the tour clip; facility tour only, never
  // a share image (Chief of Staff, 2026-12-18; counsel reviewing). Do not add it here.
  // 'wayne-exterior': it shows the DEARBORN HEIGHTS building under a Wayne name (matched against HYPE's older file
  // HYPE-Rec.png and dh-exterior, 2026-12-17). Never use it for Wayne, anywhere.
};

// ON-SITE PHOTOS for the home "Next at HYPE" section (counsel, 2026-12-17): the share list plus the photos above that
// counsel allows on the site's own pages but not in share images. Fail-closed the same way: anything on neither
// list is never shown there. (Where each may sit is ruled in src/lib/program-photos.mjs.)
export const ON_SITE_ONLY = ['volleyball', 'martial-arts', 'boxing', 'football', 'basketball-camp', 'gymnastics', 'pickleball', 'team-huddle'] as const;
export const ON_SITE_APPROVED: ReadonlySet<string> = new Set([...Object.keys(SHARE_APPROVED), ...ON_SITE_ONLY]);

// Any page photo not on the list (a new photo, a headshot) gets this one in its share image.
export const SHARE_FALLBACK = 'dh-courts';
// A page tied to one gym falls back to that gym's own photo instead (CTO, 2026-12-17: a Wayne program page must not
// share a Dearborn Heights court picture).
export const SHARE_FALLBACK_BY_GYM: Record<string, string> = { wayne: 'wayne-courts', 'belle-isle': 'belle-isle' };

// The photo a page's share image uses: its own photo if approved, else the fallback for its gym (if it names one),
// else the fixed fallback. Whatever comes out must be on the list, or the build fails.
export function sharePhoto(key: string, gym?: string): string {
  const fallback = gym && Object.prototype.hasOwnProperty.call(SHARE_FALLBACK_BY_GYM, gym) ? SHARE_FALLBACK_BY_GYM[gym] : SHARE_FALLBACK;
  const pick = key in SHARE_APPROVED ? key : fallback;
  if (!(pick in SHARE_APPROVED)) throw new Error(`Share image: "${pick}" (for page photo "${key}") is not an approved share photo (src/data/share-photos.ts)`);
  return pick;
}
