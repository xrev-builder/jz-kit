// Files passed for the TEST SITE ONLY (counsel, 2026-12-18, a condition before any live deploy). The women-only gym
// clip and its still are passed for the test site; counsel rules on the live site after the room is confirmed against
// HYPE's real photos of the women-only gym. src/data/site.ts (womensGymMedia) only uses them in a PUBLIC_PREVIEW build.
// This step enforces it in the build itself: after a real-site build (no PUBLIC_PREVIEW) it removes the files from
// dist/ (public/ files are always copied, and the photo glob may emit the still) and fails the build if any page,
// script or stylesheet still names them. A test-site build is left as it is.
// Do not change the ledger without counsel's ruling through the Chief of Staff.
// A copy under another name is caught too (counsel, optional, 2026-12-18): any file in dist/ whose md5 is that of the
// clip or of the source still fails the build.
// Which build is which: src/lib/build-mode.mjs (PUBLIC_PREVIEW exactly "1" is the test site; anything else is not).
import { readdir, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTestSiteBuildNode } from '../src/lib/build-mode.mjs';
import { notLive, NEVER_MD5 } from '../src/data/media-approvals.mjs';

// The lists come from the media ledger, src/data/media-approvals.mjs (CTO's design, 2026-12-18): every entry not yet
// 'live' is stripped and must be named nowhere; 'live' entries ship. The never-use first cuts and uncropped frames
// (NEVER_MD5) fail a real-site build always and can never be marked live (they are not ledger entries).
// public files (path in dist/) and built image names (the key before Astro's hash: /_astro/<key>.<hash>.<ext>).
// Also any link to /home-b/ (page B's address on the test site).
const held = notLive();
export const PREVIEW_ONLY = {
  files: held.filter((m) => m.kind === 'video').map((m) => `video/${m.name}`),
  // Photos and logos alike are built as /_astro/<name>.<hash>.<ext>.
  images: held.filter((m) => m.kind !== 'video').map((m) => m.name),
  names: [...held.map((m) => m.name), '/home-b/'],
};
// md5 of each held file as counsel saw it, plus the never-use list.
export const PREVIEW_ONLY_MD5 = { ...Object.fromEntries(held.map((m) => [m.md5, m.what])), ...NEVER_MD5 };

// Every file under d.
async function walk(d) {
  const out = [];
  for (const e of await readdir(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

// Removes the preview-only files under root and returns what it removed; throws if a text file still names one.
export async function stripPreviewOnly(root) {
  const removed = [];
  for (const f of await walk(root)) {
    const rel = relative(root, f).split(sep).join('/');
    const base = rel.split('/').pop();
    if (PREVIEW_ONLY.files.includes(rel) || (rel.startsWith('_astro/') && PREVIEW_ONLY.images.some((k) => base.startsWith(`${k}.`) || base.startsWith(`${k}_`)))) {
      await rm(f);
      removed.push(rel);
    }
  }
  const named = [];
  for (const f of await walk(root)) {
    const rel = relative(root, f).split(sep).join('/');
    const raw = await readFile(f);
    const md5 = createHash('md5').update(raw).digest('hex');
    if (PREVIEW_ONLY_MD5[md5]) named.push(`${rel}: a copy of ${PREVIEW_ONLY_MD5[md5]}`);
    if (!/\.(html|js|mjs|css|json|xml|txt)$/.test(f)) continue;
    const text = raw.toString('utf8');
    for (const n of PREVIEW_ONLY.names) if (text.includes(n)) named.push(`${rel}: ${n}`);
  }
  if (named.length) throw new Error(`Real-site build references test-site-only media (counsel, 2026-12-18):\n  ${named.join('\n  ')}`);
  return removed;
}

export default function previewOnly() {
  return {
    name: 'hype-preview-only',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        if (isTestSiteBuildNode()) return;
        const removed = await stripPreviewOnly(fileURLToPath(dir));
        logger.info(`real-site build: removed test-site-only media (${removed.length} files)`);
      },
    },
  };
}
