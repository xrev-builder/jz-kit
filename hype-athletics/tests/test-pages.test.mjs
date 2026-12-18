// Test-site-only pages (CTO, 2026-12-18): kept out of src/pages and added by integrations/test-pages.mjs only in a
// test-site build, so a real-site build's inputs never include them (a page in src/pages with no paths still renamed
// the real site's shared stylesheets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import testPages, { TEST_PAGES } from '../integrations/test-pages.mjs';

const ROOT = new URL('../', import.meta.url);
const files = (d) => readdirSync(new URL(d, ROOT), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}${e.name}/`) : [`${d}${e.name}`]));

test('no file under src/pages names home-b (by path or content)', () => {
  const all = files('src/pages/');
  assert.ok(all.length > 20, `only ${all.length} files under src/pages`);
  assert.deepEqual(all.filter((p) => p.includes('home-b') || readFileSync(new URL(p, ROOT), 'utf8').includes('home-b')), []);
});

test('the list: /home-b from src/test-pages/home-b.astro, which exists and renders home page B', () => {
  assert.deepEqual({ ...TEST_PAGES }, { '/home-b': './src/test-pages/home-b.astro' });
  for (const f of Object.values(TEST_PAGES)) assert.ok(existsSync(new URL(f, ROOT)), f);
  // Home page B, with its own desktop parts in HomePage's "hero-b" slot: the hero wall and the tour's tall-slide styles.
  const pageB = readFileSync(new URL('src/test-pages/home-b.astro', ROOT), 'utf8');
  const slot = (pageB.match(/<HomePage variant="b">([\s\S]*?)<\/HomePage>/) || [])[1];
  assert.ok(slot !== undefined, 'home-b.astro does not render <HomePage variant="b">');
  assert.match(slot, /<Fragment slot="hero-b">[\s\S]*<HeroWall\b[^>]*\/>[\s\S]*<TourTall\s*\/>[\s\S]*<HomeDesk\s*\/>[\s\S]*<\/Fragment>/);
});

test('the routes are injected in a test-site build only (PUBLIC_PREVIEW exactly "1")', () => {
  const hook = testPages().hooks['astro:config:setup'];
  const was = process.env.PUBLIC_PREVIEW;
  try {
    for (const [v, want] of [['1', true], [undefined, false], ['', false], ['0', false], ['true', false], ['TRUE', false]]) {
      if (v === undefined) delete process.env.PUBLIC_PREVIEW; else process.env.PUBLIC_PREVIEW = v;
      const got = [];
      hook({ injectRoute: (r) => got.push(r) });
      assert.deepEqual(got, want ? [{ pattern: '/home-b', entrypoint: './src/test-pages/home-b.astro' }] : [], `PUBLIC_PREVIEW=${JSON.stringify(v)}`);
    }
  } finally { if (was === undefined) delete process.env.PUBLIC_PREVIEW; else process.env.PUBLIC_PREVIEW = was; }
});

test('astro.config runs the step', () => {
  const cfg = readFileSync(new URL('astro.config.mjs', ROOT), 'utf8');
  assert.match(cfg, /import testPages from '\.\/integrations\/test-pages\.mjs';/);
  assert.match(cfg, /integrations: \[testPages\(\), /);
});
