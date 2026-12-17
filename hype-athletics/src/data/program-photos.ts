// Home "Next at HYPE" photos: one of HYPE's own photos per program kind (the program's sport), from the approved list
// only (src/data/share-photos.ts). Fail-closed: a sport not in this table, or a photo not on the approved list, gets
// no photo and the block shows the dark branded card instead. Never a random photo.
// Alt text says what is in the photo, checked by eye (2026-12-17), and never says the people in it are in that
// program. NEW COPY (the alt texts): marked for General Counsel.
import { SHARE_APPROVED } from './share-photos';
import type { SportId } from './site';

const TABLE: Partial<Record<SportId, { src: string; alt: string }>> = {
  basketball: { src: 'basketball-camp', alt: 'Two kids playing basketball on an indoor court' },
  soccer: { src: 'dh-turf', alt: 'The indoor turf field at HYPE Dearborn Heights' },
  volleyball: { src: 'volleyball', alt: 'Volleyball players shaking hands under the net' },
  'martial-arts': { src: 'martial-arts', alt: 'A young martial artist in a white uniform, mid-kick' },
  boxing: { src: 'boxing', alt: 'A young boxer in black gloves throwing a punch' },
  football: { src: 'football', alt: 'Football players lined up on a turf field' },
  pickleball: { src: 'pickleball', alt: 'A player with a paddle on an indoor court, seen from behind' },
  gymnastics: { src: 'gymnastics', alt: 'Young gymnasts sitting on a mat beside a row of hoops' },
  'adult-leagues': { src: 'team-huddle', alt: 'A coach talking with a basketball team on the court' },
  'speed-strength': { src: 'dh-training', alt: 'People training on cable machines at HYPE Dearborn Heights' },
  'basketball-training': { src: 'team-elite', alt: 'A HYPE Elite basketball team and coach in uniform' },
  'family-events': { src: 'dh-exterior', alt: 'The front entrance of HYPE Dearborn Heights' },
};

// The photo for a program's sport, or null (no photo: the dark card).
export function programPhoto(sport: string): { src: string; alt: string } | null {
  const hit = Object.prototype.hasOwnProperty.call(TABLE, sport) ? TABLE[sport as SportId] : undefined;
  if (!hit || !(hit.src in SHARE_APPROVED)) return null;
  return hit;
}
