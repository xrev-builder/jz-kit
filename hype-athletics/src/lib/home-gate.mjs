// The home page's media gate (CTO's design, 2026-12-18): which of the home page's media set (src/data/home-media.mjs)
// a build may show, by the media ledger (src/data/media-approvals.mjs): everything on the test site, only 'live' items
// on the real site. Plain .mjs so the Node tests run it against any ledger without a build. src/data/site.ts calls it
// with the build mode and the tour slides' own photos (site.ts spaces).
//   - a hero swap or "Next at HYPE" photo drops out (the slide or card keeps its own photo);
//   - a tour swap drops out when its photo may not show; when only its clip may not, it keeps the photo without the
//     clip. Then it is kept only if it changes the slide: a photo other than the slide's own (ownPhoto), or a clip.
//     Whether a photo is in the ledger never decides it (CTO: the ledger also lists site pictures, the studio's still
//     among them). Any swap turns on the tour's tall layout for every tall slide, so with no tour item live the real
//     tour has no swap and looks exactly as before;
//   - the hero wall shows only with all three panels' stills and clips allowed (never half filled), and the hero
//     background only with the wall.
// A name the ledger does not list is an ordinary site photo and always allowed.
import { MEDIA } from '../data/media-approvals.mjs';

const clipName = (path) => path.split('/').pop();

/**
 * @param {any} all the full set (src/data/home-media.mjs HOME_MEDIA)
 * @param {{ testSite: boolean, ownPhoto: Record<string, string | undefined>, media?: { name: string, status: string }[] }} opts
 * @returns {any} the gated set, shaped as src/data/home-b.ts HomeBPhotos
 */
export function gateHome(all, { testSite, ownPhoto, media = MEDIA }) {
  const byName = new Map(media.map((m) => [m.name, m]));
  const may = (name) => { const m = byName.get(name); return !m || Boolean(testSite) || m.status === 'live'; };
  const tour = {};
  for (const [id, t] of Object.entries(all.tour)) {
    if (!(id in ownPhoto)) throw new Error(`home media: no tour slide "${id}" in site.ts spaces`);
    if (!may(t.photo)) continue;
    let swap = t;
    if (t.video && !may(clipName(t.video))) { const { video: _drop, ...rest } = t; swap = rest; }
    if (swap.photo !== ownPhoto[id] || swap.video) tour[id] = swap;
  }
  const wall = all.wall.every((p) => may(p.still) && may(clipName(p.clip))) ? all.wall : [];
  return {
    hero: Object.fromEntries(Object.entries(all.hero).filter(([, h]) => may(h.src))),
    tour,
    next: all.next.filter((n) => may(n.key)),
    wall,
    heroBackground: wall.length && all.heroBackground && may(all.heroBackground.photo) ? all.heroBackground : null,
  };
}
