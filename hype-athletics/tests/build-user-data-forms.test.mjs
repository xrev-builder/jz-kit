// Every form with an email or phone field sends them through the one user_data helper, or is on the named skip list
// (technical reviewer's ruling 1, 2026-12-19). Checked on a BUILT site (dist/):
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-user-data-forms.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-user-data-forms.test.mjs
// Without HYPE_BUILD the built check is skipped; the source check below always runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readShipped } from './built-page.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

// THE SKIP LIST: a form here keeps its email and phone out of the data layer, for the reason given. Add to it only
// with the technical reviewer's ruling.
export const SKIP = Object.freeze({
  insurance: 'health information: the insurance forms never share anything with ad or analytics tags (General Counsel P4)',
  daypass: 'no ad conversion event is defined for the free day pass yet',
});

const files = (dir, ext) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  return e.isDirectory() ? files(p, ext) : (ext.some((x) => e.name.endsWith(x)) ? [p] : []);
});

test('built pages: every form with an email or tel input is data-user-data="helper" or a named skip', { skip }, () => {
  assert.ok(existsSync(DIST), `${DIST}/ is missing: build first`);
  let helper = 0;
  for (const f of files(DIST, ['.html'])) {
    const html = readShipped(f);
    for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)) {
      if (!/<input\b[^>]*\btype="(email|tel)"/.test(m[2])) continue;
      const v = (m[1].match(/\sdata-user-data="([^"]*)"/) || [])[1];
      assert.ok(v, `${f}: a form with an email or phone field has no data-user-data: <form${m[1]}>`);
      if (v === 'helper') { helper++; continue; }
      const why = (v.match(/^skip:([a-z_]+)$/) || [])[1];
      assert.ok(why && Object.prototype.hasOwnProperty.call(SKIP, why), `${f}: data-user-data="${v}" is not on the skip list`);
    }
  }
  if (MODE === 'preview') assert.ok(helper >= 2, 'the tour and rental forms and the /join/ details form use the helper');
});

test('source: a component that marks a form "helper" imports and calls the helper', () => {
  const root = new URL('../', import.meta.url).pathname;
  for (const f of files(join(root, 'src'), ['.astro'])) {
    const src = readFileSync(f, 'utf8');
    if (!/data-user-data=(\{[^}]*'helper'|"helper")/.test(src)) continue;
    assert.match(src, /import \{[^}]*\bsendWithUserData\b[^}]*\} from '\.\.\/lib\/user-data\.mjs';/, f);
    assert.match(src, /sendWithUserData\(/, f);
  }
});
