// The production deploy (deploy/deploy-live.py, technical reviewer 2026-12-19): written, NOT RUN. These tests run its
// pure parts with no network, read its source for the order of steps, and run the real Worker code in production mode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { namesSandbox } from '../server/join.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC = readFileSync(join(ROOT, 'deploy', 'deploy-live.py'), 'utf8');
const py = existsSync('/usr/bin/python3') || existsSync('/usr/local/bin/python3');

const runPy = (body) => spawnSync('python3', ['-I', '-c', [
  'import sys, json, os, tempfile, importlib.util',
  `spec = importlib.util.spec_from_file_location('dl', ${JSON.stringify(join(ROOT, 'deploy', 'deploy-live.py'))})`,
  'dl = importlib.util.module_from_spec(spec); spec.loader.exec_module(dl)',
  body,
].join('\n')], { encoding: 'utf8' });

test('deploy-live: every refusal (test-site build, sandbox settings, write switches, sandbox secrets)', { skip: !py && 'no python3' }, () => {
  const r = runPy([
    'REAL = "<html><head><title>HYPE</title></head></html>"',
    'TEST = "<html><head><meta name=\\"robots\\" content=\\"noindex, nofollow\\"></head></html>"',
    'b = dl.bindings("a" * 40, "ns1", "ns2", "d1")',
    'out = {',
    '  "clean": dl.refusals({}, REAL, b, ["LEAD_RESEND_API_KEY", "LEAD_ALERT_TO"]),',
    '  "preview": dl.refusals({"PUBLIC_PREVIEW": "1"}, REAL),',
    '  "previewTrue": dl.refusals({"PUBLIC_PREVIEW": "true"}, REAL),',
    '  "envSandbox": dl.refusals({"JOIN_SANDBOX": "true", "JOIN_SANDBOX_KEY": "k"}, REAL),',
    '  "noindex": dl.refusals({}, TEST),',
    '  "bindSandbox": dl.refusals({}, REAL, b + [{"type": "plain_text", "name": "JOIN_PREVIEW", "text": "true"}]),',
    '  "writes": dl.refusals({}, REAL, b + [{"type": "plain_text", "name": "ABC_AGREEMENTS_ENABLED", "text": "true"}]),',
    '  "secret": dl.refusals({}, REAL, b, ["JOIN_SANDBOX_KEY"]),',
    '  "names": [x["name"] for x in b],',
    '  "joinEnabled": [x.get("text") for x in b if x["name"] == "JOIN_ENABLED"],',
    '}',
    'print(json.dumps(out))',
  ].join('\n'));
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.deepEqual(o.clean, []);
  assert.equal(o.preview.length, 1);
  assert.deepEqual(o.previewTrue, []);   // only exactly "1" is the test-site build (src/lib/build-mode.mjs)
  assert.equal(o.envSandbox.length, 2);
  assert.match(o.noindex.join(' '), /noindex/);
  assert.match(o.bindSandbox.join(' '), /JOIN_PREVIEW/);
  assert.match(o.writes.join(' '), /ABC_AGREEMENTS_ENABLED/);
  assert.match(o.secret.join(' '), /secret named JOIN_SANDBOX_KEY/);
  // Production's own bindings: its KV, D1 and build id; joining off; no write switch, no sandbox, no test-site flag.
  assert.deepEqual(o.names, ['SITE', 'DAYPASS', 'JOIN_DB', 'SITE_URL', 'JOIN_ENABLED', 'META_CAPI_ENABLED', 'JOIN_BUILD_ID']);
  assert.deepEqual(o.joinEnabled, ['']);
});

test('deploy-live: settings are required, and staging is a subdomain of hypeathletics.org other than www', { skip: !py && 'no python3' }, () => {
  const r = runPy([
    'def tryit(env):',
    '  try: return dl.settings(env)["staging"]',
    '  except SystemExit as e: return "STOP: " + str(e)',
    'base = {"CLOUDFLARE_API_TOKEN": "t", "HYPE_CF_ACCOUNT": "acc", "HYPE_CF_ZONE": "zone"}',
    'print(json.dumps([tryit({}), tryit({**base, "HYPE_LIVE_STAGING_HOST": "staging.hypeathletics.org"}),',
    '  tryit({**base, "HYPE_LIVE_STAGING_HOST": "www.hypeathletics.org"}), tryit({**base, "HYPE_LIVE_STAGING_HOST": "hypeathletics.xrev.co"}),',
    '  tryit({**base, "HYPE_LIVE_STAGING_HOST": "hypeathletics.org"})]))',
  ].join('\n'));
  assert.equal(r.status, 0, r.stderr);
  const [none, ok, www, other, apex] = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.match(none, /^STOP: Missing settings: CLOUDFLARE_API_TOKEN, HYPE_CF_ACCOUNT, HYPE_CF_ZONE, HYPE_LIVE_STAGING_HOST/);
  assert.equal(ok, 'staging.hypeathletics.org');
  for (const x of [www, other, apex]) assert.match(x, /^STOP: HYPE_LIVE_STAGING_HOST must be a subdomain/);
});

test('deploy-live: cutover needs dist/ byte-identical to what staging got (every file, _redirects and _headers too)', { skip: !py && 'no python3' }, () => {
  const r = runPy([
    'd = tempfile.mkdtemp(); dl.DIST = d',
    'def put(rel, data):',
    '  p = os.path.join(d, rel); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "wb").write(data)',
    'put("index.html", b"home"); put("_redirects", b"/a /b 301"); put("_headers", b"x"); put("og/a.jpg", b"jpg")',
    'saved = dl.file_record()',
    'same = dl.same_release(saved, dl.file_record())',
    'put("og/a.jpg", b"jpg2"); put("new.html", b"n")',
    'print(json.dumps({"keys": sorted(saved), "same": same, "diff": dl.same_release(saved, dl.file_record())}))',
  ].join('\n'));
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.deepEqual(o.keys, ['_headers', '_redirects', 'index.html', 'og/a.jpg']);
  assert.deepEqual(o.same, []);
  assert.deepEqual(o.diff, ['new.html', 'og/a.jpg']);
});

test('deploy-live: the order of steps, and what it never does', () => {
  const stage = SRC.slice(SRC.indexOf('def stage():'), SRC.indexOf('def cutover():'));
  const cut = SRC.slice(SRC.indexOf('def cutover():'), SRC.indexOf("if __name__ == '__main__':"));
  // stage: refuse, run the live build tests, record, then upload; staging only; workers.dev off; purge cron only.
  const order = ['refusals(os.environ, index_html, secret_names=secrets)', "dp.check_build('live')", 'file_record()', 'dp.upload_files(', 'dp.put_worker(', 'attach(cfg, cfg[\'staging\'])', 'dp.check_new_worker('];
  let at = -1;
  for (const step of order) { const i = stage.indexOf(step); assert.ok(i > at, `stage: ${step} out of order or missing`); at = i; }
  assert.match(stage, /worker_source\(False, noindex_host=cfg\['staging'\], canonical_host=DOMAIN\)/);
  assert.match(stage, /json\.dumps\(\[\{'cron': PURGE_CRON\}\]\)/);
  assert.match(SRC, /^PURGE_CRON = '0 9 \* \* 1'/m);
  assert.match(stage, /'\{"enabled": false\}'/);
  assert.equal(/attach\(cfg, DOMAIN\)|www\./.test(stage), false, 'stage never attaches the real domain');
  // cutover: Jamal's go, the same files, no build and no upload, then the domains, then staging removed.
  assert.match(cut, /'--jamal-said-go' not in sys\.argv/);
  assert.ok(cut.indexOf('same_release(') < cut.indexOf('attach(cfg, DOMAIN)'));
  assert.ok(cut.indexOf("attach(cfg, f'www.{DOMAIN}')") < cut.indexOf("dp.api('DELETE'"));
  for (const no of ['put_worker', 'upload_files', 'check_build', 'npm']) assert.equal(cut.includes(no), false, `cutover calls ${no}`);
  // The live deploy never reads the old Pages files, and serves no _headers file.
  assert.equal(/functions\/|'functions'|_headers'\)/.test(SRC.replace(/^#.*$/gm, '').replace(/"""[\s\S]*?"""/, '')), false);
  const prev = readFileSync(join(ROOT, 'deploy', 'deploy-preview.py'), 'utf8');
  assert.match(prev, /if key not in \('_redirects', '_headers'\):/);
  assert.equal(/functions\//.test(prev.replace(/^\s*#.*$/gm, '')), false);
  // Never the plan refresh or the 15-minute follow-up on production (Jamal's yes needed).
  assert.equal(/PLANS_REFRESH|\*\/15/.test(SRC.replace(/"""[\s\S]*?"""/, '')), false);
});

// The real Worker code in production mode: www forwards, staging is noindex, the domain is not, and the sandbox club is
// refused before handleJoin.
async function loadWorker({ preview, noindex = '', canonical = '' }) {
  let src = readFileSync(join(ROOT, 'deploy', 'worker.js'), 'utf8');
  src = src.split('\n').filter((l) => !/^import .* from '\.\/[\w.-]+';/.test(l)).join('\n');
  src = src.replace('__REDIRECTS__', '{}').replace('__PREVIEW__', String(preview))
    .replace('__NOINDEX_HOST__', JSON.stringify(noindex)).replace('__CANONICAL_HOST__', JSON.stringify(canonical));
  const stubs = [
    'const handleDayPass = () => null, handleLead = () => null;',
    'const handleJoin = async () => { globalThis.__joined += 1; return new Response("{}", { status: 200 }); };',
    'const namesSandbox = (r) => globalThis.__namesSandbox(r);',
    'const reconcileStale = async () => null, refreshPlanLists = async () => null, purgeOldContacts = async () => null;',
    'const serveEvents = () => null, runEvents = async () => null; const PLANS_REFRESH_CRON = "x", EVENTS_CRON = "y";',
    `const SITE_TEXT = ${JSON.stringify({ 'index.html': '<h1>home</h1>', '404.html': 'not here' })}; const ASSETS = {};`,
  ].join('\n');
  return (await import(`data:text/javascript;base64,${Buffer.from(`${stubs}\n${src}`).toString('base64')}`)).default;
}

test('production Worker: www forwards to hypeathletics.org; staging answers noindex, the domain does not; sandbox refused', async () => {
  globalThis.__namesSandbox = namesSandbox; globalThis.__joined = 0;
  const w = await loadWorker({ preview: false, noindex: 'staging.hypeathletics.org', canonical: 'hypeathletics.org' });
  const env = { SITE: { get: async () => null } };
  const go = (u, init) => w.fetch(new Request(u, init), env, { waitUntil() {} });
  const www = await go('https://www.hypeathletics.org/membership/?a=1');
  assert.equal(www.status, 301);
  assert.equal(www.headers.get('location'), 'https://hypeathletics.org/membership/?a=1');
  assert.equal((await go('https://staging.hypeathletics.org/')).headers.get('x-robots-tag'), 'noindex, nofollow');
  const apex = await go('https://hypeathletics.org/');
  assert.equal(apex.status, 200);
  assert.equal(apex.headers.get('x-robots-tag'), null);
  for (const [u, init] of [['https://hypeathletics.org/api/join/plans?club=9003'], ['https://hypeathletics.org/api/join/plans?club=abc-sandbox'],
    ['https://hypeathletics.org/api/join/agreement', { method: 'POST', body: JSON.stringify({ club: '9003' }), headers: { 'content-type': 'application/json' } }]]) {
    const r = await go(u, init);
    assert.equal(r.status, 400, u);
    assert.deepEqual(await r.json(), { error: 'club' });
    assert.equal(r.headers.get('x-abc-calls'), '0');
  }
  assert.equal(globalThis.__joined, 0, 'handleJoin ran for the sandbox club');
  assert.equal((await go('https://hypeathletics.org/api/join/plans?club=9554')).status, 200);
  assert.equal(globalThis.__joined, 1);
  // The test site: no forwarding, noindex everywhere, and the sandbox club goes on to handleJoin (its own gates).
  const t = await loadWorker({ preview: true });
  globalThis.__joined = 0;
  const tg = (u) => t.fetch(new Request(u), env, { waitUntil() {} });
  assert.equal((await tg('https://hypeathletics.xrev.co/')).headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal((await tg('https://hypeathletics.xrev.co/api/join/plans?club=9003')).status, 200);
  assert.equal(globalThis.__joined, 1);
});
