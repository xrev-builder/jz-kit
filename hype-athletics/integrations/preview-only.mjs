// Files passed for the TEST SITE ONLY (counsel, 2026-12-18, a condition before any live deploy). The women-only gym
// clip and its still are passed for the test site; counsel rules on the live site after the room is confirmed against
// HYPE's real photos of the women-only gym. src/data/site.ts (womensGymMedia) only uses them in a PUBLIC_PREVIEW build.
// This step enforces it in the build itself: after a real-site build (no PUBLIC_PREVIEW) it removes the files from
// dist/ (public/ files are always copied, and the photo glob may emit the still) and fails the build if any page,
// script or stylesheet still names them. A test-site build is left as it is.
// Do not change this list without counsel's ruling through the Chief of Staff.
// A copy under another name is caught too (counsel, optional, 2026-12-18): any file in dist/ whose md5 is that of the
// clip or of the source still fails the build.
// Which build is which: src/lib/build-mode.mjs (PUBLIC_PREVIEW exactly "1" is the test site; anything else is not).
import { readdir, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTestSiteBuildNode } from '../src/lib/build-mode.mjs';

// public files (path in dist/) and built image names (the key before Astro's hash: /_astro/<key>.<hash>.<ext>).
// Home page B (counsel, 2026-12-18, src/data/home-b.ts): its four photos, and any link to /home-b/, the same way.
const HOME_B = ['dh-courts-people', 'dh-weights-people', 'dh-cardio-people', 'wayne-gym-people'];
// Home page B's clips and stills from the photographer's reels (src/data/home-b.ts HOME_B_MEDIA_KEYS, HOME_B_CLIPS).
const HOME_B_MEDIA = ['dh-courts-camp-wide', 'dh-turf-camp-wide', 'dh-turf-camp-goal', 'dh-courts-camp-shot', 'wayne-courts-camp-game', 'dh-cardio-clip-still', 'dh-strength-turf-clip-still', 'dh-strength-floor-hero-background'];
const HOME_B_CLIPS = ['dh-courts-clip.mp4', 'dh-turf-clip.mp4', 'dh-martial-arts-clip.mp4', 'dh-cardio-clip.mp4', 'dh-strength-turf-clip.mp4'];
// The hero wall's 540 x 960 versions of the same clips (HOME_B_HERO_CLIPS).
const HOME_B_HERO_CLIPS = ['dh-courts-clip-hero-540.mp4', 'dh-turf-clip-hero-540.mp4', 'dh-martial-arts-clip-hero-540.mp4'];
export const PREVIEW_ONLY = {
  files: ['video/womens-gym.mp4', ...HOME_B_CLIPS.map((c) => `video/${c}`), ...HOME_B_HERO_CLIPS.map((c) => `video/${c}`)],
  images: ['dh-womens-gym', ...HOME_B, ...HOME_B_MEDIA],
  names: ['womens-gym.mp4', 'dh-womens-gym', ...HOME_B, '/home-b/', ...HOME_B_MEDIA, ...HOME_B_CLIPS, ...HOME_B_HERO_CLIPS],
};
// md5 of public/video/womens-gym.mp4 and src/assets/photos/dh-womens-gym.jpg as counsel saw them, and of the four
// home page B photos in src/assets/photos/ (the files counsel passed, copied unchanged).
export const PREVIEW_ONLY_MD5 = {
  '14fb5852e17273846d8ae8b8fe7f9c62': 'the women-only gym clip', '69eeb3463a6ccf0dbf481302be17fff4': 'the women-only gym still',
  '19e7a6f1c99f83fe27a4535c636ac4c5': 'the home page B courts photo', '57802dbef8c42e0912b58da4e2ebfc37': 'the home page B weight room photo',
  '7e079127b51df9339987792893d81bb1': 'the home page B cardio photo', '30504e282f7ca6a02ecec51ae46bcb54': 'the home page B Wayne gym photo',
  // The Chief of Staff's cuts, 2026-12-18 (photographer-video-picks-2026-12-18/cuts-for-home-b/), copied unchanged.
  // The courts clip is the second cut (13:22, a shot with sponsor banners taken out).
  'df64bb9e4dcce2017b601f3550a0c388': 'the home page B courts clip', '343235b2e0df0af29187b0ab0ae59a19': 'the home page B turf clip',
  // Its first cut (sponsor banners): in no build at all; tests/build-home-b.test.mjs also fails the test-site build on it.
  'f771104e953801746573bf7e1b30f2e3': 'the first cut of the home page B courts clip (sponsor banners, never use)',
  '14a312d90a02052929f437fe8014cfd0': 'the home page B courts camp still', '5370f31533d6a2f17f0ee33bf777d965': 'the home page B turf camp still',
  'b377acbed659d5e12ef96c75e3fd1deb': 'the home page B turf goal still', '90e97ea70213b0d0b9e9f1e57e50a45f': 'the home page B camp card still',
  '761ffe03f2361eac661b3d878e60907f': 'the home page B Wayne camp card still',
  // The martial arts studio clip (second cut, without quick cuts), and its first cut, which no build may hold.
  '1f3ebc3689499cd24b48acd69969c84d': 'the home page B martial arts clip',
  'd5e69b299328b77d88cfbe63931ca246': 'the first cut of the home page B martial arts clip (quick cuts, never use)',
  // The hero wall's 540 x 960 versions of the three clips (cuts-for-home-b/, copied unchanged).
  '91897e6ec83b162d5b51caff4e81bcdf': 'the home page B hero courts clip', 'a773faf0aecdd25ab30b64acaa4bb025': 'the home page B hero turf clip',
  '8a256d8459853034648a9ea681bd16bc': 'the home page B hero martial arts clip',
  // The cardio and strength clips (forward then backward) and their stills; their plain 2 s first cuts, which no build
  // may hold (the loop snaps back).
  '20e604135351188d3a054fc42064e6ea': 'the home page B cardio clip', '471799e8da12420712d6ac8066a0d280': 'the home page B strength clip',
  '8a171b432e55c83609da06b3461e893e': 'the home page B cardio still', '9c81a9c9a416592afbb930c9ea1bbb36': 'the home page B strength still',
  '7d070faa93e1bd9ab76e9cdcf0b6ee4f': 'the home page B desktop hero background (strength floor)',
  'e73021460b0e6f21694c45332ff369f1':'the first cut of the home page B cardio clip (plain loop, never use)',
  'cef16217f2497010593c27bcbe0caaef': 'the first cut of the home page B strength clip (plain loop, never use)',
  // The Wayne camp still's uncropped frame (for counsel only): in no build at all; tests/build-home-b.test.mjs also checks test-site builds.
  '0dbd5ca50cc362bedf5179ea9ee0d8cc': 'the uncropped Wayne camp frame (never use)',
};

// Every file under d.
async function walk(d) {
  const out = [];
  for (const e of await readdir(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

// Removes the preview-only files under root and returns what it removed; throws if a text file still names one.
export async function stripPreviewOnly(root) {
  const removed = [];
  for (const f of await walk(root)) {
    const rel = relative(root, f).split(sep).join('/');
    const base = rel.split('/').pop();
    if (PREVIEW_ONLY.files.includes(rel) || (rel.startsWith('_astro/') && PREVIEW_ONLY.images.some((k) => base.startsWith(`${k}.`) || base.startsWith(`${k}_`)))) {
      await rm(f);
      removed.push(rel);
    }
  }
  const named = [];
  for (const f of await walk(root)) {
    const rel = relative(root, f).split(sep).join('/');
    const raw = await readFile(f);
    const md5 = createHash('md5').update(raw).digest('hex');
    if (PREVIEW_ONLY_MD5[md5]) named.push(`${rel}: a copy of ${PREVIEW_ONLY_MD5[md5]}`);
    if (!/\.(html|js|mjs|css|json|xml|txt)$/.test(f)) continue;
    const text = raw.toString('utf8');
    for (const n of PREVIEW_ONLY.names) if (text.includes(n)) named.push(`${rel}: ${n}`);
  }
  if (named.length) throw new Error(`Real-site build references test-site-only media (counsel, 2026-12-18):\n  ${named.join('\n  ')}`);
  return removed;
}

export default function previewOnly() {
  return {
    name: 'hype-preview-only',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        if (isTestSiteBuildNode()) return;
        const removed = await stripPreviewOnly(fileURLToPath(dir));
        logger.info(`real-site build: removed test-site-only media (${removed.length} files)`);
      },
    },
  };
}
