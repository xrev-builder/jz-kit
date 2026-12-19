// Measurement wiring (Jamal's direction, 2026-12-19, via the Chief of Staff): GTM is the only tag, its id from the
// PUBLIC_GTM_ID build setting, nothing loads when unset; the ad answer (ads_page, ads_ok) and Google's consent default
// are in the data layer before GTM; opt-out model with GPC. The real inline script of Analytics.astro runs here in a
// sandbox with a fake browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../src/components/Analytics.astro', import.meta.url), 'utf8');
const FRONT = SRC.split('---')[1];
const SCRIPT = SRC.slice(SRC.indexOf('>', SRC.indexOf('<script')) + 1, SRC.lastIndexOf('</script>'));

function run({ gtm = '', gtmPath = '', adsPage = true, convPage = false, gpc = false, cookie = '', stored = {}, path = '/' } = {}) {
  const inserted = [];
  const scripts = [];
  const store = { ...stored };
  const listeners = { doc: [], win: [] };
  const doc = {
    cookie, referrer: '',
    getElementsByTagName: () => [{ parentNode: { insertBefore: (el) => { inserted.push(el.src); scripts.push(el); } } }],
    createElement: () => ({}),
    addEventListener: (type, fn, capture) => listeners.doc.push({ type, fn, capture }),
  };
  const ctx = {
    document: doc, navigator: { globalPrivacyControl: gpc },
    location: { search: '', pathname: path, origin: 'https://hypeathletics.org', protocol: 'https:', host: 'hypeathletics.org', href: 'https://hypeathletics.org' + path },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    URLSearchParams, URL, Date, JSON, Object,
    addEventListener: (type, fn, capture) => listeners.win.push({ type, fn, capture }),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(`var gtm = ${JSON.stringify(gtm)}, gtmPath = ${JSON.stringify(gtmPath)}, adsPage = ${JSON.stringify(adsPage)}, convPage = ${JSON.stringify(convPage)};\n${SCRIPT}`, ctx);
  // A click as the browser runs it: document capture listeners, then the element's own handlers (pageHandler), then
  // the window bubbling listeners.
  const click = (el, pageHandler) => {
    const e = { target: el };
    listeners.doc.filter((l) => l.type === 'click' && l.capture).forEach((l) => l.fn(e));
    if (pageHandler) pageHandler(ctx);
    listeners.win.filter((l) => l.type === 'click' && !l.capture).forEach((l) => l.fn(e));
  };
  return { ctx, inserted, scripts, dl: ctx.dataLayer, store, doc, click };
}
// A fake <a> or <button>. ancestors: what closest() finds, by selector.
function el({ tag = 'A', href = null, data = {}, text = '', attrs = {}, ancestors = {}, form = null, disabled = false } = {}) {
  const all = { ...attrs, ...Object.fromEntries(Object.entries(data).map(([k, v]) => [`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, v])) };
  if (href != null) all.href = href;
  const self = {
    tagName: tag, dataset: { ...data }, textContent: text, form, disabled,
    getAttribute: (n) => (n in all ? all[n] : null),
    hasAttribute: (n) => n in all,
    matches: (sel) => sel.split(',').some((s) => { s = s.trim(); const m = /^(a)?\[([a-z-]+)\]$/.exec(s); return !!m && (!m[1] || tag === 'A') && m[2] in all; }),
    closest: (sel) => (sel === 'a, button' ? self : ancestors[sel] || null),
  };
  return self;
}
// The data layer is the sandbox's array, so its slice/filter/map results are the sandbox's Array: plain() copies the
// whole result into this realm, so deepStrictEqual compares like with like.
const events = (dl, from) => plain(dl.slice(from).filter((x) => x && typeof x.event === 'string'));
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
  assert.match(SRC, /define:vars=\{\{ gtm, gtmPath, adsPage, convPage \}\}/);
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

test('cta_click (ruling D): an untracked link or button sends exactly one generic event with text, section, domain and path', () => {
  const r = run({ path: '/about-us/' });
  let n = r.dl.length;
  const long = 'Leadership '.repeat(20);
  r.click(el({ href: '/meet-the-team/?x=1#top', text: `  ${long}  `, ancestors: { 'section[id]': { id: 'more' } } }));
  assert.deepEqual(events(r.dl, n), [{ event: 'cta_click', link_text: long.trim().slice(0, 100), placement: 'more', page: '/about-us/', link_domain: 'hypeathletics.org', link_path: '/meet-the-team/' }]);
  // A button with no href and no section: placement from the landmark; no link fields.
  n = r.dl.length;
  r.click(el({ tag: 'BUTTON', attrs: { type: 'button' }, text: 'Light mode', ancestors: { footer: {} } }));
  assert.deepEqual(events(r.dl, n), [{ event: 'cta_click', link_text: 'Light mode', placement: 'footer', page: '/about-us/' }]);
  // aria-label when there is no text.
  n = r.dl.length;
  r.click(el({ tag: 'BUTTON', attrs: { type: 'button', 'aria-label': 'Next space' } }));
  assert.equal(events(r.dl, n)[0].link_text, 'Next space');
});

test('cta_click: never together with a named event, never for submit buttons, the insurance forms or disabled controls', () => {
  const r = run({ path: '/' });
  const only = (args, page) => { const n = r.dl.length; r.click(el(args), page); return events(r.dl, n).map((x) => x.event); };
  assert.deepEqual(only({ href: '/join/', data: { track: 'join_click', placement: 'header' }, attrs: { 'data-track': 'join_click' } }), ['join_click']);
  assert.deepEqual(only({ href: 'tel:+13134360043' }), ['phone_click']);
  assert.deepEqual(only({ href: 'mailto:info@hypeathletics.org' }), ['email_click']);
  assert.deepEqual(only({ href: 'sms:+13134360043' }), ['text_click']);   // contact links are never also outbound_click
  assert.deepEqual(only({ href: 'https://www.instagram.com/x' }), ['outbound_click']);
  // A page script that sends its own event on the click (FacilityTour tabs, the join flow): no generic one.
  assert.deepEqual(only({ tag: 'BUTTON', attrs: { type: 'button' }, text: 'Wayne' }, (ctx) => ctx.hypeTrack('tour_location', { location: 'wayne' })), ['tour_location']);
  // GTM's own gtm.* pushes don't count as a named event.
  assert.deepEqual(only({ href: '/programs/', text: 'All programs' }, (ctx) => ctx.dataLayer.push({ event: 'gtm.linkClick' })), ['gtm.linkClick', 'cta_click']);
  assert.deepEqual(only({ tag: 'BUTTON', text: 'Request my tour', form: {} }), []);                       // submit: the form names it
  assert.deepEqual(only({ tag: 'BUTTON', attrs: { type: 'submit' }, text: 'Send', form: {} }), []);
  assert.deepEqual(only({ tag: 'BUTTON', attrs: { type: 'button' }, text: 'Aetna', ancestors: { '[data-no-cta]': {} } }), []);
  assert.deepEqual(only({ tag: 'BUTTON', attrs: { type: 'button' }, text: 'Next', disabled: true }), []);
});

test('no double contact events: data-track="phone_click" on a tel link, and links whose page sends its own phone_click', () => {
  const r = run({ path: '/join/' });
  const only = (args, page) => { const n = r.dl.length; r.click(el(args), page); return events(r.dl, n); };
  // AbcPlanPicker's call-to-join link: data-track phone_click on a tel: link sends one phone_click.
  assert.deepEqual(only({ href: 'tel:+13134360043', data: { track: 'phone_click' }, attrs: { 'data-track': 'phone_click' } }).map((x) => x.event), ['phone_click']);
  // The join page's front-desk links send phone_click with their placement themselves; the automatic one stays off.
  for (const attr of ['data-fd-call', 'data-call']) {
    const got = only({ href: 'tel:+13134360043', attrs: { [attr]: '' } }, (ctx) => ctx.hypeTrack('phone_click', { placement: 'join_slow' }));
    assert.deepEqual(got, [{ event: 'phone_click', placement: 'join_slow' }], attr);
  }
  assert.match(SRC, /var SELF_SENT_CALL = '\[data-fd-call\], a\[data-call\]';/);
});

test('Google tag gateway (ruling F): PUBLIC_GTM_PATH loads from the first-party path, falls back to Google once on error; empty = today', () => {
  assert.match(FRONT, /const rawPath = String\(import\.meta\.env\.PUBLIC_GTM_PATH \?\? ''\)\.trim\(\);/);
  assert.match(FRONT, /const gtmPath = \/\^\\\/\[a-z0-9\]\[a-z0-9-\]\{0,30\}\\\/\$\/\.test\(rawPath\) \? rawPath : '';/);
  assert.match(SRC, /define:vars=\{\{ gtm, gtmPath, adsPage, convPage \}\}/);
  // Empty: exactly today's address.
  assert.deepEqual(run({ gtm: 'GTM-ABC1234' }).inserted, ['https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234']);
  // Set: the gateway's copy first, no Google request unless it fails.
  const r = run({ gtm: 'GTM-ABC1234', gtmPath: '/hx/' });
  assert.deepEqual(r.inserted, ['/hx/?id=GTM-ABC1234']);
  assert.equal(typeof r.scripts[0].onerror, 'function');
  r.scripts[0].onerror();
  assert.deepEqual(r.inserted, ['/hx/?id=GTM-ABC1234', 'https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234']);
  assert.equal(r.scripts[1].onerror, undefined);   // the fallback has no fallback of its own
  // No GTM id: nothing loads, path or not.
  assert.deepEqual(run({ gtmPath: '/hx/' }).inserted, []);
});

test('Google tag gateway: the site serves nothing under /hx/ (no page, redirect, Worker route or Astro redirect)', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.equal(/^\/hx\//m.test(read('public/_redirects')), false, 'public/_redirects');
  assert.equal(/['"`]\/hx\//.test(read('astro.config.mjs')), false, 'astro.config.mjs redirects');
  assert.equal(/\/hx\b|\\\/hx/.test(read('deploy/worker.js')), false, 'deploy/worker.js routes');
  assert.equal(existsSync(new URL('../src/pages/hx', import.meta.url)) || existsSync(new URL('../src/pages/hx.astro', import.meta.url)) || existsSync(new URL('../public/hx', import.meta.url)), false);
});

test('cta_click markup: the insurance picker and the insurance lead form carry data-no-cta; ANALYTICS.md names the event', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('src/pages/insurance.astro'), /<div class="picker card" data-picker data-no-cta data-json=\{data\}>/);
  assert.match(read('src/components/LeadForm.astro'), /data-no-cta=\{kind === 'insurance' \? '' : undefined\}/);
  assert.match(read('ANALYTICS.md'), /`cta_click`/);
  // The generic listener is on window in the bubbling phase (after every other handler); the named one captures.
  assert.match(SRC, /window\.addEventListener\('click', function \(e\) \{\n\s+var m = clickMark; clickMark = null;/);
  assert.match(SRC, /\}, false\);\n<\/script>/);
});
