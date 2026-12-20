// integrations/strip-comments.mjs: internal notes never ship (Chief of Staff, 2026-12-19). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { stripPage, stripScript } from '../integrations/strip-comments.mjs';

test('HTML comments go; script, style and textarea text stays; markup is otherwise byte for byte', async () => {
  const html = '<!DOCTYPE html><html><head><!-- a note (someone, 2026-12-19) --><style>a{color:red}/* x */</style></head>'
    + '<body><div class="a">\n  <!-- two\n lines -->\n  <p>Hi</p></div><textarea><!-- typed --></textarea>'
    + '<script type="application/ld+json">{"a":"<!-- not a comment -->"}</script><script src="/x.js"></script></body></html>';
  const out = await stripPage(html);
  assert.equal(out, '<!DOCTYPE html><html><head><style>a{color:red}/* x */</style></head>'
    + '<body><div class="a">\n  \n  <p>Hi</p></div><textarea><!-- typed --></textarea>'
    + '<script type="application/ld+json">{"a":"<!-- not a comment -->"}</script><script src="/x.js"></script></body></html>');
});

test('inline scripts lose their comments and still do the same thing', async () => {
  const code = `
    // Opt-out model (someone, 2026-12-16): a note
    /* a block note */
    var seen = [];
    function f(a) { return a + 1; } // trailing note
    const s = 'http://example.com/a // not a comment';
    seen.push(f(1), s, \`x\${2}\`);
  `;
  const out = await stripScript(code);
  for (const gone of ['Opt-out model', 'a block note', 'trailing note']) assert.equal(out.includes(gone), false, gone);
  assert.ok(out.includes("http://example.com/a // not a comment"));
  // The arrays come from another realm (vm): compare their JSON, not the objects.
  const run = (c) => { const ctx = {}; vm.runInNewContext(c, ctx); return JSON.stringify(ctx.seen); };
  assert.equal(run(out), run(code));
  assert.equal(run(out), JSON.stringify([2, 'http://example.com/a // not a comment', 'x2']));
  // In a page: a classic script, a module script, and set:html-style code with </script> in a string.
  const page = `<script>// note\nvar a = 1;</script><script type="module">/* note */ const b = 2; export {};</script><script>var t = "<\\/script>"; // n</script>`;
  const done = await stripPage(page);
  assert.equal(/note|\/\/ n/.test(done), false, done);
  assert.match(done, /<script>var a=1;<\/script>/);
  // esbuild drops an empty `export {}` when it reprints a module; the tag stays type="module", so it is still a module.
  assert.match(done, /<script type="module">const b=2;(export\{\};?)?<\/script>/);
});

test('the step runs on every build, before the build stamp', () => {
  const cfg = readFileSync(new URL('../astro.config.mjs', import.meta.url), 'utf8');
  assert.match(cfg, /previewOnly\(\), stripComments\(\), buildStamp\(\)\]/);
  const src = readFileSync(new URL('../integrations/strip-comments.mjs', import.meta.url), 'utf8');
  assert.equal(/isTestSiteBuild/.test(src), false, 'not limited to one kind of build');
  assert.match(src, /minifyWhitespace: true, legalComments: 'none'/);
  assert.equal(/minifyIdentifiers|minifySyntax|minify:/.test(src), false, 'whitespace only: no renaming, no syntax change');
});
