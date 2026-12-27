// Build side of the programs that end themselves (server/dated.mjs has the rules and the markers). A page part that
// depends on the date is computed for the build day and for every later day on which it could change (CHANGE_DAYS,
// src/data/change-days.ts), and each different result gets the days it shows (its SPEC).
import { prevDay } from '../../server/dated.mjs';

// fn(day) for the first day and each change day after it; runs of equal results are merged. Returns
// [{ spec, value }], in day order. One result for every day: a single part with spec '~' (no marker needed).
export function segmentsOver(firstDay, days, fn) {
  const starts = [firstDay, ...[...new Set(days)].filter((d) => d > firstDay).sort()];
  const out = [];
  for (const d of starts) {
    const value = fn(d);
    const key = JSON.stringify(value);
    if (out.length && out[out.length - 1].key === key) continue;
    out.push({ from: d, key, value });
  }
  return out.map((s, i) => ({
    spec: `${i === 0 ? '' : s.from}~${i === out.length - 1 ? '' : prevDay(out[i + 1].from)}`,
    value: s.value,
  }));
}

// The days pred(day) is true, as a SPEC; null when it is never true from the first day on; '~' when always.
export function specOver(firstDay, days, pred) {
  const segs = segmentsOver(firstDay, days, (d) => Boolean(pred(d)));
  const on = segs.filter((s) => s.value).map((s) => s.spec);
  if (!on.length) return null;
  return on.join(',');
}
