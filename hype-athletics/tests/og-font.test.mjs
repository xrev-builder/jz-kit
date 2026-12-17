// The share-image title font: the site's own Barlow Condensed (fontsource .woff) unpacked to TrueType, and the check
// that fails the build when it does not load. Runs in plain `npm test` (needs node_modules, no build).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { woffToTtf, checkFont } from '../integrations/og-images.mjs';

const WOFF = 'node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-600-italic.woff';

test('woffToTtf turns the site font into a TrueType file with every table, and the title font loads', async () => {
  const woff = readFileSync(WOFF);
  const ttf = woffToTtf(woff);
  const n = woff.readUInt16BE(12);
  assert.equal(ttf.readUInt32BE(0), woff.readUInt32BE(4));     // same flavor (TrueType or CFF)
  assert.equal(ttf.readUInt16BE(4), n);
  const tags = Array.from({ length: n }, (_, i) => ttf.toString('latin1', 12 + 16 * i, 16 + 16 * i));
  for (const t of ['cmap', 'head', 'name']) assert.ok(tags.includes(t), t);
  assert.ok(Math.abs(ttf.length - woff.readUInt32BE(16)) <= 4); // totalSfntSize stated in the WOFF header (last pad may differ)
  const f = join(mkdtempSync(join(tmpdir(), 'hype-og-test-')), 'f.ttf');
  writeFileSync(f, ttf);
  await checkFont(f);                                           // throws if Pango fell back to another font
});

test('woffToTtf refuses a file that is not WOFF 1.0', () => {
  assert.throws(() => woffToTtf(Buffer.from('wOF2xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')), /not a WOFF 1.0/);
});
