// Forwards that exist on the test site only. /home-b/ was home page B's address there (never on the real site); page B
// became the home page (Jamal, 2026-12-18), so a test-site build answers it with a 301 to / (go-live plan, section 2).
// Cloudflare Pages reads dist/_redirects; this appends the lines after the build. A real-site build is left alone, so
// its _redirects never names /home-b/ (integrations/preview-only.mjs fails a real-site build that does).
// Which build is which: src/lib/build-mode.mjs (PUBLIC_PREVIEW exactly "1" is the test site; anything else is not).
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTestSiteBuildNode } from '../src/lib/build-mode.mjs';

export const TEST_FORWARDS = Object.freeze([['/home-b/', '/'], ['/home-b', '/']]);

// The _redirects text with the test-site forwards added once (none added twice).
export function withForwards(text) {
  const lines = text.endsWith('\n') || !text ? text : `${text}\n`;
  const add = TEST_FORWARDS.filter(([from]) => !new RegExp(`^${from.replace(/[/]/g, '\\/')}\\s`, 'm').test(lines))
    .map(([from, to]) => `${from.padEnd(30)} ${to.padEnd(23)} 301\n`).join('');
  return lines + add;
}

export default function testForwards() {
  return {
    name: 'hype-test-forwards',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        if (!isTestSiteBuildNode()) return;
        const f = join(fileURLToPath(dir), '_redirects');
        let text = '';
        try { text = await readFile(f, 'utf8'); } catch { text = ''; }
        await writeFile(f, withForwards(text));
      },
    },
  };
}
