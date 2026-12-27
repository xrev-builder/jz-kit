// iPhone zoom (Jamal, 2026-12-18: "it keeps auto zooming" on the home page tour). Double-tap zoom is off site-wide
// (touch-action: manipulation on html); pinch zoom must stay, so the viewport meta never gets maximum-scale or
// user-scalable. Form fields stay at 16px or more, so iOS does not zoom when one gets focus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readShipped } from './built-page.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const files = (dir, ext) => {
  const out = [];
  for (const e of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...files(p, ext));
    else if (ext.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
};
const SRC = files('src', ['.astro', '.css', '.ts', '.mjs', '.js']);

test('html has touch-action: manipulation (no double-tap zoom; pan and pinch zoom stay)', () => {
  const css = stripComments(read('src/styles/global.css'));
  const html = (css.match(/(^|\n)html \{([^}]*)\}/) || [])[2];
  assert.ok(html, 'no html rule in global.css');
  assert.match(html, /touch-action:\s*manipulation;/);
});

test('the tour stage keeps vertical scroll and pinch zoom, and gives a sideways swipe to the script', () => {
  const tour = stripComments(read('src/components/FacilityTour.astro'));
  const stage = (tour.match(/\.stage \{([^}]*)\}/) || [])[1];
  // Two lines, in this order (CTO, 2026-12-18): a browser that does not know pinch-zoom drops the second and keeps
  // pan-y, instead of falling back to manipulation from html.
  const lines = [...stage.matchAll(/touch-action:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.deepEqual(lines, ['pan-y', 'pan-y pinch-zoom']);
});

test('no other touch-action in the source: nothing turns pinch zoom or panning off', () => {
  const found = [];
  for (const f of SRC) {
    for (const m of stripComments(read(f)).matchAll(/touch-action:\s*([^;}"']+)/g)) found.push(`${f}: ${m[1].trim()}`);
  }
  assert.deepEqual(found.sort(), ['src/components/FacilityTour.astro: pan-y', 'src/components/FacilityTour.astro: pan-y pinch-zoom', 'src/styles/global.css: manipulation']);
});

test('viewport meta: device width, scale 1, no maximum-scale, no user-scalable', () => {
  const metas = [];
  for (const f of SRC) for (const m of read(f).matchAll(/<meta[^>]*name="viewport"[^>]*>/g)) metas.push([f, m[0]]);
  assert.ok(metas.length >= 1, 'no viewport meta');
  for (const [f, m] of metas) {
    assert.match(m, /width=device-width/, f);
    assert.match(m, /initial-scale=1\b/, f);
    assert.ok(!/maximum-scale|minimum-scale|user-scalable/i.test(m), `${f}: ${m}`);
  }
});

test('form fields are 16px or more on every screen (iOS zooms on focus under 16px)', () => {
  const css = stripComments(read('src/styles/global.css'));
  assert.match(css, /--t-16:\s*1rem;/);
  const rule = (css.match(/\.input, \.select, \.textarea \{([^}]*)\}/) || [])[1];
  assert.match(rule, /font-size:\s*var\(--t-16\);/);
  // No page or component sets a smaller size on a field afterwards.
  // Under 16px: var(--t-0 .. --t-15), 0-15.x px, or a rem under 1 (.875rem, 0.875rem). 1.125rem and --t-25 pass.
  const small = /var\(--t-(1[0-5]|[0-9])\)|(^|[^0-9.])(1[0-5]|[0-9])(\.[0-9]+)?px|(^|[^0-9])0?\.[0-9]+rem/;
  const bad = [];
  for (const f of SRC.filter((p) => /\.(astro|css)$/.test(p))) {
    const s = stripComments(read(f));
    for (const m of s.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const [sel, body] = [m[1], m[2]];
      if (!/(^|[\s,.(:])(input|select|textarea|\.input|\.select|\.textarea)\b/.test(sel)) continue;
      const fs = (body.match(/font-size:\s*([^;]+)/) || [])[1];
      if (fs && small.test(fs)) bad.push(`${f}: ${sel.trim()} { font-size: ${fs} }`);
    }
  }
  assert.deepEqual(bad, []);
});

// After a build only: every page's viewport meta, and the built CSS carries the rule.
const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
test('built site: no page limits zoom, and the CSS turns off double-tap zoom', { skip: !MODE && 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' }, () => {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  const all = walk(DIST);
  const pages = all.filter((p) => p.endsWith('.html'));
  assert.ok(pages.length > 10, `only ${pages.length} pages built`);
  for (const p of pages) {
    const m = (readShipped(p).match(/<meta[^>]*name="viewport"[^>]*>/) || [])[0];
    if (m) assert.ok(!/maximum-scale|user-scalable/i.test(m), `${p}: ${m}`);
  }
  const css = all.filter((p) => p.endsWith('.css')).map((p) => readShipped(p)).join('\n')
    + pages.filter((p) => existsSync(p)).map((p) => (readShipped(p).match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('')).join('');
  assert.match(css, /touch-action:\s*manipulation/);
});
