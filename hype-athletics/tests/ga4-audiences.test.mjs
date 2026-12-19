// The GA4 remarketing audiences exclude anyone who viewed a page off the ad list, by a fixed list of paths held in
// GA4 (technical reviewer, 2026-12-19). tests/fixtures/ga4-audience-allowlist.json is a byte-for-byte copy of the
// HYPE folder's research/ga4-audience-allowlist-2026-12-19.json: "pages" (PIXEL_PAGES as built), "allow" (pages plus
// /join/ and /privacy/), "regex" (what GA4 holds). A PIXEL_PAGES change fails here until both are updated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PIXEL_PAGES, NEVER_AD_PAGES } from '../src/lib/pixel-pages.mjs';

const MSG = 'PIXEL_PAGES changed: update the GA4 audiences\' exclusion (Chief of Staff, Analytics Admin API) and this fixture together.';
const F = JSON.parse(readFileSync(new URL('./fixtures/ga4-audience-allowlist.json', import.meta.url), 'utf8'));
const sorted = (a) => [...a].sort();

test('GA4 audiences: the fixture\'s pages are exactly PIXEL_PAGES; allow is pages plus /join/ and /privacy/; no never-ad page', () => {
  assert.ok(Array.isArray(F.pages) && Array.isArray(F.allow) && typeof F.regex === 'string', 'fixture shape');
  assert.equal(new Set(F.pages).size, F.pages.length, 'fixture pages repeat');
  assert.deepEqual(sorted(F.pages), sorted(PIXEL_PAGES), MSG);
  assert.equal(new Set(F.allow).size, F.allow.length, 'fixture allow repeats');
  assert.deepEqual(sorted(F.allow), sorted([...PIXEL_PAGES, '/join/', '/privacy/']), MSG);
  for (const p of NEVER_AD_PAGES) assert.equal(F.allow.includes(p), false, `${p} is a never-ad page`);
});
