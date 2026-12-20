// Stored live records, one per mode (technical reviewer, 2026-12-19): tests/fixtures/live-pages.{on,off}.json and
// live-og-sources.{on,off}.json, picked by the build stamp's joinOnline, so a joining-on and a joining-off release both
// pass from the same commit. The deploy check (deploy/deploy-preview.py check_build) refuses a missing file for the
// build's own mode, against a temp folder (no real build, no node run).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveFixture } from './build-stamp-of.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const py = existsSync('/usr/bin/python3') || existsSync('/usr/local/bin/python3');

test('live fixtures: the tests and the deploy check name the same file per mode', { skip: !py && 'no python3' }, () => {
  assert.equal(liveFixture('live-pages', true).name, 'tests/fixtures/live-pages.on.json');
  assert.equal(liveFixture('live-pages', false).name, 'tests/fixtures/live-pages.off.json');
  assert.equal(liveFixture('live-og-sources', true).name, 'tests/fixtures/live-og-sources.on.json');
  assert.equal(liveFixture('live-og-sources', false).name, 'tests/fixtures/live-og-sources.off.json');
  assert.equal(fileURLToPath(liveFixture('live-pages', true).url), join(ROOT, 'tests', 'fixtures', 'live-pages.on.json'));
  const r = spawnSync('python3', ['-I', '-c', [
    'import sys, json, os, tempfile, importlib.util',
    `sys.path.insert(0, ${JSON.stringify(join(ROOT, 'deploy'))})`,
    `spec = importlib.util.spec_from_file_location('dp', ${JSON.stringify(join(ROOT, 'deploy', 'deploy-preview.py'))})`,
    'dp = importlib.util.module_from_spec(spec); spec.loader.exec_module(dp)',
    'ran = []',
    'class R: returncode = 0',
    'dp.subprocess.run = lambda cmd, **k: ran.append(cmd) or R()',
    'root = tempfile.mkdtemp(); dp.ROOT = root',
    'os.makedirs(os.path.join(root, "tests", "fixtures")); os.makedirs(os.path.join(root, ".astro"))',
    'def stamp(v):',
    '  p = os.path.join(root, ".astro", "build-stamp.json")',
    '  if v == "none":',
    '    if os.path.exists(p): os.remove(p)',
    '  else: json.dump({} if v == "nokey" else {"joinOnline": v}, open(p, "w"))',
    'def fx(name): open(os.path.join(root, "tests", "fixtures", name), "w").write("{}")',
    'def run(mode):',
    '  n = len(ran)',
    '  try: dp.check_build(mode); return ["ran" if len(ran) > n else "?"]',
    '  except SystemExit as e: return ["stop", str(e)]',
    'out = {"names": {"on": dp.live_fixtures(True), "off": dp.live_fixtures(False)}}',
    'stamp("none"); out["noStamp"] = run("live"); out["previewNoStamp"] = run("preview")',
    'stamp("nokey"); out["noKey"] = run("live")',
    'stamp("1"); out["strKey"] = run("live")',
    'stamp(True); out["onNone"] = run("live")',
    'fx("live-pages.off.json"); fx("live-og-sources.off.json")',
    'out["onWithOffOnly"] = run("live")',
    'fx("live-pages.on.json"); out["onPagesOnly"] = run("live")',
    'fx("live-og-sources.on.json"); out["onBoth"] = run("live")',
    'stamp(False); out["offBoth"] = run("live")',
    'os.remove(os.path.join(root, "tests", "fixtures", "live-og-sources.off.json")); out["offPagesOnly"] = run("live")',
    'print(json.dumps(out))',
  ].join('\n')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.deepEqual(o.names.on.map((x) => x[0]), ['tests/fixtures/live-pages.on.json', 'tests/fixtures/live-og-sources.on.json']);
  assert.deepEqual(o.names.off.map((x) => x[0]), ['tests/fixtures/live-pages.off.json', 'tests/fixtures/live-og-sources.off.json']);
  assert.match(o.noStamp[1], /build-stamp\.json is missing/);
  assert.deepEqual(o.previewNoStamp, ['ran']);   // a preview check needs no live record
  assert.match(o.noKey[1], /no joinOnline true\/false value/);
  assert.match(o.strKey[1], /no joinOnline true\/false value/);
  assert.match(o.onNone[1], /^tests\/fixtures\/live-pages\.on\.json is missing: the live pages cannot be checked/);
  assert.match(o.onWithOffOnly[1], /live-pages\.on\.json is missing/);   // the other mode's files never stand in
  assert.match(o.onPagesOnly[1], /^tests\/fixtures\/live-og-sources\.on\.json is missing: the share photos cannot be checked/);
  assert.deepEqual(o.onBoth, ['ran']);
  assert.deepEqual(o.offBoth, ['ran']);
  assert.match(o.offPagesOnly[1], /live-og-sources\.off\.json is missing/);
});

test('live fixtures: the old single files are gone and nothing reads them by name', () => {
  assert.ok(!existsSync(join(ROOT, 'tests', 'fixtures', 'live-pages.json')));
  assert.ok(!existsSync(join(ROOT, 'tests', 'fixtures', 'live-og-sources.json')));
  const files = [
    ...readdirSync(join(ROOT, 'tests')).filter((n) => /\.m?js$/.test(n) && n !== 'live-fixtures.test.mjs').map((n) => join(ROOT, 'tests', n)),
    ...readdirSync(join(ROOT, 'deploy')).filter((n) => /\.(py|js|sh)$/.test(n)).map((n) => join(ROOT, 'deploy', n)),
  ];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    assert.ok(!/live-pages\.json|live-og-sources\.json/.test(src), `${f} names an old single fixture`);
  }
});
