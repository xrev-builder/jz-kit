// Cloudflare Worker that serves the built site from Workers KV (binding: SITE).
// Used for the shareable preview at hypeathletics.xrev.co. Deployed by deploy/deploy-preview.py.
// REDIRECTS and PREVIEW are injected by the deploy script.
import { handleDayPass } from './daypass.js';
import { handleLead } from './lead.js';
import { handleJoin, reconcileStale, retryMemberConfirms, refreshPlanLists, PLANS_REFRESH_CRON, namesSandbox } from './join.js';
import { purgeOldContacts } from './joinstore.js';
import { serveEvents, runEvents, EVENTS_CRON } from './events.js';
import SITE_TEXT from './site.js';   // pages, CSS, JS (bundled at deploy time)
import ASSETS from './assets.js';    // this build's KV files, key -> sha256 (deploy-preview.py asset_manifest)
import { DATED_FILE, detroitDay, visibleOn, fold, foldSitemap, foldLines, changeDays } from './dated.mjs';

const REDIRECTS = __REDIRECTS__;
const PREVIEW = __PREVIEW__;
// Production only (deploy/deploy-live.py); '' on the test site. NOINDEX_HOST: the production staging hostname, kept out
// of search until cutover removes it. CANONICAL_HOST: the real domain; www.<it> forwards there (301).
const NOINDEX_HOST = __NOINDEX_HOST__;
const CANONICAL_HOST = __CANONICAL_HOST__;

const TYPES = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  json: 'application/json', xml: 'application/xml; charset=utf-8', txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  avif: 'image/avif', gif: 'image/gif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff',
  mp4: 'video/mp4', webmanifest: 'application/manifest+json',
};

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'SAMEORIGIN',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

// Edge cache for KV files (technical reviewer, 2026-12-19, a cutover blocker: the free plan allows 100,000 KV reads a
// day, and every image and font was a KV read). Used only for a GET, with or without Range, of a file in this build
// (inBuild, checked first, so a held or removed file still answers 404) that is not a text file (SITE_TEXT: pages, CSS,
// JS, build.txt, the 404 page; never cached) and not html. HEAD goes to KV as before. A Range request is answered
// from the cached full file; only the full body is ever put, never a 206 or a slice.
// The key is a synthetic address on the same host made of the build id (SITE_TEXT['build.txt'], the deployed commit),
// the file's sha256 from ASSETS and its path: the query string is never part of it (so ?v= cannot fill the cache), a new
// deploy never meets an old copy, and changed bytes never share a key. No build id: no cache. Only the bytes come from
// the cache: the browser's headers are built below exactly as before. The edge copy alone carries EDGE_TTL (s-maxage).
// Only a 200 with a body is put: a KV miss (404) or an error is never cached.
const EDGE_TTL = 30 * 24 * 60 * 60;
const HASH = /^[0-9a-f]{64}$/;
const BUILD_ID = /^[0-9a-f]{7,40}$/.test(String(SITE_TEXT['build.txt'] || '').trim()) ? String(SITE_TEXT['build.txt']).trim() : '';
function edgeKey(request, url, key) {
  const h = ASSETS[key];
  // A Range request (iPhones fetch video only that way) uses the same key: the full file comes from the cache (or KV,
  // then the full 200 body is put), and the code below cuts the 206 from it. A slice is never put.
  if (!BUILD_ID || request.method !== 'GET') return null;
  if (typeof h !== 'string' || !HASH.test(h) || /\.html$/i.test(key) || key === 'build.txt' || Object.prototype.hasOwnProperty.call(SITE_TEXT, key)) return null;
  return new Request(`${url.origin}/__kv-cache/${BUILD_ID}/${h}/${encodeURI(key)}`);
}
async function kvFile(request, env, ctx, url, key) {
  const cache = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  const ck = cache ? edgeKey(request, url, key) : null;
  if (ck) {
    try { const hit = await cache.match(ck); if (hit) return await hit.arrayBuffer(); } catch { /* fall back to KV */ }
  }
  const body = await env.SITE.get(key, { type: 'arrayBuffer', cacheTtl: 300 });
  if (ck && body instanceof ArrayBuffer && body.byteLength > 0) {
    const copy = new Response(body.slice(0), { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': `public, max-age=${EDGE_TTL}, s-maxage=${EDGE_TTL}` } });
    const put = cache.put(ck, copy).catch(() => null);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
  }
  return body;
}

// Programs that end themselves (Jamal, 2026-12-27; server/dated.mjs). One build; each page is shown as a fresh build
// made on today's Detroit date would show it: a program's own page after its last day answers as an unknown address
// does, the sitemap and llms.txt drop it, and every marked part of a page (cards, counts, labels, menus, the footer
// year) takes its form for today. No KV write, no outside call. Nothing is kept past the Detroit day it was made for.
// Any error: the file exactly as built, and one log line (the file's key only, never a visitor's data).
const DATED = (() => {
  try {
    const d = JSON.parse(SITE_TEXT[DATED_FILE] || '{}');
    return { day: typeof d.day === 'string' ? d.day : '', pages: d.pages || {}, llms: d.llms || {} };
  } catch { return { day: '', pages: {}, llms: {} }; }
})();
const firstChange = new Map();   // key -> the first day after the build its text can change ('' never)
let foldedDay = '';
const folded = new Map();        // key -> today's text; emptied when the Detroit day changes
function datedLog(key, e) {
  try { console.log('dated-error', JSON.stringify({ key, error: String((e && e.message) || e).slice(0, 120) })); } catch { /* logging only */ }
}
function pageOff(key, day) {
  const spec = DATED.pages[key];
  if (!spec || !DATED.day || day <= DATED.day) return false;
  try { return !visibleOn(spec, day); } catch (e) { datedLog(key, e); return false; }
}
function datedText(key, body, day) {
  if (typeof body !== 'string' || !DATED.day || day <= DATED.day) return body;
  try {
    let first = firstChange.get(key);
    if (first === undefined) {
      first = key.endsWith('.html') ? (changeDays(body).find((d) => d > DATED.day) || '') : '';
      if (!key.endsWith('.html')) {
        const specs = Object.values(/^sitemap.*\.xml$/.test(key) ? DATED.pages : key === 'llms.txt' ? DATED.llms : {});
        first = specs.length ? DATED.day : '';   // checked each day (small files)
      }
      firstChange.set(key, first);
    }
    if (!first || day < first) return body;
    if (foldedDay !== day) { folded.clear(); foldedDay = day; }
    let out = folded.get(key);
    if (out === undefined) {
      out = key.endsWith('.html') ? fold(body, day) : key === 'llms.txt' ? foldLines(body, DATED.llms, day) : foldSitemap(body, DATED.pages, day);
      folded.set(key, out);
    }
    return out;
  } catch (e) { datedLog(key, e); return body; }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // www forwards to the real domain, address and query kept (production; CANONICAL_HOST is '' on the test site).
    if (CANONICAL_HOST && url.hostname === `www.${CANONICAL_HOST}`) {
      return Response.redirect(`https://${CANONICAL_HOST}${url.pathname}${url.search}`, 301);
    }

    // Day pass: verified phone + email (server/daypass.js). On the preview, codes are shown on screen.
    const dp = url.pathname.match(/^\/api\/daypass\/(start|verify|resend)\/?$/);
    if (dp) return handleDayPass(request, env, dp[1]);

    // Online sign-up (server/join.js). Sample plans until ABC keys are set; every write switch is off.
    // version: which build answers (the deploy's check); never reads ABC or the database (server/join.js versionReply).
    const jn = url.pathname.match(/^\/api\/join\/(version|plans|prices|offer|paypage|agreement|prospect)\/?$/);
    if (jn) {
      // Production never serves ABC's sandbox club (CTO lock, as functions/api/join did): refused before handleJoin.
      if (!PREVIEW && await namesSandbox(request)) {
        return new Response(JSON.stringify({ error: 'club' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-abc-calls': '0' } });
      }
      return handleJoin(request, env, jn[1], ctx);   // ctx.waitUntil: the ABC note runs after the reply
    }

    // "Next at HYPE" from LeagueApps (server/events.js): GET only, same origin; null per gym unless switched on.
    if (/^\/api\/events\/?$/.test(url.pathname)) return serveEvents(request, env);

    // Lead forms (server/lead.js). On the preview every alert goes only to LEAD_ALERT_TO; with no key it answers 503.
    if (/^\/api\/lead\/?$/.test(url.pathname)) return handleLead(request, env, ctx);   // ctx.waitUntil: the ABC prospect runs after the reply

    // Any other /api/ address has no endpoint (CTO, 2026-12-18; was 503 not_configured): 404, never cached. Every
    // address the site calls is matched above (tests/worker-routes.test.mjs).
    if (url.pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });

    let path;
    try { path = decodeURIComponent(url.pathname); } catch { path = url.pathname; }

    const to = REDIRECTS[path] || REDIRECTS[path.endsWith('/') ? path : path + '/'];
    if (to) return Response.redirect(new URL(to, url).toString(), 301);

    // Directory URLs always end in a slash (matches the site's canonical URLs).
    if (!path.endsWith('/') && !/\.[a-z0-9]+$/i.test(path)) {
      return Response.redirect(url.origin + path + '/' + url.search, 301);
    }

    let key = (path.endsWith('/') ? path + 'index.html' : path).replace(/^\/+/, '');
    let status = 200;
    // KV only for files in this build (2026-12-19): a key left in KV from an older build (a photo since held or ruled
    // out) is not served; it answers 404 like any unknown address.
    const inBuild = Object.prototype.hasOwnProperty.call(ASSETS, key);
    // Today in Detroit; the build's day list is never served; a page past its days is an unknown address.
    let day = '';
    try { day = detroitDay(); } catch (e) { datedLog(key, e); }
    const gone = key === DATED_FILE || (day && pageOff(key, day));
    let body = gone ? null : SITE_TEXT[key] ?? (inBuild ? await kvFile(request, env, ctx, url, key) : null);
    if (body === null || body === undefined) {
      key = '404.html';
      status = 404;
      body = SITE_TEXT[key];
      if (body === undefined) return new Response('Not found', { status: 404 });
    }
    if (day && (key.endsWith('.html') || key === 'llms.txt' || /^sitemap.*\.xml$/.test(key))) body = datedText(key, body, day);

    const ext = key.split('.').pop().toLowerCase();
    const headers = new Headers(SECURITY);
    headers.set('content-type', TYPES[ext] || 'application/octet-stream');
    // build.txt: the deployed commit, read by the deploy's check (deploy-preview.py build_text_module); never cached.
    headers.set('cache-control', key === 'build.txt' ? 'no-store' : key.startsWith('_astro/')
      ? 'public, max-age=31536000, immutable'
      : ext === 'html' ? 'public, max-age=0, must-revalidate' : 'public, max-age=3600');
    // What changes at Detroit midnight (pages, llms.txt, sitemaps) never carries a validator, so no browser or cache can
    // revalidate yesterday's copy into a 304 (CTO, 2026-12-27). The headers above start fresh and this Worker never
    // answers 304; this line keeps it so if SECURITY ever gains one.
    if (ext === 'html' || key === 'llms.txt' || /^sitemap.*\.xml$/.test(key)) { headers.delete('etag'); headers.delete('last-modified'); }
    if (PREVIEW || (NOINDEX_HOST && url.hostname === NOINDEX_HOST)) headers.set('x-robots-tag', 'noindex, nofollow');
    // /join/: frames only from ABC's Pay Page and Turnstile (same rule as public/_headers for production).
    if (key === 'join/index.html') {
      headers.set('content-security-policy', "frame-src 'self' https://apipayservice.abcfinancial.net https://challenges.cloudflare.com; frame-ancestors 'self'");
    }

    // Video: Safari and iOS only play a file served with byte ranges.
    if (ext === 'mp4' && status === 200 && body instanceof ArrayBuffer) {
      const size = body.byteLength;
      headers.set('accept-ranges', 'bytes');
      const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
      if (m && (m[1] || m[2])) {
        let start = m[1] ? parseInt(m[1], 10) : size - parseInt(m[2], 10);
        let end = m[1] && m[2] ? parseInt(m[2], 10) : size - 1;
        if (start < 0) start = 0;
        if (end >= size) end = size - 1;
        if (start > end || start >= size) {
          headers.set('content-range', `bytes */${size}`);
          return new Response(null, { status: 416, headers });
        }
        headers.set('content-range', `bytes ${start}-${end}/${size}`);
        headers.set('content-length', String(end - start + 1));
        return new Response(request.method === 'HEAD' ? null : body.slice(start, end + 1), { status: 206, headers });
      }
      headers.set('content-length', String(size));
    }

    return new Response(request.method === 'HEAD' ? null : body, { status, headers });
  },

  // Cron Triggers (set by deploy/deploy-preview.py):
  // - weekly '0 9 * * 1': clear names, emails, phones and their hashes on sign-up records older than 1 year
  //   (server/joinstore.js purgeOldContacts). Also runs with each new sign-up.
  // - every 15 minutes: look up sign-ups left 'pending' or 'check' at ABC, one read each, and alert staff
  //   (server/join.js reconcileStale). Never re-sends a sign-up. Then retries member confirmation emails that did not
  //   go (server/join.js retryMemberConfirms; Resend only). On the real site only with deploy-live.py --joining-on.
  // - daily EVENTS_CRON ('0 10 * * *'): read HYPE's programs from LeagueApps, each site on its own (server/events.js).
  async scheduled(event, env, ctx) {
    if (event && event.cron === EVENTS_CRON) { ctx.waitUntil(runEvents(env).catch(() => null)); return; }
    if (!env.JOIN_DB) return;
    // Plan refresh (server/join.js refreshPlanLists): built, NOT scheduled. PLANS_REFRESH_CRON is in no schedule list
    // until Jamal approves scheduled ABC reads; checked here before the catch-all below, so it never runs the follow-up.
    if (event && event.cron === PLANS_REFRESH_CRON) { ctx.waitUntil(refreshPlanLists(env).catch(() => null)); return; }
    if (event && event.cron === '0 9 * * 1') ctx.waitUntil(purgeOldContacts(env.JOIN_DB));
    else {
      // One sign-up per run (CTO); then the member confirmation emails still owed (Resend only, no ABC call).
      const now = new Date();
      ctx.waitUntil(reconcileStale(env, now, 1).catch(() => null).then(() => retryMemberConfirms(env, now, 2)).catch(() => null));
    }
  },
};
