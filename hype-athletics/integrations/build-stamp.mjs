// Build stamp (technical reviewer, 2026-12-19, points 1 and 2 of both reviews): ties dist/ to the source it was built
// from, so the live deploy (deploy/deploy-live.py) can refuse a dist/ built from anything but the commit it deploys.
// Writes .astro/build-stamp.json (outside dist/, like og-sources.json):
//   commit     HYPE_BUILD_ID if set (a clean export without .git), else git HEAD; '' when neither is known
//   clean      ONLY from a real git status, untracked files included (--untracked-files=normal); false without git.
//              HYPE_BUILD_ID never makes a build clean.
//   sourceHash sha256 over every source file of the project as the build saw it (sourceHash below). deploy-live.py
//              recomputes it from `git archive <commit>` in the real repo and refuses on any difference: that, not
//              the commit name, proves which source made dist/.
//   preview    true for a test-site build (src/lib/build-mode.mjs isTestSiteBuildNode, the one reader of the setting)
//   builtAt    when the build finished (ISO); the live deploy refuses a release built more than 48 hours earlier
//   buildDate  HYPE_BUILD_DATE as given ('' when unset)
//   privacyDate the /privacy/ effective day the build used (src/lib/privacy-date.mjs); deploy-live refuses ''
//   joinOnline true for a joining-on build (PUBLIC_JOIN_ONLINE=1, src/lib/build-mode.mjs isJoinOnlineBuildNode):
//              Join buttons go to /join/. deploy-live.py takes it only with `release --joining-on`, and refuses
//              it on stage, cutover and a release without the flag
//   termsVersion the key-terms wording version the build's /join/ page carries (server/join-flow.mjs termsVersion);
//              deploy-live.py --joining-on refuses unless it equals the code's and the live Worker's
//   files      every file in dist/, path -> sha256, as the build left it
// Listed LAST in astro.config.mjs, so it runs after every build:done step that changes dist/. It writes only
// .astro/build-stamp.json.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTestSiteBuildNode, isJoinOnlineBuildNode } from '../src/lib/build-mode.mjs';
import { termsVersion } from '../server/join-flow.mjs';
import { effectiveDay } from '../src/lib/privacy-date.mjs';

// The privacy page's effective day as the build used it ('' on a test-site build with none set). Never throws here:
// the page itself already failed a real-site build with no date.
const privacyDay = (testSite) => { try { return effectiveDay(testSite); } catch { return ''; } };

const HASH_RE = /^[0-9a-f]{40}$/;
// Never source: what .gitignore keeps out (node_modules, dist, .astro, Python's cache, editor leftovers) and git itself.
// deploy/deploy-live.py SKIP_DIRS and SKIP_FILE are the same lists.
export const SKIP_DIRS = new Set(['node_modules', 'dist', '.astro', '.git', '__pycache__']);
export const SKIP_FILE = (name) => name === '.DS_Store' || name.endsWith('.bak');

const git = (run, root, args) => String(run('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));

export function commitOf(root, env = process.env, run = execFileSync) {
  const given = String(env.HYPE_BUILD_ID || '').trim().toLowerCase();
  let head = '', clean = false;
  try {
    head = git(run, root, ['rev-parse', 'HEAD']).trim().toLowerCase();
    clean = !git(run, root, ['status', '--porcelain', '--untracked-files=normal', '--', '.']).trim();
  } catch {
    head = ''; clean = false;   // no git (a clean export): clean stays false; the source hash is the proof
  }
  if (given) return { commit: HASH_RE.test(given) ? given : '', clean: clean && given === head };
  return { commit: HASH_RE.test(head) ? head : '', clean: clean && HASH_RE.test(head) };
}

async function walk(dir, out = [], skipDirs = null) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!skipDirs || !skipDirs.has(e.name)) await walk(p, out, skipDirs); }
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

export async function fileRecord(dist) {
  const files = {};
  for (const p of (await walk(dist)).sort()) files[relative(dist, p).split(sep).join('/')] = sha(await readFile(p));
  return files;
}

// One line per source file, "path<TAB>sha256\n", sorted by path, then sha256 of the whole text. deploy-live.py
// source_hash builds the same text from git archive.
export const hashLines = (rec) => sha(Object.keys(rec).sort().map((k) => `${k}\t${rec[k]}\n`).join(''));

export async function sourceHash(root) {
  const rec = {};
  for (const p of await walk(root, [], SKIP_DIRS)) {
    const rel = relative(root, p).split(sep).join('/');
    if (!SKIP_FILE(rel.split('/').pop())) rec[rel] = sha(await readFile(p));
  }
  return hashLines(rec);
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
          commit, clean, sourceHash: await sourceHash(root), preview: isTestSiteBuildNode(), builtAt: new Date().toISOString(),
          buildDate: String(process.env.HYPE_BUILD_DATE || ''), privacyDate: privacyDay(isTestSiteBuildNode()),
          joinOnline: isJoinOnlineBuildNode(), termsVersion: await termsVersion(),
          files: await fileRecord(dist),
        };
        await mkdir(join(root, '.astro'), { recursive: true });
        await writeFile(join(root, '.astro', 'build-stamp.json'), JSON.stringify(stamp, null, 1) + '\n');
        logger.info(`build stamp: ${commit || 'no commit'}${clean ? '' : ' (not git-clean)'}, ${Object.keys(stamp.files).length} files`);
      },
    },
  };
}
