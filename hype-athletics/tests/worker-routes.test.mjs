// The test-site Worker's /api/ routes (deploy/worker.js). The Worker can't be imported here (the deploy fills in
// __REDIRECTS__ and __PREVIEW__ and writes site.js), so this reads its source: the route patterns in the order they are
// checked, and the catch-all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const SRC = readFileSync(new URL('../deploy/worker.js', import.meta.url), 'utf8');
const body = SRC.slice(SRC.indexOf('async fetch('), SRC.indexOf('async scheduled('));
const catchAt = body.indexOf("if (url.pathname.startsWith('/api/'))");
// Every route regex checked before the catch-all, as a RegExp.
const routes = [...body.slice(0, catchAt).matchAll(/\/(\^\\\/api\\\/[^\n]*?\$)\//g)].map((m) => new RegExp(m[1]));

test('an unknown /api/ address answers 404 {"error":"not_found"} with no-store (CTO, 2026-12-18), never 503 not_configured', () => {
  assert.ok(catchAt > 0, 'no /api/ catch-all');
  // The whole if block: up to its closing brace on a line of its own (the first "}" closes the JSON object inside).
  const end = body.indexOf('\n    }', catchAt);
  assert.ok(end > catchAt, 'the catch-all block does not end where expected');
  const tail = body.slice(catchAt, end + 6);
  assert.match(tail, /return new Response\(/);
  assert.match(tail, /JSON\.stringify\(\{ error: 'not_found' \}\)/);
  assert.match(tail, /status: 404/);
  assert.match(tail, /'cache-control': 'no-store'/);
  assert.match(tail, /'content-type': 'application\/json'/);
  assert.ok(!/not_configured|503/.test(tail));
});

test('every /api/ address the site\'s pages and scripts call is matched before the catch-all', () => {
  assert.ok(routes.length >= 4, `only ${routes.length} routes read`);
  for (const p of ['/api/daypass/start', '/api/join/version', '/api/join/prices/', '/api/events', '/api/lead/']) assert.ok(routes.some((r) => r.test(p)), p);
  for (const p of ['/api/nope', '/api/join/unknown', '/api/contact']) assert.ok(!routes.some((r) => r.test(p)), p);
  // What the site calls: each '/api/<name>' in src/ (its own route, or a /join/ action the join route lists).
  const files = (d) => readdirSync(new URL(d, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}${e.name}/`) : [`${d}${e.name}`]));
  const called = new Set();
  for (const f of files('../src/')) for (const m of readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/['"`](\/api\/[a-z-]+(?:\/[a-z-]+)?)/g)) called.add(m[1]);
  assert.ok(called.size >= 3, [...called].join(' '));
  for (const p of called) {
    // A bare '/api/join' or '/api/daypass' is the start of a longer address built in code: check one real action.
    const probe = p === '/api/join' ? '/api/join/plans' : p === '/api/daypass' ? '/api/daypass/start' : p;
    assert.ok(routes.some((r) => r.test(probe)), `${p} would hit the 404 catch-all`);
  }
});
