// Facility tour clip (src/components/FacilityTour.astro). Plain JS so the browser script and the unit tests use the
// same code. A slide with a clip has, over its photo (the poster), a <video data-tour-video data-src="..."> with no src:
// the browser downloads nothing until play() below copies data-src into src, and that happens only for the slide being
// shown while the tour is on screen. Every other time the clip is paused.
//
// No clip at all (it keeps no src, so nothing downloads) when the visitor asks for reduced motion or Save-Data. The
// clip is shown (class "playing") only once it really plays; until then, and for good if it fails to load, the photo
// under it shows. A play() the browser refuses (autoplay blocked, low-power mode, or a pause() that interrupts it) is
// caught here, so it never reaches the console as an unhandled rejection; the photo stays.
//
// Pause control (counsel, 2026-12-18, WCAG 2.2.2): a button [data-tour-video-toggle] on the slide, named "Pause video"
// or "Play video". It shows only while the clip may play on the slide shown (hidden otherwise, so no hidden slide holds
// a focusable button). A visitor's pause holds for the rest of the page view, also after leaving the slide and coming
// back, until they press play.
//
// env: { reducedMotion: MediaQueryList-like (.matches) | null, saveData: boolean }
export const PAUSE_LABEL = 'Pause video';
export const PLAY_LABEL = 'Play video';

export function tourVideo(env = {}) {
  const failed = new WeakSet();
  const wired = new WeakSet();
  const held = new WeakSet();   // paused by the visitor
  const allowed = () => !(env.reducedMotion && env.reducedMotion.matches) && !env.saveData;
  const videoOf = (slide) => (slide ? slide.querySelector('video[data-tour-video]') : null);
  const buttonOf = (slide) => (slide ? slide.querySelector('[data-tour-video-toggle]') : null);

  const label = (b, v) => {
    if (!b) return;
    const paused = held.has(v);
    b.setAttribute('aria-label', paused ? PLAY_LABEL : PAUSE_LABEL);
    b.dataset.state = paused ? 'paused' : 'playing';
  };
  // Hide the button; if it had focus, focus moves to the tour stage instead of being lost. preventScroll: on a zoomed
  // page a plain focus() pans the view (CTO, 2026-12-18).
  const hide = (b) => {
    if (!b || b.hidden) return;
    const doc = typeof document !== 'undefined' ? document : null;
    const had = doc && doc.activeElement === b;
    b.hidden = true;
    if (had && b.closest) b.closest('[data-stage]')?.focus?.({ preventScroll: true });
  };

  const play = (v, b) => {
    if (!wired.has(v)) {
      wired.add(v);
      v.addEventListener('playing', () => { if (!failed.has(v) && allowed()) v.classList.add('playing'); });
      // A clip that cannot load: hidden for good on this page view with its button; the photo shows.
      v.addEventListener('error', () => { failed.add(v); v.classList.remove('playing'); hide(b); });
    }
    if (!v.getAttribute('src')) {
      v.muted = true;
      v.setAttribute('src', v.dataset.src);
    }
    let p;
    try { p = v.play(); } catch { return; }
    if (p && typeof p.catch === 'function') p.catch(() => {});
  };

  const pause = (v) => {
    if (v.getAttribute('src') && !v.paused) v.pause();
  };

  // on: this slide is the one shown and the tour is on screen.
  const set = (slide, on) => {
    const v = videoOf(slide);
    if (!v) return;
    const b = buttonOf(slide);
    if (!allowed() || failed.has(v)) { pause(v); v.classList.remove('playing'); hide(b); return; }
    label(b, v);
    if (on) { if (b) b.hidden = false; } else hide(b);
    if (on && !held.has(v)) play(v, b); else pause(v);
  };

  // The visitor pressed the button.
  const toggle = (slide) => {
    const v = videoOf(slide);
    if (!v || failed.has(v) || !allowed()) return;
    const b = buttonOf(slide);
    if (held.has(v)) { held.delete(v); label(b, v); play(v, b); }
    else { held.add(v); label(b, v); pause(v); }
  };

  return { set, toggle, allowed };
}
