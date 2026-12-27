// "At HYPE <gym>" on /join/ (Chief of Staff, 2026-12-27): the page sells memberships, so it lists only what a membership
// includes. The Dearborn Heights indoor turf is for programs and rentals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SITE = read('src/data/site.ts');
const PAGE = read('src/pages/join.astro');
const highlights = (gym) => {
  const at = SITE.indexOf(`id: '${gym}',\n    name:`); assert.ok(at > 0, gym);
  const list = SITE.slice(SITE.indexOf('highlights: [', at), SITE.indexOf('],', SITE.indexOf('highlights: [', at)));
  return [...list.matchAll(/^\s+'([^']+)',/gm)].map((m) => m[1]);
};

test('/join/ step 1: three facts a gym, never the turf; each is in the site\'s own list, word for word', () => {
  const left = /perks: l\.highlights\.filter\(\(h\) => h !== '([^']+)'\)\.slice\(0, 3\) \};/.exec(PAGE);
  assert.ok(left, 'the one place that picks them');
  assert.ok(highlights('dearborn-heights').includes(left[1]), 'the name left out is still the list\'s own words');
  const shown = (gym) => highlights(gym).filter((h) => h !== left[1]).slice(0, 3);
  assert.deepEqual(shown('dearborn-heights'), ['Eight basketball courts and an indoor track', 'Co-ed gym and women-only gym', 'Women-only group fitness']);
  assert.deepEqual(shown('wayne'), ['Basketball and volleyball courts', 'Fitness floor and weight room', 'Indoor track']);
  // Why: the tour marks the turf Programs and Rentable. If HYPE opens it to members, this fails and the line can return.
  assert.match(SITE, /id: 'turf', name: 'Indoor turf', location: 'dearborn-heights'[\s\S]{0,600}?access: \['Programs', 'Rentable'\]/);
});
