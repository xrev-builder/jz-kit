// The test site's KV files (deploy/deploy-preview.py upload_files, deploy/worker.js), 2026-12-19. The upload used to skip
// every key already in KV, so a file whose name never changes (og/basketball.jpg) stayed frozen at its first upload, and
// the Worker served any key in KV, including files no longer in the build. Now:
// - the upload decides by content: sha256 in each key's KV metadata; written when missing or different;
// - unchanged files are not rewritten (the free plan's 1,000 writes a day), and a deploy needing more than MAX_WRITES stops;
// - the Worker serves a KV key only if it is in this build's list (assets.js).
// Two real deploys run against a fake KV (Python, no network), then the real Worker code serves from that KV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const py = existsSync('/usr/bin/python3') || existsSync('/usr/local/bin/python3');

const PY = [
  'import sys, json, os, base64, tempfile, importlib.util',
  `sys.path.insert(0, ${JSON.stringify(join(ROOT, 'deploy'))})`,
  `spec = importlib.util.spec_from_file_location('dp', ${JSON.stringify(join(ROOT, 'deploy', 'deploy-preview.py'))})`,
  'dp = importlib.util.module_from_spec(spec); spec.loader.exec_module(dp)',
  'kv = {}',   // key -> {"value": base64, "metadata": dict or None}
  // Already in KV from before hashes were recorded: a fixed name (must be rewritten) and a Vite-hashed name (kept).
  'kv["og/old.jpg"] = {"value": base64.b64encode(b"old-photo").decode(), "metadata": None}',
  'kv["_astro/pic.AbC123.webp"] = {"value": base64.b64encode(b"webp-bytes").decode(), "metadata": None}',
  'puts = []',
  'def fake_api(method, url, *args):',
  '  assert method == "PUT" and url.endswith("/bulk"), url',
  '  path = args[args.index("--data-binary") + 1][1:]',
  '  batch = json.load(open(path))',
  '  for it in batch: kv[it["key"]] = {"value": it["value"], "metadata": it.get("metadata")}',
  '  puts.append([it["key"] for it in batch])',
  'dp.api = fake_api',
  'dp.existing_keys = lambda *a: {k: v["metadata"] for k, v in kv.items()}',
  'dist = tempfile.mkdtemp()',
  'dp.DIST = dist',
  'def put(rel, data):',
  '  p = os.path.join(dist, rel); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "wb").write(data)',
  'put("index.html", b"<h1>home</h1>")',
  'put("og/basketball.jpg", b"kids-photo")',
  'put("og/old.jpg", b"old-photo")',
  'put("og/gone.jpg", b"held-photo")',
  'put("_astro/pic.AbC123.webp", b"webp-bytes")',
  'out = {}',
  'out["n1"] = dp.upload_files(); out["w1"] = sorted(k for b in puts for k in b); puts.clear()',
  // Second build: same name, new bytes; one file dropped from the build; the rest unchanged.
  'put("og/basketball.jpg", b"dh-courts")',
  'os.remove(os.path.join(dist, "og", "gone.jpg"))',
  'out["n2"] = dp.upload_files(); out["w2"] = sorted(k for b in puts for k in b); puts.clear()',
  'out["n3"] = dp.upload_files()',
  'out["manifest"] = dp.asset_manifest()',
  // A copy, not the live dict: the steps below write to kv again before out is printed.
  'out["kv"] = json.loads(json.dumps(kv))',
  // Over the write limit: stops before any write.
  'put("og/basketball.jpg", b"third")',
  'dp.MAX_WRITES = 0',
  'try:',
  '  dp.upload_files(); out["cap"] = "no stop"',
  'except SystemExit as e:',
  '  out["cap"] = str(e)',
  'out["capPuts"] = len(puts)',
  // Both caps (technical reviewer, 17:40): 912 new files, as the first upload to empty production storage was.
  'dp.MAX_WRITES = 900',
  'for i in range(912): put(f"img/f{i}.jpg", f"x{i}".encode())',
  'try:',
  '  dp.upload_files(); out["test900"] = "no stop"',
  'except SystemExit as e:',
  '  out["test900"] = str(e)',
  'out["test900Puts"] = len(puts)',
  'try:',
  '  dp.upload_files(max_writes=900); out["live900"] = "no stop"',
  'except SystemExit as e:',
  '  out["live900"] = str(e)',
  'out["live950"] = dp.upload_files(max_writes=950); out["live950Puts"] = sum(len(b) for b in puts)',
  'print(json.dumps(out))',
].join('\n');

// The real Worker source, with the deploy's placeholders filled and its imports replaced by stubs.
async function loadWorker(siteText, assets) {
  let src = readFileSync(join(ROOT, 'deploy', 'worker.js'), 'utf8');
  src = src.split('\n').filter((l) => !/^import .* from '\.\/[\w.-]+';/.test(l)).join('\n');
  src = src.replace('__REDIRECTS__', '{}').replace('__PREVIEW__', 'true').replace('__NOINDEX_HOST__', '""').replace('__CANONICAL_HOST__', '""');
  const stubs = [
    'const handleDayPass = () => null, handleLead = () => null, handleJoin = () => null, namesSandbox = async () => false;',
    'const reconcileStale = async () => null, refreshPlanLists = async () => null, purgeOldContacts = async () => null;',
    'const serveEvents = () => null, runEvents = async () => null; const PLANS_REFRESH_CRON = "x", EVENTS_CRON = "y";',
    `const SITE_TEXT = ${JSON.stringify(siteText)}; const ASSETS = ${JSON.stringify(assets)};`,
    `import { DATED_FILE, detroitDay, visibleOn, fold, foldSitemap, foldLines, changeDays } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'dated.mjs')).href)};`,
  ].join('\n');
  const mod = await import(`data:text/javascript;base64,${Buffer.from(`${stubs}\n${src}`).toString('base64')}`);
  return mod.default;
}

const fakeKv = (kv) => ({
  async get(key, opts) {
    assert.equal(opts.type, 'arrayBuffer');
    const v = kv[key];
    if (!v) return null;
    const b = Buffer.from(v.value, 'base64');
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  },
});

test('KV upload: same name with new bytes is rewritten and served; unchanged files are not rewritten; a dropped file is not served', { skip: !py && 'no python3' }, async () => {
  const r = spawnSync('python3', ['-I', '-c', PY], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').at(-1));

  // First deploy: the three new fixed names, plus og/old.jpg (no hash recorded, fixed name). Not the Vite-hashed file.
  assert.deepEqual(out.w1, ['og/basketball.jpg', 'og/gone.jpg', 'og/old.jpg']);
  assert.equal(out.n1, 3);
  // Second deploy: only the file whose bytes changed. Third: nothing.
  assert.deepEqual(out.w2, ['og/basketball.jpg']);
  assert.equal(out.n2, 1);
  assert.equal(out.n3, 0);
  // Each written key carries its hash.
  assert.match(out.kv['og/basketball.jpg'].metadata.sha256, /^[0-9a-f]{64}$/);
  assert.equal(out.kv['og/basketball.jpg'].metadata.sha256, out.manifest['og/basketball.jpg']);
  // The build's list: every non-text file, no page, and not the dropped file (still in KV).
  assert.deepEqual(Object.keys(out.manifest).sort(), ['_astro/pic.AbC123.webp', 'og/basketball.jpg', 'og/old.jpg']);
  assert.ok(out.kv['og/gone.jpg'], 'the dropped file is still stored in KV');
  // Over the limit: stops, says so, writes nothing.
  assert.match(out.cap, /over the 0 a deploy may use.*Nothing was uploaded/s);
  assert.equal(out.capPuts, 0);
  // The test site's default cap, 900: 913 to write (912 new plus the changed photo) stops, naming 900 and the free plan.
  assert.match(out.test900, /^913 files need writing, over the 900 a deploy may use \(free plan: 1,000 KV writes a day\)\. Nothing was uploaded\.$/);
  assert.equal(out.test900Puts, 0);
  // A cap passed in (the real site's) is named, and never called the free plan.
  assert.match(out.live900, /over the 900 a deploy may use \(the real-site cap per deploy\)/);
  assert.ok(!/free plan/.test(out.live900));
  // The real site's 950: the same 913 go up.
  assert.equal(out.live950, 913);
  assert.equal(out.live950Puts, 913);

  // Served by the real Worker code from that KV.
  const worker = await loadWorker({ 'index.html': '<h1>home</h1>', '404.html': 'not here' }, out.manifest);
  const env = { SITE: fakeKv(out.kv) };
  const get = (p) => worker.fetch(new Request(`https://hypeathletics.xrev.co${p}`), env, {});
  const og = await get('/og/basketball.jpg');
  assert.equal(og.status, 200);
  assert.equal(Buffer.from(await og.arrayBuffer()).toString(), 'dh-courts');
  assert.equal(og.headers.get('content-type'), 'image/jpeg');
  const hashed = await get('/_astro/pic.AbC123.webp');
  assert.equal(Buffer.from(await hashed.arrayBuffer()).toString(), 'webp-bytes');
  const gone = await get('/og/gone.jpg');
  assert.equal(gone.status, 404);
  assert.equal(await gone.text(), 'not here');
  assert.equal((await get('/')).status, 200);
});

test('KV upload: the Worker reads KV only for keys in assets.js, and the deploy uploads that list with the Worker', () => {
  const w = readFileSync(join(ROOT, 'deploy', 'worker.js'), 'utf8');
  assert.match(w, /^import ASSETS from '\.\/assets\.js';/m);
  // The KV read goes through kvFile (edge cache first, 63920e6), only behind inBuild; the one env.SITE.get is inside kvFile.
  assert.match(w, /inBuild \? await kvFile\(/);
  const kvFn = w.slice(w.indexOf('async function kvFile('), w.indexOf('\nexport default {'));
  assert.ok(kvFn.startsWith('async function kvFile(') && /env\.SITE\.get\(/.test(kvFn), 'the KV read is inside kvFile');
  assert.equal((w.match(/env\.SITE\.get\(/g) || []).length, 1, 'one KV read, behind the build list');
  const dp = readFileSync(join(ROOT, 'deploy', 'deploy-preview.py'), 'utf8');
  assert.match(dp, /'-F', f'assets\.js=@\{apath2\};filename=assets\.js;type=application\/javascript\+module'/);
  assert.ok(!/or key in have/.test(dp), 'the old skip-by-name is gone');
  // Caps: the test site 900 by default; the real site passes its own 950.
  assert.match(dp, /^MAX_WRITES = 900$/m);
  const live = readFileSync(join(ROOT, 'deploy', 'deploy-live.py'), 'utf8');
  assert.match(live, /^LIVE_MAX_WRITES = 950$/m);
  assert.match(live, /dp\.upload_files\(cfg\["api"\], ctx\["site_ns"\], max_writes=LIVE_MAX_WRITES\)/);
  assert.match(dp, /^    n = upload_files\(\)$/m);   // the test site's deploy passes no cap: 900
  assert.equal((dp.match(/upload_files\(/g) || []).length, 2, 'deploy-preview.py: the def and that one call');
});
