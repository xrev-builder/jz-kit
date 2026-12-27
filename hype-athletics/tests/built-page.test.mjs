// The shared page reader of the built-site tests (tests/built-page.mjs). Always runs, no build needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esc, fold } from '../server/dated.mjs';
import { shown, shipped } from './built-page.mjs';

const LATER = '<li data-slug="b-camp"><a href="/programs/b-camp/">50% off - soon</a></li>';

test('shown: the build day\'s parts only; later parts and every day marker are out, any other comment stays', () => {
  const html = `<ul><!--hd:~2026-12-30--><li>now</li><!--/hd--><!--hd:2026-12-31~|${esc(LATER)}--></ul><!-- a note -->`;
  assert.equal(shown(html), '<ul><li>now</li></ul><!-- a note -->');
});

test('shipped: later parts read back in place, "-" and "%" as written, nested parts too', () => {
  const html = `<ul><!--hd:~2026-12-30--><li>now</li><!--/hd--><!--hd:2026-12-31~|${esc(LATER)}--></ul>`;
  assert.equal(html.includes('/programs/b-camp/'), false, 'a raw read misses the link');
  assert.equal(shipped(html), `<ul><li>now</li>${LATER}</ul>`);
  // Two deep: a later part holding both a shown part and one folded for later still.
  const inner = `<p>x<!--hd:2026-12-31~2027-01-04-->a-b<!--/hd--><!--hd:2027-01-05~|${esc('c-d')}--></p>`;
  assert.equal(shipped(`<div><!--hd:2026-12-31~|${esc(inner)}--></div>`), '<div><p>xa-bc-d</p></div>');
});

test('shown on a page folded for a day is that day\'s page; shipped is the same words from any day; a page with no parts is unchanged', () => {
  const page = '<p><!--hd:~2026-12-30-->old-1<!--/hd--><!--hd:2026-12-31~-->new-2<!--/hd--></p>';
  assert.equal(shown(fold(page, '2026-12-30')), '<p>old-1</p>');
  assert.equal(shown(fold(page, '2026-12-31')), '<p>new-2</p>');
  for (const day of ['2026-12-30', '2026-12-31']) assert.equal(shipped(fold(page, day)), '<p>old-1new-2</p>');
  const plain = '<p>a-b 50%</p>';
  assert.deepEqual([shown(plain), shipped(plain)], [plain, plain]);
});
