// Sports with nothing open are kept out of the menus and sport lists, by rule (General Counsel, 2026-12-17): a sport
// page whose list is empty (today /football/ and /adult-leagues/) stays reachable by its address but is not linked from
// the header, the footer or the "More at HYPE" list. It comes back by itself when a program for it is listed again.
// "Open" means the same list the sport page shows: currentPrograms (src/data/programs.ts, on the build's day), or
// currentOn(day) for a later day (the pages' dated parts, src/data/change-days.ts).
import { sports } from './site';
import { currentOn } from './programs';
import { BUILD_DAY } from '../lib/build-date.mjs';

export const openSportIdsOn = (day: string): ReadonlySet<string> => new Set(currentOn(day).map((p) => p.sport));
export const openSportIds: ReadonlySet<string> = openSportIdsOn(BUILD_DAY);
const sportIds = new Set<string>(sports.map((s) => s.id));

// True for a link to a sport page ("/football/") whose sport has nothing open on that day. Any other link: false.
export function isEmptySportLinkOn(href: string, day: string): boolean {
  const m = /^\/([a-z0-9-]+)\/$/.exec(href);
  return !!m && sportIds.has(m[1]) && !openSportIdsOn(day).has(m[1]);
}
export function isEmptySportLink(href: string): boolean {
  return isEmptySportLinkOn(href, BUILD_DAY);
}
