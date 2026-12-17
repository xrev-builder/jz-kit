// A program page's meta description (counsel C-a, 2026-12-17). Search results show about 160 characters, and the
// old plain cut at 160 fell inside prices ("$25" from "$250", "+ transaction fee at checko"). Rules:
//   - the fee line comes first after the title, so it survives;
//   - pieces are kept whole or left out, never cut: each fact (fee line, ages, days, time, dates) is one piece, and
//     the blurb is added a whole sentence at a time;
//   - a fact that does not fit is skipped and the next one is tried, so the order stays and nothing is half-shown.
export const META_MAX = 160;

// head: "Little Shooters at HYPE Athletics Dearborn Heights." facts: strings (empties dropped). blurb: optional.
export function metaDescription(head, facts, blurb, max = META_MAX) {
  let out = head;
  const kept = [];
  for (const f of facts) {
    if (typeof f !== 'string' || !f) continue;
    const next = `${head} ${[...kept, f].join(' · ')}.`;
    if (next.length <= max) kept.push(f);
  }
  if (kept.length) out = `${head} ${kept.join(' · ')}.`;
  if (typeof blurb === 'string' && blurb.trim()) {
    // A sentence ends at ".", "!" or "?" followed by a space (so "1.5" stays whole); the last runs to the end.
    for (const s of blurb.trim().split(/(?<=[.!?])\s+/)) {
      const next = `${out} ${s}`;
      if (next.length > max) break;
      out = next;
    }
  }
  return out;
}
