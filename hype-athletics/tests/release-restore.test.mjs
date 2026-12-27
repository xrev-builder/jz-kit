// Going back to an earlier release (Chief of Staff and CTO, 2026-12-27): `deploy-live.py restore <commit>` left out
// .astro/og-sources.json, so in a clean checkout `release --restored` stopped at the built-site tests and no rollback
// could have worked. Here a release is kept, then put back by the real command into a checkout that was never built,
// and the built-site tests run there. Nothing online: restore is local, and only the tests' own temp folders change.
//   Always: a two-page site, and the built-site tests that read the record.
//   After a real-site build (HYPE_BUILD=live): this build itself, and every built-site test the deploy runs
//   (deploy-preview.py check_build). It needs the stored live lists to match the build, as a release does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, cpSync, symlinkSync, realpathSync, rmSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const py = existsSync('/usr/bin/python3') || existsSync('/usr/local/bin/python3');
const noPy = !py && 'no python3';
const W = 'a'.repeat(40);
const sha = (s) => createHash('sha256').update(s).digest('hex');

// No setting of the run around this one may leak in: not the test runner's own mark, nor a write mode or a dist/ folder.
const envWith = (extra = {}) => {
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
  for (const k of ['NODE_TEST_CONTEXT', 'HYPE_BUILD', 'HYPE_DIST', 'HYPE_WRITE_LIVE_MANIFEST', 'HYPE_WRITE_OG_SOURCES', 'HYPE_LIVE_RELEASES']) delete env[k];
  return { ...env, ...extra };
};
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });

// Keep a build as the deploy does: deploy-live.py keep_release, on the given dist/ and .astro/ folder.
function keep({ dist, astro, releases, build = W }) {
  const r = run('python3', ['-I', '-c', [
    'import json, importlib.util, os',
    `spec = importlib.util.spec_from_file_location('dl', ${JSON.stringify(join(ROOT, 'deploy', 'deploy-live.py'))})`,
    'dl = importlib.util.module_from_spec(spec); spec.loader.exec_module(dl)',
    `dl.DIST = ${JSON.stringify(dist)}; astro = ${JSON.stringify(astro)}`,
    'dl.STAMP = os.path.join(astro, "build-stamp.json"); dl.OG_SOURCES = os.path.join(astro, "og-sources.json")',
    `ctx = {"build": ${JSON.stringify(build)}, "stamp": dl.load_stamp(), "files": dl.file_record(), "site_ns": "s", "daypass_ns": "p", "d1": "d"}`,
    `dl.keep_release({"releases": ${JSON.stringify(releases)}, "staging": "staging.example"}, ctx, "release")`,
  ].join('\n')], { env: envWith() });
  return { status: r.status, out: r.stdout + r.stderr };
}
const restore = (checkout, releases, build = W) => {
  const r = run('python3', [join(checkout, 'deploy', 'deploy-live.py'), 'restore', build], { cwd: checkout, env: envWith({ HYPE_LIVE_RELEASES: releases }) });
  return { status: r.status, out: r.stdout + r.stderr };
};

// ---- A two-page site.
const PAGES = { 'about-us/index.html': '<html><head><title>About</title></head><body>about</body></html>', 'index.html': '<html><head><title>HYPE</title></head><body>home</body></html>' };
const DAY = '2026-12-27';
function smallBuild(t) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'hype-restore-')));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const a = join(tmp, 'first'), releases = join(tmp, 'releases');
  for (const [p, html] of Object.entries(PAGES)) { mkdirSync(join(a, 'dist', p, '..'), { recursive: true }); writeFileSync(join(a, 'dist', p), html); }
  mkdirSync(join(a, '.astro'));
  const stamp = { commit: W, clean: true, sourceHash: 'h', preview: false, builtAt: `${DAY}T18:00:00.000Z`, buildDate: '', privacyDate: DAY, joinOnline: true,
    files: Object.fromEntries(Object.entries(PAGES).map(([p, html]) => [p, sha(html)])) };
  writeFileSync(join(a, '.astro', 'build-stamp.json'), JSON.stringify(stamp));
  const og = { dist: join(a, 'dist') + sep, buildDate: DAY, pages: { 'about-us/index.html': { slug: 'about-us', key: 'team-aau' }, 'index.html': { slug: 'home', key: 'dh-courts' } } };
  writeFileSync(join(a, '.astro', 'og-sources.json'), JSON.stringify(og));
  // Another checkout, never built: no dist/, no .astro/. Its tests and deploy scripts are its own files (they find
  // dist/ and .astro/ from where they are); the source and packages they import are linked.
  const b = join(tmp, 'second');
  mkdirSync(b);
  for (const d of ['tests', 'deploy']) cpSync(join(ROOT, d), join(b, d), { recursive: true, filter: (s) => !s.includes('__pycache__') });
  for (const d of ['src', 'server', 'integrations', 'node_modules']) if (existsSync(join(ROOT, d))) symlinkSync(realpathSync(join(ROOT, d)), join(b, d));
  // The stored live lists of this small release.
  const fx = (name, pages) => writeFileSync(join(b, 'tests', 'fixtures', name), JSON.stringify({ buildDate: DAY, joinOnline: true, pages }));
  fx('live-pages.on.json', Object.fromEntries(Object.entries(PAGES).map(([p, html]) => [p, sha(html)])));
  fx('live-og-sources.on.json', Object.fromEntries(Object.entries(og.pages).map(([p, v]) => [p, v.key])));
  writeFileSync(join(b, 'day.mjs'), "import { buildDayOf } from './tests/build-programs-of.mjs';\nconsole.log(buildDayOf(process.argv[2]));\n");
  return { a, b, releases, kept: join(releases, W) };
}
// The two built-site tests that compare a live build with its stored lists; both read the record and check its folder.
const STORED = ['live build: every page matches the stored last-release manifest', "live build: every page's share photo matches the stored last-release record"];
const storedTests = (b) => {
  const r = run(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=stored last-release', join('tests', 'build-join-links.test.mjs'), join('tests', 'build-home.test.mjs')],
    { cwd: b, env: envWith({ HYPE_BUILD: 'live', HYPE_DIST: join(b, 'dist') }) });
  const lines = r.stdout.split('\n');
  const passed = STORED.filter((n) => lines.some((l) => /^\s*ok \d+ - /.test(l) && l.includes(n) && !/# SKIP/.test(l)));
  return { status: r.status, passed, out: r.stdout + r.stderr };
};
// What build-share.test.mjs:421 stopped on: the build's day, read from the record of the dist/ under test.
const dayOf = (b) => run(process.execPath, ['day.mjs', join(b, 'dist')], { cwd: b, env: envWith() });

test('restore: a kept release put back into a checkout that was never built passes the built-site tests that read the share photo record', { skip: noPy }, (t) => {
  const { a, b, releases, kept } = smallBuild(t);
  const k = keep({ dist: join(a, 'dist'), astro: join(a, '.astro'), releases });
  assert.equal(k.status, 0, k.out);
  assert.ok(existsSync(join(kept, 'og-sources.json')), 'the record is kept with the release');
  rmSync(a, { recursive: true });   // the first checkout is gone: nothing may lean on its path
  assert.equal(existsSync(join(b, 'dist')) || existsSync(join(b, '.astro')), false, 'never built');

  const r = restore(b, releases);
  assert.equal(r.status, 0, r.out);
  for (const [p, html] of Object.entries(PAGES)) assert.equal(readFileSync(join(b, 'dist', p), 'utf8'), html);
  const rec = JSON.parse(readFileSync(join(b, '.astro', 'og-sources.json'), 'utf8'));
  assert.equal(resolve(rec.dist), join(b, 'dist'), 'the record names this checkout\'s dist/');
  const keptRec = JSON.parse(readFileSync(join(kept, 'og-sources.json'), 'utf8'));
  assert.deepEqual({ ...rec, dist: '' }, { ...keptRec, dist: '' }, 'nothing else in it changes');

  const s = storedTests(b);
  assert.equal(s.status, 0, s.out);
  assert.deepEqual(s.passed, STORED, s.out);
  const d = dayOf(b);
  assert.equal(d.stdout.trim(), DAY, d.stderr);

  // The path matters: the kept record copied over as it is fails the same tests.
  copyFileSync(join(kept, 'og-sources.json'), join(b, '.astro', 'og-sources.json'));
  const asIs = storedTests(b);
  assert.notEqual(asIs.status, 0);
  assert.match(asIs.out, /from another build folder/);
  assert.notEqual(dayOf(b).status, 0);
});

test('restore: a release kept without the record stops before anything changes and says how to make it; once made, it goes back', { skip: noPy }, (t) => {
  const { a, b, releases, kept } = smallBuild(t);
  assert.equal(keep({ dist: join(a, 'dist'), astro: join(a, '.astro'), releases }).status, 0);
  rmSync(join(kept, 'og-sources.json'));   // as the releases kept before the fix
  mkdirSync(join(b, 'dist')); writeFileSync(join(b, 'dist', 'mine.html'), 'mine');
  const refused = (why) => {
    const r = restore(b, releases);
    assert.notEqual(r.status, 0);
    assert.match(r.out, why);
    assert.match(r.out, /Nothing changed\./);
    assert.equal(readFileSync(join(b, 'dist', 'mine.html'), 'utf8'), 'mine', 'dist/ is untouched');
    assert.equal(existsSync(join(b, '.astro')), false);
    return r.out;
  };
  const said = refused(/its share photo record \(og-sources\.json\) is missing, unreadable or incomplete/);
  assert.match(said, /rebuild that commit first/);
  assert.ok(said.includes(`HYPE_BUILD_ID=${W} HYPE_BUILD_DATE=${DAY} HYPE_PRIVACY_EFFECTIVE_DATE=${DAY} PUBLIC_JOIN_ONLINE=1 npm run build`), said);
  assert.ok(said.includes(join(kept, 'og-sources.json')), 'where the file goes');
  // A record of some other build is refused too, not found out later.
  const good = JSON.parse(readFileSync(join(a, '.astro', 'og-sources.json'), 'utf8'));
  writeFileSync(join(kept, 'og-sources.json'), JSON.stringify({ ...good, pages: { ...good.pages, 'programs/x/index.html': { slug: 'x', key: 'dh-courts' } } }));
  refused(/names 1 pages the release does not have/);
  const stamp = JSON.parse(readFileSync(join(kept, 'build-stamp.json'), 'utf8'));
  writeFileSync(join(kept, 'build-stamp.json'), JSON.stringify({ ...stamp, buildDate: '2026-12-20' }));
  writeFileSync(join(kept, 'og-sources.json'), JSON.stringify(good));
  refused(/was made with the build day 2026-12-27, but the release was built with 2026-12-20/);
  // The right one, made in some other folder, is taken.
  writeFileSync(join(kept, 'build-stamp.json'), JSON.stringify(stamp));
  writeFileSync(join(kept, 'og-sources.json'), JSON.stringify({ ...good, dist: '/somewhere/else/dist/' }));
  const r = restore(b, releases);
  assert.equal(r.status, 0, r.out);
  assert.equal(existsSync(join(b, 'dist', 'mine.html')), false);
  assert.deepEqual(storedTests(b).passed, STORED);
});

test('keep: a build without its own share photo record is refused before any upload, and nothing is kept', { skip: noPy }, (t) => {
  const { a, releases, kept } = smallBuild(t);
  const file = join(a, '.astro', 'og-sources.json');
  const og = JSON.parse(readFileSync(file, 'utf8'));
  const refused = (why) => {
    const k = keep({ dist: join(a, 'dist'), astro: join(a, '.astro'), releases });
    assert.notEqual(k.status, 0);
    assert.match(k.out, why);
    assert.match(k.out, /Nothing was uploaded\./);
    assert.equal(existsSync(kept), false);
  };
  writeFileSync(file, JSON.stringify({ ...og, dist: '/somewhere/else/dist/' }));
  refused(/is from another build folder/);
  rmSync(file);
  refused(/og-sources\.json is missing, unreadable or incomplete/);
});

// The command restore ends on must be one the deploy accepts (CTO, 2026-12-27): a joining-on build is refused without a
// sign-up mode, and a joining-off build is refused with one.
test('restore prints the release command for that build: both sign-up modes for a joining-on build, none for a joining-off one', { skip: noPy }, (t) => {
  const { a, b, releases, kept } = smallBuild(t);
  assert.equal(keep({ dist: join(a, 'dist'), astro: join(a, '.astro'), releases }).status, 0);
  const commands = (out) => out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('HYPE_BUILD_ID='));
  const cmd = `HYPE_BUILD_ID=${W} python3 deploy/deploy-live.py release --restored`;
  const on = restore(b, releases);
  assert.equal(on.status, 0, on.out);
  assert.deepEqual(commands(on.out), [`${cmd} --joining-prospects --jamal-said-go`, `${cmd} --joining-paused --jamal-said-go`]);
  assert.match(on.out, /--joining-prospects --jamal-said-go\n\s+\(sign-ups on: front desk passes, no card\)/);
  assert.match(on.out, /--joining-paused --jamal-said-go\n\s+\(sign-ups off\)/);
  const file = join(kept, 'build-stamp.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), joinOnline: false }));
  const off = restore(b, releases);
  assert.equal(off.status, 0, off.out);
  assert.deepEqual(commands(off.out), [`${cmd} --jamal-said-go`]);
  assert.equal(off.out.includes('--joining'), false);
  // The lines after every release send people to restore's command, not to one that could be refused.
  const src = readFileSync(join(ROOT, 'deploy', 'deploy-live.py'), 'utf8');
  const steps = src.slice(src.indexOf('def release_rollback_steps('), src.indexOf('def restore():'));
  assert.ok(steps.includes('the release command it prints'));
  assert.equal(steps.includes('--restored'), false);
});

// ---- The case that failed, whole (CTO): this live build kept, put back into a full checkout that was never built, and
// every built-site test the deploy runs before an upload.
const DIST = resolve(process.env.HYPE_DIST || join(ROOT, 'dist'));
const noBuild = noPy || (process.env.HYPE_BUILD !== 'live' && 'set HYPE_BUILD=live after a real-site build')
  || ((process.env.HYPE_WRITE_LIVE_MANIFEST || process.env.HYPE_WRITE_OG_SOURCES) && 'a write mode is set');
test('restore, on a real-site build: kept, put back into a clean checkout, and every built-site test the deploy runs passes there', { skip: noBuild, timeout: 20 * 60 * 1000 }, (t) => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'hype-restore-full-')));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const releases = join(tmp, 'releases'), b = join(tmp, 'checkout');
  const k = keep({ dist: DIST, astro: join(ROOT, '.astro'), releases });
  assert.equal(k.status, 0, k.out);
  const OUT = new Set(['node_modules', 'dist', '.astro', '.git', '__pycache__']);
  cpSync(ROOT, b, { recursive: true, filter: (s) => !relative(ROOT, s).split(sep).some((p) => OUT.has(p) || p.startsWith('.env')) });
  symlinkSync(realpathSync(join(ROOT, 'node_modules')), join(b, 'node_modules'));
  assert.equal(existsSync(join(b, 'dist')) || existsSync(join(b, '.astro')), false, 'never built');
  const r = restore(b, releases);
  assert.equal(r.status, 0, r.out);
  const c = run('python3', ['-I', '-c', [
    'import importlib.util',
    `spec = importlib.util.spec_from_file_location('dl', ${JSON.stringify(join(b, 'deploy', 'deploy-live.py'))})`,
    'dl = importlib.util.module_from_spec(spec); spec.loader.exec_module(dl)',
    'dl.dp.check_build("live")',
  ].join('\n')], { cwd: b, env: envWith() });
  assert.equal(c.status, 0, (c.stdout + c.stderr).slice(-6000));
});
