// Home page B (/home-b/): the same home page with photos that have people in them, for Jamal and HYPE to compare with
// the home page side by side (HYPE's feedback: amenity photos with a few people in them, no empty courts). Chief of
// Staff's brief, 2026-12-18; photos, crops and alt text passed by General Counsel 2026-12-18 FOR THE TEST SITE ONLY.
//
// Counsel's standing rules for these photos (2026-12-18):
// - HYPE's own photos only, taken at the gym the slide names. No stock or AI people on tour or amenity slides.
// - Cropping and light or color fixes only; never adding or removing people or equipment.
// - No readable names, jersey names, phone numbers or screens.
// - Test site only. Share images, ads and the live site each go back to counsel first. So none of these four keys may
//   become a share image (src/data/share-photos.ts), join the "Next at HYPE" photo pool (src/lib/program-photos.mjs),
//   or be used on any other page, /facilities/ included.
// - dh-courts-people and dh-cardio-people are counsel's crops (data/drive-media/photographer-picks-2026-12-18/
//   crops-for-home-b/). Never swap in the uncropped DSC00592.jpg or A4107275.jpg: the crops remove sponsor banners
//   with third parties' names, a face, a phone number and a numbered jersey. The built-site tests fail on their md5s.
//
// Enforced in the build: only a PUBLIC_PREVIEW build gets this set (null otherwise), only a PUBLIC_PREVIEW build has
// the /home-b/ page (src/test-pages/home-b.astro, added by integrations/test-pages.mjs), and integrations/preview-only.mjs removes the four files from a
// real-site dist/ and fails the build on any reference to them or any copy of them (md5).
// Do not change or reuse these without counsel's ruling through the Chief of Staff.
import { isTestSiteBuild } from '../lib/build-mode.mjs';

export type HeroSlideSwap = { src: string; pos?: string; posTall?: string; widths?: number[] };
export type TourSwap = { photo: string; alt: string; position?: string; positionWide?: string; widths?: number[] };

export type HomeBPhotos = {
  // Hero slides by their place in the home page's list (0 = "8 courts", 1 = "Training floor"); labels stay as they are.
  hero: Record<number, HeroSlideSwap>;
  // Tour slides by space id (src/data/site.ts spaces); name, text and everything else stay as they are.
  tour: Record<string, TourSwap>;
};

export const HOME_B_KEYS = ['dh-courts-people', 'dh-weights-people', 'dh-cardio-people', 'wayne-gym-people'] as const;

export const homeBPhotos: HomeBPhotos | null = isTestSiteBuild()
  ? {
      hero: {
        // 1500 x 1080: softer than the current hero on a big screen; accepted for the comparison, never upscaled.
        // posTall: the hero in a tall shape (a tablet held upright), keeping the shooter in frame.
        0: { src: 'dh-courts-people', pos: 'center 70%', posTall: '15% center', widths: [750, 1200, 1500] },
        // facilities-2026-12-14/A4107287.jpg, 2048 x 1152; the person stands right of the headline, as placed.
        1: { src: 'dh-weights-people', pos: 'center 60%' },
      },
      tour: {
        courts: { photo: 'dh-courts-people', alt: 'A player shooting on a Dearborn Heights court during a training session',
          position: '12% center', positionWide: 'center 70%' },
        fitness: { photo: 'dh-cardio-people', alt: 'People on treadmills and bikes on the Dearborn Heights cardio floor',
          position: '85% center', positionWide: 'center' },
        // photographer-picks-2026-12-18/A4100775.jpg. BEFORE ANY LIVE USE Jamal or HYPE confirms this gym is Wayne
        // (counsel's condition, 2026-12-18). Phone crop 60%: the players in the middle of the court stay in frame.
        'wayne-courts': { photo: 'wayne-gym-people', alt: 'A youth basketball session on the court at HYPE Wayne',
          position: '60% center', positionWide: 'center' },
      },
    }
  : null;
