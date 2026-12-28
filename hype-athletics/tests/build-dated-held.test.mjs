// Folded parts ship in the page source (CTO, 2026-12-27): prove no held-back text sits in one. On a REAL-SITE build
// (HYPE_BUILD=live after a build; skipped otherwise), every folded part, nested ones too, read back:
//   1. no New Year offer wording or price (server/abc.js NEW_YEAR_2027, and the legal reviewer's New Year wording files);
//   2. no link to a program or event page that isn't published on the build day (a page in dist/, and if it has days in
//      _dated.json, one of them is on or before the build day);
//   3. no dollar amount, heading or program link text that the build doesn't already show somewhere in plain view
//      (outside every comment) on the build day.
// A folded part only holds words for days from the build day on (segs/when start there), so what it holds must already
// be public.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { DATED_FILE, unesc } from '../server/dated.mjs';
import { NEW_YEAR_OFFERS } from '../server/abc.js';

const DIST = process.env.HYPE_DIST || 'dist';
const skip = process.env.HYPE_BUILD === 'live' && existsSync(join(DIST, DATED_FILE)) ? false : 'set HYPE_BUILD=live after a real-site build';
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const FOLDED = /<!--hd:[0-9~,-]*?\|([^-]*)-->/g;
// Every folded part's html, read back, nested ones too.
function foldedParts(html) {
  const out = [];
  const todo = [html];
  while (todo.length) for (const m of todo.pop().matchAll(FOLDED)) { const h = unesc(m[1]); out.push(h); todo.push(h); }
  return out;
}
const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const textOf = (html) => decode(html.replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const norm = (s) => s.replace(/[’‘]/g, "'").toLowerCase();

test('folded parts on a real-site build hold nothing held back: no New Year offer, no unpublished page, nothing not already shown', { skip }, () => {
  const dated = JSON.parse(readFileSync(join(DIST, DATED_FILE), 'utf8'));
  const keys = files(DIST).map((f) => relative(DIST, f).split(sep).join('/'));
  const html = keys.filter((k) => k.endsWith('.html'));
  const pages = Object.fromEntries(html.map((k) => [k, readFileSync(join(DIST, k), 'utf8')]));
  // What the build shows in plain view on its day: every page with every comment taken out.
  const plain = norm(html.map((k) => textOf(pages[k].replace(/<!--[\s\S]*?-->/g, ''))).join(' \n '));
  const published = (key) => {
    if (!keys.includes(key)) return false;
    const spec = dated.pages[key];
    return !spec || spec.split(',').some((r) => { const a = r.split('~')[0]; return !a || a <= dated.day; });
  };
  // New Year: the offer's own words and amounts, and the legal reviewer's wording files (lines of some length).
  const ny = NEW_YEAR_OFFERS.flatMap((offer) => [offer.title, ...offer.finePrint, ...Object.values(offer.offers).flat().map((o) => o.priceLine).filter(Boolean)]);
  for (const f of ['new-year-2027-home-banner-wording.txt', 'new-year-2027-wayne-home-banner-wording.txt','new-year-2027-join-fallback-card-wording.txt']) {
    ny.push(...readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.length >= 20));
  }
  const problems = []; let parts = 0;
  for (const k of html) {
    for (const part of foldedParts(pages[k])) {
      parts++;
      const t = norm(textOf(part));
      if (/new year/.test(t)) problems.push(`${k}: "New Year" in a folded part`);
      for (const line of ny) if (t.includes(norm(textOf(line)))) problems.push(`${k}: New Year wording "${line.slice(0, 50)}"`);
      for (const m of part.matchAll(/\shref="(\/(?:programs|events)\/[^"#?]*)"/g)) {
        const key = `${m[1].replace(/^\/+/, '')}${m[1].endsWith('/') ? 'index.html' : ''}`;
        if (!published(key)) problems.push(`${k}: link to ${m[1]}, not published on ${dated.day}`);
      }
      for (const m of t.matchAll(/\$\d[\d,]*(?:\.\d\d)?/g)) if (!plain.includes(m[0])) problems.push(`${k}: ${m[0]} is not shown anywhere on ${dated.day}`);
      for (const m of part.matchAll(/<(h[1-4])\b[^>]*>([\s\S]*?)<\/\1>|<a\b[^>]*href="\/programs\/[a-z0-9-]+\/"[^>]*>([\s\S]*?)<\/a>/g)) {
        const words = norm(textOf(m[2] || m[3] || ''));
        if (words && !plain.includes(words)) problems.push(`${k}: "${words.slice(0, 60)}" is not shown anywhere on ${dated.day}`);
      }
    }
  }
  console.log(`folded parts checked: ${parts} on ${html.length} pages`);
  assert.deepEqual([...new Set(problems)], []);
});
