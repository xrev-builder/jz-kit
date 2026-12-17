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
  'dh-new-courts': 'facility', 'dh-turf': 'facility', 'dh-soccer-field': 'facility', 'dh-weight-room': 'facility',
  'dh-fitness': 'facility', 'dh-exterior': 'facility',
  'wayne-courts': 'facility', 'wayne-turf': 'facility', 'wayne-track': 'facility', 'wayne-gym': 'facility',
  'wayne-hall': 'facility', 'wayne-exterior': 'facility', 'belle-isle': 'facility',
  gymnastics: 'legs and equipment only', pickleball: 'one player, from behind', meals: 'food only',
  // People photos used on HYPE's own pages.
  'basketball-camp': RELEASED,   // kids dribbling
  'team-aau': RELEASED, 'team-aau-2': RELEASED, 'team-elite': RELEASED, 'team-girls': RELEASED, 'team-huddle': RELEASED,
  'summer-camp': RELEASED,
  'dh-training': RELEASED, 'dh-gym': RELEASED, 'dh-equipment': RELEASED, 'wayne-weights': RELEASED,
  // Not here, on purpose: 'safe' (source and license unknown; the S.A.F.E. page uses dh-exterior), and staff headshots.
  // Also not here (General Counsel, 2026-12-17): 'volleyball', 'martial-arts', 'boxing', 'football': in HYPE's own
  // site media library (checked 2026-12-17); not yet confirmed as HYPE's own photo or stock licensed for social use;
  // on-site use only. They go into no share image until HYPE confirms what they are. Do not re-add them here.
};

// ON-SITE PHOTOS for the home "Next at HYPE" section (counsel, 2026-12-17): the share list plus the four above, which
// counsel allows on the site's own pages but not in share images. Fail-closed the same way: anything on neither
// list is never shown there.
export const ON_SITE_ONLY = ['volleyball', 'martial-arts', 'boxing', 'football'] as const;
export const ON_SITE_APPROVED: ReadonlySet<string> = new Set([...Object.keys(SHARE_APPROVED), ...ON_SITE_ONLY]);

// Any page photo not on the list (a new photo, a headshot) gets this one in its share image.
export const SHARE_FALLBACK = 'dh-courts';

// The photo a page's share image uses: its own photo if approved, else the fixed fallback. Whatever comes out must be
// on the list, or the build fails.
export function sharePhoto(key: string): string {
  const pick = key in SHARE_APPROVED ? key : SHARE_FALLBACK;
  if (!(pick in SHARE_APPROVED)) throw new Error(`Share image: "${pick}" (for page photo "${key}") is not an approved share photo (src/data/share-photos.ts)`);
  return pick;
}
