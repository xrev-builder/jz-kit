// Which build this is (CTO ruling, 2026-12-18): a TEST-SITE build only when PUBLIC_PREVIEW is exactly "1". Anything
// else ("true", "0", "false", "", unset, any other text) is a REAL-SITE build. It fails safe: a mistyped value gives
// the real-site build (no test-site-only material, robots open, no sandbox page), never the reverse.
// The one place PUBLIC_PREVIEW is read: every check in the repo goes through this helper
// (tests/build-mode.test.mjs scans for any other reader). The test-site build is run with PUBLIC_PREVIEW=1
// (deploy/deploy-preview.py, README, the Chief of Staff's run script).
//
// What arrives (checked in astro 5.13 node_modules/astro/dist/env/env-loader.js): PUBLIC_ variables reach
// import.meta.env through Vite's define as strings ("1"); Astro's coercion of "0", "1", "true" and "false" applies only
// to private (non-PUBLIC_) variables. process.env is always a string. The helper compares String(value) === '1', so the
// string "1" (and a number 1, were it ever coerced) is a test-site build and nothing else is.
export const testSiteBuild = (value) => value !== undefined && value !== null && String(value) === '1';

// This build, for pages, components and data (Vite replaces import.meta.env.PUBLIC_PREVIEW at build time). Read inside
// the function, so plain Node (the build step, the tests) can import this file without import.meta.env.
export const isTestSiteBuild = () => testSiteBuild(import.meta.env.PUBLIC_PREVIEW);

// The same, for build steps that run in plain Node outside Vite (integrations/preview-only.mjs).
export const isTestSiteBuildNode = () => testSiteBuild(process.env.PUBLIC_PREVIEW);

// JOINING ON (technical reviewer, 2026-12-19): a real-site build whose Join buttons go to our /join/ checkout, only when
// PUBLIC_JOIN_ONLINE is exactly "1" (the same fail-safe rule: anything else is joining off). The build stamp records it
// (joinOnline); deploy-live.py stage and cutover refuse such a build, and only `release --joining-on` takes one.
export const joinOnlineBuild = (value) => testSiteBuild(value);
export const isJoinOnlineBuild = () => joinOnlineBuild(import.meta.env.PUBLIC_JOIN_ONLINE);
export const isJoinOnlineBuildNode = () => joinOnlineBuild(process.env.PUBLIC_JOIN_ONLINE);
