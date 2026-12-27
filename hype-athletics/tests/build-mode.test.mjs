// Which build is which (CTO ruling, 2026-12-18): PUBLIC_PREVIEW exactly "1" is a test-site build; anything else is a
// real-site build. src/lib/build-mode.mjs is the only reader of PUBLIC_PREVIEW; every check goes through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { testSiteBuild, isTestSiteBuildNode, joinOnlineBuild, isJoinOnlineBuildNode } from '../src/lib/build-mode.mjs';

test('joining on: only PUBLIC_JOIN_ONLINE exactly "1" turns the checkout on; anything else is joining off', () => {
  for (const [v, want] of [['1', true], [1, true], ['true', false], ['0', false], ['', false], [' 1', false], [undefined, false], [null, false]]) {
    assert.equal(joinOnlineBuild(v), want, String(v));
  }
  const old = process.env.PUBLIC_JOIN_ONLINE;
  try {
    delete process.env.PUBLIC_JOIN_ONLINE; assert.equal(isJoinOnlineBuildNode(), false);
    process.env.PUBLIC_JOIN_ONLINE = '1'; assert.equal(isJoinOnlineBuildNode(), true);
    process.env.PUBLIC_JOIN_ONLINE = 'yes'; assert.equal(isJoinOnlineBuildNode(), false);
  } finally { if (old === undefined) delete process.env.PUBLIC_JOIN_ONLINE; else process.env.PUBLIC_JOIN_ONLINE = old; }
});

test('the table: only "1" is a test-site build; "true", "0", "false", "" and unset are the real site', () => {
  const table = [['1', true], ['true', false], ['0', false], ['false', false], ['', false], [undefined, false]];
  for (const [v, want] of table) assert.equal(testSiteBuild(v), want, `PUBLIC_PREVIEW=${JSON.stringify(v)}`);
  // Also the real site: other spellings, spaces, null.
  for (const v of ['TRUE', 'True', ' 1', '1 ', '01', 'yes', 'preview', null]) assert.equal(testSiteBuild(v), false, JSON.stringify(v));
  // A number 1 (were the bundler ever to coerce "1") is still the test site; compared as String(value) === '1'.
  assert.equal(testSiteBuild(1), true);
  assert.equal(testSiteBuild(true), false);
});

test('the Node reader (the build step) follows the same table', () => {
  const was = process.env.PUBLIC_PREVIEW;
  try {
    for (const [v, want] of [['1', true], ['true', false], ['0', false], ['false', false], ['', false]]) {
      process.env.PUBLIC_PREVIEW = v;
      assert.equal(isTestSiteBuildNode(), want, JSON.stringify(v));
    }
    delete process.env.PUBLIC_PREVIEW;
    assert.equal(isTestSiteBuildNode(), false, 'unset');
  } finally { if (was === undefined) delete process.env.PUBLIC_PREVIEW; else process.env.PUBLIC_PREVIEW = was; }
});

// Every source file that could decide a build mode.
const ROOT = new URL('../', import.meta.url);
function files(dir) {
  const out = [];
  for (const e of readdirSync(new URL(dir, ROOT), { withFileTypes: true })) {
    const p = `${dir}${e.name}`;
    if (e.isDirectory()) out.push(...files(`${p}/`));
    else if (/\.(astro|ts|mjs|js|py)$/.test(e.name)) out.push(p);
  }
  return out;
}
const SOURCES = [...files('src/'), ...files('integrations/'), ...files('server/'), ...files('functions/'), ...files('deploy/'), 'astro.config.mjs']
  .filter((p) => !p.includes('__pycache__'));
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').replace(/^\s*#.*$/gm, '');
// A read of the variable: env.PUBLIC_PREVIEW, env?.PUBLIC_PREVIEW, env['PUBLIC_PREVIEW'], os.environ...; not
// PUBLIC_PREVIEW_ORIGIN, a different variable.
const READ = /(?:\.|\?\.)PUBLIC_PREVIEW(?![A-Z0-9_])|\[\s*['"]PUBLIC_PREVIEW['"]\s*\]|environ(?:\.get)?\(\s*['"]PUBLIC_PREVIEW['"]/;

test('no file outside src/lib/build-mode.mjs reads PUBLIC_PREVIEW', () => {
  assert.ok(SOURCES.length > 30, `only ${SOURCES.length} files scanned`);
  const readers = SOURCES.filter((p) => READ.test(stripComments(readFileSync(new URL(p, ROOT), 'utf8'))));
  assert.deepEqual(readers, ['src/lib/build-mode.mjs']);
});

test('the scan sees a direct read and ignores PUBLIC_PREVIEW_ORIGIN', () => {
  for (const s of ['import.meta.env.PUBLIC_PREVIEW', 'process.env.PUBLIC_PREVIEW', "env['PUBLIC_PREVIEW']", 'import.meta.env?.PUBLIC_PREVIEW', "os.environ.get('PUBLIC_PREVIEW')"]) assert.ok(READ.test(s), s);
  for (const s of ['import.meta.env.PUBLIC_PREVIEW_ORIGIN', 'process.env.PUBLIC_PREVIEW_ORIGIN', '// PUBLIC_PREVIEW=1 npm run build']) assert.ok(!READ.test(stripComments(s)), s);
});

test('every build-mode check goes through the helper', () => {
  const uses = {
    'src/layouts/Base.astro': /const preview = isTestSiteBuild\(\);/,
    'src/pages/robots.txt.ts': /isTestSiteBuild\(\) \? preview : production/,
    'src/pages/join-test-agreement.astro': /const preview = isTestSiteBuild\(\);/,
    'src/data/site.ts': /joinCheckoutShown = joinOnlineEnabled \|\| isTestSiteBuild\(\);/,
    'src/pages/llms.txt.ts': /const joinOrigin = isTestSiteBuild\(\) \?/,
    'src/components/NextEvent.astro': /const autoEvents = isTestSiteBuild\(\);/,
    'src/pages/join.astro': /const preview = isTestSiteBuild\(\);/,
    'integrations/preview-only.mjs': /if \(isTestSiteBuildNode\(\)\) return;/,
    'integrations/test-forwards.mjs': /if \(!isTestSiteBuildNode\(\)\) return;/,
    // The Wolves HYPE logo: the media ledger decides, through the helper.
    'src/pages/hype-wolves-soccer.astro': /mayShow\('michigan-wolves-hype-logo', isTestSiteBuild\(\)\)/,
  };
  for (const [p, re] of Object.entries(uses)) assert.match(readFileSync(new URL(p, ROOT), 'utf8'), re, p);
  assert.match(readFileSync(new URL('src/data/site.ts', ROOT), 'utf8'), /womensGymMedia[^=]*= \['dh-womens-gym', 'womens-gym\.mp4'\]\.every\(\(m\) => mayShow\(m, isTestSiteBuild\(\)\)\)/);
  // The home page's media set: everything on the test site, only ledger 'live' items on the real site.
  assert.match(readFileSync(new URL('src/data/site.ts', ROOT), 'utf8'), /gateHome\(HOME_MEDIA, \{\n\s*testSite: isTestSiteBuild\(\),/);
});
