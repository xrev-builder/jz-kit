// The build stamp (integrations/build-stamp.mjs) checked on a BUILT site, right after the build:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-stamp.test.mjs
//   HYPE_BUILD_ID=<commit> npm run build && HYPE_BUILD=live HYPE_BUILD_ID=<commit> node --test tests/build-stamp.test.mjs
// Without HYPE_BUILD these tests are skipped, because dist/ may be stale or missing. The stamp is the last build's:
// when dist/ was copied elsewhere (HYPE_DIST), copy the stamp beside it and point HYPE_STAMP at it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fileRecord, sourceHash } from '../integrations/build-stamp.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const STAMP = process.env.HYPE_STAMP || fileURLToPath(new URL('../.astro/build-stamp.json', import.meta.url));
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

test('built site: the stamp records every dist/ file exactly as it is now', { skip }, async () => {
  const stamp = JSON.parse(readFileSync(STAMP, 'utf8'));
  assert.deepEqual(stamp.files, await fileRecord(DIST));
  assert.ok(Object.keys(stamp.files).includes('index.html'));
});

test('built site: the stamp says which kind of build it is, which commit, and when', { skip }, () => {
  const stamp = JSON.parse(readFileSync(STAMP, 'utf8'));
  assert.equal(stamp.preview, MODE === 'preview');
  const id = String(process.env.HYPE_BUILD_ID || '').trim().toLowerCase();
  if (id) assert.equal(stamp.commit, id);
  assert.match(stamp.commit, /^([0-9a-f]{40})?$/);
  assert.equal(typeof stamp.clean, 'boolean');
  assert.ok(Math.abs(Date.now() - Date.parse(stamp.builtAt)) < 48 * 3600e3, `builtAt ${stamp.builtAt}`);
  // A real-site build always has the privacy effective date (it fails without one); a test-site build may have none.
  assert.match(stamp.privacyDate, MODE === 'live' ? /^\d{4}-\d{2}-\d{2}$/ : /^(\d{4}-\d{2}-\d{2})?$/);
  const env = String(process.env.HYPE_PRIVACY_EFFECTIVE_DATE || '').trim();
  if (env) assert.equal(stamp.privacyDate, env);
});

test('built site: the stamp\'s source hash is the source as it is now (deploy-live compares it with git archive)', { skip }, async () => {
  const stamp = JSON.parse(readFileSync(STAMP, 'utf8'));
  assert.match(stamp.sourceHash, /^[0-9a-f]{64}$/);
  assert.equal(stamp.sourceHash, await sourceHash(ROOT), 'a source file changed since the build, or the build wrote one');
});
