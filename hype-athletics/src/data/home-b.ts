// This file holds the home page's media set's types and counsel's rules; the name home-b.ts is historical (to be
// renamed, e.g. home-media.ts). The set itself is in src/data/home-media.mjs, the gate in src/lib/home-gate.mjs, and
// src/data/site.ts exports the gated result as homeBPhotos. /home-b/ is gone (it forwards to / on the test site only).
// Home page B began as /home-b/: the same home page with photos that have people in them, for Jamal and HYPE to compare
// with the home page side by side (HYPE's feedback: amenity photos with a few people in them, no empty courts). Chief of
// Staff's brief, 2026-12-18; photos, crops and alt text passed by General Counsel 2026-12-18 for the test site, then
// for the live site item by item (the media ledger, src/data/media-approvals.mjs).
//
// Counsel's standing rules for these photos (2026-12-18):
// - HYPE's own photos only, taken at the gym the slide names. No stock or AI people on tour or amenity slides.
// - Cropping and light or color fixes only; never adding or removing people or equipment.
// - No readable names, jersey names, phone numbers or screens.
// - Share images and ads each go back to counsel first. So none of these may become a share image
//   (src/data/share-photos.ts), join the "Next at HYPE" photo pool (src/lib/program-photos.mjs), or be used on any
//   other page, /facilities/ included.
// - dh-courts-people and dh-cardio-people are counsel's crops (data/drive-media/photographer-picks-2026-12-18/
//   crops-for-home-b/). Never swap in the uncropped DSC00592.jpg or A4107275.jpg: the crops remove sponsor banners
//   with third parties' names, a face, a phone number and a numbered jersey. The built-site tests fail on their md5s.
//
// Enforced in the build: a real-site build gets only ledger 'live' items (src/lib/home-gate.mjs), and
// integrations/preview-only.mjs removes every held file from a real-site dist/ and fails the build on any reference to
// one or any copy (md5).
// Do not change or reuse these without counsel's ruling through the Chief of Staff.

export type HeroSlideSwap = { src: string; pos?: string; posTall?: string; widths?: number[] };
// video: a clip played over the photo the way the women-only gym slide plays its own (src/lib/tour-video.mjs); the
// photo is its still. Left out: the slide has no clip.
export type TourSwap = { photo: string; alt: string; position?: string; positionWide?: string; widths?: number[]; video?: string };
// A "Next at HYPE" photo for the named programs only (by program slug), put first in their photo lists.
export type NextSwap = { key: string; alt: string; position?: string; programs: string[] };
// A panel of the desktop hero wall (src/components/home-b/HeroWall.astro): a 9:16 clip over its still, and a label.
export type WallPanel = { label: string; still: string; clip: string; pos?: string };

export type HomeBPhotos = {
  // Hero slides by their place in the home page's list (0 = "8 courts", 1 = "Training floor"); labels stay as they are.
  hero: Record<number, HeroSlideSwap>;
  // Tour slides by space id (src/data/site.ts spaces); name, text and everything else stay as they are.
  tour: Record<string, TourSwap>;
  // "Next at HYPE" cards (src/components/NextEvent.astro).
  next: NextSwap[];
  // The desktop hero wall, left to right.
  wall: WallPanel[];
  // The desktop hero's background picture behind the words and the wall (decorative); null: none.
  heroBackground: { photo: string; position?: string } | null;
};
