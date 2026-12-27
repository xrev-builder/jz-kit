// Lead forms and the spam check, on a BUILT site (dist/) (CTO, 2026-12-18). Run after a build, naming which:
//   PUBLIC_PREVIEW=1 PUBLIC_TURNSTILE_SITE_KEY=<key> npm run build && HYPE_BUILD=preview PUBLIC_TURNSTILE_SITE_KEY=<key> node --test tests/build-lead-forms.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-lead-forms.test.mjs
// With PUBLIC_TURNSTILE_SITE_KEY set when the test runs, every page that posts to the lead endpoint must carry the
// widget with that key. Without it, the pages must agree: all carry a widget, or none do.
// Without HYPE_BUILD (plain `npm test`) these tests are skipped, because dist/ may be stale or missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, dirname, resolve } from 'node:path';
import { cspAllowsTurnstile, headersFor, FORM_PAGES } from './csp.mjs';
import { NEW_YEAR_2027 } from '../server/abc.js';
import { readShown, readShipped } from './built-page.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = resolve(process.env.HYPE_DIST || 'dist');
const KEY = process.env.PUBLIC_TURNSTILE_SITE_KEY || '';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

function htmlFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...htmlFiles(p)); else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}
// A module's imports: "./x.js", "../x.js" or "/_astro/x.js", with or without spaces (minified or not).
const importsOf = (code) => [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']((?:\.{1,2}\/|\/_astro\/)[^"']+\.js)["']/g)].map((m) => m[1]);
// All the code a page runs: its inline scripts and every module it loads, followed through their imports.
function pageCode(file, html) {
  const seen = new Set(); const parts = [];
  const load = (spec, from) => {
    const p = spec.startsWith('/') ? join(DIST, spec) : resolve(from, spec);
    if (seen.has(p) || !existsSync(p)) return;
    seen.add(p);
    const code = readFileSync(p, 'utf8'); parts.push(code);
    for (const s of importsOf(code)) load(s, dirname(p));
  };
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const src = (/\ssrc="([^"]+)"/.exec(m[1]) || [])[1];
    if (src && src.startsWith('/_astro/')) load(src, DIST);
    else if (!src) { parts.push(m[2]); for (const s of importsOf(m[2])) load(s, dirname(file)); }
  }
  return parts.join('\n');
}
const pages = () => {
  assert.ok(existsSync(DIST), `${DIST} is missing: build first`);
  return htmlFiles(DIST).map((f) => { const html = readShown(f); return { f: relative(DIST, f), html, code: pageCode(f, html) }; });
};
const widgetKey = (html) => (/<div class="cf-turnstile" data-sitekey="([^"]*)"/.exec(html) || [])[1];
const API = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

test('every built page that posts to the lead endpoint carries the spam check and sends cf-turnstile-response', { skip }, () => {
  const all = pages();
  // /join/ posts a lead only through the New Year waitlist form (2026-12-19), which is built only where it can show
  // (join.astro waitlistBuilt: the test site, or the real site once switched on). Where it isn't built, /join/'s script
  // still carries the posting code but has no form to send it from, so that page is not a lead page.
  const lead = all.filter((p) => p.code.includes('/api/lead') && (p.f !== 'join/index.html' || p.html.includes('data-ny-form')));
  const join = all.find((p) => p.f === 'join/index.html');
  const want = ['facilities/index.html', 'insurance/index.html', 'rentals/index.html', ...(join && join.html.includes('data-ny-form') ? ['join/index.html'] : [])];
  if (MODE === 'preview') assert.ok(want.includes('join/index.html'), 'the test site builds the waitlist form');
  // The real site: the form and its spam check are on /join/ exactly while the offer is switched on (server/abc.js).
  if (MODE === 'live' && join) {
    assert.equal(join.html.includes('data-ny-form'), NEW_YEAR_2027.enabled, 'the waitlist form on the real site');
    if (KEY || !NEW_YEAR_2027.enabled) assert.equal(/<div class="cf-turnstile"/.test(readShipped(resolve(DIST, join.f))), NEW_YEAR_2027.enabled, 'its spam check');
  }
  assert.deepEqual(lead.map((p) => p.f).sort(), want.sort());
  for (const p of lead) assert.ok(p.code.includes('cf-turnstile-response'), `${p.f}: the code that posts sends the token`);
  const keys = lead.map((p) => widgetKey(p.html));
  if (KEY) {
    for (const p of lead) {
      assert.equal(widgetKey(p.html), KEY, `${p.f}: the widget with this build's site key`);
      assert.ok(p.html.includes(`src="${API}"`), `${p.f}: Turnstile's script`);
      // The widget sits inside the form that posts.
      assert.match(p.html, /<form\b[^>]*>(?:(?!<\/form>)[\s\S])*<div class="cf-turnstile"/, `${p.f}: widget inside a form`);
    }
  } else {
    assert.ok(keys.every((k) => k === undefined) || keys.every((k) => k), `pages disagree: ${JSON.stringify(keys)}`);
  }
});

test('live build: the production _headers lets Turnstile load (script-src and frame-src) on every page with a form', { skip: skip || (MODE !== 'live' && 'live only') }, () => {
  const file = join(DIST, '_headers');
  assert.ok(existsSync(file), 'dist/_headers is missing');
  const text = readFileSync(file, 'utf8');
  for (const page of FORM_PAGES) {
    for (const csp of headersFor(text, page, 'content-security-policy')) assert.equal(cspAllowsTurnstile(csp), true, `${page}: ${csp}`);
  }
});
