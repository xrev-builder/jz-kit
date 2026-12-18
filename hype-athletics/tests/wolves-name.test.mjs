// The soccer program's name is "Wolves HYPE Soccer" (Jamal, 2026-12-18, from HYPE's feedback; General Counsel PASS on
// every surface). The page address /hype-wolves-soccer/, the LeagueApps tryout link and "Michigan Wolves" (the partner
// club) stay as they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('Wolves HYPE Soccer: the old order "HYPE Wolves" appears nowhere in src/', () => {
  const files = [];
  const walk = (d) => { for (const n of readdirSync(join(ROOT, d))) { const p = join(d, n); if (statSync(join(ROOT, p)).isDirectory()) walk(p); else if (/\.(astro|ts|mjs|js|json|md|txt)$/.test(n)) files.push(p); } };
  walk('src');
  assert.ok(files.length > 10);
  for (const f of files) assert.ok(!/HYPE Wolves/i.test(read(f)), `${f} still says HYPE Wolves`);
});

test('Wolves HYPE Soccer: page title, search title, menu, program card and home card', () => {
  const page = read('src/pages/hype-wolves-soccer.astro');
  assert.match(page, /title="Wolves HYPE Soccer" seoTitle="Wolves HYPE Travel Soccer \(Michigan Wolves\)" description="Wolves HYPE travel soccer with Michigan Wolves:/);
  assert.match(page, /https:\/\/hypedearborn\.leagueapps\.com\/events\/5018229-hype-wolves-soccer-tryouts/);   // the listing's own address, unchanged
  assert.match(read('src/data/nav.ts'), /\{ label: 'Wolves HYPE Soccer', href: '\/hype-wolves-soccer\/' \}/);
  assert.match(read('src/pages/programs/index.astro'), /<a href="\/hype-wolves-soccer\/"[^>]*><span class="display h3">Wolves HYPE Soccer<\/span>/);
  assert.match(read('src/components/HomePage.astro'), /<h3 class="display h2">Wolves HYPE<\/h3>/);
});
