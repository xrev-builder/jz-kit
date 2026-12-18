// Which build this is (CTO, 2026-12-18): a TEST-SITE build only when PUBLIC_PREVIEW is exactly "1" or "true".
// Anything else ("false", "0", "", unset, any other text) is a REAL-SITE build. A plain truthiness test would make
// PUBLIC_PREVIEW=false or =0 a test-site build, so test-site-only material would ship to the real site.
// One helper, used by the build (src/data/site.ts) and by the build step (integrations/preview-only.mjs), so both
// always agree. The test-site build is run with PUBLIC_PREVIEW=1 (deploy/deploy-preview.py, the Chief of Staff's script).
export const isPreviewBuild = (value) => value === '1' || value === 'true';
