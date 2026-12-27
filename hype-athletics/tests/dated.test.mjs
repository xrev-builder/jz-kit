// Programs that end themselves (Jamal, 2026-12-27: "when a program is done and finished and the date passed ... it
// should immediately know to shut off said program"). The rules and the fold (server/dated.mjs), the build step
// (integrations/strip-comments.mjs finishPage, finishLines), the build helpers (src/lib/dated-build.mjs) and the
// Worker (deploy/worker.js) with the real module. One rule: a program shows ON its last day in Detroit and is gone the
// next day; ongoing programs and programs with no end never end.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { detroitDay, validSpec, visibleOn, fold, changeDays, nextDay, prevDay, foldSitemap, foldLines, esc, unesc, MARKERS, DATED_FILE, MAX_PARTS, MAX_DEPTH } from '../server/dated.mjs';
import { segmentsOver, specOver } from '../src/lib/dated-build.mjs';
import { finishPage, finishLines } from '../integrations/strip-comments.mjs';
import { currentOn, CURRENT_RULE } from './build-programs-of.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const BUILD = '2026-12-27';
const END = '2026-12-30';
const prog = { end: END, ongoing: false };
// The spec the build gives a card of a program ending END (src/data/change-days.ts when(isCurrentOn)).
const cardSpec = (p, days = [nextDay(p.end || BUILD)]) => specOver(BUILD, days, (d) => currentOn(p, d));

test('the rule pin: the build uses the one rule (src/data/programs.ts isCurrentOn, pinned in tests/build-programs-of.mjs)', () => {
  const src = readFileSync(join(ROOT, 'src/data/programs.ts'), 'utf8');
  assert.ok(src.includes(CURRENT_RULE));
  assert.ok(src.includes('export const currentOn = (day: string) => programs.filter((p) => isCurrentOn(p, day));'));
  assert.ok(src.includes('export const currentPrograms = currentOn(today);'));
});

test('a program shows ON its last day (Dec 30) and is gone the next day (Dec 31)', () => {
  const spec = cardSpec(prog);
  assert.equal(spec, `~${END}`);
  assert.equal(visibleOn(spec, END), true, 'shows on its last day');
  assert.equal(visibleOn(spec, '2026-12-31'), false, 'gone the day after');
  assert.equal(visibleOn(spec, BUILD), true);
  // The same answer as the rule itself, every day for two months.
  for (let d = BUILD; d < '2027-03-01'; d = nextDay(d)) assert.equal(visibleOn(spec, d), currentOn(prog, d), d);
  // Ongoing, or no end: never ends (no marker at all).
  assert.equal(cardSpec({ ongoing: true, end: END }), '~');
  assert.equal(cardSpec({ ongoing: false, end: null }), '~');
  // Already over by the build day: never built.
  assert.equal(specOver(BUILD, [], (d) => currentOn({ end: '2026-12-01' }, d)), null);
});

test('Detroit midnight: 11:59 PM on the last day still shows it; 12:00 AM the next day it is gone (EST and EDT)', () => {
  const spec = cardSpec(prog);
  const at = (iso) => detroitDay(new Date(iso));
  assert.equal(at('2026-12-31T04:59:59Z'), '2026-12-30', '11:59:59 PM Dec 30 in Detroit (EST, UTC-5)');
  assert.equal(at('2026-12-31T05:00:00Z'), '2026-12-31', '12:00 AM Dec 31 in Detroit');
  assert.equal(visibleOn(spec, at('2026-12-31T04:59:59Z')), true);
  assert.equal(visibleOn(spec, at('2026-12-31T05:00:00Z')), false);
  // Summer time (EDT, UTC-4).
  assert.equal(at('2027-07-01T03:59:00Z'), '2027-06-30');
  assert.equal(at('2027-07-01T04:00:00Z'), '2027-07-01');
});

test('specs: valid forms only; inclusive ranges; several ranges', () => {
  for (const ok of ['~', '~2026-12-30', '2026-12-31~', '2026-12-28~2026-12-30', '~2026-12-01,2026-12-05~']) assert.ok(validSpec(ok), ok);
  for (const bad of ['', 'x', '2026-12-30', '~2026-12-30,', '~2026-12-30 ', '~<b>', null]) assert.equal(validSpec(bad), false, String(bad));
  assert.equal(visibleOn('2026-12-28~2026-12-30', '2026-12-28'), true);
  assert.equal(visibleOn('2026-12-28~2026-12-30', '2026-12-27'), false);
  assert.equal(visibleOn('~2026-12-01,2026-12-05~', '2026-12-03'), false);
  assert.equal(visibleOn('~2026-12-01,2026-12-05~', '2026-12-05'), true);
  assert.throws(() => visibleOn('nope', BUILD));
  assert.equal(nextDay('2026-12-31'), '2027-01-01');
  assert.equal(prevDay('2027-03-01'), '2027-02-28');
});

test('build helper: segments merge equal runs; specs cover every day once, in order', () => {
  const days = ['2026-12-28', '2026-12-31', '2027-01-01', '2027-01-05'];
  const segs = segmentsOver(BUILD, days, (d) => (d < '2026-12-28' ? 'Starts Dec 28' : 'In progress'));
  assert.deepEqual(segs, [{ spec: '~2026-12-27', value: 'Starts Dec 28' }, { spec: '2026-12-28~', value: 'In progress' }]);
  assert.deepEqual(segmentsOver(BUILD, days, () => 1), [{ spec: '~', value: 1 }]);
  const year = segmentsOver(BUILD, days, (d) => d.slice(0, 4));
  assert.deepEqual(year.map((s) => s.spec), ['~2026-12-31', '2027-01-01~']);
  for (let d = BUILD; d < '2027-02-01'; d = nextDay(d)) assert.equal(year.filter((s) => visibleOn(s.spec, d)).length, 1, d);
  assert.equal(specOver(BUILD, days, (d) => d < '2027-01-01'), '~2026-12-31');
  assert.equal(specOver(BUILD, days, (d) => d >= '2026-12-28' && d < '2027-01-01'), '2026-12-28~2026-12-31');
});

const PAGE = [
  '<h1>Programs</h1><p>',
  '<!--hd:~2026-12-30-->3<!--/hd--><!--hd:2026-12-31~-->2<!--/hd--> programs</p><ul>',
  '<!--hd:~2026-12-30--><li>Winter clinic -- ends 30% <b>soon</b><!--hd:~2026-12-28-->Starts Dec 28<!--/hd--><!--hd:2026-12-29~-->In progress<!--/hd--></li><!--/hd-->',
  '<li>Open gym</li></ul>',
].join('');
const visible = (html) => html.replace(MARKERS, '');

test('fold: each day reads as that day\'s build; nested parts; any day from any day; idempotent; "-" and "%" kept exactly', () => {
  const b = fold(PAGE, BUILD);
  assert.equal(visible(b), '<h1>Programs</h1><p>3 programs</p><ul><li>Winter clinic -- ends 30% <b>soon</b>Starts Dec 28</li><li>Open gym</li></ul>');
  assert.equal(visible(fold(b, '2026-12-29')), '<h1>Programs</h1><p>3 programs</p><ul><li>Winter clinic -- ends 30% <b>soon</b>In progress</li><li>Open gym</li></ul>');
  assert.equal(visible(fold(b, '2026-12-30')), visible(fold(b, '2026-12-29')), 'shows on its last day');
  assert.equal(visible(fold(b, '2026-12-31')), '<h1>Programs</h1><p>2 programs</p><ul><li>Open gym</li></ul>', 'gone the day after');
  // A folded part holds no "-" (a comment can't end early) and reads back exactly; no other comment is left.
  const gone = fold(b, '2026-12-31');
  for (const m of gone.matchAll(/<!--hd:[0-9~,-]*?\|([^-]*)-->/g)) assert.equal(m[1].includes('-'), false);
  assert.equal(visible(gone).includes('<!--'), false);
  assert.equal(unesc(esc('a--b %2D 100%')), 'a--b %2D 100%');
  // Path independence (what shows) and idempotence (bytes): folding from any earlier fold gives the same page. The
  // Worker always folds from the file as built.
  for (const d of ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-02-01']) {
    assert.equal(visible(fold(fold(gone, '2026-12-28'), d)), visible(fold(b, d)), d);
    assert.equal(fold(fold(b, d), d), fold(b, d), d);
  }
  assert.deepEqual(changeDays(b), ['2026-12-29', '2026-12-31']);
});

// fold in its own thread, stopped after `ms`: a loop fails this test instead of hanging the suite (a test timeout
// can't stop a synchronous loop on the main thread; 5e306e7 looped for ever on a folded part showing again).
function foldInThread(html, day, ms = 3000) {
  const code = `const { parentPort, workerData } = require('node:worker_threads');
    import(workerData.mod).then((m) => { try { parentPort.postMessage({ ok: m.fold(workerData.html, workerData.day) }); } catch (e) { parentPort.postMessage({ err: String(e.message) }); } });`;
  return new Promise((resolve, reject) => {
    const w = new Worker(code, { eval: true, workerData: { mod: pathToFileURL(join(ROOT, 'server', 'dated.mjs')).href, html, day } });
    const timer = setTimeout(() => { w.terminate(); reject(new Error(`fold did not return within ${ms} ms: a loop`)); }, ms);
    w.once('message', (v) => { clearTimeout(timer); w.terminate(); v.err ? reject(new Error(v.err)) : resolve(v.ok); });
    w.once('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

test('fold returns when a folded part shows again, one and two levels deep (the 5e306e7 endless loop)', { timeout: 20000 }, async () => {
  // One level: hidden on the build day, shows from Dec 29 ("In progress").
  const one = '<p>a<!--hd:2026-12-29~|In progress-->b</p>';
  assert.equal(await foldInThread(one, '2026-12-29'), '<p>a<!--hd:2026-12-29~-->In progress<!--/hd-->b</p>');
  // Two levels: a folded part holding a folded part, both showing on the day; and text after each, so a restart
  // of the outer loop would be seen.
  const inner = '<i>x</i><!--hd:2027-01-01~|<b>new year</b>-->';
  const two = `<ul><!--hd:2026-12-29~|${esc(`<li>${inner}</li>`)}-->tail</ul>`;
  const out = await foldInThread(two, '2027-01-02');
  assert.equal(out, '<ul><!--hd:2026-12-29~--><li><i>x</i><!--hd:2027-01-01~--><b>new year</b><!--/hd--></li><!--/hd-->tail</ul>');
  assert.equal(out.replace(MARKERS, ''), '<ul><li><i>x</i><b>new year</b></li>tail</ul>');
  // Several folded parts in a row, each showing: every one once, in order.
  const row = [1, 2, 3].map((n) => `<!--hd:2026-12-29~|${n}-->`).join(',');
  assert.equal((await foldInThread(row, '2026-12-30')).replace(MARKERS, ''), '1,2,3');
  // The same on the main thread now (the thread proved it returns).
  assert.equal(fold(two, '2027-01-02'), out);
});

test('fold: hard stops throw (so the Worker serves the page as built): too many parts, nested too deep', () => {
  const many = '<!--hd:~2026-12-30-->x<!--/hd-->'.repeat(MAX_PARTS);   // 2 tokens a part
  assert.throws(() => fold(many, BUILD), /too many parts/);
  let deep = 'x';
  for (let i = 0; i <= MAX_DEPTH + 1; i++) deep = `<!--hd:2026-12-29~|${esc(deep)}-->`;
  assert.throws(() => fold(deep, '2026-12-30'), /nested too deep/);
  let open = 'x';
  for (let i = 0; i <= MAX_DEPTH + 1; i++) open = `<!--hd:~2026-12-30-->${open}<!--/hd-->`;
  assert.throws(() => fold(open, BUILD), /nested too deep/);
  // Within the limits: fine.
  let ok = 'x';
  for (let i = 0; i < 3; i++) ok = `<!--hd:2026-12-29~|${esc(ok)}-->`;
  assert.equal(fold(ok, '2026-12-30').replace(MARKERS, ''), 'x');
});

test('no shared regex keeps a place between calls: fold, changeDays and the build step give the same answer twice', async () => {
  const b = fold(PAGE, BUILD);
  for (const d of ['2026-12-29', '2026-12-31']) assert.equal(fold(b, d), fold(b, d));
  assert.deepEqual(changeDays(b), changeDays(b));
  const html = `<!--hd-page:~${END}--><p><!--hd:2026-12-31~-->later<!--/hd--></p>`;
  assert.deepEqual(await finishPage(html, BUILD), await finishPage(html, BUILD));
  // The module's /g regexes are only used through matchAll or replace, which never keep a place.
  const src = readFileSync(join(ROOT, 'server/dated.mjs'), 'utf8');
  assert.equal(/TOKEN\.(exec|test|lastIndex)|MARKERS\.(exec|test|lastIndex)/.test(src), false);
});

test('fold: a marker out of place throws (the Worker then serves the page as built)', () => {
  assert.throws(() => fold('<!--hd:~2026-12-30-->x', BUILD), /no closing/);
  assert.throws(() => fold('x<!--/hd-->', BUILD), /no opening/);
  assert.throws(() => fold('<!--hd:~2026-12-30--><!--/hd-->', 'today'), /bad day/);
});

test('sitemap and llms.txt: a page past its days leaves the sitemap; its lines leave llms.txt', () => {
  const xml = '<urlset><url><loc>https://hypeathletics.org/programs/winter/</loc></url><url><loc>https://hypeathletics.org/</loc></url></urlset>';
  const pages = { 'programs/winter/index.html': `~${END}` };
  assert.equal(foldSitemap(xml, pages, END), xml);
  assert.equal(foldSitemap(xml, pages, '2026-12-31'), '<urlset><url><loc>https://hypeathletics.org/</loc></url></urlset>');
  const txt = 'a\n- Winter clinic\n- Open gym\n';
  assert.equal(foldLines(txt, { 1: `~${END}` }, END), txt);
  assert.equal(foldLines(txt, { 1: `~${END}` }, '2026-12-31'), 'a\n- Open gym\n');
});

test('build step: the page\'s days are taken off and returned; notes stripped, markers kept, folded for the build day', async () => {
  const html = `<html><body><!-- a note for the team --><!--hd-page:~${END}--><p><!--hd:2026-12-31~-->later<!--/hd-->now</p></body></html>`;
  const r = await finishPage(html, BUILD);
  assert.equal(r.spec, `~${END}`);
  assert.equal(r.html, `<html><body><p><!--hd:2026-12-31~|later-->now</p></body></html>`);
  assert.equal((await finishPage('<p>plain<!-- x --></p>', BUILD)).spec, null);
  // Strict page mark (Chief of Staff, 2026-12-27): one that doesn't read, or a second one, stops the build.
  await assert.rejects(finishPage('<!--hd-page:soon-->', BUILD), /a page mark that does not read/);
  await assert.rejects(finishPage(`<!--hd-page:~${END}--><!--hd-page:~${END}-->`, BUILD), /more than one page mark/);
  await assert.rejects(finishPage('<!--hd-page:2026~-->', BUILD), /bad page spec/);
  const t = finishLines(`a\n- Winter\n- Open\n\n<!--hd-lines:{"1":"~${END}"}`, BUILD);
  assert.deepEqual(t, { text: 'a\n- Winter\n- Open\n', lines: { 1: `~${END}` } });
  assert.deepEqual(finishLines('plain\n', BUILD), { text: 'plain\n', lines: {} });
  assert.throws(() => finishLines('a\n<!--hd-lines:{"x":"~"}', BUILD));
});

// The real Worker with the real day module, at a set clock.
async function loadWorker(siteText) {
  let src = readFileSync(join(ROOT, 'deploy', 'worker.js'), 'utf8');
  src = src.split('\n').filter((l) => !/^import .* from '\.\/[\w.-]+';/.test(l)).join('\n');
  src = src.replace('__REDIRECTS__', '{"/programs/moved/":"/programs/"}').replace('__PREVIEW__', 'false').replace('__NOINDEX_HOST__', '""').replace('__CANONICAL_HOST__', '""');
  const stubs = [
    'const handleDayPass = () => null, handleLead = () => null, handleJoin = () => null, namesSandbox = async () => false;',
    'const reconcileStale = async () => null, retryMemberConfirms = async () => null, refreshPlanLists = async () => null, purgeOldContacts = async () => null;',
    'const serveEvents = () => null, runEvents = async () => null; const PLANS_REFRESH_CRON = "x", EVENTS_CRON = "y";',
    `const SITE_TEXT = ${JSON.stringify(siteText)}; const ASSETS = {};`,
    `import { DATED_FILE, detroitDay, visibleOn, fold, foldSitemap, foldLines, changeDays } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'dated.mjs')).href)};`,
  ].join('\n');
  return (await import(`data:text/javascript;base64,${Buffer.from(`${stubs}\n${src}\n// ${Math.random()}`).toString('base64')}`)).default;
}
const SITE = {
  'index.html': fold(PAGE, BUILD),
  'programs/winter/index.html': '<h1>Winter clinic</h1>',
  'programs/moved/index.html': '<h1>moved</h1>',
  'bad/index.html': '<p><!--hd:~2026-12-30-->unclosed</p>',
  '404.html': '<h1>Not found</h1>',
  'sitemap-0.xml': '<urlset><url><loc>https://hypeathletics.org/programs/winter/</loc></url><url><loc>https://hypeathletics.org/</loc></url></urlset>',
  'llms.txt': 'a\n- Winter clinic\n- Open gym\n',
  [DATED_FILE]: JSON.stringify({ day: BUILD, pages: { 'programs/winter/index.html': `~${END}` }, llms: { 1: `~${END}` } }),
};
async function at(iso, path) {
  mock.timers.enable({ apis: ['Date'], now: new Date(iso) });
  try {
    const w = await loadWorker(SITE);
    const r = await w.fetch(new Request(`https://hypeathletics.org${path}`), {}, { waitUntil() {} });
    return { status: r.status, text: await r.text(), cc: r.headers.get('cache-control') };
  } finally { mock.timers.reset(); }
}

test('Worker: a program page shows through 11:59 PM on its last day and is a 404 from 12:00 AM the next day in Detroit', async () => {
  const last = await at('2026-12-31T04:59:00Z', '/programs/winter/');
  assert.deepEqual([last.status, last.text], [200, '<h1>Winter clinic</h1>']);
  const after = await at('2026-12-31T05:00:00Z', '/programs/winter/');
  assert.deepEqual([after.status, after.text], [404, '<h1>Not found</h1>']);
  assert.equal(after.cc, 'public, max-age=0, must-revalidate');
  // A redirect for the address still wins (checked first).
  assert.equal((await at('2027-03-01T12:00:00Z', '/programs/moved/')).status, 301);
  // The day list is never served.
  assert.equal((await at('2026-12-28T12:00:00Z', `/${DATED_FILE}`)).status, 404);
});

test('Worker: marked parts, the sitemap and llms.txt follow the day; before the first change the file is as built', async () => {
  assert.equal((await at('2026-12-28T12:00:00Z', '/')).text, SITE['index.html'], 'no part changes before Dec 29: the bytes as built');
  assert.equal(visible((await at('2026-12-29T12:00:00Z', '/')).text), visible(fold(PAGE, '2026-12-29')));
  assert.equal(visible((await at('2026-12-31T05:00:00Z', '/')).text), '<h1>Programs</h1><p>2 programs</p><ul><li>Open gym</li></ul>');
  assert.equal((await at('2026-12-31T05:00:00Z', '/sitemap-0.xml')).text, '<urlset><url><loc>https://hypeathletics.org/</loc></url></urlset>');
  assert.equal((await at('2026-12-31T04:59:00Z', '/llms.txt')).text, SITE['llms.txt']);
  assert.equal((await at('2026-12-31T05:00:00Z', '/llms.txt')).text, 'a\n- Open gym\n');
});

test('Worker: no ETag or Last-Modified on pages, llms.txt or sitemaps; a conditional request after midnight gets today\'s full page, never a 304', async () => {
  const cond = { 'if-none-match': '"x"', 'if-modified-since': 'Wed, 30 Dec 2026 12:00:00 GMT' };
  for (const [iso, path] of [['2026-12-30T12:00:00Z', '/'], ['2026-12-31T05:00:00Z', '/'], ['2026-12-31T05:00:00Z', '/programs/winter/'],
    ['2026-12-31T05:00:00Z', '/llms.txt'], ['2026-12-31T05:00:00Z', '/sitemap-0.xml']]) {
    mock.timers.enable({ apis: ['Date'], now: new Date(iso) });
    let r;
    try { r = await (await loadWorker(SITE)).fetch(new Request(`https://hypeathletics.org${path}`, { headers: cond }), {}, { waitUntil() {} }); } finally { mock.timers.reset(); }
    assert.notEqual(r.status, 304, `${iso} ${path}`);
    assert.equal(r.headers.get('etag'), null, `${iso} ${path}`);
    assert.equal(r.headers.get('last-modified'), null, `${iso} ${path}`);
    assert.ok((await r.text()).length > 0, `${iso} ${path}`);
  }
  // After midnight the body is today's, conditional headers or not.
  assert.equal(visible((await at('2026-12-31T05:00:00Z', '/')).text), '<h1>Programs</h1><p>2 programs</p><ul><li>Open gym</li></ul>');
  // The source: the guard line, and no 304 anywhere in the Worker.
  const w = readFileSync(join(ROOT, 'deploy', 'worker.js'), 'utf8');
  assert.ok(w.includes("if (ext === 'html' || key === 'llms.txt' || /^sitemap.*\\.xml$/.test(key)) { headers.delete('etag'); headers.delete('last-modified'); }"));
  assert.equal(/\b304\b/.test(w.replace(/\/\/[^\n]*/g, '')), false);
  assert.equal(/headers\.set\('(etag|last-modified)'/i.test(w), false);
});

test('Worker: an error serves the page as built and logs one line with the file key only', async () => {
  const logged = [];
  const orig = console.log;
  console.log = (...a) => { logged.push(a.map(String).join(' ')); };
  let r;
  try { r = await at('2027-01-05T12:00:00Z', '/bad/'); } finally { console.log = orig; }
  assert.deepEqual([r.status, r.text], [200, SITE['bad/index.html']]);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /^dated-error \{"key":"bad\/index\.html","error":"[^"]*"\}$/);
});

// The REFERENCE: the 6ed0b24 fold, copied as it was (string building, re-slicing at each closing marker). The linear
// fold in server/dated.mjs must give exactly its output (CTO, 2026-12-27).
const REF_TOKEN = /<!--hd:([0-9~,-]*?)(?:\|([^-]*))?-->|<!--\/hd-->/g;
function foldRef(html, day, budget = { parts: 0 }, depth = 0) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`dated: bad day "${day}"`);
  if (depth > MAX_DEPTH) throw new Error('dated: parts nested too deep');
  let out = '';
  let at = 0;
  const open = [];
  for (const m of html.matchAll(REF_TOKEN)) {
    if (++budget.parts > MAX_PARTS) throw new Error('dated: too many parts');
    if (open.length + depth > MAX_DEPTH) throw new Error('dated: parts nested too deep');
    out += html.slice(at, m.index);
    at = m.index + m[0].length;
    if (m[0] === '<!--/hd-->') {
      const f = open.pop();
      if (!f) throw new Error('dated: a closing marker with no opening one');
      const inner = out.slice(f.from);
      out = out.slice(0, f.mark) + (visibleOn(f.spec, day) ? `<!--hd:${f.spec}-->${inner}<!--/hd-->` : `<!--hd:${f.spec}|${esc(inner)}-->`);
    } else if (m[2] !== undefined) {
      if (!validSpec(m[1])) throw new Error(`dated: bad spec "${m[1]}"`);
      out += visibleOn(m[1], day) ? `<!--hd:${m[1]}-->${foldRef(unesc(m[2]), day, budget, depth + open.length + 1)}<!--/hd-->` : m[0];
    } else {
      if (!validSpec(m[1])) throw new Error(`dated: bad spec "${m[1]}"`);
      open.push({ spec: m[1], mark: out.length, from: out.length + `<!--hd:${m[1]}-->`.length });
      out += `<!--hd:${m[1]}-->`;
    }
  }
  if (open.length) throw new Error('dated: an opening marker with no closing one');
  return out + html.slice(at);
}
const errOf = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
// Every day a page could change, the day before each, and one far ahead.
const daysFor = (html) => [...new Set(changeDays(html).flatMap((d) => [prevDay(d), d]).concat(['2026-12-01', '2027-06-30']))].sort();

test('linear fold = the reference fold, on the test pages at every change day, and from every day\'s output again; same errors', () => {
  const inner = `<i>x</i><!--hd:2027-01-01~|${esc('<b>new year - 50%</b>')}-->`;
  const pages = [
    PAGE, fold(PAGE, BUILD), fold(PAGE, '2027-01-05'),
    `<ul><!--hd:2026-12-29~|${esc(`<li>${inner}</li>`)}-->tail</ul>`,
    '<p>a<!--hd:~2026-12-30-->b<!--hd:2026-12-31~-->c<!--hd:~2026-12-29,2027-01-02~-->d<!--/hd--><!--/hd-->e<!--/hd-->f</p>',
    '<p>no parts - 100%</p>', '',
  ];
  for (const page of pages) {
    for (const d of daysFor(page)) {
      const a = fold(page, d); const b = foldRef(page, d);
      assert.equal(a, b, `${d}: ${page.slice(0, 60)}`);
      for (const d2 of daysFor(page)) assert.equal(fold(a, d2), foldRef(b, d2), `${d} then ${d2}`);
    }
  }
  for (const bad of ['<!--/hd-->', '<!--hd:~2026-12-30-->x', '<!--hd:soon-->x<!--/hd-->', '<!--hd:2026~|x-->']) {
    assert.equal(errOf(() => fold(bad, BUILD)), errOf(() => foldRef(bad, BUILD)), bad);
  }
  assert.equal(errOf(() => fold('x', 'soon')), errOf(() => foldRef('x', 'soon')));
});

// CPU time of the fold on the biggest built pages (the home page and the programs page), against the free plan's 10 ms
// per request. Needs a build: HYPE_BUILD=preview|live, like the other built-site tests.
const DIST = process.env.HYPE_DIST || 'dist';
const built = process.env.HYPE_BUILD && existsSync(join(DIST, 'index.html')) ? false : 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build';
const distHtml = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? distHtml(join(dir, e.name)) : e.name.endsWith('.html') ? [join(dir, e.name)] : []));
test('linear fold = the reference fold for every built page at every change day (and the day before each)', { skip: built }, () => {
  let n = 0;
  for (const f of distHtml(DIST)) {
    const html = readFileSync(f, 'utf8');
    for (const d of daysFor(html)) { assert.equal(fold(html, d), foldRef(html, d), `${f} ${d}`); n++; }
  }
  console.log(`dated fold: ${n} page-days compared, all equal`);
  assert.ok(n > 0);
});
test('CPU: the fold of the home and programs pages, logged (first call, warm, and the reference), under the CTO\'s 2 ms', { skip: built }, () => {
  for (const f of ['index.html', 'programs/index.html']) {
    const html = readFileSync(join(DIST, f), 'utf8');
    const day = '2027-03-01';   // far ahead: most parts change
    const t00 = performance.now(); fold(html, day); const cold = performance.now() - t00;   // first call in this process
    const runs = 20;
    // The median of 9 rounds (CTO, 2026-12-27): one round slowed by a busy PC doesn't decide, a slow fold still fails.
    const rounds = Array.from({ length: 9 }, () => {
      const t0 = performance.now();
      for (let i = 0; i < runs; i++) fold(html, day);
      return (performance.now() - t0) / runs;
    }).sort((a, b) => a - b);
    const ms = rounds[4];
    const t1 = performance.now();
    for (let i = 0; i < runs; i++) foldRef(html, day);
    const ref = (performance.now() - t1) / runs;
    console.log(`dated fold ${f}: ${(html.length / 1024).toFixed(0)} KB, ${cold.toFixed(2)} ms first, ${ms.toFixed(2)} ms warm, median of 9 (${rounds[0].toFixed(2)} to ${rounds[8].toFixed(2)}) (reference ${ref.toFixed(2)} ms)`);
    // The CTO's limit: 2 ms a page (the free plan cuts a request at 10 ms, and the fail-safe can't catch that).
    assert.ok(ms < 2, `${f}: ${ms.toFixed(2)} ms warm, over the 2 ms limit`);
  }
});
