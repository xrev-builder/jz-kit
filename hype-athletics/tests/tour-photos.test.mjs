// Facility tour photo loading (src/lib/tour-photos.mjs), on a small fake DOM: a slide with a <picture> of two
// <source>s and an <img>. The fake img behaves like the browser's for what the module uses: decode() waits for the
// load, and rejects when the load fails or when its src is pulled (a cancel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tourPhotos } from '../src/lib/tour-photos.mjs';

class El {
  constructor(tag, attrs = {}) {
    this.tagName = tag; this.attrs = { ...attrs }; this.dataset = {}; this.cls = new Set(['photo']); this.kids = [];
    this.classList = { add: (c) => this.cls.add(c), remove: (c) => this.cls.delete(c), contains: (c) => this.cls.has(c) };
  }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  setAttribute(n, v) { this.attrs[n] = String(v); }
  removeAttribute(n) { delete this.attrs[n]; }
  querySelectorAll(sel) {
    if (sel === '[data-srcset]') return this.kids.filter((k) => k.dataset.srcset !== undefined);
    if (sel === 'source, img') return this.kids.filter((k) => k.tagName === 'SOURCE' || k.tagName === 'IMG');
    throw new Error(`fake: ${sel}`);
  }
  querySelector(sel) { if (sel !== 'img') throw new Error(`fake: ${sel}`); return this.kids.find((k) => k.tagName === 'IMG') ?? null; }
}
class Img extends El {
  constructor() { super('IMG'); this.loading = 'lazy'; this.complete = false; this.naturalWidth = 0; this.waits = []; this.listeners = []; }
  setAttribute(n, v) { super.setAttribute(n, v); if (n === 'src') { this.complete = false; this.naturalWidth = 0; } }
  removeAttribute(n) {
    super.removeAttribute(n);
    // Pulling src cancels the load: pending decodes reject (as in the browser), no error event.
    if (n === 'src') { this.complete = true; this.naturalWidth = 0; this.settle(false); }
  }
  decode() { return new Promise((ok, no) => this.waits.push({ ok, no })); }
  addEventListener(type, fn) { this.listeners.push({ type, fn }); }
  settle(good) { const w = this.waits; this.waits = []; w.forEach((p) => (good ? p.ok() : p.no(new Error('decode')))); }
  // The network finishes this load.
  finish(good) {
    this.complete = true; this.naturalWidth = good ? 1400 : 0; this.settle(good);
    if (!good) this.listeners.filter((l) => l.type === 'error').forEach((l) => l.fn());
  }
}
// A slide, held (data-*) or live (real sources, as built for slide 1).
const slide = (live = false) => {
  const s = new El('FIGURE');
  for (const t of ['avif', 'webp']) {
    const src = new El('SOURCE', { type: `image/${t}` });
    if (live) Object.assign(src.attrs, { srcset: `/a.${t} 640w`, sizes: '100vw' }); else Object.assign(src.dataset, { srcset: `/a.${t} 640w`, sizes: '100vw' });
    s.kids.push(src);
  }
  const img = new Img();
  if (live) Object.assign(img.attrs, { src: '/a.jpg', srcset: '/a.jpg 640w', sizes: '100vw' }); else Object.assign(img.dataset, { src: '/a.jpg', srcset: '/a.jpg 640w', sizes: '100vw' });
  s.kids.push(img);
  return { s, img };
};
const isHeld = (s) => s.kids.every((k) => k.getAttribute('srcset') === null && k.dataset.srcset !== undefined) && s.querySelector('img').getAttribute('src') === null;
const isLoading = (s) => s.kids.every((k) => k.getAttribute('srcset') !== null && k.dataset.srcset === undefined) && s.querySelector('img').getAttribute('src') === '/a.jpg';
const tick = () => new Promise((r) => setImmediate(r));

test('the trace on 6394e19: a target clicked past, then loaded again as a neighbour in the same task, is not marked failed', async () => {
  const t = tourPhotos();
  const { s: machines, img } = slide();
  // Click 4: machines is the target.
  assert.equal(t.load(machines), true);
  const wait = t.ready(machines);
  // Click 5: the target becomes a slide with no photo (it swaps in at once); machines is unloaded as superseded and,
  // in the same task, loaded again as the new slide's neighbour.
  t.unload(machines);
  assert.ok(isHeld(machines));
  assert.equal(t.load(machines), true);
  await wait; await tick();
  assert.ok(!img.cls.has('img-failed'), 'a cancelled load was marked failed');
  assert.ok(isLoading(machines), 'the neighbour reload was thrown away');
  // And the restarted load still completes normally.
  const again = t.ready(machines);
  img.finish(true); await again;
  assert.ok(!img.cls.has('img-failed'));
});

test('a real failure: the photo is hidden (img-failed), its sources held; the next visit loads it again', async () => {
  const t = tourPhotos();
  const { s, img } = slide();
  t.load(s);
  const wait = t.ready(s);
  img.finish(false); await wait;
  assert.ok(img.cls.has('img-failed'));
  assert.ok(isHeld(s));
  assert.equal(t.load(s), true);
  assert.ok(!img.cls.has('img-failed'), 'img-failed stays after a reload');
  assert.ok(isLoading(s));
});

test('already complete and broken when asked for: marked failed at once', async () => {
  const t = tourPhotos();
  const { s, img } = slide();
  t.load(s);
  img.finish(false); // e.g. a neighbour that failed in the background
  await t.ready(s);
  assert.ok(img.cls.has('img-failed') && isHeld(s));
});

test('Safari: decode() rejects although the photo loaded: treated as ready, not failed', async () => {
  const t = tourPhotos();
  const { s, img } = slide();
  t.load(s);
  const wait = t.ready(s);
  // The load finishes, but decode() rejects anyway.
  img.complete = true; img.naturalWidth = 1400; img.settle(false);
  await wait;
  assert.ok(!img.cls.has('img-failed'), 'a loaded photo was marked failed');
  assert.ok(isLoading(s), 'a loaded photo had its sources held');
});

test('a cancel alone (target clicked past, not reloaded) is not a failure', async () => {
  const t = tourPhotos();
  const { s, img } = slide();
  t.load(s);
  const wait = t.ready(s);
  t.unload(s); await wait;
  assert.ok(!img.cls.has('img-failed'));
  assert.ok(isHeld(s));
});

test('unload leaves a finished photo alone', async () => {
  const t = tourPhotos();
  const { s, img } = slide();
  t.load(s); const wait = t.ready(s); img.finish(true); await wait;
  t.unload(s);
  assert.ok(isLoading(s) || s.querySelector('img').getAttribute('src') === '/a.jpg');
});

test('slide 1 (built with its photo): an error marks it failed; an error from a load replaced since is ignored', async () => {
  const t = tourPhotos();
  const a = slide(true);
  t.watch(a.s);
  a.img.finish(false);
  assert.ok(a.img.cls.has('img-failed') && isHeld(a.s));

  const b = slide(true);
  t.watch(b.s);
  // The photo is held and loaded again before the old load's error arrives: that error is stale.
  t.unload(b.s); t.load(b.s);
  b.img.listeners.filter((l) => l.type === 'error').forEach((l) => l.fn());
  assert.ok(!b.img.cls.has('img-failed'), 'a stale error marked the reloaded photo failed');
});
