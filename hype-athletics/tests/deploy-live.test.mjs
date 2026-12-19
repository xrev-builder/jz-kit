// The production deploy (deploy/deploy-live.py, technical reviewer 2026-12-19): written, NOT RUN. These tests run its
// checks with no network (a fake Cloudflare API), read its source for the order of steps, run the real Worker code in
// production mode, and check the build stamp (integrations/build-stamp.mjs). Reviewer's points 1-5 and 9 each have a test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { namesSandbox, handleJoin } from '../server/join.js';
import { commitOf, fileRecord } from '../integrations/build-stamp.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC = readFileSync(join(ROOT, 'deploy', 'deploy-live.py'), 'utf8');
const py = existsSync('/usr/bin/python3') || existsSync('/usr/local/bin/python3');
const noPy = !py && 'no python3';

const runPy = (body) => {
  const r = spawnSync('python3', ['-I', '-c', [
    'import sys, json, os, tempfile, importlib.util, datetime',
    `spec = importlib.util.spec_from_file_location('dl', ${JSON.stringify(join(ROOT, 'deploy', 'deploy-live.py'))})`,
    'dl = importlib.util.module_from_spec(spec); spec.loader.exec_module(dl)',
    body,
  ].join('\n')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
};

test('deploy-live: every refusal (test-site build, sandbox settings, write switches, joining, sandbox secrets)', { skip: noPy }, () => {
  const o = runPy([
    'REAL = "<html><head><title>HYPE</title></head></html>"',
    'TEST = "<html><head><meta name=\\"robots\\" content=\\"noindex, nofollow\\"></head></html>"',
    'b = dl.bindings("a" * 40, "ns1", "ns2", "d1")',
    'pt = lambda n, t: {"type": "plain_text", "name": n, "text": t}',
    'print(json.dumps({',
    '  "clean": dl.refusals({}, REAL, b, ["LEAD_RESEND_API_KEY", "LEAD_ALERT_TO"]),',
    '  "preview": dl.refusals({"PUBLIC_PREVIEW": "1"}, REAL),',
    '  "previewTrue": dl.refusals({"PUBLIC_PREVIEW": "true"}, REAL),',
    '  "envSandbox": dl.refusals({"JOIN_SANDBOX": "true", "JOIN_SANDBOX_KEY": "k"}, REAL),',
    '  "noindex": dl.refusals({}, TEST),',
    '  "bindSandbox": dl.refusals({}, REAL, b + [pt("JOIN_PREVIEW", "true")]),',
    '  "writes": dl.refusals({}, REAL, b + [pt("ABC_AGREEMENTS_ENABLED", "true")]),',
    '  "joining": dl.refusals({}, REAL, [x for x in b if x["name"] != "JOIN_ENABLED"] + [pt("JOIN_ENABLED", "true")]),',
    '  "secret": dl.refusals({}, REAL, b, ["JOIN_SANDBOX_KEY", "JOIN_ENABLED"]),',
    '  "names": [x["name"] for x in b],',
    '  "joinEnabled": [x.get("text") for x in b if x["name"] == "JOIN_ENABLED"],',
    '}))',
  ].join('\n'));
  assert.deepEqual(o.clean, []);
  assert.equal(o.preview.length, 1);
  assert.deepEqual(o.previewTrue, []);   // only exactly "1" is the test-site build (src/lib/build-mode.mjs)
  assert.equal(o.envSandbox.length, 2);
  assert.match(o.noindex.join(' '), /noindex/);
  assert.match(o.bindSandbox.join(' '), /JOIN_PREVIEW/);
  assert.match(o.writes.join(' '), /ABC_AGREEMENTS_ENABLED/);
  assert.match(o.joining.join(' '), /JOIN_ENABLED is set/);
  assert.match(o.secret.join(' '), /secret named JOIN_SANDBOX_KEY/);
  assert.match(o.secret.join(' '), /secret named JOIN_ENABLED/);
  assert.deepEqual(o.names, ['SITE', 'DAYPASS', 'JOIN_DB', 'SITE_URL', 'JOIN_ENABLED', 'META_CAPI_ENABLED', 'JOIN_BUILD_ID']);
  assert.deepEqual(o.joinEnabled, ['']);
});

test('deploy-live: settings are required, staging is a subdomain other than www, releases live in the client folder', { skip: noPy }, () => {
  const o = runPy([
    'def tryit(env):',
    '  try: return dl.settings(env)["staging"]',
    '  except SystemExit as e: return "STOP: " + str(e)',
    'base = {"CLOUDFLARE_API_TOKEN": "t", "HYPE_CF_ACCOUNT": "acc", "HYPE_CF_ZONE": "zone"}',
    'print(json.dumps({"r": [tryit({}), tryit({**base, "HYPE_LIVE_STAGING_HOST": "staging.hypeathletics.org"}),',
    '  tryit({**base, "HYPE_LIVE_STAGING_HOST": "www.hypeathletics.org"}), tryit({**base, "HYPE_LIVE_STAGING_HOST": "hypeathletics.xrev.co"}),',
    '  tryit({**base, "HYPE_LIVE_STAGING_HOST": "hypeathletics.org"})], "rel": dl.releases_dir({}),',
    '  "override": dl.releases_dir({"HYPE_LIVE_RELEASES": "/elsewhere/releases"}), "blank": dl.releases_dir({"HYPE_LIVE_RELEASES": "  "})}))',
  ].join('\n'));
  const [none, ok, www, other, apex] = o.r;
  assert.match(none, /^STOP: Missing settings: CLOUDFLARE_API_TOKEN, HYPE_CF_ACCOUNT, HYPE_CF_ZONE, HYPE_LIVE_STAGING_HOST/);
  assert.equal(ok, 'staging.hypeathletics.org');
  for (const x of [www, other, apex]) assert.match(x, /^STOP: HYPE_LIVE_STAGING_HOST must be a subdomain/);
  // Durable and outside the repo (reviewer): the HYPE client folder's releases/, a fixed absolute path, so a run from a
  // clean export elsewhere still keeps its releases there. An environment value overrides it; a blank one does not.
  assert.equal(o.rel, '/home/jamal/work/xrev/clients/hype-athletics/releases');
  assert.equal(o.override, '/elsewhere/releases');
  assert.equal(o.blank, '/home/jamal/work/xrev/clients/hype-athletics/releases');
});

test('deploy-live point 2: dist/ must be the real-site build of this commit, unchanged since the build', { skip: noPy }, () => {
  const W = 'a'.repeat(40);
  const o = runPy([
    `W = ${JSON.stringify(W)}`,
    'files = {"index.html": "1", "og/a.jpg": "2"}',
    'good = {"commit": W, "clean": True, "preview": False, "builtAt": "2026-12-19T12:00:00Z", "files": dict(files)}',
    'print(json.dumps({',
    '  "good": dl.stamp_problems(good, W, files),',
    '  "none": dl.stamp_problems(None, W, files),',
    '  "older": dl.stamp_problems({**good, "commit": "b" * 40}, W, files),',
    '  "dirty": dl.stamp_problems({**good, "clean": False}, W, files),',
    '  "preview": dl.stamp_problems({**good, "preview": True}, W, files),',
    '  "changed": dl.stamp_problems(good, W, {**files, "og/a.jpg": "3", "new.html": "4"}),',
    '}))',
  ].join('\n'));
  assert.deepEqual(o.good, []);
  assert.match(o.none.join(), /build-stamp\.json is missing/);
  assert.match(o.older.join(), new RegExp(`built from b{40}, not ${W}`));
  assert.match(o.dirty.join(), /uncommitted changes/);
  assert.match(o.preview.join(), /test-site build/);
  assert.match(o.changed.join(), /2 files in dist\/ differ from the build/);
});

test('build stamp: the commit (HYPE_BUILD_ID or clean HEAD) and every dist/ file, written last in the build', async () => {
  const W = 'c'.repeat(40);
  assert.deepEqual(commitOf('/x', { HYPE_BUILD_ID: W }), { commit: W, clean: true });
  assert.deepEqual(commitOf('/x', { HYPE_BUILD_ID: 'abc' }), { commit: '', clean: false });
  const git = (out) => (cmd, args) => (args[0] === 'rev-parse' ? `${W}\n` : out);
  assert.deepEqual(commitOf('/x', {}, git('')), { commit: W, clean: true });
  assert.deepEqual(commitOf('/x', {}, git(' M src/x.ts\n')), { commit: W, clean: false });
  assert.deepEqual(commitOf('/x', {}, () => { throw new Error('no git'); }), { commit: '', clean: false });
  const d = mkdtempSync(join(tmpdir(), 'stamp-'));
  mkdirSync(join(d, 'og'));
  writeFileSync(join(d, 'index.html'), 'home'); writeFileSync(join(d, 'og', 'a.jpg'), 'jpg'); writeFileSync(join(d, '_headers'), 'x');
  const rec = await fileRecord(d);
  assert.deepEqual(Object.keys(rec).sort(), ['_headers', 'index.html', 'og/a.jpg']);
  assert.equal(rec['index.html'], '4ea140588150773ce3aace786aeef7f4049ce100fa649c94fbbddb960f1da942');   // sha256("home")
  const cfg = readFileSync(join(ROOT, 'astro.config.mjs'), 'utf8');
  assert.match(cfg, /integrations: \[[^\]]*previewOnly\(\), buildStamp\(\)\]/, 'buildStamp is not the last integration');
});

test('deploy-live point 10: cutover refuses a build more than 48 hours old', { skip: noPy }, () => {
  const o = runPy([
    'now = datetime.datetime(2026, 12, 21, 12, 0, tzinfo=datetime.timezone.utc)',
    'print(json.dumps([dl.age_problem(x, now) for x in ["2026-12-20T12:00:00Z", "2026-12-19T12:00:00Z", "2026-12-19T11:00:00Z", "junk", "2026-12-19T12:00:00", "2026-12-25T00:00:00Z"]]))',
  ].join('\n'));
  assert.equal(o[0], '');
  assert.equal(o[1], '');   // exactly 48 hours
  assert.match(o[2], /built 49 hours ago \(limit 48\)/);
  assert.match(o[3], /unreadable/);
  assert.match(o[4], /unreadable/);   // no time zone
  assert.match(o[5], /in the future/);
  assert.match(SRC, /old = age_problem\(saved\.get\('builtAt'\)\)/);
});

test('deploy-live point 5: the D1 tables and columns must be exactly join-schema.sql', { skip: noPy }, () => {
  const o = runPy([
    'exp = dl.expected_schema()',
    'act = {t: list(c) for t, c in exp.items()}',
    'act["join_attempts"] = [c for c in act["join_attempts"] if c != "opt_out"] + ["surprise"]',
    'act.pop("join_counters"); act["stray"] = ["x"]',
    'rows = {"SELECT": [{"name": "join_counters"}, {"name": "sqlite_sequence"}, {"name": "_cf_KV"}, {"name": "d1_migrations"}]}',
    'q = lambda sql: rows["SELECT"] if sql.startswith("SELECT") else [{"name": "a"}, {"name": "b"}]',
    'def bad():',
    '  try: dl.table_columns(lambda sql: [{"name": "x; DROP"}] if sql.startswith("SELECT") else []); return "PASSED"',
    '  except SystemExit as e: return str(e)',
    'print(json.dumps({"tables": sorted(exp), "attempts": len(exp["join_attempts"]), "same": dl.schema_problems(exp, exp),',
    '  "diff": dl.schema_problems(exp, act), "internal": dl.table_columns(q), "bad": bad()}))',
  ].join('\n'));
  for (const t of ['join_attempts', 'join_counters', 'join_plan_cache']) assert.ok(o.tables.includes(t), t);
  assert.ok(o.attempts > 10);
  assert.deepEqual(o.same, []);
  assert.ok(o.diff.includes('table join_counters is missing'));
  assert.ok(o.diff.includes('table stray is not in join-schema.sql'));
  assert.ok(o.diff.some((x) => /^join_attempts lacks opt_out/.test(x)));
  assert.ok(o.diff.includes('join_attempts has columns not in join-schema.sql: surprise'));
  assert.deepEqual(o.internal, { join_counters: ['a', 'b'] });   // sqlite_, _cf_ and d1_ tables are D1's own
  assert.match(o.bad, /Unexpected table name/);
});

test('deploy-live point 9 and cutover records: staging collisions; only apex/www web records are replaced', { skip: noPy }, () => {
  const o = runPy([
    'H = "staging.hypeathletics.org"',
    'mine = [{"hostname": H, "service": dl.SCRIPT}]',
    'other = [{"hostname": H, "service": "someone-else"}]',
    'mx = [{"type": "MX", "name": H, "content": "mail.example"}]',
    'recs = [{"id": "1", "type": "A", "name": "hypeathletics.org", "content": "1.2.3.4", "ttl": 600, "proxied": False},',
    '  {"id": "2", "type": "CNAME", "name": "www.hypeathletics.org", "content": "hypeathletics.org", "ttl": 1, "proxied": False, "comment": None},',
    '  {"id": "3", "type": "MX", "name": "hypeathletics.org", "content": "aspmx.l.google.com", "priority": 1},',
    '  {"id": "4", "type": "TXT", "name": "hypeathletics.org", "content": "v=spf1"}, {"id": "5", "type": "A", "name": "shop.hypeathletics.org", "content": "9.9.9.9"}]',
    'print(json.dumps({"free": dl.staging_problems([], [], H), "taken": dl.staging_problems(mx, [], H),',
    '  "otherWorker": dl.staging_problems(mx, other, H), "ours": dl.staging_problems([{"type": "AAAA", "name": H}], mine, H),',
    '  "web": [r["id"] for r in dl.web_records(recs)], "body": dl.restore_body(recs[1])}))',
  ].join('\n'));
  assert.deepEqual(o.free, []);
  assert.match(o.taken.join(), /already has DNS records \(MX staging\.hypeathletics\.org\)/);
  assert.equal(o.otherWorker.length, 1);
  assert.deepEqual(o.ours, []);   // its own Custom Domain record from an earlier stage
  assert.deepEqual(o.web, ['1', '2']);   // never MX, TXT or another name
  assert.deepEqual(o.body, { type: 'CNAME', name: 'www.hypeathletics.org', content: 'hypeathletics.org', ttl: 1, proxied: false });
});

test('deploy-live: releases keep the newest 3; two KV namespaces with one title stop the deploy', { skip: noPy }, () => {
  const o = runPy([
    'd = tempfile.mkdtemp()',
    'for i in range(5):',
    '  os.makedirs(os.path.join(d, f"r{i}"))',
    '  json.dump({"stagedAt": f"2026-12-1{i}T00:00:00+00:00"}, open(os.path.join(d, f"r{i}", "record.json"), "w"))',
    'os.makedirs(os.path.join(d, "notes"))',
    'gone = dl.prune(d)',
    'def dup():',
    '  try: dl.pick_namespace([{"id": "1", "title": "t"}, {"id": "2", "title": "t"}], "t"); return "PASSED"',
    '  except SystemExit as e: return str(e)',
    'print(json.dumps({"gone": sorted(gone), "left": sorted(os.listdir(d)), "dup": dup(),',
    '  "one": dl.pick_namespace([{"id": "1", "title": "t"}, {"id": "2", "title": "u"}], "t"), "none": dl.pick_namespace([], "t")}))',
  ].join('\n'));
  assert.deepEqual(o.gone, ['r0', 'r1']);
  assert.deepEqual(o.left, ['notes', 'r2', 'r3', 'r4']);
  assert.match(o.dup, /2 KV namespaces are titled t/);
  assert.equal(o.one, '1');
  assert.equal(o.none, null);
});

// prepare() end to end against a fake Cloudflare API: every refusal before any write. Points 1, 2, 3, 5 and 9.
const PREPARE = (scenario) => runPy([
  // JSON in, as a string: JSON's true/false/null are not Python (json.loads turns them into True/False/None).
  `S = json.loads(${JSON.stringify(JSON.stringify(scenario))})`,
  `W = ${JSON.stringify('a'.repeat(40))}`,
  'd = tempfile.mkdtemp(); dist = os.path.join(d, "dist"); os.makedirs(dist)',
  'open(os.path.join(dist, "index.html"), "w").write("<html>home</html>")',
  'dl.DIST = dist; dl.STAMP = os.path.join(d, "stamp.json")',
  'files = dl.file_record()',
  'json.dump({"commit": S.get("stampCommit", W), "clean": True, "preview": False, "builtAt": "2026-12-19T12:00:00Z", "files": files}, open(dl.STAMP, "w"))',
  'if S.get("touch"): open(os.path.join(dist, "index.html"), "w").write("<html>changed</html>")',
  'dl.dp.build_id = lambda: W',
  'dl.dp.check_build = lambda mode: None',
  'exp = dl.expected_schema()',
  'if S.get("dropColumn"): exp = {**exp, "join_attempts": [c for c in exp["join_attempts"] if c != "opt_out"]}',
  'writes, reads = [], []',
  'cfg = dl.settings({"CLOUDFLARE_API_TOKEN": "t", "HYPE_CF_ACCOUNT": "acc", "HYPE_CF_ZONE": "zone", "HYPE_LIVE_STAGING_HOST": "staging.hypeathletics.org", "HYPE_LIVE_RELEASES": d})',
  'def api(method, url, *args):',
  '  reads.append(url)',
  '  if "/query" in url:',
  '    sql = json.loads(args[-1])["sql"]',
  '    if sql.startswith("SELECT"): return [{"results": [{"name": t} for t in exp]}]',
  '    t = sql.split(\'"\')[1]; return [{"results": [{"name": c} for c in exp[t]]}]',
  '  if method != "GET": writes.append((method, url)); return {"id": "new"}',
  '  if url == cfg["api"]: return {}',
  '  if "workers/domains?hostname=hypeathletics.org" in url: return [{"hostname": "hypeathletics.org", "service": dl.SCRIPT}] if S.get("live") else []',
  '  if "workers/domains?hostname=staging" in url: return []',
  '  if "dns_records?name.exact=staging" in url: return S.get("stagingRecords", [])',
  '  if url.endswith("/workers/scripts"): return [{"id": dl.SCRIPT}] if S.get("workerExists") else [{"id": "other"}]',
  '  if url.endswith("/secrets"):',
  '    if S.get("secretsFail"): raise SystemExit("GET secrets failed: [{\\"code\\": 10000, \\"message\\": \\"Authentication error\\"}]")',
  '    return [{"name": n, "type": "secret_text"} for n in S.get("secrets", [])]',
  '  if "/storage/kv/namespaces" in url: return [{"id": "site1", "title": dl.SITE_NS_TITLE}, {"id": "dp1", "title": dl.DAYPASS_NS_TITLE}]',
  '  if "/d1/database?name=" in url: return [{"name": dl.D1_NAME, "uuid": "db1"}]',
  '  raise AssertionError("unexpected " + url)',
  'dl.dp.api = api',
  'try:',
  '  ctx = dl.prepare(cfg, S.get("step", "stage")); out = {"ok": True, "d1": ctx["d1"], "kv": [ctx["site_ns"], ctx["daypass_ns"]]}',
  'except SystemExit as e:',
  '  out = {"ok": False, "msg": str(e)}',
  'out["writes"] = writes; out["secretsRead"] = any(u.endswith("/secrets") for u in reads)',
  'print(json.dumps(out))',
].join('\n'));

test('deploy-live prepare: a clean stage passes with no write; secrets are read only once the Worker exists', { skip: noPy }, () => {
  const a = PREPARE({});
  assert.equal(a.ok, true, a.msg);
  assert.deepEqual(a.writes, []);
  assert.equal(a.secretsRead, false);
  assert.deepEqual(a.kv, ['site1', 'dp1']);
  const b = PREPARE({ workerExists: true });
  assert.equal(b.ok, true, b.msg);
  assert.equal(b.secretsRead, true);
});

test('deploy-live point 1: stage refuses once hypeathletics.org is attached; release needs the go and a live site', { skip: noPy }, () => {
  const s = PREPARE({ live: true });
  assert.equal(s.ok, false);
  assert.match(s.msg, /the site is live, so a stage would replace it\. Use the test site for review, then: release --jamal-said-go/);
  assert.deepEqual(s.writes, []);
  const r = PREPARE({ step: 'release' });
  assert.match(r.msg, /is not attached to hype-athletics-live yet: stage, then cutover/);
  assert.equal(PREPARE({ step: 'release', live: true }).ok, true);
  // release, cutover and rollback stop before anything without the go words on the command line.
  const o = runPy([
    'out = {}',
    'for step in ["release", "cutover", "rollback"]:',
    '  sys.argv = ["deploy-live.py", step]',
    '  try: getattr(dl, step)(); out[step] = "PASSED"',
    '  except SystemExit as e: out[step] = str(e)',
    'print(json.dumps(out))',
  ].join('\n'));
  for (const step of ['release', 'cutover', 'rollback']) assert.match(o[step], new RegExp(`^${step} changes the live site: run it only with Jamal's go`));
  const rel = SRC.slice(SRC.indexOf('def release():'), SRC.indexOf('def rollback_steps('));
  for (const step of ["need_go('release')", "prepare(cfg, 'release')", "keep_release(cfg, ctx, 'release')", 'upload(cfg, ctx)', "dp.check_new_worker(f'https://{DOMAIN}'"]) {
    assert.ok(rel.includes(step), step);
  }
});

test('deploy-live point 2 in prepare: another commit\'s dist/, or a file changed after the build, is refused', { skip: noPy }, () => {
  const a = PREPARE({ stampCommit: 'b'.repeat(40) });
  assert.match(a.msg, /dist\/ was built from b{40}/);
  const b = PREPARE({ touch: true });
  assert.match(b.msg, /1 files in dist\/ differ from the build/);
  for (const x of [a, b]) assert.deepEqual(x.writes, []);
});

test('deploy-live point 3: a failed secrets read stops the deploy; a sandbox secret is refused', { skip: noPy }, () => {
  const a = PREPARE({ workerExists: true, secretsFail: true });
  assert.equal(a.ok, false);
  assert.match(a.msg, /GET secrets failed/);
  assert.deepEqual(a.writes, []);
  const b = PREPARE({ workerExists: true, secrets: ['LEAD_RESEND_API_KEY', 'JOIN_SANDBOX_KEY'] });
  assert.match(b.msg, /secret named JOIN_SANDBOX_KEY/);
  assert.doesNotMatch(SRC, /except SystemExit:\s*\n\s*return \[\]/, 'worker secrets must never fail open');
});

test('deploy-live points 5 and 9 in prepare: a D1 column missing, or a staging host with records, is refused', { skip: noPy }, () => {
  const a = PREPARE({ dropColumn: true });
  assert.match(a.msg, /join_attempts lacks opt_out/);
  const b = PREPARE({ stagingRecords: [{ type: 'CNAME', name: 'staging.hypeathletics.org', content: 'autodiscover.outlook.com' }] });
  assert.match(b.msg, /staging\.hypeathletics\.org already has DNS records \(CNAME staging\.hypeathletics\.org\)/);
  for (const x of [a, b]) assert.deepEqual(x.writes, []);
});

test('deploy-live: the order of steps, and what it never does', () => {
  const stage = SRC.slice(SRC.indexOf('def stage():'), SRC.indexOf('def release():'));
  const prep = SRC.slice(SRC.indexOf('def prepare('), SRC.indexOf('def keep_release('));
  const cut = SRC.slice(SRC.indexOf('def cutover():'), SRC.indexOf('def rollback():'));
  // prepare: stamp and refusals, the live build tests, then the account; uploads nothing.
  let from = -1;
  for (const step of ['stamp_problems(stamp, build, files)', "dp.check_build('live')", 'attached_here(domains(cfg, DOMAIN), DOMAIN)', 'staging_problems(', 'worker_secret_names(cfg)', 'schema_problems(expected_schema(), d1_schema(cfg, db))']) {
    const i = prep.indexOf(step); assert.ok(i > from, `prepare: ${step} out of order or missing`); from = i;
  }
  for (const no of ['upload(', 'upload_files', 'put_worker', 'attach(', "'DELETE'", "'PUT'"]) assert.equal(prep.includes(no), false, `prepare calls ${no}`);
  // stage: prepare, keep the release, upload, then the staging hostname only.
  from = -1;
  for (const step of ["prepare(cfg, 'stage')", "keep_release(cfg, ctx, 'stage')", 'upload(cfg, ctx)', "attach(cfg, cfg['staging'])", 'dp.check_new_worker(']) {
    const i = stage.indexOf(step); assert.ok(i > from, `stage: ${step} out of order or missing`); from = i;
  }
  assert.equal(/attach\(cfg, (DOMAIN|WWW)\)/.test(stage), false, 'stage never attaches the real domain');
  assert.match(SRC, /worker_source\(False, noindex_host=cfg\['staging'\], canonical_host=DOMAIN\)/);
  assert.match(SRC, /json\.dumps\(\[\{'cron': PURGE_CRON\}\]\)/);
  assert.match(SRC, /^PURGE_CRON = '0 9 \* \* 1'/m);
  assert.match(SRC, /'\{"enabled": false\}'/);
  // cutover: the go, the same files, fresh, saved DNS, then replace web records, attach, a bounded wait, then staging off.
  from = -1;
  for (const step of ["need_go('cutover')", 'same_release(', 'age_problem(', "dns_records/export'", "'dns-before-cutover.json'", 'web_records(before)', "dp.api('DELETE', f'{cfg[\"zapi\"]}/dns_records/", 'attach(cfg, DOMAIN)', 'attach(cfg, WWW)', 'tries=60, wait=10', "detach(cfg, cfg['staging'])"]) {
    const i = cut.indexOf(step); assert.ok(i > from, `cutover: ${step} out of order or missing`); from = i;
  }
  for (const no of ['put_worker', 'upload', 'check_build', 'npm']) assert.equal(cut.includes(no), false, `cutover calls ${no}`);
  // Point 8: a failed wait prints the state and the rollback.
  assert.match(cut, /except SystemExit as e:\s*raise SystemExit\(f'\{e\}\\nSTATE: /);
  assert.ok((cut.match(/rollback_steps\(cfg, build\)/g) || []).length >= 3);
  // The live deploy never reads the old Pages files, and serves no _headers file.
  assert.equal(/functions\/|'functions'|_headers'\)/.test(SRC.replace(/^#.*$/gm, '').replace(/"""[\s\S]*?"""/, '')), false);
  const prev = readFileSync(join(ROOT, 'deploy', 'deploy-preview.py'), 'utf8');
  assert.match(prev, /if key not in \('_redirects', '_headers'\):/);
  assert.equal(/functions\//.test(prev.replace(/^\s*#.*$/gm, '')), false);
  // Never the plan refresh or the 15-minute follow-up on production (Jamal's yes needed).
  assert.equal(/PLANS_REFRESH|\*\/15/.test(SRC.replace(/"""[\s\S]*?"""/, '')), false);
  // The token never goes on curl's command line (reviewer, not blocking): one curl path, through a header file.
  assert.equal(/'-H', f'authorization/.test(prev), false);
  assert.equal((prev.match(/\['curl', /g) || []).length, 1);
});

// The real Worker code in production mode.
async function loadWorker({ preview, noindex = '', canonical = '', pages = {} }) {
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
    `const SITE_TEXT = ${JSON.stringify({ 'index.html': '<h1>home</h1>', '404.html': 'not here', ...pages })}; const ASSETS = {};`,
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
  const t = await loadWorker({ preview: true });
  globalThis.__joined = 0;
  const tg = (u) => t.fetch(new Request(u), env, { waitUntil() {} });
  assert.equal((await tg('https://hypeathletics.xrev.co/')).headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal((await tg('https://hypeathletics.xrev.co/api/join/plans?club=9003')).status, 200);
  assert.equal(globalThis.__joined, 1);
});

// Point 4: every rule in public/_headers (the Pages file production no longer uses) is set by the production Worker,
// page by page, on the staging host and the real domain; and every page gets the Worker's security headers.
function headerRules(text) {
  const rules = []; let cur = null;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { cur = { path: line.trim(), headers: {} }; rules.push(cur); continue; }
    const i = line.indexOf(':');
    cur.headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return rules;
}

test('production Worker point 4: every public/_headers rule, page by page, plus the security headers on every page', async () => {
  const rules = headerRules(readFileSync(join(ROOT, 'public', '_headers'), 'utf8'));
  assert.ok(rules.length >= 1);
  const pages = {};
  for (const r of rules) {
    assert.match(r.path, /^\/[\w/-]*\/$/, `rule path ${r.path}: this test reads exact page paths only`);
    pages[`${r.path.slice(1)}index.html`] = '<h1>page</h1>';
  }
  pages['membership/index.html'] = '<h1>membership</h1>';
  const w = await loadWorker({ preview: false, noindex: 'staging.hypeathletics.org', canonical: 'hypeathletics.org', pages });
  const env = { SITE: { get: async () => null } };
  for (const host of ['hypeathletics.org', 'staging.hypeathletics.org']) {
    for (const r of rules) {
      const res = await w.fetch(new Request(`https://${host}${r.path}`), env, { waitUntil() {} });
      assert.equal(res.status, 200, `${host}${r.path}`);
      for (const [k, v] of Object.entries(r.headers)) assert.equal(res.headers.get(k), v, `${host}${r.path} ${k}`);
    }
    for (const p of ['/', '/membership/']) {
      const res = await w.fetch(new Request(`https://${host}${p}`), env, { waitUntil() {} });
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(res.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
    }
  }
});

// Point 6: with online joining off (production's JOIN_ENABLED is ''), no /api/join request ever calls ABC, even with
// ABC keys and a database bound. So production needs no ABC_DAILY_CAP and there is nothing to warm.
test('production point 6: with JOIN_ENABLED empty, /api/join never calls ABC (no fetch at all), whatever is asked', async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('no network in this test'); };
  try {
    const env = { JOIN_ENABLED: '', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 's', JOIN_DB: {}, JOIN_BUILD_ID: 'a'.repeat(40) };
    for (const action of ['plans', 'prices', 'terms', 'paypage', 'agreement', 'prospect']) {
      for (const method of ['GET', 'POST']) {
        const init = method === 'POST' ? { method, body: JSON.stringify({ club: '9554' }), headers: { 'content-type': 'application/json' } } : { method };
        const r = await handleJoin(new Request(`https://hypeathletics.org/api/join/${action}?club=9554`, init), env, action, { waitUntil() {} });
        assert.equal(r.status, 404, `${method} ${action}`);
        assert.equal(r.headers.get('x-abc-calls'), '0', `${method} ${action}`);
      }
    }
    const v = await handleJoin(new Request('https://hypeathletics.org/api/join/version'), env, 'version', { waitUntil() {} });
    assert.equal(v.status, 200);
    assert.equal(v.headers.get('x-abc-calls'), '0');
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(calls, 0);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.equal(/warm_plans\.py https:\/\/hypeathletics\.org/.test(readme), false, 'README still says to warm the real site');
});
