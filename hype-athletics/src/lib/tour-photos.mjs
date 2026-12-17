// Facility tour photo loading (src/components/FacilityTour.astro). Plain JS so the browser script and the unit tests
// use the same code. A slide's photo is a <picture>; a held photo (TourPhoto defer) keeps its sources in data-src,
// data-srcset and data-sizes until load() copies them back.
//
// Every load() or hold() of a slide bumps that slide's load counter. A wait started by ready() only marks the photo
// failed if the counter is unchanged when its decode rejects: a photo cancelled (held) and loaded again in between,
// for example a target clicked past that is also a neighbour of the slide that swaps in, is a new load, not a failure
// (Chief of Staff's trace on 6394e19, 2026-12-17).
export function tourPhotos() {
  const count = new WeakMap();
  const gen = (slide) => count.get(slide) ?? 0;
  const bump = (slide) => count.set(slide, gen(slide) + 1);
  const imgOf = (slide) => (slide ? slide.querySelector('img') : null);

  // Copy a held slide's sources back, so the browser loads it now. True if anything changed.
  const load = (slide) => {
    if (!slide) return false;
    const held = [...slide.querySelectorAll('[data-srcset]')];
    held.forEach((el) => {
      if (el.dataset.sizes) el.setAttribute('sizes', el.dataset.sizes);
      el.setAttribute('srcset', el.dataset.srcset);
      if (el.tagName === 'IMG' && el.dataset.src) el.setAttribute('src', el.dataset.src);
      delete el.dataset.srcset; delete el.dataset.sizes; delete el.dataset.src;
    });
    const img = imgOf(slide);
    if (held.length) { bump(slide); if (img) img.classList.remove('img-failed'); }
    if (img && img.loading === 'lazy') img.loading = 'eager';
    return held.length > 0;
  };

  // Hold a slide's sources again (data-*), which stops a download in progress; the next load() starts over.
  const hold = (slide) => {
    bump(slide);
    slide.querySelectorAll('source, img').forEach((el) => {
      const s = el.getAttribute('srcset'), z = el.getAttribute('sizes');
      if (s === null) return;
      el.dataset.srcset = s; if (z !== null) el.dataset.sizes = z;
      el.removeAttribute('srcset'); el.removeAttribute('sizes');
      if (el.tagName === 'IMG') { el.dataset.src = el.getAttribute('src') ?? ''; el.removeAttribute('src'); }
    });
  };

  // For a target clicked past before its photo arrived.
  const unload = (slide) => {
    const img = imgOf(slide);
    if (img && !img.complete) hold(slide);
  };

  // A photo that failed to load: hidden (img-failed), so the slide shows the stage background under its caption and
  // never a broken image; its sources are held again so the next visit tries again.
  const fail = (slide) => {
    const img = imgOf(slide);
    if (!img || !img.getAttribute('src')) return;
    img.classList.add('img-failed');
    hold(slide);
  };

  // Resolves once the slide's photo is decoded, or failed (then marked by fail()), or the slide has no photo. No time
  // limit: the slide is never shown before its photo is ready.
  const ready = (slide) => {
    const img = imgOf(slide);
    if (!img) return Promise.resolve();
    if (img.complete && img.getAttribute('src')) {
      if (img.naturalWidth === 0) fail(slide);
      return Promise.resolve();
    }
    const g = gen(slide);
    // Safari can reject decode() for an image that did load (CTO, 2026-12-17): that counts as ready, not failed.
    return img.decode().catch(() => { if (gen(slide) === g && !(img.complete && img.naturalWidth > 0)) fail(slide); });
  };

  // The slide built with its photo (not held) can fail before any script call: watch it from the start.
  const watch = (slide) => {
    const img = imgOf(slide);
    if (!img || !img.getAttribute('src')) return;
    if (img.complete && img.naturalWidth === 0) { fail(slide); return; }
    const g = gen(slide);
    img.addEventListener('error', () => { if (gen(slide) === g) fail(slide); }, { once: true });
  };

  return { load, unload, ready, fail, watch };
}
