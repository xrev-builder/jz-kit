// Facility tour clip (src/lib/tour-video.mjs) on a small fake DOM, plus source pins for the women-only gym slide
// (src/data/site.ts, src/components/FacilityTour.astro). The fake <video> behaves like the browser's for what the
// module uses: no download until src is set; play() returns a promise that can reject; error and playing events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tourVideo } from '../src/lib/tour-video.mjs';

class Video {
  constructor(src = '/video/womens-gym.mp4') {
    this.tagName = 'VIDEO'; this.attrs = {}; this.dataset = { src }; this.cls = new Set(); this.on = {};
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
  constructor() { this.hidden = true; this.attrs = { 'aria-label': 'Pause video' }; this.dataset = { state: 'playing' }; }
  setAttribute(n, v) { this.attrs[n] = String(v); }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
}
const slideWith = (v, b = null) => ({ querySelector: (sel) => (sel === 'video[data-tour-video]' ? v : sel === '[data-tour-video-toggle]' ? b : null) });
const plain = { querySelector: () => null };
const mq = (matches) => ({ matches });
const tick = () => new Promise((r) => setImmediate(r));

test('nothing downloads until the slide is shown: no src before set(on); src copied from data-src on the first show', () => {
  const v = new Video();
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(slideWith(v), false);
  assert.equal(v.getAttribute('src'), null);
  assert.equal(v.plays, 0);
  c.set(slideWith(v), true);
  assert.equal(v.getAttribute('src'), '/video/womens-gym.mp4');
  assert.equal(v.muted, true);
  assert.equal(v.plays, 1);
});

test('shown only once it really plays; paused when its slide is left or the tour goes off screen; resumes on return', () => {
  const v = new Video();
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(slideWith(v), true);
  assert.ok(!v.classList.contains('playing'), 'shown before it plays');
  v.emit('playing');
  assert.ok(v.classList.contains('playing'));
  c.set(slideWith(v), false);
  assert.equal(v.paused, true);
  assert.equal(v.pauses, 1);
  c.set(slideWith(v), true);
  assert.equal(v.paused, false);
  assert.equal(v.plays, 2);
  assert.equal(Object.keys(v.on).map((k) => v.on[k].length).join(), '1,1', 'listeners added more than once');
});

test('reduced motion: never a src (no download), never played, never shown', () => {
  const v = new Video();
  const c = tourVideo({ reducedMotion: mq(true) });
  c.set(slideWith(v), true);
  assert.equal(v.getAttribute('src'), null);
  assert.equal(v.plays, 0);
  assert.equal(c.allowed(), false);
});

test('reduced motion turned on mid-visit: the playing clip pauses and hides', () => {
  const v = new Video();
  const m = mq(false);
  const c = tourVideo({ reducedMotion: m });
  c.set(slideWith(v), true);
  v.emit('playing');
  m.matches = true;
  c.set(slideWith(v), true);
  assert.equal(v.paused, true);
  assert.ok(!v.classList.contains('playing'));
});

test('Save-Data: poster only, no src', () => {
  const v = new Video();
  tourVideo({ reducedMotion: mq(false), saveData: true }).set(slideWith(v), true);
  assert.equal(v.getAttribute('src'), null);
  assert.equal(v.plays, 0);
});

test('a clip that fails to load stays hidden (the poster shows) and is not played again', () => {
  const v = new Video();
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(slideWith(v), true);
  v.emit('error');
  v.emit('playing');
  assert.ok(!v.classList.contains('playing'));
  c.set(slideWith(v), false);
  c.set(slideWith(v), true);
  assert.equal(v.plays, 1);
});

test('a refused play() (autoplay blocked, or interrupted by a pause) is caught: no unhandled rejection, poster stays', async () => {
  const seen = [];
  const onUnhandled = (e) => seen.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    for (const name of ['NotAllowedError', 'AbortError', 'NotSupportedError']) {
      const v = new Video();
      v.refuse = name;
      tourVideo({ reducedMotion: mq(false) }).set(slideWith(v), true);
      await tick();
      assert.ok(!v.classList.contains('playing'), name);
    }
    await tick();
  } finally { process.off('unhandledRejection', onUnhandled); }
  assert.deepEqual(seen, []);
});

test('autoplay refused (NotAllowedError: iOS Low Power Mode): the still stays, and "Play video" is offered; a press plays it', async () => {
  const v = new Video(), b = new Button(), s = slideWith(v, b);
  v.refuse = 'NotAllowedError';
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(s, true);
  await tick();
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-label'), 'Play video');
  assert.equal(b.dataset.state, 'paused');
  assert.ok(!v.classList.contains('playing'));
  // Leaving and coming back does not try on its own again; the offer stays.
  c.set(s, false);
  assert.equal(b.hidden, true);
  c.set(s, true);
  assert.equal(v.plays, 1);
  assert.equal(b.hidden, false);
  // The press is a user gesture: the browser lets it play.
  v.refuse = null;
  c.toggle(s);
  assert.equal(v.plays, 2);
  assert.equal(v.paused, false);
  assert.equal(b.getAttribute('aria-label'), 'Pause video');
  v.emit('playing');
  assert.ok(v.classList.contains('playing'));
  assert.equal(b.hidden, false);
});

test('the visitor\'s tap on Play refused too: the button stays "Play video", and a later tap tries again (CTO)', async () => {
  const v = new Video(), b = new Button(), s = slideWith(v, b);
  v.refuse = 'NotAllowedError';
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(s, true);
  await tick();
  assert.equal(b.getAttribute('aria-label'), 'Play video');
  // The tap: refused again.
  c.toggle(s);
  await tick();
  assert.equal(v.plays, 2, 'the tap did not try to play');
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-label'), 'Play video');
  assert.equal(b.dataset.state, 'paused');
  assert.ok(!v.classList.contains('playing'));
  // A later tap is not blocked: it tries again, and this time the browser plays.
  v.refuse = null;
  c.toggle(s);
  assert.equal(v.plays, 3);
  assert.equal(v.paused, false);
  assert.equal(b.getAttribute('aria-label'), 'Pause video');
  v.emit('playing');
  assert.ok(v.classList.contains('playing'));
  // And leaving and coming back resumes it on its own (the refusal left no hold).
  c.set(s, false);
  assert.equal(v.paused, true);
  c.set(s, true);
  assert.equal(v.plays, 4);
});

test('a refusal that comes after the slide was left offers nothing until the slide is shown again', async () => {
  const v = new Video(), b = new Button(), s = slideWith(v, b);
  v.refuse = 'NotAllowedError';
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(s, true);
  c.set(s, false);
  await tick();
  assert.equal(b.hidden, true);
  c.set(s, true);
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-label'), 'Play video');
});

test('an interrupted play() (AbortError, a quick slide change) offers no button', async () => {
  const v = new Video(), b = new Button(), s = slideWith(v, b);
  v.refuse = 'AbortError';
  tourVideo({ reducedMotion: mq(false) }).set(s, true);
  await tick();
  assert.equal(b.hidden, true);
});

test('a play() that throws (old browser) is caught too', () => {
  const v = new Video();
  v.play = () => { throw new Error('no'); };
  assert.doesNotThrow(() => tourVideo({ reducedMotion: mq(false) }).set(slideWith(v), true));
});

test('pause control: shown only on the slide shown, named "Pause video"; a press pauses and renames it "Play video"', () => {
  const v = new Video(), b = new Button(), s = slideWith(v, b);
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(s, false);
  assert.equal(b.hidden, true, 'a button on a slide not shown');
  c.set(s, true);
  assert.equal(b.hidden, true, 'a pause button over a still picture, before the clip plays (CTO)');
  v.emit('playing');
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-label'), 'Pause video');
  assert.equal(b.dataset.state, 'playing');
  c.toggle(s);
  assert.equal(v.paused, true);
  assert.equal(b.getAttribute('aria-label'), 'Play video');
  assert.equal(b.dataset.state, 'paused');
  c.toggle(s);
  assert.equal(v.paused, false);
  assert.equal(b.getAttribute('aria-label'), 'Pause video');
});

test('pause control: the visitor\'s pause holds after leaving the slide, scrolling away and coming back', () => {
  const v = new Video(), b = new Button(), s = slideWith(v, b);
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(s, true);
  v.emit('playing');
  c.toggle(s);
  const plays = v.plays;
  c.set(s, false);
  assert.equal(b.hidden, true);
  c.set(s, true);
  assert.equal(v.plays, plays, 'played again after the visitor paused it');
  assert.equal(v.paused, true);
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-label'), 'Play video');
});

test('pause control: hidden with reduced motion, with Save-Data, and once the clip fails', () => {
  for (const env of [{ reducedMotion: mq(true) }, { reducedMotion: mq(false), saveData: true }]) {
    const v = new Video(), b = new Button(), s = slideWith(v, b);
    const c = tourVideo(env);
    c.set(s, true);
    c.toggle(s);
    assert.equal(b.hidden, true);
    assert.equal(v.getAttribute('src'), null);
  }
  const v = new Video(), b = new Button(), s = slideWith(v, b);
  const c = tourVideo({ reducedMotion: mq(false) });
  c.set(s, true);
  v.emit('playing');
  assert.equal(b.hidden, false);
  v.emit('error');
  assert.equal(b.hidden, true);
  c.set(s, true);
  assert.equal(b.hidden, true);
});

test('pause control: if the button had focus when it hides, focus moves to the stage without scrolling the page', () => {
  const v = new Video(), b = new Button(), s = slideWith(v, b);
  const calls = [];
  const stage = { focus: (opts) => calls.push(opts) };
  b.closest = (sel) => (sel === '[data-stage]' ? stage : null);
  const before = globalThis.document;
  globalThis.document = { activeElement: b };
  try {
    const c = tourVideo({ reducedMotion: mq(false) });
    c.set(s, true);
    v.emit('playing');
    c.set(s, false);
  } finally { if (before === undefined) delete globalThis.document; else globalThis.document = before; }
  assert.equal(b.hidden, true);
  assert.deepEqual(calls, [{ preventScroll: true }]);
});

test('the tour never calls focus() without preventScroll, nor scrollIntoView', () => {
  for (const p of ['src/components/FacilityTour.astro', 'src/lib/tour-video.mjs', 'src/lib/tour-photos.mjs']) {
    const code = readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/scrollIntoView/.test(code), `${p}: scrollIntoView`);
    for (const m of code.matchAll(/\.focus\??\.?\(([^)]*)\)/g)) assert.match(m[1], /preventScroll:\s*true/, `${p}: focus(${m[1]})`);
  }
});

test('slides without a clip are left alone', () => {
  assert.doesNotThrow(() => tourVideo({ reducedMotion: mq(false) }).set(plain, true));
});

// --- Source pins -----------------------------------------------------------------------------------------------
const site = readFileSync(new URL('../src/data/site.ts', import.meta.url), 'utf8');
const tour = readFileSync(new URL('../src/components/FacilityTour.astro', import.meta.url), 'utf8');
const spaces = site.slice(site.indexOf('export const spaces'), site.indexOf('];', site.indexOf('export const spaces')));
const entry = (id) => {
  const from = spaces.indexOf(`{ id: '${id}'`);
  assert.ok(from >= 0, `no space ${id}`);
  return spaces.slice(from, spaces.indexOf('] },', from) + 4);
};

// The media, as the media ledger allows: src/data/site.ts womensGymMedia.
const media = site.slice(site.indexOf('export const womensGymMedia'), site.indexOf('export const spaces'));

test('women-only gym slide: name, text and access unchanged byte for byte; the poster photo, alt and clip', () => {
  const e = entry('womens-gym');
  assert.ok(e.includes("name: 'Women-only gym'"));
  assert.ok(e.includes("text: 'A private gym and group fitness classes for women only.', access: ['Members'] }"));
  assert.ok(e.includes('...womensGymMedia'), 'the slide does not take its media from womensGymMedia');
  assert.ok(media.includes("photo: 'dh-womens-gym'"));
  assert.ok(media.includes("alt: 'A woman training on a machine in the women-only gym'"));
  assert.ok(media.includes("video: '/video/womens-gym.mp4'"));
  assert.ok(media.includes("position: 'center 65%', positionWide: 'center 30%'"));
  assert.ok(!/photoNote|stat:/.test(e + media), 'a label or stat was added');
});

test('women-only gym media follows the ledger: the clip and its still together, on the real site only while both are live, nothing otherwise', () => {
  assert.match(media, /^export const womensGymMedia: [^=]+= \['dh-womens-gym', 'womens-gym\.mp4'\]\.every\(\(m\) => mayShow\(m, isTestSiteBuild\(\)\)\)\n\s*\? \{ photo: 'dh-womens-gym'[\s\S]*?\}\n\s*: \{\};/);
  // Not named anywhere else in the spaces list, so no other slide or path can bring it into a real-site build.
  assert.ok(!/dh-womens-gym|womens-gym\.mp4/.test(spaces), 'the media is named directly in the spaces list');
  assert.equal((site.match(/womensGymMedia/g) || []).length, 2, 'womensGymMedia used somewhere else');
});

test('no other slide has a clip', () => {
  const withVideo = [...spaces.matchAll(/\{ id: '([a-z0-9-]+)'[\s\S]*?\] \},/g)].filter((m) => /\bvideo:|\.\.\.womensGymMedia/.test(m[0])).map((m) => m[1]);
  assert.deepEqual(withVideo, ['womens-gym']);
});

test('tour markup: the clip is muted, looped, inline, no controls, no autoplay, no src at build, decorative and not focusable', () => {
  const tag = (tour.match(/<video class="tour-video"[\s\S]*?><\/video>/) || [])[0];
  assert.ok(tag, 'no clip markup in FacilityTour.astro');
  for (const a of ['data-tour-video', 'data-src={s.video}', ' muted', ' loop', ' playsinline', 'preload="none"', 'aria-hidden="true"', 'tabindex="-1"', 'disablepictureinpicture']) {
    assert.ok(tag.includes(a), `missing ${a}`);
  }
  assert.ok(!/\scontrols|\sautoplay|\ssrc=|\sposter=/.test(tag), 'controls, autoplay, src or poster on the clip');
  assert.ok(/\{s\.photo && s\.video &&/.test(tour), 'the clip can render without its poster photo');
});

test('pause control markup: a real button, named, hidden at build, 44 px, top left (clear of the caption)', () => {
  const tag = (tour.match(/<button type="button" class="clip-toggle"[^>]*>/) || [])[0];
  assert.ok(tag, 'no pause button in FacilityTour.astro');
  for (const a of ['data-tour-video-toggle', 'aria-label="Pause video"', ' hidden']) assert.ok(tag.includes(a), `missing ${a}`);
  assert.ok(!/tabindex="-1"|aria-hidden/.test(tag), 'the button is taken out of reach');
  // The button's own rule: a line starting with ".clip-toggle {" (not the reduced-motion rule, which lists two selectors).
  const css = (tour.match(/\n\s*\.clip-toggle \{([^}]*)\}/) || [])[1];
  assert.ok(css, 'no .clip-toggle rule');
  assert.match(css, /width: 44px; height: 44px;/);
  assert.match(css, /left: 16px; top: 16px;/);
  assert.match(tour, /clips\.toggle\(s\)/, 'the button is not wired');
});

test('tour hover colors only where there is real hover (a phone keeps :hover after a tap; CTO)', () => {
  const style = tour.slice(tour.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');
  const hovers = style.split('\n').filter((l) => l.includes(':hover')).map((l) => l.trim());
  assert.ok(hovers.length >= 3, `hover rules: ${hovers}`);
  for (const h of hovers) assert.match(h, /^@media \(hover: hover\) \{ /, `not inside @media (hover: hover): ${h}`);
  for (const sel of ['.clip-toggle:hover', '.arrow:hover', '.list button:hover']) assert.ok(hovers.some((h) => h.includes(sel)), `${sel} missing`);
});

// Jamal, 2026-12-18, chose "Play for everyone": the hide rule is scoped to a tour without data-motion="always", and the
// tour carries that mark while the site's switch (src/lib/motion-policy.mjs) is on. The script passes its query through
// the switch; with the switch off, the controller obeys it and never loads a clip (unit tests above).
test('reduced motion: the stylesheet hides the clip and its button only when the switch is off; the tour is marked', () => {
  const style = tour.slice(tour.indexOf('<style>'));
  const rm = "@media (prefers-reduced-motion: reduce) { .tour:not([data-motion='always']) .tour-video, .tour:not([data-motion='always']) .clip-toggle { display: none; } }";
  assert.ok(style.includes(rm), 'no reduced-motion rule for the clip and its button');
  assert.match(tour, /<div class="tour"[^>]*data-motion=\{motionAttr\(\)\}/, 'the tour is not marked for the switch');
  assert.match(tour, /reducedMotion: motionQuery\(motion\)/, 'reduced motion not passed through the switch');
  // Same specificity, so the later rule wins: the reduced-motion rule must come after every other .clip-toggle and
  // .tour-video rule, or their display: grid would show the button again.
  const at = style.indexOf(rm);
  const after = style.slice(at + rm.length);
  assert.ok(!/\.clip-toggle|\.tour-video/.test(after), 'a .clip-toggle or .tour-video rule after the reduced-motion rule');
  // The rules it must beat exist, and come before it (the rule itself contains ".clip-toggle {", so look before it).
  const before = style.slice(0, at);
  assert.ok(/\n\s*\.clip-toggle \{/.test(before) && /\n\s*\.tour-video \{/.test(before), 'no .clip-toggle or .tour-video rule before the reduced-motion rule');
  assert.match(tour, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(tour, /\.tour-video \{[^}]*opacity: 0;/, 'the clip is visible before it plays');
  assert.match(tour, /\.tour-video\.playing \{ opacity: 1; \}/);
});
