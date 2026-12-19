// HYPE logo share image (Chief of Staff, 2026-12-19; real-site build only, reversible: set WAYNE_LOGO_SHARE false).
// A Wayne page (ogGym 'wayne') whose share photo would be a Dearborn Heights photo shares a plain HYPE logo card
// instead (integrations/og-images.mjs draws it: dark background, the wordmark, the red bar and the page title; no
// photo). A Wayne photo, or a photo tied to no gym (team photos, the Daddy Daughter Dance stock photo), is kept.
// The test site keeps the photo, so the change is visible only on the real site.
import { photoByKey } from './program-photos.mjs';

export const WAYNE_LOGO_SHARE = true;
export const LOGO_SHARE = 'logo';

// The gym a photo was taken at: its row in program-photos.mjs, else its name (dh-*, wayne-*), else none.
export const photoGym = (key) => {
  const row = photoByKey[key];
  if (row && row.gym !== undefined) return row.gym;
  return /^dh-/.test(key) ? 'dearborn-heights' : /^wayne-/.test(key) ? 'wayne' : null;
};

// pick: the approved share photo (sharePhoto in src/data/share-photos.ts). live: a real-site build.
export const shareImageKey = (pick, gym, live) =>
  (WAYNE_LOGO_SHARE && live && gym === 'wayne' && photoGym(pick) === 'dearborn-heights' ? LOGO_SHARE : pick);
