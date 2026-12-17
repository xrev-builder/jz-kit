// How a program price is printed, everywhere it shows (General Counsel, 2026-12-17). Plain JS so the pages, the home
// block's browser script and the tests share one wording and one rule.
//
// Transaction fee: where the price comes from a LeagueApps fee line that shows "+ Transaction Fee", the price reads
// "$125 + transaction fee at checkout" (the program's own amount), beside the number, never as fine print only. The
// flag comes from the source (programs.ts `txFee`, or the reader's checked boolean); the words come only from here,
// never from LeagueApps. No flag, no note.
export const TX_FEE_WORDS = '+ transaction fee at checkout';

// The parts of a price: amount (the fee, with a leading "/month"-style unit from the note attached), tx (the note
// above applies), rest (the remainder of the fee note: sessions, drop-in or sibling rates). null when there is no fee.
//   ('$80', '/month · uniform extra', true) -> { amount: '$80/month', tx: true, rest: 'uniform extra' }
//   ('$250', '12 sessions · $40 drop-in', true) -> { amount: '$250', tx: true, rest: '12 sessions · $40 drop-in' }
export function feeParts(fee, feeNote, tx) {
  if (typeof fee !== 'string' || !fee) return null;
  const note = typeof feeNote === 'string' ? feeNote.trim() : '';
  const bits = note.startsWith('/') ? note.split(' · ') : null;
  return { amount: fee + (bits ? bits[0] : ''), tx: tx === true, rest: bits ? bits.slice(1).join(' · ') : note };
}

// The price as one line of text: "$80/month + transaction fee at checkout · uniform extra". null when no fee.
export function feeLine(fee, feeNote, tx) {
  const f = feeParts(fee, feeNote, tx);
  if (!f) return null;
  return `${f.amount}${f.tx ? ` ${TX_FEE_WORDS}` : ''}${f.rest ? ` · ${f.rest}` : ''}`;
}
