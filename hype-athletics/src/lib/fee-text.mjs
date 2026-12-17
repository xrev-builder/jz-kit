// How a program price is printed, everywhere it shows (General Counsel, 2026-12-17). Plain JS so the pages, the home
// block's browser script and the tests share one wording and one rule.
//
// Transaction fee: where the price comes from a LeagueApps fee line that shows "+ Transaction Fee", the price reads
// "$125 + transaction fee at checkout" (the program's own amount), beside the number, never as fine print only. The
// flag comes from the source (programs.ts `txFee`, or the reader's checked boolean); the words come only from here,
// never from LeagueApps. No flag, no note.
export const TX_FEE_WORDS = '+ transaction fee at checkout';
// Programs marked front desk (programs.ts `frontDesk`: you can also sign up in person, where the online fee may not
// apply) say where the fee is charged (counsel, 2026-12-17). The flag still comes only from the source.
export const TX_FEE_WORDS_ONLINE = '+ transaction fee at online checkout';
// A drop-in amount in a flagged program's note also takes the fee on LeagueApps (counsel C-c, 2026-12-17):
// "$40 drop-in" prints as "$40 drop-in + transaction fee".
export const TX_DROPIN_WORDS = '+ transaction fee';
const DROP_IN = /^\$\d[\d,.]* drop-in$/;

// The words for a flagged price: online-checkout wording for front-desk programs, else the plain wording.
export function txWords(frontDesk) {
  return frontDesk === true ? TX_FEE_WORDS_ONLINE : TX_FEE_WORDS;
}

// The parts of a price: amount (the fee, with a leading "/month"-style unit from the note attached), tx (the note
// above applies), words (the transaction-fee words, '' with no flag), rest (the remainder of the fee note: sessions,
// drop-in or sibling rates; drop-in amounts carry their own fee words when flagged). null when there is no fee.
//   ('$80', '/month · uniform extra', true, true) -> { amount: '$80/month', tx: true,
//      words: '+ transaction fee at online checkout', rest: 'uniform extra' }
//   ('$250', '12 sessions · $40 drop-in', true) -> { amount: '$250', tx: true, words: '+ transaction fee at checkout',
//      rest: '12 sessions · $40 drop-in + transaction fee' }
export function feeParts(fee, feeNote, tx, frontDesk) {
  if (typeof fee !== 'string' || !fee) return null;
  const on = tx === true;
  const note = typeof feeNote === 'string' ? feeNote.trim() : '';
  const bits = note ? note.split(' · ') : [];
  const unit = bits.length && bits[0].startsWith('/') ? bits.shift() : '';
  const rest = bits.map((b) => (on && DROP_IN.test(b) ? `${b} ${TX_DROPIN_WORDS}` : b)).join(' · ');
  return { amount: fee + unit, tx: on, words: on ? txWords(frontDesk) : '', rest };
}

// The price as one line of text: "$80/month + transaction fee at checkout · uniform extra". null when no fee.
export function feeLine(fee, feeNote, tx, frontDesk) {
  const f = feeParts(fee, feeNote, tx, frontDesk);
  if (!f) return null;
  return `${f.amount}${f.words ? ` ${f.words}` : ''}${f.rest ? ` · ${f.rest}` : ''}`;
}
