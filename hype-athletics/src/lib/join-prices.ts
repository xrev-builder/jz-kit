// In-page join tools: prices from ABC, read through GET /api/join/prices (server/join.js), which reads only the plan
// list the checkout already saved and never calls ABC. Every reply is checked (checkPrices, server/join-flow.mjs);
// on any doubt a gym gets no prices (null) and the page shows none. Never a typed-in fallback number (CTO).
import { checkPrices } from './join-flow.mjs';

export type GymId = 'dearborn-heights' | 'wayne';
// fees: counsel's sentence naming this plan's fees; covers: the Family line, '' when ABC gives no count.
export type PriceRow = { price: string; per: string; term: string; fees: string; covers: string };
export const CLUB_NUMBER: Record<GymId, string> = { 'dearborn-heights': '9554', wayne: '9553' };

const memo = new Map<GymId, Promise<Record<string, PriceRow> | null>>();

export function pricesFor(gym: GymId): Promise<Record<string, PriceRow> | null> {
  if (!memo.has(gym)) {
    const club = CLUB_NUMBER[gym];
    memo.set(gym, (club ? fetch(`/api/join/prices?club=${club}`, { headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => checkPrices(d) as Record<string, PriceRow> | null)
      .catch(() => null) : Promise.resolve(null)));
  }
  return memo.get(gym)!;
}

// The /join/ link for a gym and "who": senior2 (Senior Couple) is who=senior&partner=1.
export function joinLink(gym: GymId, key: string): string {
  const who = key === 'senior2' ? 'senior&partner=1' : key;
  return `/join/?club=${gym}&who=${who}`;
}
