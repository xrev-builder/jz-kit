// Page B's old test-site route is retired (2026-12-18: page B is the home page). integrations/test-pages.mjs and
// src/test-pages/home-b.astro wait to be deleted; until then this checks nothing runs or links them, and that no file
// under src/pages names home-b.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const walk = (u) => readdirSync(u, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(`${e.name}/`, u)) : [new URL(e.name, u)]));

test('no file under src/pages names home-b (by path or content)', () => {
  const hits = walk(new URL('src/pages/', ROOT)).filter((u) => u.pathname.includes('home-b') || readFileSync(u, 'utf8').includes('home-b'));
  assert.deepEqual(hits.map((u) => u.pathname), []);
});

test('the retired route: astro.config.mjs no longer runs integrations/test-pages.mjs; no source imports it or src/test-pages/', () => {
  const cfg = readFileSync(new URL('astro.config.mjs', ROOT), 'utf8');
  assert.ok(!/test-pages/.test(cfg), 'astro.config.mjs still names test-pages');
  const src = walk(new URL('src/', ROOT)).filter((u) => !u.pathname.includes('/src/test-pages/'));
  const users = src.filter((u) => /\.(astro|ts|mjs|js)$/.test(u.pathname) && /test-pages/.test(readFileSync(u, 'utf8').replace(/\/\/.*$/gm, '')));
  assert.deepEqual(users.map((u) => u.pathname), []);
});
