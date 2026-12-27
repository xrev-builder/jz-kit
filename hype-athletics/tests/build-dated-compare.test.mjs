// THE MAIN TEST for programs that end themselves (Chief of Staff, 2026-12-27): what the Worker serves from ONE build on
// day D matches a fresh build made with HYPE_BUILD_DATE=D, in what a visitor reads (visible text, title, description,
// structured data), the links, which pages exist, the sitemap and llms.txt.
//   one build:   npm run build && cp -r dist /tmp/one                       (any day before D)
//   fresh build: HYPE_BUILD_DATE=D npm run build && cp -r dist /tmp/fresh-D
//   compare:     HYPE_ONE=/tmp/one HYPE_FRESH=/tmp/fresh-D HYPE_DAY=D node --test tests/build-dated-compare.test.mjs
// Skipped unless all three are set. The one build is folded here exactly as the Worker does (deploy/worker.js:
// pageOff, then fold / foldSitemap / foldLines from server/dated.mjs). Comments, <template>, <script>, <style> and
// anything inside a hidden element are not visible and are left out of the text; ld+json is compared on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { DATED_FILE, visibleOn, fold, foldSitemap, foldLines } from '../server/dated.mjs';

const ONE = process.env.HYPE_ONE, FRESH = process.env.HYPE_FRESH, DAY = process.env.HYPE_DAY;
const skip = ONE && FRESH && DAY ? false : 'set HYPE_ONE, HYPE_FRESH and HYPE_DAY (see the top of this file)';

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  return e.isDirectory() ? files(p) : [p];
});
const htmlKeys = (dir) => files(dir).map((f) => relative(dir, f).split(sep).join('/')).filter((f) => f.endsWith('.html')).sort();

// The one build as the Worker serves it on DAY: null for a page that answers 404.
function served(key, dated) {
  if (key === DATED_FILE) return null;
  const spec = dated.pages[key];
  if (spec && dated.day && DAY > dated.day && !visibleOn(spec, DAY)) return null;
  const body = readFileSync(join(ONE, key), 'utf8');
  return dated.day && DAY > dated.day ? fold(body, DAY) : body;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/g, "'");
// What a visitor reads: text and links outside hidden elements, plus the head's words and structured data.
// Comments come out FIRST, head included (Chief of Staff, 2026-12-27): a folded part is a comment that still holds a
// literal <title>, <meta> or ld+json (esc() changes only "-" and "%"), and a browser or a search engine never reads it.
export function readable(raw) {
  const html = raw.replace(/<!--[\s\S]*?-->/g, '');
  const head = {
    title: (/<title>([\s\S]*?)<\/title>/.exec(html) || [])[1] || '',
    description: (/<meta name="description" content="([^"]*)"/.exec(html) || [])[1] || '',
    ogTitle: (/<meta property="og:title" content="([^"]*)"/.exec(html) || [])[1] || '',
    ld: [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]),
  };
  const body = html
    .replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<head\b[\s\S]*?<\/head>/i, '');
  const text = []; const links = [];
  const stack = [];   // open elements: { name, hidden }
  let hiddenDepth = 0;
  const TAG = /<\/?([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g;
  for (const m of body.matchAll(TAG)) {
    if (m[3] !== undefined) { if (!hiddenDepth) text.push(decode(m[3])); continue; }
    const name = m[1].toLowerCase();
    if (m[0].startsWith('</')) {
      const i = stack.map((s) => s.name).lastIndexOf(name);
      if (i < 0) continue;
      for (const s of stack.splice(i)) if (s.hidden) hiddenDepth--;
      continue;
    }
    const attrs = m[2];
    const hidden = /(^|\s)hidden(\s|=|$|\/)/.test(attrs);
    if (!hiddenDepth && name === 'a') { const h = /\shref="([^"]*)"/.exec(attrs); if (h) links.push(decode(h[1])); }
    if (VOID.has(name) || attrs.endsWith('/')) continue;
    stack.push({ name, hidden });
    if (hidden) hiddenDepth++;
  }
  return { head, text: text.join(' ').replace(/\s+/g, ' ').trim(), links };
}

// Why the 2026-12-30 head differences were the test's, not the page's: on the served page the old title sits FIRST,
// inside a comment (folded), and the new one after it, outside. A plain regex on the raw page finds the old one; once
// comments are out there is exactly one title, the new one. Always runs (no build needed).
test('head as served: the folded old title is inside a comment before the shown one; read without comments there is one title, the day\'s', () => {
  const head = '<head><!--hd:~2026-12-29--><title>Volleyball in Dearborn Heights | HYPE Athletics</title><meta name="description" content="Old"><!--/hd-->'
    + '<!--hd:2026-12-30~--><title>Volleyball | HYPE Athletics</title><meta name="description" content="New"><!--/hd--></head><body><p>x</p></body>';
  const served = fold(head, '2026-12-30');
  assert.equal(/<title>([\s\S]*?)<\/title>/.exec(served)[1], 'Volleyball in Dearborn Heights | HYPE Athletics', 'the raw regex reads the folded copy');
  assert.ok(served.indexOf('Volleyball in Dearborn Heights') < served.indexOf('<!--hd:2026-12-30~-->'));
  assert.equal(served.replace(/<!--[\s\S]*?-->/g, '').match(/<title>/g).length, 1);
  assert.deepEqual([readable(served).head.title, readable(served).head.description], ['Volleyball | HYPE Athletics', 'New']);
  assert.deepEqual([readable(fold(head, '2026-12-29')).head.title, readable(fold(head, '2026-12-29')).head.description], ['Volleyball in Dearborn Heights | HYPE Athletics', 'Old']);
});

test(`one build served on ${DAY || 'D'} matches a fresh build made on that day`, { skip }, () => {
  assert.ok(existsSync(join(ONE, DATED_FILE)), `${ONE}/${DATED_FILE} is missing: the one build is from before this change`);
  const dated = JSON.parse(readFileSync(join(ONE, DATED_FILE), 'utf8'));
  assert.ok(dated.day < DAY || dated.day === DAY, `the one build (${dated.day}) must be from ${DAY} or before`);
  const fresh = new Set(htmlKeys(FRESH));
  const one = htmlKeys(ONE);
  const problems = [];
  // Which pages exist.
  const servedKeys = one.filter((k) => served(k, dated) !== null);
  for (const k of servedKeys) if (!fresh.has(k)) problems.push(`${k}: served by the one build, not in the fresh build`);
  for (const k of fresh) if (!one.includes(k)) problems.push(`${k}: in the fresh build, not in the one build`);
  else if (served(k, dated) === null) problems.push(`${k}: in the fresh build, but the one build answers 404`);
  // Each page both have: what a visitor reads, and the links.
  for (const k of servedKeys.filter((x) => fresh.has(x))) {
    const page = served(k, dated);
    const a = readable(page); const b = readable(readFileSync(join(FRESH, k), 'utf8'));
    // What a search engine reads: one title outside comments, the day's.
    const titles = (page.replace(/<!--[\s\S]*?-->/g, '').match(/<title>/g) || []).length;
    if (titles !== 1) problems.push(`${k}: ${titles} titles outside comments`);
    for (const part of ['title', 'description', 'ogTitle']) if (a.head[part] !== b.head[part]) problems.push(`${k}: ${part} "${a.head[part]}" vs fresh "${b.head[part]}"`);
    if (JSON.stringify(a.head.ld) !== JSON.stringify(b.head.ld)) problems.push(`${k}: structured data differs`);
    if (a.text !== b.text) {
      let i = 0; while (i < a.text.length && a.text[i] === b.text[i]) i++;
      problems.push(`${k}: text differs at "${a.text.slice(Math.max(0, i - 60), i + 60)}" vs fresh "${b.text.slice(Math.max(0, i - 60), i + 60)}"`);
    }
    if (JSON.stringify(a.links) !== JSON.stringify(b.links)) {
      const extra = a.links.filter((l) => !b.links.includes(l)); const missing = b.links.filter((l) => !a.links.includes(l));
      problems.push(`${k}: links differ (only in the one build: ${extra.slice(0, 5).join(' ')}; only in the fresh build: ${missing.slice(0, 5).join(' ')}; or their order)`);
    }
  }
  // The sitemap(s) and llms.txt.
  for (const f of files(FRESH).map((x) => relative(FRESH, x).split(sep).join('/')).filter((x) => /^sitemap.*\.xml$/.test(x))) {
    const a = foldSitemap(readFileSync(join(ONE, f), 'utf8'), dated.pages, DAY);
    const locs = (x) => [...x.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]).sort();
    const fa = locs(a), fb = locs(readFileSync(join(FRESH, f), 'utf8'));
    if (JSON.stringify(fa) !== JSON.stringify(fb)) problems.push(`${f}: only in the one build: ${fa.filter((l) => !fb.includes(l)).join(' ')}; only in the fresh build: ${fb.filter((l) => !fa.includes(l)).join(' ')}`);
  }
  const la = foldLines(readFileSync(join(ONE, 'llms.txt'), 'utf8'), dated.llms, DAY), lb = readFileSync(join(FRESH, 'llms.txt'), 'utf8');
  if (la !== lb) problems.push(`llms.txt differs:\n${la.split('\n').filter((l) => !lb.split('\n').includes(l)).map((l) => `  one: ${l}`).join('\n')}\n${lb.split('\n').filter((l) => !la.split('\n').includes(l)).map((l) => `  fresh: ${l}`).join('\n')}`);
  assert.deepEqual(problems, []);
});
