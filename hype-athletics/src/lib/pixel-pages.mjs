// Pages where the Meta Pixel MAY load (General Counsel ruling P1 and P2, 2026-12-16:
// /home/jamal/work/xrev/clients/hype-athletics/prep/61c-pixel-ruling-and-v2-check-2026-12-16.md).
// An ALLOWLIST: every page not named here gets no pixel, including every new page and every /programs/<slug>/ not
// named. Blocked on purpose: pages for children under 13 (Meta 1(h)(i)); health, insurance, scholarship, social
// services and incident pages (Meta 1(h)(iv)); and pages waiting for HYPE to confirm ages.
// Adding a page here needs General Counsel's check first.
export const PIXEL_PAGES = new Set([
  '/', '/about-us/', '/belle-isle/', '/careers/', '/contact-us/', '/day-pass/', '/dearborn-heights/', '/donate/',
  '/facilities/', '/facility-updates/', '/faq/', '/meet-the-team/', '/membership/', '/our-trainers/',
  '/personal-group-fitness/', '/policies-2/', '/rentals/', '/volunteer/', '/wayne/', '/404/',
  '/pickleball/', '/adult-leagues/',
  '/programs/tae-kwon-do-adults/', '/programs/mens-winter-basketball-league/', '/programs/adult-coed-volleyball-league/',
  '/programs/drop-in-pickleball/', '/programs/premier-spring-hs-boys-league-2027/',
]);

// '/faq' and '/faq/index.html' both mean '/faq/'; '/404.html' means '/404/'.
export function pagePath(p) {
  let s = String(p || '/').split(/[?#]/)[0];
  s = s.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  if (!s.startsWith('/')) s = `/${s}`;
  if (!s.endsWith('/')) s = `${s}/`;
  return s.replace(/\/{2,}/g, '/');
}

export const pixelAllowedOn = (path) => PIXEL_PAGES.has(pagePath(path));
