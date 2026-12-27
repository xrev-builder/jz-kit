// The HYPE logo share image for Wayne pages (Chief of Staff, 2026-12-19): on the real-site build a Wayne page never
// shares a Dearborn Heights photo; it gets the logo card. The test site keeps the photo. Reversible: WAYNE_LOGO_SHARE.
// The last test runs on a built site: HYPE_BUILD=preview|live (as tests/build-home.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readShown } from './built-page.mjs';
import { shareImageKey, photoGym, LOGO_SHARE, WAYNE_LOGO_SHARE } from '../src/lib/share-logo.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';

test('logo share: only a Wayne page with a Dearborn Heights photo, only on the real site', () => {
  assert.equal(WAYNE_LOGO_SHARE, true);
  for (const dh of ['dh-courts', 'dh-new-courts', 'dh-turf', 'dh-fitness', 'dh-exterior', 'dh-training']) {
    assert.equal(photoGym(dh), 'dearborn-heights', dh);
    assert.equal(shareImageKey(dh, 'wayne', true), LOGO_SHARE, dh);
    assert.equal(shareImageKey(dh, 'wayne', false), dh, `${dh} on the test site`);
    assert.equal(shareImageKey(dh, 'dearborn-heights', true), dh);
    assert.equal(shareImageKey(dh, undefined, true), dh);   // a page with no gym (Discover Works, the home page)
  }
  // Kept: Wayne photos and photos tied to no gym (team photos, the Daddy Daughter Dance stock photo).
  for (const keep of ['wayne-courts', 'wayne-gym', 'wayne-weights', 'team-aau', 'daddy-daughter-dance', 'meals', 'belle-isle']) {
    assert.equal(shareImageKey(keep, 'wayne', true), keep, keep);
  }
});

test('logo share: the layout and the image step use it; no photo means the plain dark card with the wordmark', () => {
  const base = readFileSync(new URL('../src/layouts/Base.astro', import.meta.url), 'utf8');
  assert.match(base, /const shareKey = shareImageKey\(sharePhoto\(ogPhoto, ogGym\), ogGym, !preview\);/);
  assert.match(base, /data-src=\{og \? og\.src : ''\}/);
  const og = readFileSync(new URL('../integrations/og-images.mjs', import.meta.url), 'utf8');
  assert.match(og, /sharp\(\{ create: \{ width: W, height: H, channels: 3, background: '#0a0a0a' \} \}\)/);
  assert.match(og, /key: src \? [^\n]* : 'logo'/);
});

test('built site: Wayne program pages never share a Dearborn Heights photo on the real site; the test site never uses the logo card', { skip: !MODE && 'set HYPE_BUILD after a build' }, () => {
  const f = new URL('../.astro/og-sources.json', import.meta.url);
  assert.ok(existsSync(f), '.astro/og-sources.json is missing: build first');
  const rec = JSON.parse(readFileSync(f, 'utf8'));
  const gymOf = (p) => (readShown(join(DIST, p)).match(/<a [^>]*data-location="([a-z-]+)"[^>]*data-placement="detail"/) || [])[1];
  for (const [p, { key }] of Object.entries(rec.pages)) {
    if (MODE === 'preview') assert.notEqual(key, 'logo', `${p}: the logo card on the test site`);
    if (MODE === 'live' && p.startsWith('programs/') && gymOf(p) === 'wayne') assert.notEqual(photoGym(key), 'dearborn-heights', `${p}: shares ${key}`);
  }
});
