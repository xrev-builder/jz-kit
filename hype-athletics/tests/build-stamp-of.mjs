// Which kind of build dist/ is, read from the build's own stamp (.astro/build-stamp.json, integrations/build-stamp.mjs),
// never from a test-only setting that could be forgotten. Not a test file itself. Used by the live built tests
// (tests/build-join-links.test.mjs, tests/build-home.test.mjs) to tell a joining-on build (PUBLIC_JOIN_ONLINE=1:
// join buttons go to /join/) from a joining-off one.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';

const STAMP = new URL('../.astro/build-stamp.json', import.meta.url);

function files(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}

// The stamp, after proving it was written for the dist/ under test: its file record must equal dist/ file for file
// (names and sha256). A stamp from another build, or a dist/ changed after the build, fails here.
export function buildStampOf(dist) {
  assert.ok(existsSync(STAMP), '.astro/build-stamp.json is missing: build first (the build writes it)');
  const stamp = JSON.parse(readFileSync(STAMP, 'utf8'));
  assert.ok(stamp && stamp.files && typeof stamp.files === 'object', '.astro/build-stamp.json has no file record');
  const now = Object.fromEntries(files(dist).sort().map((p) => [relative(dist, p).split(sep).join('/'),
    createHash('sha256').update(readFileSync(p)).digest('hex')]));
  assert.deepEqual(Object.keys(now).sort(), Object.keys(stamp.files).sort(), `.astro/build-stamp.json is not the stamp of ${dist}/ (file list differs)`);
  const differ = Object.keys(now).filter((k) => now[k] !== stamp.files[k]);
  assert.deepEqual(differ, [], `.astro/build-stamp.json is not the stamp of ${dist}/ (files differ)`);
  assert.equal(typeof stamp.joinOnline, 'boolean', '.astro/build-stamp.json has no joinOnline value');
  return stamp;
}

// True for a joining-on build, false for a joining-off one; fails when it can't be told.
export const joinOnlineOf = (dist) => buildStampOf(dist).joinOnline;

// The stored live record for a build's mode (technical reviewer, 2026-12-19: one file per mode, so a joining-on and a
// joining-off release both pass from the same commit): tests/fixtures/<base>.on.json or <base>.off.json. Each file
// keeps its own joinOnline field and the tests assert it matches, so the two can't cross. deploy/deploy-preview.py
// live_fixtures names the same files.
export const liveFixture = (base, joinOnline) => {
  const tag = joinOnline ? 'on' : 'off';
  return { url: new URL(`./fixtures/${base}.${tag}.json`, import.meta.url), name: `tests/fixtures/${base}.${tag}.json` };
};
