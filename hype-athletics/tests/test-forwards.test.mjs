// /home-b/ forwards to / on the test site only (integrations/test-forwards.mjs; page B became the home page, 2026-12-18).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import testForwards, { TEST_FORWARDS, withForwards } from '../integrations/test-forwards.mjs';

test('the forwards: /home-b/ and /home-b to /, 301, added once', () => {
  assert.deepEqual(TEST_FORWARDS.map((f) => [...f]), [['/home-b/', '/'], ['/home-b', '/']]);
  const once = withForwards('/blog/ / 301\n');
  assert.match(once, /^\/home-b\/\s+\/\s+301$/m);
  assert.match(once, /^\/home-b\s+\/\s+301$/m);
  assert.equal(withForwards(once), once, 'added twice');
  assert.ok(once.startsWith('/blog/ / 301\n'), 'the existing lines changed');
});

test('the build step: adds them in a PUBLIC_PREVIEW build only; a real-site build\'s _redirects never names /home-b/', async () => {
  const hook = testForwards().hooks['astro:build:done'];
  const was = process.env.PUBLIC_PREVIEW;
  try {
    for (const [v, want] of [['1', true], [undefined, false], ['true', false], ['0', false]]) {
      const root = await mkdtemp(join(tmpdir(), 'hype-forwards-'));
      try {
        await writeFile(join(root, '_redirects'), '/blog/ / 301\n');
        if (v === undefined) delete process.env.PUBLIC_PREVIEW; else process.env.PUBLIC_PREVIEW = v;
        await hook({ dir: new URL(`file://${root}/`) });
        assert.equal((await readFile(join(root, '_redirects'), 'utf8')).includes('/home-b'), want, `PUBLIC_PREVIEW=${JSON.stringify(v)}`);
      } finally { await rm(root, { recursive: true, force: true }); }
    }
  } finally { if (was === undefined) delete process.env.PUBLIC_PREVIEW; else process.env.PUBLIC_PREVIEW = was; }
});

test('astro.config runs the step, before previewOnly and stripComments (the steps that change dist/ after it: previewOnly removes test-site-only media, stripComments removes comments from the pages; buildStamp, which writes nothing into dist/, follows them), and public/_redirects (both builds) does not name /home-b/', () => {
  const cfg = readFileSync(new URL('../astro.config.mjs', import.meta.url), 'utf8');
  assert.match(cfg, /import testForwards from '\.\/integrations\/test-forwards\.mjs';/);
  assert.match(cfg, /integrations: \[[^\n]*testForwards\(\), previewOnly\(\), stripComments\(\), buildStamp\(\)\]/);
  assert.ok(!readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8').includes('home-b'));
});
