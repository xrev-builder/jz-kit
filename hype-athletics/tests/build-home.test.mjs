// Home page "Next at HYPE" (the one upcoming-programs section, 2026-12-17), checked on a BUILT site (dist/):
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-home.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-home.test.mjs
// Without HYPE_BUILD these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

// The approved photo keys, read from the data file the site itself uses (keys of SHARE_APPROVED).
const approved = () => {
  const src = readFileSync(new URL('../src/data/share-photos.ts', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('SHARE_APPROVED'), src.indexOf('};', src.indexOf('SHARE_APPROVED')));
  return new Set([...body.matchAll(/'?([a-z0-9-]+)'?\s*:\s*(?:'|RELEASED)/g)].map((m) => m[1]));
};
const home = () => {
  const f = join(DIST, 'index.html');
  assert.ok(existsSync(f), `${f} is missing: build first`);
  return readFileSync(f, 'utf8');
};
const section = (html) => {
  const i = html.indexOf('data-next-event');
  assert.ok(i > 0, 'the Next at HYPE section is missing');
  const start = html.lastIndexOf('<section', i);
  return html.slice(start, html.indexOf('</section>', i));
};
const items = (sec) => [...sec.matchAll(/<li class="ne [^"]*"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[0]);
const detailsSlug = (li) => (li.match(/<h3 class="ne-title"[^>]*><a href="\/programs\/([^/"]+)\/"/) || [])[1];

test('home: one upcoming-programs section; the old "Registering now" section and its program cards are gone', { skip }, () => {
  const html = home();
  assert.ok(!/Registering now/.test(html), '"Registering now" is still on the home page');
  assert.ok(!/<article class="pc"/.test(html), 'program cards are still on the home page');
  assert.equal(html.split('data-next-event').length - 1, 1, 'more than one Next at HYPE section');
  for (const w of ['Coming up', 'Next at HYPE']) assert.ok(section(html).includes(w), `missing "${w}"`);
});

test('home: no program is listed twice, and no other part of the home page links to a program listed in the section', { skip }, () => {
  const html = home();
  const sec = section(html);
  const slugs = items(sec).map(detailsSlug);
  assert.ok(slugs.length > 0, 'no items in the section');
  assert.ok(slugs.every(Boolean), 'an item has no details link');
  assert.equal(new Set(slugs).size, slugs.length, `a program is listed twice: ${slugs.join(' ')}`);
  const rest = html.replace(sec, '');
  const dup = slugs.filter((s) => rest.includes(`href="/programs/${s}/"`));
  assert.deepEqual(dup, [], `listed again outside the section: ${dup.join(' ')}`);
});

test('home: at most five items show at build time; exactly one is the big card, and it is first', { skip }, () => {
  const its = items(section(home()));
  const shown = its.filter((li) => !/^<li[^>]*\shidden(=|\s|>)/.test(li));
  assert.ok(shown.length >= 1 && shown.length <= 5, `${shown.length} shown`);
  assert.match(shown[0], /^<li class="ne is-big/);
  assert.equal(its.filter((li) => /^<li class="ne is-big/.test(li)).length, 1);
});

test('home: every photo in the section is an approved HYPE photo, lazy loaded, with a fixed box and real alt text', { skip }, () => {
  const ok = approved();
  assert.ok(ok.size > 10, 'could not read the approved photo list');
  const sec = section(home());
  const imgs = sec.match(/<img\s[^>]*>/g) || [];
  assert.ok(imgs.length > 0, 'no photos in the section');
  for (const img of imgs) {
    const src = (img.match(/\ssrc="([^"]+)"/) || [])[1] || '';
    const key = (src.match(/\/_astro\/([a-z0-9-]+)\.[A-Za-z0-9_-]+\./) || [])[1];
    assert.ok(key && ok.has(key), `photo not on the approved list: ${src}`);
    assert.match(img, /\sloading="lazy"/, `not lazy: ${src}`);
    const alt = (img.match(/\salt="([^"]*)"/) || [])[1] || '';
    assert.ok(alt.length >= 15, `alt text too short: "${alt}" (${src})`);
    assert.ok(!/program|camp|league|class|session/i.test(alt), `alt text names a program: "${alt}"`);
  }
  // Every item has a photo box (ne-pic or ne-thumb) or the dark branded placeholder, so nothing jumps.
  for (const li of items(sec)) assert.ok(/class="ne-(pic|thumb)/.test(li), `item without a photo box: ${detailsSlug(li)}`);
  // No image from LeagueApps or any other host.
  assert.ok(!/<img\s[^>]*src="https?:/.test(sec), 'an image comes from another host');
});

test('home: age chips are links to the programs page filtered by age; the link to all programs is there once', { skip }, () => {
  const sec = section(home());
  const chips = sec.match(/<a href="\/programs\/\?age=[a-z]+" data-age="[a-z]+"/g) || [];
  assert.ok(chips.length >= 2, `${chips.length} age chips`);
  for (const c of chips) { const [, a, b] = c.match(/age=([a-z]+)" data-age="([a-z]+)"/); assert.equal(a, b); }
  assert.equal((sec.match(/class="btn btn-secondary ne-all"/g) || []).length, 1);
  assert.match(sec, /All \d+ programs/);
});
