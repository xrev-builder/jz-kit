// The preview Worker upload (deploy/deploy-preview.py) sends each module as a flat sibling file, named on its own
// "-F name=@path" line. A relative import the upload can't resolve fails only at the real upload (code 10021, 2026-12-17:
// server/abc.js imported '../src/data/membership-tiers.mjs'); node and Astro resolve it, so the builds pass. This test
// reads the script's own list, so it never goes stale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const script = readFileSync(new URL('deploy/deploy-preview.py', root), 'utf8');
const uploaded = [...script.matchAll(/'-F',\s*f?'([\w.-]+\.m?js)=@/g)].map((m) => m[1]);

// Where each uploaded module comes from in the repo: server/ first, then deploy/ (worker.js). site.js is written by
// the script itself (build_text_module) and imports nothing; so is assets.js (upload_worker, from asset_manifest).
const GENERATED = ['site.js', 'assets.js'];
const sourceOf = (name) => ['server/', 'deploy/'].map((d) => new URL(d + name, root)).find((u) => existsSync(u)) || null;

const relativeImports = (code) => [
  ...code.matchAll(/\bfrom\s*'([^']+)'/g), ...code.matchAll(/\bimport\s*'([^']+)'/g), ...code.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g),
  ...code.matchAll(/\bfrom\s*"([^"]+)"/g), ...code.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g),
].map((m) => m[1]).filter((s) => s.startsWith('.'));

test('worker upload: the script names the modules it sends (the list this test reads is real)', () => {
  for (const name of ['worker.js', 'join.js', 'abc.js', 'join-flow.mjs']) assert.ok(uploaded.includes(name), name);
});

test('worker upload: every relative import in an uploaded module is a sibling the upload also sends', () => {
  for (const name of uploaded) {
    const src = sourceOf(name);
    if (!src) { assert.ok(GENERATED.includes(name), `${name} is uploaded but not found in server/ or deploy/`); continue; }
    for (const spec of relativeImports(readFileSync(src, 'utf8'))) {
      assert.match(spec, /^\.\/[^/]+$/, `${name} imports ${spec}: the Worker gets flat sibling files only`);
      assert.ok(uploaded.includes(spec.slice(2)), `${name} imports ${spec}, which deploy/deploy-preview.py does not upload`);
    }
  }
});

// The OPEN_PLANS test seam (CTO, 2026-12-17; renamed 2026-12-19): server/abc.js setOpenForTests exists for tests/ only.
// Nothing the Worker uploads, nothing under functions/ (the old Pages functions) and nothing under src/ may mention it,
// other than its one definition in server/abc.js, so it can never be what opens live.
test('not_open seam: only its definition in server/abc.js mentions setOpenForTests outside tests/', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { join, relative } = await import('node:path');
  const base = fileURLToPath(root);
  const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const TEXT = /\.(m?js|cjs|ts|tsx|astro|json|html|py|toml|sql|sh|md)$/i;
  const files = new Set([
    ...uploaded.map(sourceOf).filter(Boolean).map((u) => fileURLToPath(u)),
    ...['functions', 'src', 'server', 'deploy'].flatMap((d) => walk(join(base, d))).filter((p) => TEXT.test(p) && !p.includes('__pycache__')),
  ]);
  assert.ok([...files].some((p) => p.endsWith(join('server', 'abc.js'))), 'server/abc.js is read');
  assert.ok([...files].some((p) => p.includes(`${join(base, 'functions')}`)), 'functions/ is read');
  const found = [];
  for (const p of files) {
    const lines = readFileSync(p, 'utf8').split('\n');
    lines.forEach((l, i) => { if (l.includes('setOpenForTests')) found.push(`${relative(base, p)}:${i + 1}`); });
  }
  assert.equal(found.length, 1, `mentions outside tests/: ${found.join(', ')}`);
  assert.match(found[0], /^server[\\/]abc\.js:\d+$/);
  const line = readFileSync(join(base, 'server', 'abc.js'), 'utf8').split('\n')[Number(found[0].split(':')[1]) - 1];
  assert.match(line, /^export function setOpenForTests\(fn\)/);
});
