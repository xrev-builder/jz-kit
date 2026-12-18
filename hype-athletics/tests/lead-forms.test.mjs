// Every form that posts to the lead endpoint carries the spam check and sends its token (CTO, 2026-12-18: "the setting
// exposed a gap that was already there"). Source checks here; tests/build-lead-forms.test.mjs checks a built site.
// Also: the Content-Security-Policy of every page with a form lets Cloudflare Turnstile's script and frame load.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { cspAllowsTurnstile, headersFor, FORM_PAGES } from './csp.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
function files(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out); else if (/\.(astro|ts|mts|js|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}
const SRC = files(join(ROOT, 'src')).map((f) => ({ f: relative(ROOT, f), s: readFileSync(f, 'utf8') }));

test('only src/lib/lead-post.ts names the lead endpoint; it sends the widget\'s token as cf-turnstile-response', () => {
  const naming = SRC.filter(({ s }) => /['"`]\/api\/lead\b/.test(s)).map(({ f }) => f);
  assert.deepEqual(naming, ['src/lib/lead-post.ts']);
  const post = SRC.find(({ f }) => f === 'src/lib/lead-post.ts').s;
  assert.match(post, /new FormData\(form\)\.get\('cf-turnstile-response'\)/);
  assert.match(post, /'cf-turnstile-response': typeof token === 'string' \? token : ''/);
});

test('every file that sends a lead also renders LeadTurnstile; the widget lives only in LeadTurnstile.astro', () => {
  const senders = SRC.filter(({ s }) => /\bpostLead\s*\(/.test(s) && !/export async function postLead/.test(s)).map(({ f }) => f).sort();
  assert.deepEqual(senders, ['src/components/LeadForm.astro', 'src/pages/insurance.astro']);
  for (const f of senders) assert.match(SRC.find((x) => x.f === f).s, /<LeadTurnstile \/>/, f);
  const widget = SRC.filter(({ s }) => /class="cf-turnstile"/.test(s)).map(({ f }) => f);
  assert.deepEqual(widget, ['src/components/LeadTurnstile.astro']);
  // The pages that use LeadForm are the other lead pages.
  const leadForm = SRC.filter(({ f, s }) => f.startsWith('src/pages/') && /<LeadForm\b/.test(s)).map(({ f }) => f).sort();
  assert.deepEqual(leadForm, ['src/pages/facilities.astro', 'src/pages/rentals.astro']);
});

test('the production _headers: on every page with a form, any CSP lets challenges.cloudflare.com load in script-src and frame-src', () => {
  const headers = readFileSync(join(ROOT, 'public/_headers'), 'utf8');
  for (const page of FORM_PAGES) {
    for (const csp of headersFor(headers, page, 'content-security-policy')) assert.equal(cspAllowsTurnstile(csp), true, `${page}: ${csp}`);
  }
});

test('the test site Worker\'s CSP for /join/ lets Turnstile load too', () => {
  const worker = readFileSync(join(ROOT, 'deploy/worker.js'), 'utf8');
  const csps = [...worker.matchAll(/'content-security-policy',\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(csps.length >= 1);
  for (const csp of csps) assert.equal(cspAllowsTurnstile(csp), true, csp);
});

test('cspAllowsTurnstile: a directive that is present must name Turnstile; default-src stands in for a missing one', () => {
  const T = 'https://challenges.cloudflare.com';
  assert.equal(cspAllowsTurnstile("frame-ancestors 'self'"), true);   // restricts neither scripts nor frames
  assert.equal(cspAllowsTurnstile(`frame-src 'self' ${T}`), true);
  assert.equal(cspAllowsTurnstile("frame-src 'self'"), false);
  assert.equal(cspAllowsTurnstile(`frame-src ${T}; script-src 'self'`), false);
  assert.equal(cspAllowsTurnstile(`default-src 'self'; frame-src ${T}`), false);   // script-src falls back to default-src
  assert.equal(cspAllowsTurnstile(`default-src 'self' ${T}`), true);
  assert.equal(cspAllowsTurnstile(`child-src 'self'; script-src ${T}`), false);   // frame-src falls back to child-src
});
