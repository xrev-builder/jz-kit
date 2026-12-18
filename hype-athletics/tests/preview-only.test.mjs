// Test-site-only media (counsel, 2026-12-18): integrations/preview-only.mjs removes the women-only gym clip and still
// from a real-site dist/ and fails the build if anything still names them. Run on a small fake dist/ in a temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import previewOnly, { stripPreviewOnly, PREVIEW_ONLY } from '../integrations/preview-only.mjs';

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
  '_astro/dh-courts.QwE.jpg': 'courts',
  '_astro/page.Hash.css': '.a{}',
};

test('the list: the clip and the still, nothing else', () => {
  assert.deepEqual(PREVIEW_ONLY, { files: ['video/womens-gym.mp4'], images: ['dh-womens-gym'], names: ['womens-gym.mp4', 'dh-womens-gym'] });
});

test('real-site dist: the clip and every built size of the still are removed; other files stay', async () => {
  const root = await fakeDist(BASE);
  try {
    const removed = (await stripPreviewOnly(root)).sort();
    assert.deepEqual(removed, ['_astro/dh-womens-gym.AbC123.jpg', '_astro/dh-womens-gym.AbC123_Z1x9.webp', 'video/womens-gym.mp4']);
    assert.ok(existsSync(join(root, 'video/hero-mobile.mp4')));
    assert.ok(existsSync(join(root, '_astro/dh-courts.QwE.jpg')));
    assert.deepEqual((await readdir(join(root, 'video'))).sort(), ['hero-mobile.mp4']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('real-site dist: a page, script or stylesheet that still names the clip or the still fails the build', async () => {
  for (const [file, body] of [['facilities/index.html', '<video data-src="/video/womens-gym.mp4">'], ['_astro/x.js', '"/_astro/dh-womens-gym.AbC.webp"'], ['_astro/y.css', 'url(/_astro/dh-womens-gym.a.jpg)']]) {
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
    assert.ok(existsSync(join(root, 'video/womens-gym.mp4')), 'removed from a test-site build');
    delete process.env.PUBLIC_PREVIEW;
    await hook({ dir: new URL(`file://${root}/`), logger });
    assert.ok(!existsSync(join(root, 'video/womens-gym.mp4')), 'kept in a real-site build');
    assert.ok(!existsSync(join(root, '_astro/dh-womens-gym.AbC123.jpg')));
  } finally {
    if (was === undefined) delete process.env.PUBLIC_PREVIEW; else process.env.PUBLIC_PREVIEW = was;
    await rm(root, { recursive: true, force: true });
  }
});

test('astro.config runs the step', () => {
  const cfg = readFileSync(new URL('../astro.config.mjs', import.meta.url), 'utf8');
  assert.match(cfg, /import previewOnly from '\.\/integrations\/preview-only\.mjs';/);
  assert.match(cfg, /integrations: \[[^\n]*previewOnly\(\)\]/);
});
