// The home page's media gate (src/lib/home-gate.mjs; CTO, 2026-12-18), run against the real media set
// (src/data/home-media.mjs) and chosen ledgers, without a build.
// A site picture that is a slide's own photo (sauna, tutoring, studio) set back to 'test' fails the real-site build
// rather than shipping a broken slide: the gate only drops swaps, the slide still names the file, and
// integrations/preview-only.mjs strips it and fails the build on that name (tests/preview-only.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gateHome } from '../src/lib/home-gate.mjs';
import { HOME_MEDIA } from '../src/data/home-media.mjs';
import { MEDIA } from '../src/data/media-approvals.mjs';

// Each tour slide's own photo, read from src/data/site.ts spaces (the slide entries start "{ id: '…', name: '…',
// location: '…', photo: '…'"; the women-only gym's photo comes from a spread and is not needed here).
const site = readFileSync(new URL('../src/data/site.ts', import.meta.url), 'utf8');
const ownPhoto = Object.fromEntries([...site.matchAll(/\{ id: '([a-z-]+)', name: '[^']*', location: '[a-z-]+', (?:icon: '[^']*', )?photo: '([a-z0-9-]+)'/g)].map((m) => [m[1], m[2]]));
const SITE_PICTURES = ['dh-sauna', 'after-school-tutoring', 'dh-martial-arts-studio'];
const ledger = (live) => MEDIA.map((m) => ({ ...m, status: live(m.name) ? 'live' : 'test' }));

test('the slides the set swaps all exist, with their own photos as expected', () => {
  for (const id of Object.keys(HOME_MEDIA.tour)) assert.ok(ownPhoto[id], `no own photo read for ${id}`);
  assert.equal(ownPhoto.studio, 'dh-martial-arts-studio');
  assert.equal(ownPhoto.courts, 'dh-courts-flags-wide');
});

test('nothing live but the three site pictures: no tour swap, no wall, no background, no hero or next swaps (the real site before the flip)', () => {
  const g = gateHome(HOME_MEDIA, { testSite: false, ownPhoto, media: ledger((n) => SITE_PICTURES.includes(n)) });
  assert.deepEqual(g, { hero: {}, tour: {}, next: [], wall: [], heroBackground: null });
});

test('the studio swap is no swap without its clip, whether or not its own photo is in the ledger', () => {
  for (const media of [ledger((n) => SITE_PICTURES.includes(n)), ledger(() => false), MEDIA.filter((m) => !SITE_PICTURES.includes(m.name)).map((m) => ({ ...m, status: 'test' }))]) {
    assert.ok(!('studio' in gateHome(HOME_MEDIA, { testSite: false, ownPhoto, media }).tour));
  }
  // With its clip and the three site pictures live, the studio swap is the only one, and it carries the clip.
  const g = gateHome(HOME_MEDIA, { testSite: false, ownPhoto, media: ledger((n) => n === 'dh-martial-arts-clip.mp4' || SITE_PICTURES.includes(n)) });
  assert.deepEqual(Object.keys(g.tour), ['studio']);
  assert.equal(g.tour.studio.video, '/video/dh-martial-arts-clip.mp4');
});

test('the studio still held and its clip live: no studio swap (a held photo never shows, clip or not)', () => {
  const g = gateHome(HOME_MEDIA, { testSite: false, ownPhoto, media: ledger((n) => n === 'dh-martial-arts-clip.mp4') });
  assert.deepEqual(g.tour, {});
  // The wall needs the studio still too.
  assert.deepEqual(g.wall, []);
});

test('a held clip is dropped from a swap whose photo is live; the swap stays because its photo is not the slide\'s own', () => {
  const g = gateHome(HOME_MEDIA, { testSite: false, ownPhoto, media: ledger((n) => n === 'dh-courts-camp-wide') });
  assert.deepEqual(Object.keys(g.tour), ['courts']);
  assert.equal(g.tour.courts.video, undefined);
  assert.deepEqual(g.wall, [], 'a half-filled wall');
});

test('the test site gets the whole set', () => {
  assert.deepEqual(gateHome(HOME_MEDIA, { testSite: true, ownPhoto }), HOME_MEDIA);
});

test('today\'s ledger on the real site: every swap but the Wayne courts slide, the wall with its background, the Dearborn Heights camp still only', () => {
  const g = gateHome(HOME_MEDIA, { testSite: false, ownPhoto });
  assert.deepEqual(Object.keys(g.tour).sort(), ['courts', 'fitness', 'strength', 'studio', 'turf']);
  assert.ok(Object.values(g.tour).every((t) => t.video), 'a tour swap without its clip');
  assert.equal(g.wall.length, 3);
  assert.equal(g.heroBackground?.photo, 'dh-strength-floor-hero-background');
  assert.deepEqual(Object.keys(g.hero), ['0', '1']);
  assert.deepEqual(g.next.map((n) => n.key), ['dh-courts-camp-shot']);
});

test('a tour slide the site does not have fails loudly', () => {
  assert.throws(() => gateHome({ ...HOME_MEDIA, tour: { nowhere: { photo: 'x', alt: 'x' } } }, { testSite: true, ownPhoto }), /no tour slide "nowhere"/);
});
