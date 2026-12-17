// Home page "Next at HYPE" (the one upcoming-programs section, 2026-12-17), checked on a BUILT site (dist/):
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-home.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-home.test.mjs
// Without HYPE_BUILD these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { photoByKey, allowed, HELD } from '../src/lib/program-photos.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

// The on-site photo list, read as data from src/data/share-photos.ts (comments stripped): SHARE_APPROVED's keys plus
// ON_SITE_ONLY.
const onSite = () => {
  const src = readFileSync(new URL('../src/data/share-photos.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  const body = src.slice(src.indexOf('SHARE_APPROVED'), src.indexOf('};', src.indexOf('SHARE_APPROVED')));
  const share = [...body.matchAll(/'?([a-z0-9-]+)'?\s*:\s*(?:'|RELEASED)/g)].map((m) => m[1]);
  const only = [...((src.match(/ON_SITE_ONLY = \[([^\]]*)\]/) || [])[1] || '').matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
  return new Set([...share, ...only]);
};
const page = (p) => {
  const f = join(DIST, p);
  assert.ok(existsSync(f), `${f} is missing: build first`);
  return readFileSync(f, 'utf8');
};
const home = () => page('index.html');
const section = (html) => {
  const m = html.match(/<section\b[^>]*\sdata-next-event\b[^>]*>/);
  assert.ok(m, 'the Next at HYPE section is missing');
  const start = html.indexOf(m[0]);
  return html.slice(start, html.indexOf('</section>', start));
};
const items = (sec) => [...sec.matchAll(/<li class="ne [^"]*"[^>]*>[\s\S]*?<\/li>/g)].map((m) => m[0]);
const liAttr = (li, name) => { const v = (li.match(new RegExp(`^<li[^>]*\\s${name}="([^"]*)"`)) || [])[1]; return v; };
const isHidden = (li) => /^<li[^>]*\shidden(=|\s|>)/.test(li);
const detailsSlug = (li) => (li.match(/<h3 class="ne-title"[^>]*><a href="\/programs\/([^/"]+)\/"/) || [])[1];
const imgKey = (img) => ((img.match(/\ssrc="([^"]+)"/) || [])[1] || '').match(/\/_astro\/([a-z0-9-]+)\.[A-Za-z0-9_-]+\./)?.[1];
const progOf = (li) => {
  const r = liAttr(li, 'data-range');
  return { slug: liAttr(li, 'data-slug'), sport: liAttr(li, 'data-sport'), location: liAttr(li, 'data-loc'), range: r ? r.split('-').map(Number) : null };
};

test('home: one upcoming-programs section; the old "Registering now" section and its program cards are gone', { skip }, () => {
  const html = home();
  assert.ok(!/Registering now/.test(html), '"Registering now" is still on the home page');
  assert.ok(!/<article class="pc"/.test(html), 'program cards are still on the home page');
  // Count section tags, not the bare attribute name (the page script also names the selector).
  assert.equal((html.match(/<section\b[^>]*\sdata-next-event\b/g) || []).length, 1, 'not exactly one Next at HYPE section');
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
  const shown = its.filter((li) => !isHidden(li));
  assert.ok(shown.length >= 1 && shown.length <= 5, `${shown.length} shown`);
  assert.match(shown[0], /^<li class="ne is-big/);
  assert.equal(its.filter((li) => /^<li class="ne is-big/.test(li)).length, 1);
});

test('home: every photo is on the on-site list, lazy, with real alt text, and never from another host', { skip }, () => {
  const ok = onSite();
  assert.ok(ok.size > 15, 'could not read the on-site photo list');
  const sec = section(home());
  const imgs = sec.match(/<img\s[^>]*>/g) || [];
  assert.ok(imgs.length > 0, 'no photos in the section');
  for (const img of imgs) {
    const key = imgKey(img);
    assert.ok(key && ok.has(key), `photo not on the on-site list: ${img.slice(0, 120)}`);
    assert.ok(!HELD.includes(key), `held photo placed: ${key}`);
    assert.match(img, /\sloading="lazy"/, `not lazy: ${key}`);
    const alt = (img.match(/\salt="([^"]*)"/) || [])[1] || '';
    assert.equal(alt, photoByKey[key]?.alt, `alt text for ${key} is not the table's`);
    assert.ok(!/program|camp|league|class|session/i.test(alt), `alt text names a program: "${alt}"`);
  }
  for (const li of items(sec)) assert.ok(/data-ne-media/.test(li), `item without a photo box: ${detailsSlug(li)}`);
  assert.ok(!/<img\s[^>]*src="https?:/.test(sec), 'an image comes from another host');
});

test('home: no item may ever be paired with a photo against counsel\'s rules (age group, sport, named team, gym)', { skip }, () => {
  const sec = section(home());
  for (const li of items(sec)) {
    const prog = progOf(li);
    assert.ok(prog.slug && prog.sport && prog.location, `item without its data: ${detailsSlug(li)}`);
    const pics = (liAttr(li, 'data-pics') || '').split(' ').filter(Boolean);
    for (const k of pics) assert.ok(allowed(photoByKey[k], prog), `${prog.slug}: may not use ${k}`);
    const pic = liAttr(li, 'data-pic');
    if (pic) assert.ok(pics.includes(pic), `${prog.slug}: shows ${pic}, not one of its allowed photos`);
    // The photos inside the item are its assigned photo.
    const inLi = [...new Set((li.match(/<img\s[^>]*>/g) || []).map(imgKey))];
    assert.deepEqual(inLi, pic ? [pic] : [], `${prog.slug}: photos in the item`);
  }
});

test('home: among the items shown at build time, no photo repeats while an unused allowed one remains', { skip }, () => {
  const shown = items(section(home())).filter((li) => !isHidden(li));
  const used = new Set();
  for (const li of shown) {
    const pics = (liAttr(li, 'data-pics') || '').split(' ').filter(Boolean);
    const pic = liAttr(li, 'data-pic');
    if (pic && used.has(pic)) assert.ok(pics.every((k) => used.has(k)), `${liAttr(li, 'data-slug')} repeats ${pic} though ${pics.filter((k) => !used.has(k))} is unused`);
    if (pic) used.add(pic);
  }
});

test('home: age chips are links to the programs page filtered by age; the link to all programs is there once', { skip }, () => {
  const sec = section(home());
  const chips = sec.match(/<a href="\/programs\/\?age=[a-z]+" data-age="[a-z]+"/g) || [];
  assert.ok(chips.length >= 2, `${chips.length} age chips`);
  for (const c of chips) { const [, a, b] = c.match(/age=([a-z]+)" data-age="([a-z]+)"/); assert.equal(a, b); }
  assert.equal((sec.match(/class="btn btn-secondary ne-all"/g) || []).length, 1);
  assert.match(sec, /All \d+ programs/);
});

test('share images: the four on-site-only photos never reach one (their sport pages use the fallback image)', { skip }, () => {
  const ogFile = (p) => {
    const u = (page(p).match(/<meta property="og:image" content="([^"]+)"/) || [])[1];
    assert.ok(u, `${p}: no og:image`);
    return createHash('sha256').update(readFileSync(join(DIST, new URL(u).pathname))).digest('hex');
  };
  const fallback = ogFile('faq/index.html'); // no ogPhoto: the fixed fallback
  assert.notEqual(ogFile('soccer/index.html'), fallback, 'sanity: a page with an approved photo has its own image');
  for (const s of ['volleyball', 'martial-arts', 'boxing', 'football']) assert.equal(ogFile(`${s}/index.html`), fallback, `${s}: share image is not the fallback`);
});
