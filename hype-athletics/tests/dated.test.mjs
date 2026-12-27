// Programs that end themselves (Jamal, 2026-12-27: "when a program is done and finished and the date passed ... it
// should immediately know to shut off said program"). The rules and the fold (server/dated.mjs), the build step
// (integrations/strip-comments.mjs finishPage, finishLines), the build helpers (src/lib/dated-build.mjs) and the
// Worker (deploy/worker.js) with the real module. One rule: a program shows ON its last day in Detroit and is gone the
// next day; ongoing programs and programs with no end never end.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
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

// CPU time of the fold on the biggest built pages (the home page and the programs page), against the free plan's 10 ms
// per request. Needs a build: HYPE_BUILD=preview|live, like the other built-site tests.
const DIST = process.env.HYPE_DIST || 'dist';
const built = process.env.HYPE_BUILD && existsSync(join(DIST, 'index.html')) ? false : 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build';
test('CPU: the fold of the home and programs pages, logged, well under the 10 ms limit', { skip: built }, () => {
  for (const f of ['index.html', 'programs/index.html']) {
    const html = readFileSync(join(DIST, f), 'utf8');
    const day = '2027-03-01';   // far ahead: most parts change
    fold(html, day);   // warm up
    const runs = 20;
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) { changeDays(html); fold(html, day); }
    const ms = (performance.now() - t0) / runs;
    console.log(`dated fold ${f}: ${(html.length / 1024).toFixed(0)} KB, ${ms.toFixed(2)} ms per request`);
    assert.ok(ms < 5, `${f}: ${ms.toFixed(2)} ms, over half the 10 ms limit`);
  }
});
