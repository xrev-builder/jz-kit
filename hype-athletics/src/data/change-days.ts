// Every day after the build on which some page could read differently (server/dated.mjs): a program's start (its
// "Starts Dec 21" label turns "In progress") and the day after (the home page's "Next at HYPE" drops it), the day
// after a program's last day (it ends), the day after an event's or a holiday-hours line's date (it drops off), and
// each January 1 for the next five years (the footer's year). Only dates from the site's own data.
import { programs } from './programs';
import { events, holidayHours } from './site';
import { BUILD_DAY } from '../lib/build-date.mjs';
import { nextDay } from '../../server/dated.mjs';
import { segmentsOver, specOver } from '../lib/dated-build.mjs';

const days = new Set<string>();
for (const p of programs) {
  if (p.start) { days.add(p.start); days.add(nextDay(p.start)); }
  if (p.end) days.add(nextDay(p.end));
}
for (const e of events) if (e.date) { days.add(e.date); days.add(nextDay(e.date)); }
for (const rows of Object.values(holidayHours)) for (const r of rows) days.add(nextDay(r.date));
const year = Number(BUILD_DAY.slice(0, 4));
for (let i = 1; i <= 5; i++) days.add(`${year + i}-01-01`);

export const CHANGE_DAYS: readonly string[] = [...days].filter((d) => d > BUILD_DAY).sort();

// A page part's value on the build day and each change day after it, merged into runs: [{ spec, value }].
export const segs = <T,>(fn: (day: string) => T): { spec: string; value: T }[] => segmentsOver(BUILD_DAY, CHANGE_DAYS, fn);
// The days pred(day) holds, as a spec ('~' always; null never).
export const when = (pred: (day: string) => unknown): string | null => specOver(BUILD_DAY, CHANGE_DAYS, pred);
