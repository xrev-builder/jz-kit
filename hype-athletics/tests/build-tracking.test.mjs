// Tracking, checked on a BUILT site (dist/). Run after a build, naming which build it is:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-tracking.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-tracking.test.mjs
// Without HYPE_BUILD (plain `npm test`) these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readShipped } from './built-page.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;
const files = (dir, ext) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  return e.isDirectory() ? files(p, ext) : (ext.some((x) => e.name.endsWith(x)) ? [p] : []);
});

// Ruling A: user_data appears in the built code only as its own push ({user_data: x}) and its clear
// ({user_data: undefined}, which a minifier writes as void 0); never as a key inside an event's parameters.
test('built JS: user_data only as its own data-layer message and its clear, never in event parameters', { skip }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  let seen = 0;
  for (const f of files(DIST, ['.js', '.mjs', '.html'])) {
    const text = readShipped(f);
    for (const m of text.matchAll(/(?<![\w$])user_data/g)) {   // not ad_user_data or consent_ad_user_data
      seen++;
      const around = text.slice(Math.max(0, m.index - 1), m.index + 40);
      assert.match(around, /^\{user_data:\s*(void 0|undefined|[A-Za-z_$][\w$]*)\s*\}/, `${f}: ${around}`);
    }
  }
  if (MODE === 'preview') assert.ok(seen >= 2, 'the join page and the lead forms push user_data on the test site');
});

// Ruling F: the Google tag gateway's first-party path is Cloudflare's; the built site has nothing under it.
test('built site: no file, page or link target under /hx/', { skip }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  assert.equal(existsSync(join(DIST, 'hx')), false, `${DIST}/hx exists`);
  for (const f of files(DIST, ['.html'])) assert.equal(/href="\/hx\//.test(readShipped(f)), false, f);
  if (existsSync(join(DIST, '_redirects'))) assert.equal(/^\/hx\//m.test(readFileSync(join(DIST, '_redirects'), 'utf8')), false);
});
