// Edge cache for KV files (deploy/worker.js kvFile, technical reviewer 2026-12-19, a cutover blocker: the free plan
// allows 100,000 KV reads a day). The real Worker source runs against a fake KV that counts reads and a fake
// caches.default that records every match and put.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const BUILD = 'a'.repeat(40);
const H = { jpg: '1'.repeat(64), font: '2'.repeat(64), mp4: '3'.repeat(64), newJpg: '4'.repeat(64) };
const BYTES = { 'og/a.jpg': 'photo-bytes', '_astro/f.AbC1.woff2': 'font-bytes', 'v/clip.mp4': '0123456789', 'og/held.jpg': 'held-bytes', 'og/empty.jpg': '' };

async function loadWorker({ siteText, assets, preview = true }) {
  let src = readFileSync(join(ROOT, 'deploy', 'worker.js'), 'utf8');
  src = src.split('\n').filter((l) => !/^import .* from '\.\/[\w.-]+';/.test(l)).join('\n');
  src = src.replace('__REDIRECTS__', '{}').replace('__PREVIEW__', String(preview)).replace('__NOINDEX_HOST__', '""').replace('__CANONICAL_HOST__', '""');
  const stubs = [
    'const handleDayPass = () => null, handleJoin = () => null, namesSandbox = async () => false;',
    'const handleLead = () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } });',
    'const reconcileStale = async () => null, retryMemberConfirms = async () => null, refreshPlanLists = async () => null, purgeOldContacts = async () => null;',
    'const serveEvents = () => null, runEvents = async () => null; const PLANS_REFRESH_CRON = "x", EVENTS_CRON = "y";',
    `const SITE_TEXT = ${JSON.stringify(siteText)}; const ASSETS = ${JSON.stringify(assets)};`,
    // The real day rules (server/dated.mjs), as the upload sends them beside the Worker.
    `import { DATED_FILE, detroitDay, visibleOn, fold, foldSitemap, foldLines, changeDays } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'dated.mjs')).href)};`,
  ].join('\n');
  const mod = await import(`data:text/javascript;base64,${Buffer.from(`${stubs}\n${src}\n// ${Math.random()}`).toString('base64')}`);
  return mod.default;
}

function fakes() {
  const kvGets = [];
  const env = { SITE: { async get(key, opts) {
    assert.equal(opts.type, 'arrayBuffer');
    kvGets.push(key);
    if (!(key in BYTES)) return null;
    const b = Buffer.from(BYTES[key]); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  } } };
  const store = new Map(); const matches = []; const puts = [];
  globalThis.caches = { default: {
    async match(req) { matches.push(req.url); const v = store.get(req.url); return v ? new Response(v.body.slice(0), { headers: v.headers }) : undefined; },
    async put(req, res) { puts.push({ url: req.url, cacheControl: res.headers.get('cache-control'), status: res.status }); store.set(req.url, { body: await res.arrayBuffer(), headers: res.headers }); },
  } };
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  const settle = () => Promise.all(pending.splice(0));
  return { env, kvGets, store, matches, puts, ctx, settle };
}
const ASSETS = { 'og/a.jpg': H.jpg, '_astro/f.AbC1.woff2': H.font, 'v/clip.mp4': H.mp4, 'og/empty.jpg': H.newJpg };
const SITE_TEXT = { 'index.html': '<h1>home</h1>', '404.html': 'not here', 'build.txt': BUILD };
const headerList = (r) => [...r.headers.entries()].sort();

test('edge cache: a second GET of the same file makes no KV read; the browser sees the same bytes and headers as before', async () => {
  const f = fakes();
  const worker = await loadWorker({ siteText: SITE_TEXT, assets: ASSETS });
  const get = (p, init) => worker.fetch(new Request(`https://hypeathletics.xrev.co${p}`, init), f.env, f.ctx);
  const first = await get('/og/a.jpg'); await f.settle();
  const second = await get('/og/a.jpg');
  assert.deepEqual(f.kvGets, ['og/a.jpg']);   // one KV read in all
  assert.equal(Buffer.from(await first.arrayBuffer()).toString(), 'photo-bytes');
  assert.equal(Buffer.from(await second.arrayBuffer()).toString(), 'photo-bytes');
  // Headers: exactly as before the cache (fixture), on the miss and on the hit.
  const FIXTURE = [['cache-control', 'public, max-age=3600'], ['content-type', 'image/jpeg'], ['permissions-policy', 'camera=(), microphone=(), geolocation=()'],
    ['referrer-policy', 'strict-origin-when-cross-origin'], ['x-content-type-options', 'nosniff'], ['x-frame-options', 'SAMEORIGIN'], ['x-robots-tag', 'noindex, nofollow']];
  assert.deepEqual(headerList(first), FIXTURE);
  assert.deepEqual(headerList(second), FIXTURE);
  // The key carries the build id, the file's hash and its path; the long life is on the edge copy only.
  assert.deepEqual(f.puts.map((p) => p.url), [`https://hypeathletics.xrev.co/__kv-cache/${BUILD}/${H.jpg}/og/a.jpg`]);
  assert.equal(f.puts[0].cacheControl, 'public, max-age=2592000, s-maxage=2592000');
  assert.equal(f.puts[0].status, 200);
  // A query string never makes a new key (normalised to the path), and hashed _astro/ files keep their year-long header.
  await get('/og/a.jpg?v=123'); await get('/og/a.jpg?v=456'); await f.settle();
  assert.deepEqual(f.kvGets, ['og/a.jpg']);
  assert.equal(f.puts.length, 1);
  const font = await get('/_astro/f.AbC1.woff2'); await f.settle();
  const font2 = await get('/_astro/f.AbC1.woff2');
  assert.equal(font2.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.deepEqual(headerList(font), headerList(font2));
  assert.deepEqual(f.kvGets, ['og/a.jpg', '_astro/f.AbC1.woff2']);
});

test('edge cache: a new build never reads an old build\'s copy (the key includes the build id)', async () => {
  const f = fakes();
  const w1 = await loadWorker({ siteText: SITE_TEXT, assets: ASSETS });
  await w1.fetch(new Request('https://hypeathletics.xrev.co/og/a.jpg'), f.env, f.ctx); await f.settle();
  const w2 = await loadWorker({ siteText: { ...SITE_TEXT, 'build.txt': 'b'.repeat(40) }, assets: ASSETS });
  await w2.fetch(new Request('https://hypeathletics.xrev.co/og/a.jpg'), f.env, f.ctx); await f.settle();
  assert.deepEqual(f.kvGets, ['og/a.jpg', 'og/a.jpg']);
  assert.deepEqual(f.puts.map((p) => p.url.split('/')[4]), [BUILD, 'b'.repeat(40)]);
  // No build id: no cache at all (KV as before).
  const g = fakes();
  const w0 = await loadWorker({ siteText: { 'index.html': 'x', '404.html': 'n' }, assets: ASSETS });
  await w0.fetch(new Request('https://hypeathletics.xrev.co/og/a.jpg'), g.env, g.ctx); await g.settle();
  assert.deepEqual([g.matches, g.puts], [[], []]);
});

test('edge cache: a file not in the build answers 404 even with a cached copy under the old key; a 404 and an empty body are never cached', async () => {
  const f = fakes();
  // A copy of og/held.jpg cached by an earlier deploy of this same build id (the worst case).
  f.store.set(`https://hypeathletics.xrev.co/__kv-cache/${BUILD}/${H.jpg}/og/held.jpg`, { body: Buffer.from('held-bytes').buffer, headers: new Headers() });
  const worker = await loadWorker({ siteText: SITE_TEXT, assets: ASSETS });   // og/held.jpg is not in ASSETS
  const r = await worker.fetch(new Request('https://hypeathletics.xrev.co/og/held.jpg'), f.env, f.ctx); await f.settle();
  assert.equal(r.status, 404);
  assert.equal(await r.text(), 'not here');
  assert.deepEqual([f.matches, f.puts, f.kvGets], [[], [], []]);   // inBuild is checked before any lookup
  // In the build but missing in KV: 404, nothing put. An empty body: served, never put.
  const w2 = await loadWorker({ siteText: SITE_TEXT, assets: { ...ASSETS, 'og/gone.jpg': H.newJpg } });
  const gone = await w2.fetch(new Request('https://hypeathletics.xrev.co/og/gone.jpg'), f.env, f.ctx); await f.settle();
  assert.equal(gone.status, 404);
  await w2.fetch(new Request('https://hypeathletics.xrev.co/og/empty.jpg'), f.env, f.ctx); await f.settle();
  assert.deepEqual(f.puts, []);
});

test('edge cache: html, build.txt, the 404 page, /api/ and HEAD never touch the cache', async () => {
  const f = fakes();
  const worker = await loadWorker({ siteText: SITE_TEXT, assets: ASSETS });
  const get = (p, init) => worker.fetch(new Request(`https://hypeathletics.xrev.co${p}`, init), f.env, f.ctx);
  assert.equal((await get('/')).status, 200);
  assert.equal(await (await get('/build.txt')).text(), BUILD);
  assert.equal((await get('/no-such-page/')).status, 404);
  assert.equal((await get('/api/nothing')).status, 404);
  assert.equal((await get('/api/lead', { method: 'POST', body: '{}' })).status, 503);
  assert.equal((await get('/og/a.jpg', { method: 'HEAD' })).status, 200);
  await f.settle();
  assert.deepEqual([f.matches, f.puts], [[], []]);
  assert.deepEqual(f.kvGets, ['og/a.jpg']);   // HEAD, from KV as before
});

const VIDEO_KEY = `https://hypeathletics.xrev.co/__kv-cache/${BUILD}/${H.mp4}/v/clip.mp4`;
test('edge cache: video Range requests are cut from the cached full file; only the full body is ever put', async () => {
  for (const firstRange of ['bytes=2-5', null]) {   // the first fetch ranged (an iPhone) or full
    const f = fakes();
    const worker = await loadWorker({ siteText: SITE_TEXT, assets: ASSETS });
    const get = (range) => worker.fetch(new Request('https://hypeathletics.xrev.co/v/clip.mp4', range ? { headers: { range } } : {}), f.env, f.ctx);
    const first = await get(firstRange); await f.settle();
    assert.equal(first.status, firstRange ? 206 : 200);
    assert.equal(Buffer.from(await first.arrayBuffer()).toString(), firstRange ? '2345' : '0123456789');
    assert.deepEqual(f.kvGets, ['v/clip.mp4']);
    // One put, of the full 200 body, under the key with no Range in it.
    assert.deepEqual(f.puts.map((p) => [p.url, p.status]), [[VIDEO_KEY, 200]]);
    assert.equal(Buffer.from(f.store.get(VIDEO_KEY).body).toString(), '0123456789');
    // A second bytes=2-5: no KV read, still 206 with the right range.
    const part = await get('bytes=2-5'); await f.settle();
    assert.equal(part.status, 206);
    assert.equal(Buffer.from(await part.arrayBuffer()).toString(), '2345');
    assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(part.headers.get('content-length'), '4');
    assert.equal(part.headers.get('accept-ranges'), 'bytes');
    // bytes=0- is the whole body; a suffix range and an unsatisfiable one still answer as before.
    const all = await get('bytes=0-');
    assert.equal(all.status, 206);
    assert.equal(Buffer.from(await all.arrayBuffer()).toString(), '0123456789');
    assert.equal(all.headers.get('content-range'), 'bytes 0-9/10');
    const tail = await get('bytes=-3');
    assert.equal(Buffer.from(await tail.arrayBuffer()).toString(), '789');
    const bad = await get('bytes=20-30');
    assert.equal(bad.status, 416);
    assert.equal(bad.headers.get('content-range'), 'bytes */10');
    // A full GET after the ranges: from the cache, the same headers as ever.
    const full = await get(null); await f.settle();
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-length'), '10');
    assert.equal(Buffer.from(await full.arrayBuffer()).toString(), '0123456789');
    assert.deepEqual(f.kvGets, ['v/clip.mp4']);   // one KV read in all
    assert.equal(f.puts.length, 1);               // never a 206 or a slice
    assert.equal(Buffer.from(f.store.get(VIDEO_KEY).body).toString(), '0123456789');
  }
});

test('edge cache: the source keeps inBuild first and the browser headers unchanged', () => {
  const w = readFileSync(join(ROOT, 'deploy', 'worker.js'), 'utf8');
  // inBuild first; then (programs that end themselves, 2026-12-27) a page past its days, or the day list, is not read.
  assert.match(w, /const inBuild = Object\.prototype\.hasOwnProperty\.call\(ASSETS, key\);\n[\s\S]{0,300}?const gone = key === DATED_FILE \|\| \(day && pageOff\(key, day\)\);\n\s+let body = gone \? null : SITE_TEXT\[key\] \?\? \(inBuild \? await kvFile\(request, env, ctx, url, key\) : null\);/);
  assert.match(w, /headers\.set\('cache-control', key === 'build\.txt' \? 'no-store' : key\.startsWith\('_astro\/'\)\n\s+\? 'public, max-age=31536000, immutable'\n\s+: ext === 'html' \? 'public, max-age=0, must-revalidate' : 'public, max-age=3600'\);/);
  assert.equal((w.match(/env\.SITE\.get\(/g) || []).length, 1);
});
