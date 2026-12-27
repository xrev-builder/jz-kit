// Which program pages a build must have, from the program data and the build's own day (CTO, 2026-12-27): dated
// programs drop off the site the day after they end (src/data/programs.ts isCurrent), so a fixed "at least 20 program
// pages" started failing as winter camps ended. The built tests compare with the programs the data says are current
// on the day the build used, never a number lowered by hand. Not a test file itself.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const OG = new URL('../.astro/og-sources.json', import.meta.url);

// The day the build used for page content (integrations/og-images.mjs records BUILD_DAY), after proving the record is
// from the dist/ under test.
export function buildDayOf(dist) {
  assert.ok(existsSync(OG), '.astro/og-sources.json is missing: build first');
  const rec = JSON.parse(readFileSync(OG, 'utf8'));
  assert.equal(resolve(rec.dist).replace(/\/$/, ''), resolve(dist), 'the record is from another build folder');
  assert.match(String(rec.buildDate), /^\d{4}-\d{2}-\d{2}$/, 'the build did not record its day');
  return rec.buildDate;
}

// The same rule as src/data/programs.ts isCurrent (a test keeps the two equal), on a given day.
// (2026-12-27: the rule is written once, as untilOf and isCurrentOn; isCurrent is isCurrentOn on the build day.)
export const CURRENT_RULE = "export const untilOf = (p: Program): string | null => (p.ongoing || !p.end ? null : p.end);\nexport function isCurrentOn(p: Program, day: string) {\n  const u = untilOf(p);\n  return u === null || day <= u;\n}";
export const currentOn = (p, day) => Boolean(p.ongoing || !p.end || day <= p.end);

export async function loadPrograms() {
  const { createServer } = await import('vite');
  const vite = await createServer({ logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
  try { return (await vite.ssrLoadModule('/src/data/programs.ts')).programs; } finally { await vite.close(); }
}

// { day, current, ended }: the slugs whose pages this build must have, and the ones it must not (ended before its day).
export async function programPagesOf(dist) {
  const day = buildDayOf(dist);
  const programs = await loadPrograms();
  const src = readFileSync(new URL('../src/data/programs.ts', import.meta.url), 'utf8');
  assert.ok(src.includes(CURRENT_RULE), 'src/data/programs.ts isCurrent changed: update tests/build-programs-of.mjs currentOn to match');
  const current = programs.filter((p) => currentOn(p, day)).map((p) => p.slug).sort();
  const ended = programs.filter((p) => !currentOn(p, day)).map((p) => p.slug).sort();
  // Sanity, from the data too: every ongoing program is current on any day, so the list is never empty by accident.
  const ongoing = programs.filter((p) => p.ongoing).map((p) => p.slug);
  assert.ok(ongoing.length > 0 && ongoing.every((s) => current.includes(s)), 'the ongoing programs are not all current');
  return { day, current, ended, programs };
}
