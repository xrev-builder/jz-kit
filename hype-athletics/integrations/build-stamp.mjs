// Build stamp (technical reviewer, 2026-12-19, point 2): ties dist/ to the commit it was built from, so the live
// deploy (deploy/deploy-live.py) can refuse a dist/ that is older than HEAD or was changed after the build.
// Writes .astro/build-stamp.json (outside dist/, like og-sources.json):
//   commit   HYPE_BUILD_ID if set (a clean export without .git), else git HEAD; '' when neither is known
//   clean    true when HYPE_BUILD_ID was given, or the tracked files had no uncommitted changes at build time
//   preview  true for a test-site build (src/lib/build-mode.mjs isTestSiteBuildNode, the one reader of the setting)
//   builtAt  when the build finished (ISO); the live deploy refuses a release built more than 48 hours earlier
//   buildDate HYPE_BUILD_DATE as given ('' when unset)
//   files    every file in dist/, path -> sha256, as the build left it
// Listed LAST in astro.config.mjs, so it runs after every other build:done step that writes to dist/.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTestSiteBuildNode } from '../src/lib/build-mode.mjs';

const HASH_RE = /^[0-9a-f]{40}$/;

export function commitOf(root, env = process.env, run = execFileSync) {
  const given = String(env.HYPE_BUILD_ID || '').trim().toLowerCase();
  if (given) return { commit: HASH_RE.test(given) ? given : '', clean: HASH_RE.test(given) };
  try {
    const head = String(run('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })).trim().toLowerCase();
    const dirty = String(run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' })).trim();
    return { commit: HASH_RE.test(head) ? head : '', clean: !dirty };
  } catch {
    return { commit: '', clean: false };
  }
}

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

export async function fileRecord(dist) {
  const files = {};
  for (const p of (await walk(dist)).sort()) {
    files[relative(dist, p).split(sep).join('/')] = createHash('sha256').update(await readFile(p)).digest('hex');
  }
  return files;
}

export default function buildStamp() {
  return {
    name: 'build-stamp',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const dist = fileURLToPath(dir);
        const root = fileURLToPath(new URL('../', import.meta.url));
        const { commit, clean } = commitOf(root);
        const stamp = {
          commit, clean, preview: isTestSiteBuildNode(), builtAt: new Date().toISOString(),
          buildDate: String(process.env.HYPE_BUILD_DATE || ''), files: await fileRecord(dist),
        };
        await mkdir(join(root, '.astro'), { recursive: true });
        await writeFile(join(root, '.astro', 'build-stamp.json'), JSON.stringify(stamp, null, 1) + '\n');
        logger.info(`build stamp: ${commit || 'no commit'}${clean ? '' : ' (uncommitted changes)'}, ${Object.keys(stamp.files).length} files`);
      },
    },
  };
}
