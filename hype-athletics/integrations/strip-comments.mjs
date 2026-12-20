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
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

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
// reprinted without comments. Everything else is left byte for byte.
const PARTS = /(<script\b([^>]*)>)([\s\S]*?)(<\/script\s*>)|(<style\b[^>]*>[\s\S]*?<\/style\s*>|<textarea\b[^>]*>[\s\S]*?<\/textarea\s*>)|<!--[\s\S]*?-->/gi;
export async function stripPage(html) {
  const jobs = [];
  html.replace(PARTS, (m, open, attrs, body, close, raw) => {
    if (open !== undefined) {
      const js = !/\ssrc\s*=/i.test(attrs) && JS_TYPES.has(typeOf(attrs));
      jobs.push(js ? stripScript(body, attrs).then((b) => open + b + close) : Promise.resolve(m));
    } else jobs.push(Promise.resolve(raw !== undefined ? m : ''));
    return m;
  });
  const done = await Promise.all(jobs);
  let i = 0;
  return html.replace(PARTS, () => done[i++]);
}

export default function stripComments() {
  return {
    name: 'hype-strip-comments',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        let n = 0;
        for (const f of (await walk(fileURLToPath(dir))).filter((p) => p.endsWith('.html'))) {
          const before = await readFile(f, 'utf8');
          const after = await stripPage(before);
          if (after !== before) { await writeFile(f, after); n++; }
        }
        logger.info(`internal notes stripped from ${n} pages`);
      },
    },
  };
}
