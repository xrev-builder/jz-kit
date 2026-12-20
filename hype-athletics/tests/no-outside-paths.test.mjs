// No test reads a file outside the repo (technical reviewer, 2026-12-19): every outside text a test checks against
// is a byte-for-byte copy in tests/fixtures. Any '/home/' in tests/ fails, except the lines below. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('.', import.meta.url));
// [file, exact line, reason]. Not reads: deploy-live's default releases folder, checked as a value.
const ALLOW = [
  ['deploy-live.test.mjs', "  assert.equal(o.rel, '/home/jamal/work/xrev/clients/hype-athletics/releases');", 'the expected default of releases_dir(), not a read'],
  ['deploy-live.test.mjs', "  assert.equal(o.blank, '/home/jamal/work/xrev/clients/hype-athletics/releases');", 'the same default, for a blank setting'],
];
const NEEDLE = ['', 'home', ''].join('/');   // not written whole here, so this file doesn't trip itself

const files = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? (n === 'fixtures' ? [] : files(p)) : /\.(mjs|js|py|json)$/.test(n) ? [p] : [];
});

test('no test names a path under the home folder (fixtures in the repo instead)', () => {
  const hits = [];
  for (const f of files(DIR)) {
    const name = f.slice(DIR.length);
    if (name === 'no-outside-paths.test.mjs') continue;   // this file: its allow-list quotes the lines it allows
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (line.includes(NEEDLE) && !ALLOW.some(([af, al]) => af === name && al === line)) hits.push(`${name}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, []);
});
