// Sports with nothing open are kept out of the menus and sport lists, by rule (General Counsel, 2026-12-17): a sport
// page whose list is empty (today /football/ and /adult-leagues/) stays reachable by its address but is not linked from
// the header, the footer or the "More at HYPE" list. It comes back by itself when a program for it is listed again.
// "Open" means the same list the sport page shows: currentPrograms (src/data/programs.ts, on the build's day).
import { sports } from './site';
import { currentPrograms } from './programs';

export const openSportIds: ReadonlySet<string> = new Set(currentPrograms.map((p) => p.sport));
const sportIds = new Set<string>(sports.map((s) => s.id));

// True for a link to a sport page ("/football/") whose sport has nothing open. Any other link: false.
export function isEmptySportLink(href: string): boolean {
  const m = /^\/([a-z0-9-]+)\/$/.exec(href);
  return !!m && sportIds.has(m[1]) && !openSportIds.has(m[1]);
}
