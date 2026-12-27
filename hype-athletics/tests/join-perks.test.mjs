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
  assert.ok(PAGE.includes('perks: l.highlights.filter((h) => !JOIN_PERKS[id] || JOIN_PERKS[id].includes(h)).slice(0, 3) };'), 'the one place that picks them');
  const picks = /const JOIN_PERKS: Record<string, string\[\]> = \{ 'dearborn-heights': \[([^\]]*)\] \};/.exec(PAGE);
  assert.ok(picks, 'only Dearborn Heights is picked by name');
  const named = { 'dearborn-heights': [...picks[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) };
  const shown = (gym) => highlights(gym).filter((h) => !named[gym] || named[gym].includes(h)).slice(0, 3);
  // A name that no longer matches the site's list would drop out here.
  assert.deepEqual(shown('dearborn-heights'), ['Eight basketball courts and an indoor track', 'Co-ed gym and women-only gym', 'Steam rooms and saunas']);
  assert.deepEqual(shown('wayne'), ['Basketball and volleyball courts', 'Fitness floor and weight room', 'Indoor track']);
  assert.match(SITE, /id: 'sauna', name: 'Steam rooms & saunas', location: 'dearborn-heights'[\s\S]{0,600}?access: \['Members'\]/);
  // Why no turf: the tour marks it Programs and Rentable. If HYPE opens it to members, this fails and the line can return.
  assert.match(SITE, /id: 'turf', name: 'Indoor turf', location: 'dearborn-heights'[\s\S]{0,600}?access: \['Programs', 'Rentable'\]/);
});
