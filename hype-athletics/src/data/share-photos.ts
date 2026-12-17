// SHARE-SAFE PHOTOS (General Counsel, 2026-12-17). A share image is a copy that leaves HYPE's site: platforms cache it
// and it travels in texts and posts HYPE cannot take back. Until HYPE confirms its photo releases cover sharing, a share
// image may only use a photo with no recognizable person: empty facilities, or people too distant or turned away to
// identify. Each photo below was checked by eye. A page's own photo is not affected; only its share image.
// Adding a photo with people to SHARE_SAFE needs counsel's OK through the Chief of Staff.
export const SHARE_SAFE = new Set([
  'dh-courts', 'dh-courts-wide', 'dh-new-courts', 'dh-turf', 'dh-soccer-field', 'dh-weight-room', 'dh-fitness', 'dh-exterior',
  'wayne-courts', 'wayne-turf', 'wayne-track', 'wayne-gym', 'wayne-hall', 'wayne-exterior', 'belle-isle',
  'gymnastics',   // legs and equipment only
  'pickleball',   // one player, from behind
]);

// The facility photo that stands in, in a share image, for a page photo with people in it. Picked to fit the page:
// courts for basketball and volleyball, turf for soccer, football and outdoor camps, the gym floor for training.
const STAND_IN: Record<string, string> = {
  'basketball-camp': 'dh-courts-wide',   // kids dribbling
  'team-aau': 'wayne-courts', 'team-aau-2': 'wayne-courts', 'team-elite': 'wayne-courts',   // teams
  'team-girls': 'dh-new-courts', 'team-huddle': 'dh-new-courts',
  volleyball: 'dh-new-courts',
  boxing: 'dh-weight-room', 'martial-arts': 'dh-fitness',
  football: 'dh-soccer-field', 'summer-camp': 'dh-turf',
  safe: 'dh-exterior', meals: 'dh-fitness',
  'dh-training': 'dh-weight-room', 'dh-gym': 'dh-fitness', 'dh-equipment': 'dh-fitness',   // adults, faces visible
  'wayne-weights': 'wayne-gym', 'dh-courts-flags': 'dh-courts',                           // not checked for sharing
};

// Any page photo that is neither approved nor given a stand-in (a new photo, a headshot) gets this one.
export const SHARE_FALLBACK = 'dh-courts';

// The photo a page's share image uses. Fail-closed (CTO): the page's own photo only if it is on the approved list,
// else its stand-in, else the fixed fallback; and whatever comes out must itself be on the approved list, or the build
// fails. A new photo can never reach a share image unchecked.
export function sharePhoto(key: string): string {
  const pick = SHARE_SAFE.has(key) ? key : (STAND_IN[key] ?? SHARE_FALLBACK);
  if (!SHARE_SAFE.has(pick)) throw new Error(`Share image: "${pick}" (for page photo "${key}") is not an approved share photo (src/data/share-photos.ts)`);
  return pick;
}
