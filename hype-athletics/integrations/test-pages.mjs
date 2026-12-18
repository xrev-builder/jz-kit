// UNUSED, waiting to be deleted with src/test-pages/home-b.astro (2026-12-18): astro.config.mjs no longer runs it;
// /home-b/ forwards to / on the test site (integrations/test-forwards.mjs).
// Test-site-only pages (CTO, 2026-12-18): their files live in src/test-pages/, outside src/pages, so Astro never picks
// them up by itself, and this step adds their routes only in a test-site build. A real-site build's inputs are then
// exactly what they would be without them: no page, and no file name or stylesheet chunk it could change.
// Which build is which: src/lib/build-mode.mjs (PUBLIC_PREVIEW exactly "1" is the test site; anything else is not).
import { isTestSiteBuildNode } from '../src/lib/build-mode.mjs';

// pattern -> page file, relative to the project root.
export const TEST_PAGES = Object.freeze({ '/home-b': './src/test-pages/home-b.astro' });

export default function testPages() {
  return {
    name: 'hype-test-pages',
    hooks: {
      'astro:config:setup': ({ injectRoute }) => {
        if (!isTestSiteBuildNode()) return;
        for (const [pattern, entrypoint] of Object.entries(TEST_PAGES)) injectRoute({ pattern, entrypoint });
      },
    },
  };
}
