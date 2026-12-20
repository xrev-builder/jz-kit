// The sign-ups stop switch (deploy/join-switch.py, technical reviewer 2026-12-19), against a mocked Cloudflare API:
// the real script's code, its one Cloudflare call path (deploy-preview.py api_text) replaced by a fake that keeps a
// Worker's settings in memory, and the site's /api/join/version replaced too. No network, no node build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const py = existsSync('/usr/bin/python3') || existsSync('/usr/local/bin/python3');
const noPy = !py && 'no python3';

const BINDS = [
  { name: 'ABC_APP_KEY', type: 'secret_text' },
  { name: 'JOIN_ENABLED', type: 'plain_text', text: '1' },
  { name: 'ABC_AGREEMENTS_ENABLED', type: 'plain_text', text: '1' },
  { name: 'LEAD_TO_TOUR', type: 'plain_text', text: 'desk@hypeathletics.org' },
  { name: 'SITE', type: 'kv_namespace', namespace_id: 'ns1' },
  { name: 'JOIN_DB', type: 'd1', id: 'db1' },
];

// One run of main(argv) in a fresh Python. S: scenario flags. Returns what happened.
const run = (argv, S = {}) => {
  const r = spawnSync('python3', ['-I', '-c', [
    'import sys, json, os, io, tempfile, contextlib, importlib.util',
    `S = json.loads(${JSON.stringify(JSON.stringify(S))})`,
    `os.environ["HYPE_JOIN_SWITCH_DIR"] = S.get("dir") or tempfile.mkdtemp()`,
    'os.environ["CLOUDFLARE_API_TOKEN"] = "test-token-not-real"',
    `spec = importlib.util.spec_from_file_location('js', ${JSON.stringify(join(ROOT, 'deploy', 'join-switch.py'))})`,
    'js = importlib.util.module_from_spec(spec); spec.loader.exec_module(js)',
    'W = {"bindings": S["binds"], "compatibility_date": "2026-12-01", "compatibility_flags": ["nodejs_compat"]}',
    'calls, sent, patches = [], [], [0]',
    'def fake(method, url, *args):',
    '  calls.append([method, url.split("/accounts/")[1]])',
    '  if S.get("status") and method == S.get("statusOn", method): return json.dumps({"success": False, "errors": [{"code": 10000}]}) + "\\n" + str(S["status"])',
    '  if method == "GET": return json.dumps({"success": True, "result": json.loads(json.dumps(W))}) + "\\n200"',
    '  assert method == "PATCH", method',
    '  f = args[args.index("-F") + 1]; path = f.split("=@", 1)[1].split(";")[0]',
    '  body = json.load(open(path)); sent.append(body); patches[0] += 1',
    '  assert oct(os.stat(path).st_mode & 0o777) == "0o600"',
    '  old = {b["name"]: b for b in W["bindings"]}; new = []',
    '  for b in body["bindings"]:',
    '    new.append(dict(old[b["name"]]) if b["type"] == "inherit" else dict(b))',
    '  W["bindings"] = new',
    '  if patches[0] == 1 and S.get("extra"):',
    '    for b in W["bindings"]:',
    '      if b["name"] == "LEAD_TO_TOUR": b["text"] = "someone-else@example.com"',
    '  if patches[0] == 1 and S.get("compat"): W["compatibility_date"] = "2026-12-19"',
    '  return json.dumps({"success": True, "result": {}}) + "\\n200"',
    'js.dp.api_text = fake',
    'builds = [0]',
    'def build(host):',
    '  builds[0] += 1',
    '  if builds[0] > 1 and S.get("unreadable"): return "unreadable (URLError)"',
  '  return "b" * 40 if builds[0] == 1 or not S.get("newBuild") else "c" * 40',
    'js.site_build = build',
    'buf = io.StringIO(); code, msg = None, ""',
    'try:',
    `  with contextlib.redirect_stdout(buf): code = js.main(${JSON.stringify(argv)})`,
    'except SystemExit as e: msg = str(e); code = "stop"',
    'd = os.environ["HYPE_JOIN_SWITCH_DIR"]',
    'st = {n: json.load(open(os.path.join(d, n))) for n in os.listdir(d) if n.startswith("state-")}',
    'lg = open(os.path.join(d, "join-switch.log")).read() if os.path.exists(os.path.join(d, "join-switch.log")) else ""',
    'print(json.dumps({"code": code, "msg": msg, "out": buf.getvalue(), "calls": calls, "sent": sent, "W": W, "state": st, "log": lg, "dir": d}))',
  ].join('\n')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
};
const patches = (o) => o.calls.filter(([m]) => m === 'PATCH').length;
const SECRETLESS = (o) => !JSON.stringify(o.out + o.log).includes('test-token-not-real');

test('join-switch off: the full list goes back, secrets as inherit, only JOIN_ENABLED changes; the old value is saved', { skip: noPy }, () => {
  const o = run(['live', 'off'], { binds: BINDS });
  assert.equal(o.code, 0, o.msg);
  assert.equal(patches(o), 1);
  assert.deepEqual(o.calls.map(([m, u]) => [m, u.replace(/^[0-9a-f]+/, 'ACC')]), [
    ['GET', 'ACC/workers/scripts/hype-athletics-live/settings'],
    ['PATCH', 'ACC/workers/scripts/hype-athletics-live/settings'],
    ['GET', 'ACC/workers/scripts/hype-athletics-live/settings'],
  ]);
  assert.deepEqual(o.sent[0].bindings, [
    { name: 'ABC_APP_KEY', type: 'inherit' },
    { name: 'JOIN_ENABLED', type: 'plain_text', text: '' },
    ...BINDS.slice(2),
  ]);
  assert.equal(o.W.bindings.find((b) => b.name === 'JOIN_ENABLED').text, '');
  assert.deepEqual(o.W.bindings.find((b) => b.name === 'ABC_APP_KEY'), { name: 'ABC_APP_KEY', type: 'secret_text' });
  assert.equal(o.state['state-live.json'].value, '1');
  assert.match(o.log, /OK: JOIN_ENABLED is '' on hype-athletics-live/);
  // Proof the code did not change: the build and compatibility are logged before and after.
  assert.match(o.log, /before: build b{40}, compatibility 2026-12-01 \['nodejs_compat'\]/);
  assert.match(o.log, /after: build b{40}, compatibility 2026-12-01 \['nodejs_compat'\]/);
  assert.ok(SECRETLESS(o));
  // restore puts the saved value back through the same path.
  const r = run(['live', 'restore'], { binds: o.W.bindings, dir: o.dir });
  assert.equal(r.code, 0, r.msg);
  assert.equal(r.W.bindings.find((b) => b.name === 'JOIN_ENABLED').text, '1');
  assert.deepEqual(r.sent[0].bindings[0], { name: 'ABC_APP_KEY', type: 'inherit' });
});

test('join-switch: a JOIN_ENABLED that is not plain_text, or missing, refuses and sends nothing', { skip: noPy }, () => {
  for (const binds of [
    BINDS.map((b) => (b.name === 'JOIN_ENABLED' ? { name: 'JOIN_ENABLED', type: 'secret_text' } : b)),
    BINDS.map((b) => (b.name === 'JOIN_ENABLED' ? { name: 'JOIN_ENABLED', type: 'json', json: true } : b)),
    BINDS.filter((b) => b.name !== 'JOIN_ENABLED'),
  ]) {
    const o = run(['preview', 'off'], { binds });
    assert.equal(o.code, 'stop');
    assert.match(o.msg, /JOIN_ENABLED is (secret_text|json), not plain_text|JOIN_ENABLED is not among the bindings/);
    assert.equal(patches(o), 0);
    assert.deepEqual(o.state, {});
  }
});

test('join-switch: any other difference (a binding, the compatibility date, a different served build) puts the others back and exits 2; the stop stands', { skip: noPy }, () => {
  const OFF = BINDS.map((b) => (b.name === 'JOIN_ENABLED' ? { ...b, text: '' } : b));
  for (const S of [{ extra: true }, { compat: true }, { newBuild: true }]) {
    const o = run(['live', 'off'], { binds: BINDS, ...S });
    assert.equal(o.code, 2, JSON.stringify(S));
    assert.equal(patches(o), 2);
    // The put-back: every other binding as it was before, secrets still by name, JOIN_ENABLED still '' (never undone).
    assert.deepEqual(o.sent[1].bindings, [{ name: 'ABC_APP_KEY', type: 'inherit' }, ...OFF.slice(1)]);
    assert.equal(o.W.bindings.find((b) => b.name === 'JOIN_ENABLED').text, '');
    if (S.extra) assert.equal(o.W.bindings.find((b) => b.name === 'LEAD_TO_TOUR').text, 'desk@hypeathletics.org');
    assert.match(o.log, /STOP: expected differences \['JOIN_ENABLED'\], got \[.*\]; putting every other binding back, JOIN_ENABLED stays ''/);
    const want = S.extra ? 'LEAD_TO_TOUR' : S.compat ? '(compatibility_date)' : '(build at /api/join/version)';
    assert.ok(o.log.includes(`'${want}'`), o.log);
    assert.match(o.log, /put back; differences from the start now:/);
  }
  // During restore, sign-ups come back only when everything else is intact: an extra difference puts the others back
  // and leaves JOIN_ENABLED at its earlier value (still off).
  const saved = run(['live', 'off'], { binds: BINDS }).dir;
  const r = run(['live', 'restore'], { binds: OFF, extra: true, dir: saved });
  assert.equal(r.code, 2, r.msg);
  assert.equal(patches(r), 2);
  assert.equal(r.sent[0].bindings.find((b) => b.name === 'JOIN_ENABLED').text, '1');
  assert.deepEqual(r.sent[1].bindings, [{ name: 'ABC_APP_KEY', type: 'inherit' }, ...OFF.slice(1)]);
  assert.equal(r.W.bindings.find((b) => b.name === 'JOIN_ENABLED').text, '');
  assert.match(r.log, /JOIN_ENABLED stays ''/);
});

test('join-switch: when only the version read fails, the change stands: no put-back, no second PATCH, exit 3', { skip: noPy }, () => {
  const o = run(['live', 'off'], { binds: BINDS, unreadable: true });
  assert.equal(o.code, 3, o.msg);
  assert.equal(patches(o), 1);
  assert.equal(o.W.bindings.find((b) => b.name === 'JOIN_ENABLED').text, '');
  assert.match(o.log, /STOP took effect; the version read failed \(unreadable \(URLError\)\): check https:\/\/hypeathletics\.org\/api\/join\/version by hand\. Exit 3\./);
  assert.ok(!o.log.includes('putting every other binding back'));
  // Restore: the same, worded for restore.
  const r = run(['live', 'restore'], { binds: o.W.bindings, unreadable: true, dir: o.dir });
  assert.equal(r.code, 3, r.msg);
  assert.equal(patches(r), 1);
  assert.equal(r.W.bindings.find((b) => b.name === 'JOIN_ENABLED').text, '1');
  assert.match(r.log, /RESTORE took effect; the version read failed/);
  // A version read failure together with any other difference is still a put-back (exit 2).
  const both = run(['live', 'off'], { binds: BINDS, unreadable: true, extra: true });
  assert.equal(both.code, 2);
  assert.equal(patches(both), 2);
});

test('join-switch: the value already set and nothing else changed is OK', { skip: noPy }, () => {
  // The value was already "": nothing may differ, and nothing does.
  const same = run(['live', 'off'], { binds: BINDS.map((b) => (b.name === 'JOIN_ENABLED' ? { ...b, text: '' } : b)) });
  assert.equal(same.code, 0, same.msg);
  assert.deepEqual(same.state, {});   // nothing to save: restore keeps any earlier saved value
});

test('join-switch: restore with no saved value refuses; a dry run sends no PATCH and saves nothing; show prints no values but the switches', { skip: noPy }, () => {
  const r = run(['live', 'restore'], { binds: BINDS });
  assert.equal(r.code, 'stop');
  assert.match(r.msg, /no saved value from an earlier "off"/);
  assert.equal(patches(r), 0);
  for (const cmd of ['off', 'restore']) {
    const dir = run(['preview', 'off'], { binds: BINDS }).dir;   // a saved value, so restore can plan
    const d = run(['preview', cmd, '--dry-run'], { binds: BINDS.map((b) => (b.name === 'JOIN_ENABLED' ? { ...b, text: '' } : b)), dir });
    assert.equal(d.code, 0, d.msg);
    assert.equal(patches(d), 0);
    assert.match(d.out, /DRY RUN: nothing sent/);
    assert.ok(!d.out.includes('desk@hypeathletics.org'));
  }
  const dry = run(['live', 'off', '--dry-run'], { binds: BINDS });
  assert.deepEqual(dry.state, {});
  assert.equal(dry.log, '');
  const s = run(['live', 'show'], { binds: BINDS });
  assert.equal(patches(s), 0);
  const shown = JSON.parse(s.out);
  assert.deepEqual(shown.find((b) => b.name === 'JOIN_ENABLED'), { name: 'JOIN_ENABLED', type: 'plain_text', text: '1' });
  assert.deepEqual(shown.find((b) => b.name === 'LEAD_TO_TOUR'), { name: 'LEAD_TO_TOUR', type: 'plain_text' });
  assert.ok(SECRETLESS(s));
  // Bad arguments: the usage, nothing called.
  const bad = run(['staging', 'off'], { binds: BINDS });
  assert.equal(bad.code, 'stop');
  assert.deepEqual(bad.calls, []);
});

test('join-switch: an HTTP 401 says to refresh the Cloudflare login (wrangler) or check the token (env); nothing changes', { skip: noPy }, () => {
  const o = run(['live', 'off'], { binds: BINDS, status: 401 });
  assert.equal(o.code, 'stop');
  // CLOUDFLARE_API_TOKEN is set in this harness, so the env message.
  assert.match(o.msg, /HTTP 401: CLOUDFLARE_API_TOKEN was refused/);
  assert.equal(patches(o), 0);
  const src = readFileSync(join(ROOT, 'deploy', 'join-switch.py'), 'utf8');
  assert.ok(src.includes("REFRESH = 'the Cloudflare login has expired: run `npx wrangler whoami` to refresh it, then run this again'"));
  assert.match(src, /raise SystemExit\(f'STOP: \{method\} \{where\} answered HTTP 401: \{REFRESH\}'\)/);
  // A 401 on the PATCH itself: stops there, the saved value already written, no put-back attempted.
  const p = run(['live', 'off'], { binds: BINDS, status: 401, statusOn: 'PATCH' });
  assert.equal(p.code, 'stop');
  assert.match(p.msg, /PATCH .* HTTP 401/);
  // Any other failure still stops with its status.
  const e = run(['live', 'off'], { binds: BINDS, status: 500 });
  assert.match(e.msg, /HTTP 500/);
});

test('join-switch: one way to call Cloudflare (deploy-preview.py api_text), state and log outside the repo', () => {
  const src = readFileSync(join(ROOT, 'deploy', 'join-switch.py'), 'utf8');
  assert.match(src, /out = dp\.api_text\(method, url, \*args, '-w', '\\n%\{http_code\}'\)/);
  assert.ok(!/urlopen\(urllib\.request\.Request\(API/.test(src) && !src.includes("'Authorization'"), 'no second Cloudflare client');
  assert.match(src, /os\.path\.join\(os\.path\.expanduser\('~'\), '\.local', 'state', 'hype-join-switch'\)/);
  assert.ok(!/__file__\)\.with_name|with_name\('hype-join-switch/.test(src), 'no state next to the script');
  assert.deepEqual(Object.entries({ preview: 'hypeathletics.xrev.co', live: 'hypeathletics.org' }).map(([k, v]) => src.includes(`'${k}': '${v}'`)), [true, true]);
});
