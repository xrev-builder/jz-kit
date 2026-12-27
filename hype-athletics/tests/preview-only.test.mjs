// Test-site-only media (counsel, 2026-12-18): integrations/preview-only.mjs removes every held ledger item from a
// real-site dist/ and fails the build if anything still names one. Run on a small fake dist/ in a temp folder. The Wolves
// logo is the held sample; the women-only gym clip and still are live entries, so they stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import previewOnly, { stripPreviewOnly, PREVIEW_ONLY, PREVIEW_ONLY_MD5 } from '../integrations/preview-only.mjs';
import { HOME_MEDIA, HOME_B_KEYS as SET_KEYS, HOME_B_MEDIA_KEYS as SET_MEDIA, HOME_B_CLIPS as SET_CLIPS, HOME_B_HERO_CLIPS as SET_HERO_CLIPS } from '../src/data/home-media.mjs';

const fakeDist = async (files) => {
  const root = await mkdtemp(join(tmpdir(), 'hype-preview-only-'));
  for (const [p, body] of Object.entries(files)) {
    await mkdir(join(root, p, '..'), { recursive: true });
    await writeFile(join(root, p), body);
  }
  return root;
};
const BASE = {
  'index.html': '<p>Photo coming soon</p>',
  'video/hero-mobile.mp4': 'hero',
  'video/womens-gym.mp4': 'clip',
  '_astro/dh-womens-gym.AbC123.jpg': 'still',
  '_astro/dh-womens-gym.AbC123_Z1x9.webp': 'still',
  '_astro/michigan-wolves-hype-logo.AbC123.jpg': 'logo',
  '_astro/michigan-wolves-hype-logo.AbC123_Z1x9.webp': 'logo',
  '_astro/dh-courts.QwE.jpg': 'courts',
  '_astro/page.Hash.css': '.a{}',
};

const HOME_B = ['dh-courts-people', 'dh-weights-people', 'dh-cardio-people', 'wayne-gym-people'];
const HOME_B_MEDIA = ['dh-courts-camp-wide', 'dh-turf-camp-wide', 'dh-turf-camp-goal', 'dh-courts-camp-shot', 'wayne-courts-camp-game', 'dh-cardio-clip-still', 'dh-strength-turf-clip-still', 'dh-strength-floor-hero-background'];
// The cardio and strength clips' plain 2 s first cuts (the loop snaps back): not in the repo; their md5s fail any
// real-site build.
const WIDE_FIRST_CUTS = ['e73021460b0e6f21694c45332ff369f1', 'cef16217f2497010593c27bcbe0caaef'];
// The uncropped Wayne camp frame (for counsel only): not in the repo; its md5 fails any real-site build.
const WAYNE_FULL = '0dbd5ca50cc362bedf5179ea9ee0d8cc';
const HOME_B_CLIPS = ['dh-courts-clip.mp4', 'dh-turf-clip.mp4', 'dh-martial-arts-clip.mp4', 'dh-cardio-clip.mp4', 'dh-strength-turf-clip.mp4'];
// The hero wall's 540 x 960 versions (md5 as sent by the Chief of Staff, 2026-12-18).
const HOME_B_HERO_CLIPS = ['dh-courts-clip-hero-540.mp4', 'dh-turf-clip-hero-540.mp4', 'dh-martial-arts-clip-hero-540.mp4'];
const HERO_MD5 = ['91897e6ec83b162d5b51caff4e81bcdf', 'a773faf0aecdd25ab30b64acaa4bb025', '8a256d8459853034648a9ea681bd16bc'];
// The martial arts clip's first cut (quick cuts): not in the repo; its md5 fails any real-site build.
const MA_FIRST_CUT = 'd5e69b299328b77d88cfbe63931ca246';
// The courts clip's first cut (sponsor banners): not in the repo; its md5 fails any real-site build.
const FIRST_CUT = 'f771104e953801746573bf7e1b30f2e3';
// The two uncropped originals of counsel's crops (DSC00592.jpg, A4107275.jpg): not in the repo; never in any build.
const UNCROPPED = ['b545275b9274aa59a22853032dac08fb', '92d9ff7711ec61c8c0e3be830052fa5b'];
// The Michigan Wolves HYPE logo, held for the real site until HYPE's written OK (CTO, 2026-12-18).
const LOGO = 'michigan-wolves-hype-logo';
// Still held after counsel's live rulings (General Counsel, 2026-12-18): the Wayne gym photo and the Wayne camp still
// (until the gym is confirmed), the unused turf goal still, the Wolves logo. No clip is held.
// Everything else in the ledger is 'live' and ships on the real site.
const HELD_IMAGES = ['wayne-gym-people', 'dh-turf-camp-goal', 'wayne-courts-camp-game', LOGO];
const LIVE_PHOTOS = ['dh-courts-people', 'dh-weights-people', 'dh-cardio-people', 'dh-courts-camp-wide', 'dh-turf-camp-wide', 'dh-courts-camp-shot', 'dh-cardio-clip-still', 'dh-strength-turf-clip-still', 'dh-strength-floor-hero-background'];
test('the list: only what is still held (the Wayne gym photo, the turf goal and Wayne camp stills, the Wolves logo) and the /home-b/ address', () => {
  assert.deepEqual(PREVIEW_ONLY, {
    files: [],
    images: HELD_IMAGES,
    // From the ledger (src/data/media-approvals.mjs), in its order.
    names: [...HELD_IMAGES, '/home-b/'] });
  // Every page B clip and every other page B photo and still is live; the ledger lists each exactly once.
  assert.deepEqual([...LIVE_PHOTOS, ...HELD_IMAGES.filter((k) => k !== LOGO)].sort(), [...HOME_B, ...HOME_B_MEDIA].sort());
  // The home page's media set (src/data/home-media.mjs) uses only these keys and clips.
  const set = HOME_MEDIA;
  const used = [...new Set([...Object.values(set.hero).map((h) => h.src), ...Object.values(set.tour).map((t) => t.photo),
    ...set.next.map((n) => n.key), ...set.wall.map((w) => w.still), set.heroBackground.photo])].sort();
  // dh-martial-arts-studio: the studio slide's own site photo, kept under its clip (a site picture, live in the ledger).
  assert.ok(used.every((k) => [...HOME_B, ...HOME_B_MEDIA, 'dh-martial-arts-studio'].includes(k)), `the set uses ${used.join(', ')}`);
  assert.deepEqual(Object.values(set.tour).filter((t) => t.video).map((t) => t.video.replace('/video/', '')).sort(), [...HOME_B_CLIPS].sort());
  assert.deepEqual([[...SET_KEYS], [...SET_MEDIA], [...SET_CLIPS], [...SET_HERO_CLIPS]], [HOME_B, HOME_B_MEDIA, HOME_B_CLIPS, HOME_B_HERO_CLIPS]);
  // The hero wall plays only the hero versions.
  assert.deepEqual(set.wall.map((w) => w.clip.replace('/video/', '')), HOME_B_HERO_CLIPS);
  // Gated by the media ledger, not by the build alone (src/data/site.ts, src/lib/home-gate.mjs).
  assert.match(readFileSync(new URL('../src/data/site.ts', import.meta.url), 'utf8'), /export const homeBPhotos: HomeBPhotos = gateHome\(HOME_MEDIA, \{\n\s*testSite: isTestSiteBuild\(\),/);
});

test('real-site dist: every built size of the held page B photos and stills is removed, the live ones stay; a link to /home-b/, a page naming a held one or a copy (md5) fails', async () => {
  const sizes = (k) => [[`_astro/${k}.Hh1.jpg`, k], [`_astro/${k}.Hh1_Zq.avif`, k]];
  const held = Object.fromEntries(['wayne-gym-people', 'dh-turf-camp-goal', 'wayne-courts-camp-game'].flatMap(sizes));
  const live = Object.fromEntries(LIVE_PHOTOS.flatMap(sizes));
  const root = await fakeDist({ ...BASE, ...held, ...live });
  try {
    const removed = (await stripPreviewOnly(root)).filter((f) => !f.includes(LOGO)).sort();
    assert.deepEqual(removed, Object.keys(held).sort());
    for (const f of Object.keys(live)) assert.ok(existsSync(join(root, f)), `${f} (live) was removed`);
    assert.ok(existsSync(join(root, '_astro/dh-courts.QwE.jpg')), 'dh-courts (a prefix of none of them) stays');
  } finally { await rm(root, { recursive: true, force: true }); }
  for (const [file, body] of [['index.html', '<a href="/home-b/">B</a>'], ['_astro/z.css', 'url(/_astro/wayne-gym-people.a.webp)'], ['index.html', '<template data-ne-tpl="wayne-courts-camp-game">']]) {
    const r = await fakeDist({ ...BASE, [file]: body });
    try { await assert.rejects(stripPreviewOnly(r), (e) => e.message.includes(file), body); } finally { await rm(r, { recursive: true, force: true }); }
  }
  // A page naming a live item passes.
  const ok = await fakeDist({ ...BASE, 'index.html': '<img src="/_astro/dh-courts-people.a.webp"><template data-ne-tpl="dh-courts-camp-shot"></template>' });
  try { await stripPreviewOnly(ok); } finally { await rm(ok, { recursive: true, force: true }); }
  const wayne = readFileSync(new URL('../src/assets/photos/wayne-gym-people.jpg', import.meta.url));
  const r = await fakeDist({ ...BASE, '_astro/renamed.X1.jpg': wayne });
  try { await assert.rejects(stripPreviewOnly(r), (e) => e.message.includes('renamed') && e.message.includes('Wayne gym photo')); } finally { await rm(r, { recursive: true, force: true }); }
});

test('real-site dist: every page B clip is live and stays, with the hero versions; a page naming one passes', async () => {
  const files = Object.fromEntries([...HOME_B_CLIPS, ...HOME_B_HERO_CLIPS].map((c) => [`video/${c}`, c]));
  const root = await fakeDist({ ...BASE, ...files, 'index.html': '<video data-src="/video/dh-turf-clip.mp4">' });
  try {
    const removed = (await stripPreviewOnly(root)).sort();
    assert.deepEqual(removed.filter((f) => f.startsWith('video/')), []);
    assert.deepEqual((await readdir(join(root, 'video'))).sort(), ['hero-mobile.mp4', 'womens-gym.mp4', ...HOME_B_CLIPS, ...HOME_B_HERO_CLIPS].sort());
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('real-site dist: every built size of a held item is removed; other files stay, the women-only gym clip and still included', async () => {
  const root = await fakeDist(BASE);
  try {
    const removed = (await stripPreviewOnly(root)).sort();
    assert.deepEqual(removed, [`_astro/${LOGO}.AbC123.jpg`, `_astro/${LOGO}.AbC123_Z1x9.webp`]);
    for (const f of ['_astro/dh-courts.QwE.jpg', '_astro/dh-womens-gym.AbC123.jpg', '_astro/dh-womens-gym.AbC123_Z1x9.webp']) assert.ok(existsSync(join(root, f)), f);
    assert.deepEqual((await readdir(join(root, 'video'))).sort(), ['hero-mobile.mp4', 'womens-gym.mp4']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('real-site dist: a page, script or stylesheet that still names a held item fails the build; the women-only gym clip and still may be named', async () => {
  const ok = await fakeDist({ ...BASE, 'facilities/index.html': '<img data-src="/_astro/dh-womens-gym.AbC.webp"><video data-src="/video/womens-gym.mp4">' });
  try { await stripPreviewOnly(ok); } finally { await rm(ok, { recursive: true, force: true }); }
  for (const [file, body] of [['hype-wolves-soccer/index.html', `<img src="/_astro/${LOGO}.AbC.webp">`], ['_astro/x.js', `"/_astro/${LOGO}.AbC.webp"`], ['_astro/y.css', `url(/_astro/${LOGO}.a.jpg)`]]) {
    const root = await fakeDist({ ...BASE, [file]: body });
    try {
      await assert.rejects(stripPreviewOnly(root), (e) => e.message.includes(file) && /test-site-only/.test(e.message), file);
    } finally { await rm(root, { recursive: true, force: true }); }
  }
});

test('the build step: does nothing in a PUBLIC_PREVIEW build, strips in a real-site build', async () => {
  const hook = previewOnly().hooks['astro:build:done'];
  const logger = { info: () => {} };
  const was = process.env.PUBLIC_PREVIEW;
  const root = await fakeDist(BASE);
  try {
    process.env.PUBLIC_PREVIEW = '1';
    await hook({ dir: new URL(`file://${root}/`), logger });
    assert.ok(existsSync(join(root, `_astro/${LOGO}.AbC123.jpg`)), 'removed from a test-site build');
    delete process.env.PUBLIC_PREVIEW;
    await hook({ dir: new URL(`file://${root}/`), logger });
    assert.ok(!existsSync(join(root, `_astro/${LOGO}.AbC123.jpg`)), 'kept in a real-site build');
    assert.ok(!existsSync(join(root, `_astro/${LOGO}.AbC123_Z1x9.webp`)));
  } finally {
    if (was === undefined) delete process.env.PUBLIC_PREVIEW; else process.env.PUBLIC_PREVIEW = was;
    await rm(root, { recursive: true, force: true });
  }
});

test('the build step: PUBLIC_PREVIEW "true", "TRUE", "false", "0" or "" is a real-site build (strips); only "1" leaves dist alone', async () => {
  const hook = previewOnly().hooks['astro:build:done'];
  const logger = { info: () => {} };
  const was = process.env.PUBLIC_PREVIEW;
  try {
    for (const [v, strip] of [['true', true], ['TRUE', true], ['false', true], ['0', true], ['', true], ['1', false]]) {
      const root = await fakeDist(BASE);
      try {
        process.env.PUBLIC_PREVIEW = v;
        await hook({ dir: new URL(`file://${root}/`), logger });
        assert.equal(existsSync(join(root, `_astro/${LOGO}.AbC123.jpg`)), !strip, `PUBLIC_PREVIEW=${JSON.stringify(v)}`);
      } finally { await rm(root, { recursive: true, force: true }); }
    }
  } finally { if (was === undefined) delete process.env.PUBLIC_PREVIEW; else process.env.PUBLIC_PREVIEW = was; }
});

test('site.ts and the build step both decide through the helper', () => {
  const site = readFileSync(new URL('../src/data/site.ts', import.meta.url), 'utf8');
  const step = readFileSync(new URL('../integrations/preview-only.mjs', import.meta.url), 'utf8');
  // One helper module still decides; since 2026-12-19 site.ts also takes isJoinOnlineBuild (PUBLIC_JOIN_ONLINE) from it.
  assert.match(site, /import \{ isTestSiteBuild, isJoinOnlineBuild \} from '\.\.\/lib\/build-mode\.mjs';/);
  assert.match(site, /womensGymMedia[^=]*= \[[^\]]*\]\.every\(\(m\) => mayShow\(m, isTestSiteBuild\(\)\)\)/);
  assert.match(step, /import \{ isTestSiteBuildNode \} from '\.\.\/src\/lib\/build-mode\.mjs';/);
  assert.match(step, /if \(isTestSiteBuildNode\(\)\) return;/);
});

test('a renamed copy of a held file fails the real-site build (md5)', async () => {
  const goal = readFileSync(new URL('../src/assets/photos/dh-turf-camp-goal.jpg', import.meta.url));
  const logo = readFileSync(new URL(`../src/assets/logos/${LOGO}.jpg`, import.meta.url));
  for (const [file, body, what] of [['_astro/goal2.Ab1.jpg', goal, 'turf goal still'], ['_astro/team.Ab1.jpg', logo, 'Wolves HYPE logo']]) {
    const root = await fakeDist({ ...BASE, [file]: body });
    try {
      await assert.rejects(stripPreviewOnly(root), (e) => e.message.includes(file) && e.message.includes(what), file);
    } finally { await rm(root, { recursive: true, force: true }); }
  }
});

test('the md5 list is the files as they are in the repo', async () => {
  const { createHash } = await import('node:crypto');
  const md5 = (u) => createHash('md5').update(readFileSync(new URL(u, import.meta.url))).digest('hex');
  // The held files (the live ones ship) and the never-use list.
  assert.deepEqual([md5('../public/video/womens-gym.mp4'), md5('../src/assets/photos/dh-womens-gym.jpg')],
    ['14fb5852e17273846d8ae8b8fe7f9c62', '69eeb3463a6ccf0dbf481302be17fff4'], 'the women-only gym clip and still are the files counsel saw');
  assert.deepEqual(Object.keys(PREVIEW_ONLY_MD5).sort(), [
    ...['wayne-gym-people', 'dh-turf-camp-goal', 'wayne-courts-camp-game'].map((k) => md5(`../src/assets/photos/${k}.jpg`)),
    FIRST_CUT, WAYNE_FULL, MA_FIRST_CUT, ...WIDE_FIRST_CUTS, ...UNCROPPED, md5(`../src/assets/logos/${LOGO}.jpg`)].sort());
  assert.deepEqual(HOME_B_HERO_CLIPS.map((c) => md5(`../public/video/${c}`)), HERO_MD5);
  // The Chief of Staff's cuts, unchanged (md5 as sent, 2026-12-18; the courts clip is the second cut).
  assert.deepEqual([...HOME_B_CLIPS.map((c) => md5(`../public/video/${c}`)), ...HOME_B_MEDIA.map((k) => md5(`../src/assets/photos/${k}.jpg`))],
    ['df64bb9e4dcce2017b601f3550a0c388', '343235b2e0df0af29187b0ab0ae59a19', '1f3ebc3689499cd24b48acd69969c84d',
      '20e604135351188d3a054fc42064e6ea', '471799e8da12420712d6ac8066a0d280',
      '14a312d90a02052929f437fe8014cfd0', '5370f31533d6a2f17f0ee33bf777d965',
      'b377acbed659d5e12ef96c75e3fd1deb', '90e97ea70213b0d0b9e9f1e57e50a45f', '761ffe03f2361eac661b3d878e60907f',
      '8a171b432e55c83609da06b3461e893e', '9c81a9c9a416592afbb930c9ea1bbb36', '7d070faa93e1bd9ab76e9cdcf0b6ee4f']);
  // The four are the files counsel passed, unchanged: the two crops, A4107287.jpg and A4100775.jpg.
  assert.deepEqual(HOME_B.map((k) => md5(`../src/assets/photos/${k}.jpg`)),
    ['19e7a6f1c99f83fe27a4535c636ac4c5', '57802dbef8c42e0912b58da4e2ebfc37', '7e079127b51df9339987792893d81bb1', '30504e282f7ca6a02ecec51ae46bcb54']);
});

test('astro.config runs the step', () => {
  const cfg = readFileSync(new URL('../astro.config.mjs', import.meta.url), 'utf8');
  assert.match(cfg, /import previewOnly from '\.\/integrations\/preview-only\.mjs';/);
  // previewOnly runs before the stamp. After it, only stripComments changes dist/ (it removes comments from the pages
  // that remain; it deletes no file and adds no reference, so it can't undo the strip), then buildStamp, which writes
  // nothing into dist/ (it records dist/ as the two steps left it, under .astro/; integrations/build-stamp.mjs).
  assert.match(cfg, /integrations: \[[^\n]*previewOnly\(\), stripComments\(\), buildStamp\(\)\]/);
  const stamp = readFileSync(new URL('../integrations/build-stamp.mjs', import.meta.url), 'utf8');
  const writes = stamp.match(/\b(writeFile|mkdir|rm|rmdir|unlink|rename|copyFile|cp|appendFile|truncate|createWriteStream)(Sync)?\(join\([^)]*\)/g) || [];
  assert.deepEqual(writes, ["mkdir(join(root, '.astro')", "writeFile(join(root, '.astro', 'build-stamp.json')"]);
  assert.equal((stamp.match(/\b(writeFile|mkdir|rm|rmdir|unlink|rename|copyFile|cp|appendFile|truncate|createWriteStream)(Sync)?\(/g) || []).length, 2, 'build-stamp writes only .astro/build-stamp.json');
});
