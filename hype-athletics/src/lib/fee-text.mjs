// How a program price is printed, everywhere it shows. Plain JS so the pages, the home block and the tests share one
// rule. A price is just the price (Jamal, 2026-12-27): "$125". Nothing about any extra fee when paying is ever added to
// it, on any page, in search results or in llms.txt. The built site is checked for it (tests/build-share.test.mjs).

// The parts of a price: amount (the fee, with a leading "/month"-style unit from the note attached) and rest (the
// remainder of the fee note: sessions, drop-in or sibling rates). null when there is no fee.
//   ('$80', '/month · uniform extra') -> { amount: '$80/month', rest: 'uniform extra' }
//   ('$250', '12 sessions · $40 drop-in') -> { amount: '$250', rest: '12 sessions · $40 drop-in' }
export function feeParts(fee, feeNote) {
  if (typeof fee !== 'string' || !fee) return null;
  const note = typeof feeNote === 'string' ? feeNote.trim() : '';
  const bits = note ? note.split(' · ') : [];
  const unit = bits.length && bits[0].startsWith('/') ? bits.shift() : '';
  return { amount: fee + unit, rest: bits.join(' · ') };
}

// The price as one line of text: "$80/month · uniform extra". null when no fee.
export function feeLine(fee, feeNote) {
  const f = feeParts(fee, feeNote);
  return f ? `${f.amount}${f.rest ? ` · ${f.rest}` : ''}` : null;
}
