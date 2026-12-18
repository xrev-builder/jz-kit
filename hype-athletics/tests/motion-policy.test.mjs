// The site's one clip switch (src/lib/motion-policy.mjs; Jamal, 2026-12-18: "Play for everyone"), with the two clip
// controllers it feeds, on the same small fake DOM as hero-wall.test.mjs and tour-video.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIPS_IGNORE_REDUCED_MOTION, motionQuery, motionAttr } from '../src/lib/motion-policy.mjs';
import { heroWall, PAUSE_LABEL } from '../src/lib/hero-wall.mjs';
import { tourVideo } from '../src/lib/tour-video.mjs';

class Video {
  constructor(src = '/video/x.mp4') {
    this.attrs = {}; this.dataset = { src }; this.cls = new Set(); this.on = {}; this.paused = true; this.muted = false; this.plays = 0;
    this.classList = { add: (c) => this.cls.add(c), remove: (c) => this.cls.delete(c), contains: (c) => this.cls.has(c) };
  }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  setAttribute(n, v) { this.attrs[n] = String(v); }
  addEventListener(t, fn) { (this.on[t] ||= []).push(fn); }
  emit(t) { (this.on[t] || []).forEach((fn) => fn()); }
  play() { this.plays++; this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}
class Button {
  constructor() { this.hidden = true; this.attrs = { 'aria-label': PAUSE_LABEL }; this.dataset = { state: 'playing' }; }
  setAttribute(n, v) { this.attrs[n] = String(v); }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
}
const mq = (matches) => ({ matches });
const reduce = mq(true);

test('the switch is on: clips play for everyone; the containers carry data-motion="always"', () => {
  assert.equal(CLIPS_IGNORE_REDUCED_MOTION, true);
  assert.equal(motionQuery(reduce), null);
  assert.equal(motionAttr(), 'always');
  // Off, the old rule comes back: the query is obeyed and no attribute is set.
  assert.equal(motionQuery(reduce, false), reduce);
  assert.equal(motionAttr(false), undefined);
});

test('hero wall and phone hero, reduced motion on: the clip still starts and the button shows the moment it plays', () => {
  const v = new Video(), b = new Button();
  const c = heroWall([v], b, { wide: mq(true), reducedMotion: motionQuery(reduce), saveData: false });
  c.start(); c.seen(true);
  assert.equal(v.getAttribute('src'), '/video/x.mp4');
  assert.equal(b.hidden, true, 'a pause button before the clip plays');
  v.emit('playing');
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-label'), 'Pause video');
});

test('tour, reduced motion on: the shown slide\'s clip starts and its button shows the moment it plays', () => {
  const v = new Video(), b = new Button();
  const slide = { querySelector: (s) => (s === 'video[data-tour-video]' ? v : s === '[data-tour-video-toggle]' ? b : null) };
  tourVideo({ reducedMotion: motionQuery(reduce) }).set(slide, true);
  assert.equal(v.getAttribute('src'), '/video/x.mp4');
  assert.equal(b.hidden, true);
  v.emit('playing');
  assert.equal(b.hidden, false);
});

test('Save-Data still means stills only, switch or not: no clip requested, no button', () => {
  const v = new Video(), b = new Button();
  const c = heroWall([v], b, { wide: mq(true), reducedMotion: motionQuery(reduce), saveData: true });
  c.start(); c.seen(true);
  assert.equal(v.getAttribute('src'), null);
  assert.equal(b.hidden, true);
  const t = new Video();
  const slide = { querySelector: (s) => (s === 'video[data-tour-video]' ? t : null) };
  tourVideo({ reducedMotion: motionQuery(reduce), saveData: true }).set(slide, true);
  assert.equal(t.getAttribute('src'), null);
});

test('every clip page passes its reduced-motion query through the switch and marks its container', () => {
  const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  for (const p of ['components/FacilityTour.astro', 'components/home-b/HeroWall.astro', 'components/HomePage.astro']) {
    const src = read(p);
    assert.match(src, /reducedMotion: motionQuery\(motion\)/, `${p}: reduced motion not through the switch`);
    assert.match(src, /data-motion=\{motionAttr\(\)\}/, `${p}: container not marked`);
    // Its "hide under reduced motion" CSS applies only when the switch is off.
    for (const m of src.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([^\n]*)\}/g)) {
      if (/video|clip|toggle/.test(m[1])) assert.match(m[1], /:not\(\[data-motion='always'\]\)/, `${p}: ${m[1]}`);
    }
  }
});
