// Home page B's desktop hero wall (src/lib/hero-wall.mjs) on a small fake DOM: the fake <video> downloads nothing until
// src is set, and its play() returns a promise that can reject, as the browser's does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heroWall, PAUSE_LABEL, PLAY_LABEL } from '../src/lib/hero-wall.mjs';

class Video {
  constructor(src) {
    this.attrs = {}; this.dataset = { src }; this.cls = new Set(); this.on = {};
    this.paused = true; this.muted = false; this.plays = 0; this.pauses = 0; this.refuse = null;
    this.classList = { add: (c) => this.cls.add(c), remove: (c) => this.cls.delete(c), contains: (c) => this.cls.has(c) };
  }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  setAttribute(n, v) { this.attrs[n] = String(v); }
  addEventListener(t, fn) { (this.on[t] ||= []).push(fn); }
  emit(t) { (this.on[t] || []).forEach((fn) => fn()); }
  play() {
    this.plays++;
    if (this.refuse) return Promise.reject(Object.assign(new Error('refused'), { name: this.refuse }));
    this.paused = false;
    return Promise.resolve();
  }
  pause() { this.pauses++; this.paused = true; }
}
class Button {
  constructor() { this.hidden = true; this.attrs = { 'aria-label': PAUSE_LABEL }; this.dataset = { state: 'playing' }; }
  setAttribute(n, v) { this.attrs[n] = String(v); }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
}
const three = () => ['/video/dh-courts-clip.mp4', '/video/dh-turf-clip.mp4', '/video/dh-martial-arts-clip.mp4'].map((s) => new Video(s));
const mq = (matches) => ({ matches });
const desk = { wide: mq(true), reducedMotion: mq(false), saveData: false };
const tick = () => new Promise((r) => setImmediate(r));
const srcs = (vs) => vs.map((v) => v.getAttribute('src'));

test('no clip is requested before the page has loaded and the wall is on screen; then all three start, muted', () => {
  const vs = three();
  const w = heroWall(vs, new Button(), desk);
  w.seen(true);
  assert.deepEqual(srcs(vs), [null, null, null], 'a clip was requested before the first paint and load');
  const w2vs = three();
  const w2 = heroWall(w2vs, new Button(), desk);
  w2.start();
  assert.deepEqual(srcs(w2vs), [null, null, null], 'a clip was requested while the wall was off screen');
  w.start();
  assert.deepEqual(srcs(vs), vs.map((v) => v.dataset.src));
  assert.ok(vs.every((v) => v.muted && v.plays === 1));
});

test('a clip shows only once it really plays; the still stays under one that fails', () => {
  const vs = three();
  const w = heroWall(vs, new Button(), desk);
  w.start(); w.seen(true);
  assert.ok(vs.every((v) => !v.classList.contains('playing')), 'shown before it plays');
  vs[0].emit('playing'); vs[2].emit('playing');
  vs[1].emit('error');
  assert.ok(vs[0].classList.contains('playing') && vs[2].classList.contains('playing'));
  assert.ok(!vs[1].classList.contains('playing'), 'a failed clip covers its still');
});

test('stills only, nothing requested and no button, under reduced motion, Save-Data, or below the desktop width', () => {
  for (const env of [{ ...desk, reducedMotion: mq(true) }, { ...desk, saveData: true }, { ...desk, wide: mq(false) }]) {
    const vs = three(); const b = new Button();
    const w = heroWall(vs, b, env);
    w.start(); w.seen(true);
    assert.deepEqual(srcs(vs), [null, null, null]);
    assert.equal(b.hidden, true);
  }
});

test('the wall pauses when it leaves the screen and resumes when it returns', () => {
  const vs = three();
  const w = heroWall(vs, new Button(), desk);
  w.start(); w.seen(true);
  w.seen(false);
  assert.ok(vs.every((v) => v.paused));
  w.seen(true);
  assert.ok(vs.every((v) => !v.paused && v.plays === 2));
});

test('one button: hidden until a clip really plays; pauses all three and holds while scrolling away and back; plays all three again', () => {
  const vs = three(); const b = new Button();
  const w = heroWall(vs, b, desk);
  w.start(); w.seen(true);
  assert.equal(b.hidden, true, 'a still owes no pause control');
  vs[0].emit('playing');
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-label'), PAUSE_LABEL);
  w.toggle();
  assert.ok(vs.every((v) => v.paused));
  assert.equal(b.getAttribute('aria-label'), PLAY_LABEL);
  assert.equal(b.dataset.state, 'paused');
  w.seen(false); w.seen(true);
  assert.ok(vs.every((v) => v.paused), 'the pause did not hold');
  w.toggle();
  assert.ok(vs.every((v) => !v.paused));
  assert.equal(b.getAttribute('aria-label'), PAUSE_LABEL);
});

test('a browser that refuses autoplay: stills stay, the button offers Play, and a press plays all three', async () => {
  const vs = three(); const b = new Button();
  vs.forEach((v) => { v.refuse = 'NotAllowedError'; });
  const w = heroWall(vs, b, desk);
  w.start(); w.seen(true);
  await tick();
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-label'), PLAY_LABEL);
  assert.ok(vs.every((v) => !v.classList.contains('playing')));
  vs.forEach((v) => { v.refuse = null; });
  w.toggle();
  assert.ok(vs.every((v) => !v.paused));
});

test('an AbortError is not a refusal: nothing is offered', async () => {
  const vs = three(); const b = new Button();
  vs.forEach((v) => { v.refuse = 'AbortError'; });
  const w = heroWall(vs, b, desk);
  w.start(); w.seen(true);
  await tick();
  assert.equal(b.hidden, true);
  assert.equal(w.paused, false);
});

test('narrowing below the desktop width pauses the clips and hides the button', () => {
  const vs = three(); const b = new Button(); const wide = mq(true);
  const w = heroWall(vs, b, { ...desk, wide });
  w.start(); w.seen(true); vs[0].emit('playing');
  wide.matches = false; w.sync();
  assert.ok(vs.every((v) => v.paused));
  assert.equal(b.hidden, true);
});
