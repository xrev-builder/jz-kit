// Home page B's desktop hero wall (src/components/home-b/HeroWall.astro): three muted, looping clips, each over its
// own still, with ONE pause/play button for the whole wall (counsel's launch item A2). Plain JS so the page script and
// the unit tests (tests/hero-wall.test.mjs) run the same code.
//
// The clips are held: each <video data-hero-clip data-src="..."> has no src, so nothing downloads until play is
// allowed. Play is allowed only when ALL of these hold:
//   - the wall is shown (env.wide: the desktop layout, 1024 px and up; below that the wall is not on the page);
//   - the visitor has not asked for reduced motion, and Save-Data is off (then: stills only, no clip ever requested);
//   - the page has had its first paint and finished loading (start(), called by the page on window 'load');
//   - the wall is on screen (seen(true|false), from an IntersectionObserver);
//   - the visitor has not paused it (the button), and the browser did not refuse autoplay.
// A clip shows (class "playing") only once it really plays; until then, and for good if it fails, its still shows.
// The button appears once a clip really plays (a still picture owes no pause control), or as "Play video" when the
// visitor paused or the browser refused (NotAllowedError: a tap on it is a user gesture, which lets it play). It is
// hidden whenever clips are not allowed at all. An AbortError (a pause() interrupting play()) is not a refusal.
export const PAUSE_LABEL = 'Pause video';
export const PLAY_LABEL = 'Play video';

// videos: the wall's <video> elements. button: its toggle (or null).
// env: { wide, reducedMotion, saveData }: wide and reducedMotion are MediaQueryList-like ({ matches }), saveData a boolean.
export function heroWall(videos, button, env = {}) {
  let started = false, visible = false, held = false, refused = false, playedOnce = false;
  const allowed = () => Boolean(env.wide ? env.wide.matches : true)
    && !(env.reducedMotion && env.reducedMotion.matches) && !env.saveData;

  const label = () => {
    if (!button) return;
    const paused = held || refused;
    button.setAttribute('aria-label', paused ? PLAY_LABEL : PAUSE_LABEL);
    button.dataset.state = paused ? 'paused' : 'playing';
    button.hidden = !allowed() || !(playedOnce || paused);
  };

  for (const v of videos) {
    v.addEventListener('playing', () => { v.classList.add('playing'); playedOnce = true; label(); });
    v.addEventListener('error', () => v.classList.remove('playing'));
  }

  const play = (v) => {
    if (!v.getAttribute('src') && v.dataset.src) { v.muted = true; v.setAttribute('src', v.dataset.src); }
    let p;
    try { p = v.play(); } catch (e) { p = Promise.reject(e); }
    if (p && typeof p.catch === 'function') {
      p.catch((e) => {
        if (e && e.name === 'NotAllowedError') { refused = true; videos.forEach((x) => x.pause()); label(); }
      });
    }
  };

  const sync = () => {
    const on = allowed() && started && visible && !held && !refused;
    if (on) videos.forEach(play);
    else videos.forEach((v) => { if (v.getAttribute('src')) v.pause(); });
    label();
  };

  return {
    start() { started = true; sync(); },
    seen(on) { visible = Boolean(on); sync(); },
    // The button: pause all three, or play all three (a press after a refusal is the gesture that lets them play).
    toggle() {
      if (held || refused) { held = false; refused = false; } else held = true;
      sync();
    },
    sync,
    get paused() { return held || refused; },
  };
}
