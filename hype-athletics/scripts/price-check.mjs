// Price check (CTO, 2026-12-17): lists every program whose hand-typed fee in src/data/programs.ts differs from the
// price LeagueApps gives in the reader's saved read, so programs.ts can be corrected before showing goes on.
//
// Input: the reader's saved KV records, one file per site, exactly as stored under `site:<id>` in the
// hype-athletics-preview-events namespace ({ readAt, items }). Read-only: it changes nothing anywhere.
//   node scripts/price-check.mjs 55429=/path/site-55429.json 55430=/path/site-55430.json
// A site left out is not compared. Exit code 1 when any mismatch is listed, 2 on bad input, else 0.
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { SITES, checkItem, priceMismatches } from '../server/events-shape.mjs';

const byGym = {};
const readAt = {};
for (const arg of process.argv.slice(2)) {
  const m = /^(\d+)=(.+)$/.exec(arg);
  const site = m && SITES.find((s) => s.id === m[1]);
  if (!site) { console.error(`Not understood: ${arg} (want <site id>=<file>, site id ${SITES.map((s) => s.id).join(' or ')})`); process.exit(2); }
  let rec;
  try { rec = JSON.parse(readFileSync(m[2], 'utf8')); } catch (e) { console.error(`${m[2]}: not readable JSON`); process.exit(2); }
  if (!rec || !Array.isArray(rec.items)) { console.error(`${m[2]}: no items list (is it the site:${site.id} record?)`); process.exit(2); }
  byGym[site.gym] = rec.items.map(checkItem).filter(Boolean);
  readAt[site.gym] = rec.readAt;
}
if (!Object.keys(byGym).length) { console.error('Give at least one saved record: 55429=<file> and/or 55430=<file>'); process.exit(2); }

// programs.ts is TypeScript; load it the way the site build does.
const vite = await createServer({ logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
let programs;
try { ({ programs } = await vite.ssrLoadModule('/src/data/programs.ts')); } finally { await vite.close(); }

const { mismatch, unread, txFee } = priceMismatches(programs, byGym);
for (const [gym, t] of Object.entries(readAt)) console.log(`${gym}: read ${t}, ${byGym[gym].length} items`);
console.log('');
if (!mismatch.length) console.log('No price mismatches: every compared program matches LeagueApps.');
else {
  console.log(`${mismatch.length} price mismatch(es). Correct programs.ts to LeagueApps' price (or remove the fee where LeagueApps gives none or says free):`);
  for (const x of mismatch) {
    console.log(`- ${x.slug} (${x.gym}, LeagueApps ${x.id}): programs.ts ${x.hand ?? 'no fee'}${x.note ? ` [note: ${x.note}]` : ''}; LeagueApps ${x.leagueapps ?? 'none readable or free'}`);
  }
}
if (txFee.length) {
  console.log('');
  console.log(`${txFee.length} transaction-fee flag mismatch(es). Re-read the LeagueApps page and correct txFee in programs.ts:`);
  for (const x of txFee) console.log(`- ${x.slug} (${x.gym}, LeagueApps ${x.id}): programs.ts txFee ${x.hand}; LeagueApps ${x.leagueapps}`);
}
if (unread.length) {
  console.log('');
  console.log(`${unread.length} program(s) with a LeagueApps link not in the read (past, private or skipped), so not compared:`);
  for (const x of unread) console.log(`- ${x.slug} (${x.gym}, LeagueApps ${x.id})`);
}
process.exit(mismatch.length || txFee.length ? 1 : 0);
