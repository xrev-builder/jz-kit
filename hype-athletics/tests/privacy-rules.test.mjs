// The privacy page (/privacy/), the footer panel and the legal reviewer's three binding rules, as code
// (tests/fixtures/privacy-page-FINAL-TEXT-rev10-2026-12-27.md, rev 10: rev 7 plus one sentence on sharing hashed contact
// details with advertising partners; revs 8 and 9 are not on the page).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PIXEL_PAGES, NEVER_AD_PAGES, pixelAllowedOn } from '../src/lib/pixel-pages.mjs';
import { effectiveDate, effectiveDay, PRIVACY_EFFECTIVE_DATE } from '../src/lib/privacy-date.mjs';
import { sendMetaPurchase } from '../server/joinstore.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// Rev 7 (a byte-for-byte copy of prep/privacy-page-FINAL-TEXT-rev7-2026-12-19-from-the-legal-reviewer.md) and rev 10.
const REV7 = new URL('./fixtures/privacy-page-FINAL-TEXT-rev7-2026-12-19.md', import.meta.url);
const LEGAL = new URL('./fixtures/privacy-page-FINAL-TEXT-rev10-2026-12-27.md', import.meta.url);
// The one sentence rev 10 adds (General Counsel passed it and Jamal approved it, 2026-12-27), byte for byte.
const AUDIENCE_LINE = 'We may also share contact details of our members, former members and staff, in scrambled (hashed) form, with advertising partners such as Google and Meta to help decide who sees our ads.';
// Visible text of a piece of markup: tags out, whitespace folded.
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
// The legal file's markdown as plain text: bold and link marks out.
const plain = (md) => md.replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^#+ /gm, '').replace(/^- /gm, '').replace(/\s+/g, ' ').trim();

test('privacy page: the legal reviewer\'s PAGE TEXT, word for word; the date from the one constant', () => {
  const legal = readFileSync(LEGAL, 'utf8');
  const page = legal.split('## PAGE TEXT (/privacy/)')[1].split('\n---\n')[0];
  const want = plain(page.replace('# Privacy Policy', '').replace('[EFFECTIVE DATE]', '{date}'));
  const src = read('src/pages/privacy.astro');
  const body = src.slice(src.indexOf('<div class="wrap prose-policy"'), src.indexOf('</section>'));
  // The New Year waitlist bullet is built only with the waitlist (next test): the rest is rev 10 word for word.
  assert.equal(text(body.replace(WAITLIST_GATED, '')), want);
  assert.match(src, /<Page title="Privacy Policy" /);
  assert.equal(src.includes('[EFFECTIVE DATE]'), false);
});

test('privacy page rev 10: exactly rev 7 plus the one approved sentence, in its place; footer panel and rules unchanged', () => {
  const from = (u) => { const t = readFileSync(u, 'utf8'); return t.slice(t.indexOf('## PAGE TEXT (/privacy/)')); };
  const before = 'we may later send Google the same scrambled details again to measure our ads. ';
  const after = "We don't send them your payment details";
  const rev7 = from(REV7); const rev10 = from(LEGAL);
  assert.equal(rev7.split(before + after).length, 2);
  assert.equal(rev10, rev7.replace(before + after, `${before}${AUDIENCE_LINE} ${after}`));
  const src = read('src/pages/privacy.astro');
  assert.equal(src.split(`${before}${AUDIENCE_LINE} ${after}`).length, 2);
});

// The legal reviewer's waitlist bullet (2026-12-19), exactly: "- **New Year waitlist:** your name, email address, mobile
// number if you give it, and the plan you're interested in." Right after the Insurance bullet, same switch as /join/.
const WAITLIST_LI = "<li><b>New Year waitlist:</b> your name, email address, mobile number if you give it, and the plan you're interested in.</li>";
const WAITLIST_GATED = `{waitlistBuilt && ${WAITLIST_LI}}`;
test('privacy page: the waitlist bullet, word for word, right after Insurance, built only with the waitlist (test site, or the real site once switched on)', async () => {
  const src = read('src/pages/privacy.astro');
  assert.ok(src.includes(`and the insurance plan you picked.</li>${WAITLIST_GATED}\n`), 'on the Insurance line, nothing else on it');
  assert.equal(src.split(WAITLIST_LI).length - 1, 1);
  assert.match(src, /const waitlistBuilt = isTestSiteBuild\(\) \|\| NEW_YEAR_ON === true;/);
  // The same switch as the /join/ block. The page holds a copy of the flag, not an import: importing server/abc.js
  // reordered the page's inline stylesheets on the real site. The copy must always equal the flag.
  assert.match(read('src/pages/join.astro'), /const waitlistBuilt = preview \|\| NEW_YEAR_2027\.enabled === true;/);
  const { NEW_YEAR_2027 } = await import('../server/abc.js');
  const copy = src.match(/\nconst NEW_YEAR_ON = (true|false);\n/);
  assert.ok(copy, 'privacy.astro has no NEW_YEAR_ON = true|false line');
  assert.equal(copy[1] === 'true', NEW_YEAR_2027.enabled === true, 'privacy.astro NEW_YEAR_ON differs from NEW_YEAR_2027.enabled');
  assert.equal(src.includes('server/abc.js\''), false, 'privacy.astro imports server/abc.js (reorders its styles)');
  assert.equal(text(WAITLIST_LI), plain("**New Year waitlist:** your name, email address, mobile number if you give it, and the plan you're interested in."));
  // Both sides of the gate: the real site keeps the switch off, so a real-site build has no bullet; the test site has it.
  assert.equal(NEW_YEAR_2027.enabled, false);
  const built = (testSite) => (testSite || copy[1] === 'true') ? WAITLIST_LI : '';
  assert.equal(built(false), '');
  assert.equal(built(true), WAITLIST_LI);
});

test('privacy date: the build setting, else the constant; a real-site build fails with neither; the test site shows the build day', () => {
  assert.equal(PRIVACY_EFFECTIVE_DATE, '');   // set by the Chief of Staff at launch
  const was = process.env.HYPE_PRIVACY_EFFECTIVE_DATE;
  try {
    delete process.env.HYPE_PRIVACY_EFFECTIVE_DATE;
    assert.throws(() => effectiveDate(false), /No privacy effective date: a real-site build needs HYPE_PRIVACY_EFFECTIVE_DATE/);
    assert.equal(effectiveDay(true), '');
    assert.equal(effectiveDate(true, '', '2026-12-19'), 'December 19, 2026');
    process.env.HYPE_PRIVACY_EFFECTIVE_DATE = '2026-12-18';
    assert.equal(effectiveDay(false), '2026-12-18');
    assert.equal(effectiveDate(false), 'December 18, 2026');
    assert.equal(effectiveDate(true), 'December 18, 2026');   // set: the test site shows it too
    process.env.HYPE_PRIVACY_EFFECTIVE_DATE = '2026-13-40';
    assert.throws(() => effectiveDay(false), /must be a real date as YYYY-MM-DD/);
  } finally {
    if (was === undefined) delete process.env.HYPE_PRIVACY_EFFECTIVE_DATE; else process.env.HYPE_PRIVACY_EFFECTIVE_DATE = was;
  }
  assert.equal(effectiveDate(false, '2027-01-05'), 'January 5, 2027');
  assert.throws(() => effectiveDate(false, '01/05/2027'), /must be a real date as YYYY-MM-DD/);
  // The build stamp records the day, and deploy-live refuses a stamp without one.
  assert.match(read('integrations/build-stamp.mjs'), /privacyDate: privacyDay\(isTestSiteBuildNode\(\)\)/);
  assert.match(read('deploy/deploy-live.py'), /the build stamp has no privacy effective date/);
});

test('footer: the panel has the FOOTER PANEL TEXT and three buttons; Privacy and Policies links on every page', () => {
  const legal = readFileSync(LEGAL, 'utf8');
  const panel = plain(legal.split('## FOOTER PANEL TEXT')[1].split('\n\n')[1]);
  const f = read('src/components/Footer.astro');
  const p = f.match(/<p class="small" data-privacy-panel-text>([\s\S]*?)<\/p>/)[1];
  assert.equal(text(p), panel);
  assert.match(p, /<a href="\/privacy\/">Privacy Policy<\/a>/);
  for (const b of ['Opt out of ad sharing', 'Allow ad sharing', 'Close']) assert.ok(f.includes(`>${b}</button>`), b);
  assert.equal(f.includes('ads-measurement'), false);
  assert.match(f, /<a href="\/policies-2\/">Policies<\/a> · <a href="\/privacy\/">Privacy<\/a> · /);
  assert.match(f, /data-privacy-open>Your privacy choices<\/button>/);
});

test('forms: "See our Privacy Policy" by the send button on the rental, tour and insurance forms', () => {
  const line = /<p class="[^"]*" data-privacy-link>See our <a href="\/privacy\/">Privacy Policy<\/a><\/p>/;
  const lead = read('src/components/LeadForm.astro');
  assert.match(lead, line);
  assert.ok(lead.indexOf('data-privacy-link') > lead.indexOf('data-submit>'), 'after the send button');
  const ins = read('src/pages/insurance.astro');
  assert.match(ins, line);
  assert.ok(ins.indexOf('data-privacy-link') > ins.indexOf('data-go>'), 'after the send button');
  assert.match(read('src/pages/llms.txt.ts'), /'- Privacy Policy: https:\/\/hypeathletics\.org\/privacy\/'/);
});

test('rule 1a: no Meta Pixel or Google Ads on /insurance/ or a health page; GA4 may run there', () => {
  assert.ok(NEVER_AD_PAGES.has('/insurance/'));
  for (const p of NEVER_AD_PAGES) {
    assert.equal(PIXEL_PAGES.has(p), false, `${p} is on the ad page list`);
    assert.equal(pixelAllowedOn(p), false, p);
  }
  // Refused even if one were ever added to the list.
  PIXEL_PAGES.add('/insurance/');
  try { assert.equal(pixelAllowedOn('/insurance/'), false); } finally { PIXEL_PAGES.delete('/insurance/'); }
  // ads_page and ads_ok come from this rule (src/components/Analytics.astro); GTM loads everywhere (GA4).
  assert.match(read('src/components/Analytics.astro'), /const adsPage = pixelAllowedOn\(Astro\.url\.pathname\);/);
});

test('rule 1b: insurance-form leads are never sent to Meta or Google', () => {
  // The lead endpoint talks only to Cloudflare (spam check), Resend (the staff email) and HYPE's optional webhook.
  const lead = read('server/lead.js').replace(/^\s*\/\/.*$/gm, '');
  const hosts = [...lead.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(hosts)].sort(), ['api.resend.com', 'challenges.cloudflare.com', 'hypeathletics.org']);
  // The insurance form sends no source, and its page is no ad page, so no ad tag can hear its event.
  const ins = read('src/pages/insurance.astro');
  assert.match(ins, /const payload = \{ kind: 'insurance', name, phone, insurer: fd\.get\('insurer'\), company: fd\.get\('company'\), page: location\.pathname \};/);
  assert.equal(pixelAllowedOn('/insurance/'), false);
  assert.match(read('ANALYTICS.md'), /Never `insurance_submit`\./);
});

test('rule 1c: a sign-up with anyone under 13 is never sent to Meta (the minor skip covers everyone under 18)', async () => {
  const env = { META_CAPI_ENABLED: 'true', META_PIXEL_ID: '123456789012345', META_CAPI_TOKEN: 'tok' };
  assert.equal(await sendMetaPurchase(env, { eventId: 'a'.repeat(20), value: 50, member: { email: 'a@b.co' }, minor: true }), 'skipped:minor');
  assert.match(read('server/join.js'), /const minor = \[age, \.\.\.otherAges\]\.some\(\(a\) => a !== null && a < 18\);/);
});
