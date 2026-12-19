// Measurement wiring (Jamal's direction, 2026-12-19, via the Chief of Staff): GTM is the only tag, its id from the
// PUBLIC_GTM_ID build setting, nothing loads when unset; the ad answer (ads_page, ads_ok) and Google's consent default
// are in the data layer before GTM; opt-out model with GPC. The real inline script of Analytics.astro runs here in a
// sandbox with a fake browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../src/components/Analytics.astro', import.meta.url), 'utf8');
const FRONT = SRC.split('---')[1];
const SCRIPT = SRC.slice(SRC.indexOf('>', SRC.indexOf('<script')) + 1, SRC.lastIndexOf('</script>'));

function run({ gtm = '', adsPage = true, convPage = false, gpc = false, cookie = '', stored = {}, path = '/' } = {}) {
  const inserted = [];
  const store = { ...stored };
  const doc = {
    cookie, referrer: '',
    getElementsByTagName: () => [{ parentNode: { insertBefore: (el) => inserted.push(el.src) } }],
    createElement: () => ({}),
    addEventListener: () => {},
  };
  const ctx = {
    document: doc, navigator: { globalPrivacyControl: gpc },
    location: { search: '', pathname: path, origin: 'https://hypeathletics.org', protocol: 'https:', href: 'https://hypeathletics.org' + path },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    URLSearchParams, URL, Date, JSON, Object,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(`var gtm = ${JSON.stringify(gtm)}, adsPage = ${JSON.stringify(adsPage)}, convPage = ${JSON.stringify(convPage)};\n${SCRIPT}`, ctx);
  return { ctx, inserted, dl: ctx.dataLayer, store, doc };
}
const plain = (x) => JSON.parse(JSON.stringify(x));
const consentDefault = (dl) => plain(dl.find((e) => e && e[0] === 'consent' && e[1] === 'default'));

test('GTM is the only tag: nothing loads without a valid PUBLIC_GTM_ID; with one, only gtm.js', () => {
  assert.match(FRONT, /const raw = String\(import\.meta\.env\.PUBLIC_GTM_ID \?\? ''\)\.trim\(\);/);
  assert.match(FRONT, /const gtm = \/\^GTM-\[A-Z0-9\]\{4,12\}\$\/\.test\(raw\) \? raw : '';/);
  assert.deepEqual(run().inserted, []);
  assert.deepEqual(run({ gtm: 'GTM-ABC1234' }).inserted, ['https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234']);
  // No direct vendor tags or old settings anywhere in the component.
  for (const gone of ['PUBLIC_GA4_ID', 'PUBLIC_META_PIXEL_ID', 'PUBLIC_CF_BEACON_TOKEN', 'gtag/js', 'fbevents.js', 'cloudflareinsights', "fbq('init'", "fbq('track'", 'trackCustom']) {
    assert.equal(SRC.includes(gone), false, gone);
  }
  const hosts = [...SRC.matchAll(/https:\/\/([a-z0-9.-]+)\//g)].map((m) => m[1]).filter((h) => !/hypeathletics|facebook\.com$/.test(h));
  assert.deepEqual([...new Set(hosts)], ['www.googletagmanager.com']);
});

test('before GTM: the consent default and ads_page / ads_ok, in that order, ahead of gtm.js', () => {
  const { dl } = run({ gtm: 'GTM-ABC1234' });
  const iConsent = dl.findIndex((e) => e && e[0] === 'consent' && e[1] === 'default');
  const iAds = dl.findIndex((e) => e && 'ads_ok' in e && !e.event);
  const iGtm = dl.findIndex((e) => e && e.event === 'gtm.js');
  assert.ok(iConsent >= 0 && iConsent < iAds && iAds < iGtm, JSON.stringify(plain(dl)));
  assert.deepEqual(consentDefault(dl)[2], { analytics_storage: 'granted', ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
  assert.deepEqual(plain(dl[iAds]), { ads_page: true, ads_ok: true });
});

test('ads off: not an ad page (/insurance/ and the rest), opted out, or GPC; GA4 storage stays granted', () => {
  const denied = { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  for (const [name, opts, page] of [
    ['not an ad page', { adsPage: false, path: '/insurance/' }, false],
    ['GPC', { gpc: true }, true],
    ['opt-out cookie', { cookie: 'hype_dns=1' }, true],
    ['opt-out in storage only', { stored: { hype_dns: '1' } }, true],
  ]) {
    const { dl } = run({ gtm: 'GTM-ABC1234', ...opts });
    assert.deepEqual(consentDefault(dl)[2], denied, name);
    assert.deepEqual(plain(dl.find((e) => e && 'ads_ok' in e && !e.event)), { ads_page: page, ads_ok: false }, name);
  }
  // The page list decides ads_page: the Meta pixel allowlist, which leaves out /insurance/ and /join/.
  assert.match(FRONT, /const adsPage = pixelAllowedOn\(Astro\.url\.pathname\);/);
});

test('/join/ (technical reviewer, 2026-12-19): ads_conv_ok and measurement-only consent; ads_ok stays false; GPC or opt-out denies all', async () => {
  assert.match(FRONT, /const convPage = pagePath\(Astro\.url\.pathname\) === '\/join\/' && !NEVER_AD_PAGES\.has\(pagePath\(Astro\.url\.pathname\)\);/);
  assert.match(SRC, /define:vars=\{\{ gtm, adsPage, convPage \}\}/);
  // The page flags as the build sets them for /join/: not an ad page, a conversion page.
  const { pixelAllowedOn, NEVER_AD_PAGES } = await import('../src/lib/pixel-pages.mjs');
  assert.equal(pixelAllowedOn('/join/'), false);
  assert.equal(NEVER_AD_PAGES.has('/join/'), false);
  const JOIN = { gtm: 'GTM-ABC1234', adsPage: false, convPage: true, path: '/join/' };
  {
    const { dl } = run(JOIN);
    assert.deepEqual(consentDefault(dl)[2], { analytics_storage: 'granted', ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'denied' });
    assert.deepEqual(plain(dl.find((e) => e && 'ads_ok' in e && !e.event)), { ads_page: false, ads_ok: false, ads_conv_ok: true });
  }
  const denied = { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  for (const [name, opts] of [['GPC', { gpc: true }], ['opt-out cookie', { cookie: 'hype_dns=1' }], ['opt-out in storage', { stored: { hype_dns: '1' } }]]) {
    const { dl } = run({ ...JOIN, ...opts });
    assert.deepEqual(consentDefault(dl)[2], denied, name);
    assert.deepEqual(plain(dl.find((e) => e && 'ads_ok' in e && !e.event)), { ads_page: false, ads_ok: false, ads_conv_ok: false }, name);
  }
  // Opting out on /join/ takes the conversion consent back at once.
  const r = run(JOIN);
  r.ctx.hypeDoNotSell(true);
  assert.deepEqual(plain(r.dl.at(-2))[2], { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  assert.deepEqual(plain(r.dl.at(-1)), { event: 'privacy_optout', ads_ok: false, ads_conv_ok: false });
  // Any other page: no ads_conv_ok key at all.
  assert.equal('ads_conv_ok' in plain(run({ gtm: 'GTM-ABC1234' }).dl.find((e) => e && 'ads_ok' in e && !e.event)), false);
  assert.equal('ads_conv_ok' in plain(run({ gtm: 'GTM-ABC1234', adsPage: false, path: '/insurance/' }).dl.find((e) => e && 'ads_ok' in e && !e.event)), false);
});

test('hypeTrack only pushes to the data layer; the privacy choices opt-out updates consent, tells GTM and pauses a pixel', () => {
  const r = run({ gtm: 'GTM-ABC1234' });
  const fbq = []; r.ctx.fbq = (...a) => fbq.push(a);
  r.ctx.hypeTrack('ads_purchase', { value: 139, currency: 'USD', event_id: 'a'.repeat(20) }, { meta: false });
  assert.deepEqual(plain(r.dl.at(-1)), { event: 'ads_purchase', value: 139, currency: 'USD', event_id: 'a'.repeat(20) });
  assert.deepEqual(fbq, []);
  r.ctx.hypeDoNotSell(true);
  assert.match(r.doc.cookie, /^hype_dns=1; Max-Age=63072000; Path=\/; SameSite=Lax; Secure$/);
  assert.equal(r.store.hype_dns, '1');
  assert.deepEqual(plain(r.dl.at(-2)), { 0: 'consent', 1: 'update', 2: { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' } });
  assert.deepEqual(plain(r.dl.at(-1)), { event: 'privacy_optout', ads_ok: false });
  assert.deepEqual(fbq, [['consent', 'revoke']]);
  assert.deepEqual(plain(r.ctx.hypeConsent()), { ad_user_data: 'denied', ad_personalization: 'denied' });
});
