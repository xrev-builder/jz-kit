import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { readFileSync } from 'node:fs';
import ogImages from './integrations/og-images.mjs';
import previewOnly from './integrations/preview-only.mjs';
import testForwards from './integrations/test-forwards.mjs';
import buildStamp from './integrations/build-stamp.mjs';
import stripComments from './integrations/strip-comments.mjs';

const dayPassOn = /export const dayPassEnabled = true/.test(readFileSync(new URL('./src/data/site.ts', import.meta.url), 'utf8'));

// Old WordPress URLs that no longer exist. Cloudflare Pages also reads public/_redirects for true 301s.
const redirects = {
  '/success-stories': '/about-us/',
  '/join-membership': '/membership/',
  '/sample-page': '/',
  '/test': '/rentals/',
  '/blog': '/',
  '/classes-2': '/personal-group-fitness/',
  '/calendar': '/events/',
  '/gala2026': '/gala2027/',
  // Events left Programs (Jamal, 2026-12-18): the old Family Events sport page forwards to the Events page.
  '/family-events': '/events/',
  '/summer-discovery-at-wayne': '/discover-works/',
  // Summer Discovery is now Discover Works (HYPE staff, 2026-12-18).
  '/summer-discovery': '/discover-works/',
  '/basketball-playoff-brackets': '/basketball/',
  '/amenities': '/facilities/',
  '/silver-fitness-training': '/insurance/',
};

export default defineConfig({
  site: 'https://hypeathletics.org',
  trailingSlash: 'always',
  redirects,
  // While the free day pass is switched off in src/data/site.ts, /day-pass/ is only a forwarding page,
  // so it stays out of the sitemap. Flipping the switch back puts it in again with no change here.
  // The temporary sandbox agreement page (src/pages/join-test-agreement.astro) is never listed either.
  // testForwards: on the test site only, /home-b/ (home page B's old address; page B is the home page now) answers 301
  // to / (integrations/test-forwards.mjs).
  integrations: [sitemap({ filter: (page) => (dayPassOn || !page.includes('/day-pass/')) && !page.includes('/join/') && !page.includes('/join-test-agreement/') }), ogImages(), testForwards(), previewOnly(), stripComments(), buildStamp()],
  // stripComments: no HTML comment and no inline-script comment ships (internal notes; integrations/strip-comments.mjs).
  // buildStamp LAST: it records dist/ as the other steps left it, with the commit (integrations/build-stamp.mjs).
  // previewOnly: a real-site build (no PUBLIC_PREVIEW) drops the test-site-only media and fails on any reference to it
  // (counsel, 2026-12-18; integrations/preview-only.mjs).
  image: { responsiveStyles: false },
  build: { inlineStylesheets: 'auto' },
});
