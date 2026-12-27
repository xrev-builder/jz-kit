// Internal notes never ship (Chief of Staff, 2026-12-19). The source carries notes for the people who build the site:
// names, roles, decision dates, file paths. A client's public pages must not. After every build (test site and real
// site alike) this step, in dist/:
//   - removes every HTML comment from every .html page (there are no conditional comments on this site), and
//   - reprints every inline script (a <script> with no src, of JavaScript type) without its comments, with esbuild,
//     whitespace only (no renaming, no syntax change), so it runs exactly as before.
// Bundled scripts and stylesheets are already minified by the build, without comments. JSON (ld+json) has none.
// Runs before buildStamp, so the stamp records the pages as they ship. tests/build-no-internal-notes.test.mjs checks a
// built site for any trace.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { MARKER, PAGE_MARK, LINES_MARK, DATED_FILE, validSpec, fold, foldLines } from '../server/dated.mjs';
import { BUILD_DAY } from '../src/lib/build-date.mjs';

async function walk(d) {
  const out = [];
  for (const e of await readdir(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);
const typeOf = (attrs) => ((/\stype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1] || '').toLowerCase();

// One inline script's code, without comments. Throws on code esbuild can't read (the build stops, nothing half-done).
export async function stripScript(code, attrs = '') {
  if (!code.trim()) return code;
  const r = await transform(code, {
    loader: 'js', target: 'esnext', minifyWhitespace: true, legalComments: 'none',
    ...(typeOf(attrs) === 'module' ? { format: 'esm' } : {}),
  });
  return r.code.replace(/\n$/, '');
}

// A whole page: HTML comments out (outside script, style and textarea, whose text is not markup), inline scripts
// reprinted without comments. Everything else is left byte for byte. The one kind of comment kept: the markers of the
// parts that show only on some days (server/dated.mjs MARKER; only dates, "~", "," and, once folded, escaped html that
// went through this same strip). keepMarkers false (the tests' plain strip) removes those too.
const PARTS = /(<script\b([^>]*)>)([\s\S]*?)(<\/script\s*>)|(<style\b[^>]*>[\s\S]*?<\/style\s*>|<textarea\b[^>]*>[\s\S]*?<\/textarea\s*>)|<!--[\s\S]*?-->/gi;
export async function stripPage(html, { keepMarkers = true } = {}) {
  const jobs = [];
  html.replace(PARTS, (m, open, attrs, body, close, raw) => {
    if (open !== undefined) {
      const js = !/\ssrc\s*=/i.test(attrs) && JS_TYPES.has(typeOf(attrs));
      jobs.push(js ? stripScript(body, attrs).then((b) => open + b + close) : Promise.resolve(m));
    } else jobs.push(Promise.resolve(raw !== undefined || (keepMarkers && MARKER.test(m)) ? m : ''));
    return m;
  });
  const done = await Promise.all(jobs);
  let i = 0;
  return html.replace(PARTS, () => done[i++]);
}

// One built page: its own days (a program's page, PAGE_MARK) taken off and returned, the comments stripped, then every
// dated part folded for the build day, so the file reads as a plain build of that day.
export async function finishPage(html, day) {
  const pm = PAGE_MARK.exec(html);
  // Strict (Chief of Staff, 2026-12-27): a page mark that doesn't read as one (e.g. <!--hd-page:soon-->), or a second
  // one, stops the build instead of being stripped as an ordinary comment.
  if (!pm && html.includes('<!--hd-page:')) throw new Error('dated: a page mark that does not read');
  if (pm && html.indexOf('<!--hd-page:', pm.index + 1) >= 0) throw new Error('dated: more than one page mark');
  if (pm && !validSpec(pm[1])) throw new Error(`dated: bad page spec "${pm[1]}"`);
  const stripped = await stripPage(pm ? html.replace(PAGE_MARK, '') : html);
  return { html: fold(stripped, day), spec: pm ? pm[1] : null };
}

// llms.txt: its last line lists the days of the lines that drop off (src/pages/llms.txt.ts). Taken off and returned.
export function finishLines(text, day) {
  const at = text.lastIndexOf(`\n${LINES_MARK}`);
  if (at < 0) return { text, lines: {} };
  const lines = JSON.parse(text.slice(at + 1 + LINES_MARK.length));
  for (const [k, spec] of Object.entries(lines)) if (!/^\d+$/.test(k) || !validSpec(spec)) throw new Error(`dated: bad line "${k}": "${spec}"`);
  const body = text.slice(0, at);
  return { text: foldLines(body, lines, day), lines };
}

export default function stripComments() {
  return {
    name: 'hype-strip-comments',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        let n = 0;
        const pages = {};
        for (const f of (await walk(root)).filter((p) => p.endsWith('.html'))) {
          const before = await readFile(f, 'utf8');
          const { html: after, spec } = await finishPage(before, BUILD_DAY);
          if (spec !== null && spec !== '~') pages[relative(root, f).split(sep).join('/')] = spec;
          if (after !== before) { await writeFile(f, after); n++; }
        }
        let llms = {};
        const lf = join(root, 'llms.txt');
        try {
          const t = await readFile(lf, 'utf8');
          const r = finishLines(t, BUILD_DAY);
          llms = r.lines;
          if (r.text !== t) await writeFile(lf, r.text);
        } catch (e) { if (e && e.code !== 'ENOENT') throw e; }
        // Read by the Worker (deploy/worker.js), never served.
        await writeFile(join(root, DATED_FILE), JSON.stringify({ day: BUILD_DAY, pages, llms }));
        logger.info(`internal notes stripped from ${n} pages; ${Object.keys(pages).length} pages and ${Object.keys(llms).length} llms.txt lines end by themselves`);
      },
    },
  };
}
