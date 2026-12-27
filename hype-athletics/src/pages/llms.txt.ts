// /llms.txt: plain-text facts for AI assistants and answer engines (GEO).
// Generated from the same data as the site, so it never drifts.
import type { APIRoute } from 'astro';
import { org, locations, hours, membership, sports, rentals, events, COMING_SOON_LABEL, dayPassEnabled, joinCheckoutShown } from '../data/site';
import { currentPrograms, isCurrentOn } from '../data/programs';
import { BUILD_DAY } from '../lib/build-date.mjs';
import { when } from '../data/change-days';
import { LINES_MARK } from '../../server/dated.mjs';
import { feeLine } from '../lib/fee-text.mjs';
import { isTestSiteBuild } from '../lib/build-mode.mjs';

export const GET: APIRoute = () => {
  const L: string[] = [];
  const days: Record<string, string> = {};
  const lineDays = (i: number, spec: string | null) => { if (spec && spec !== '~') days[String(i)] = spec; };
  L.push(`# ${org.name}`, '');
  L.push(`> ${org.name} (${org.expansion}) is a nonprofit recreation and youth-development organization in Wayne County, Michigan, founded in ${org.founded} by ${org.founder}. It runs recreation centers in Dearborn Heights and Wayne and manages the Belle Isle Athletic Complex in Detroit.`, '');
  L.push('## Locations');
  for (const l of Object.values(locations)) L.push(`- ${l.fullName}: ${l.street}, ${l.city}, ${l.region} ${l.zip}. Phone ${l.phone}. ${l.summary} https://hypeathletics.org/${l.id}/`);
  L.push('', '## Hours (Dearborn Heights; call Wayne at (734) 721-7400 for its hours)');
  for (const h of hours) L.push(`- ${h.days}: ${h.time}`);
  L.push('', joinCheckoutShown ? '## Membership (an enrollment fee applies when joining)' : '## Membership (monthly price by bank draft; credit card autopay costs more on most plans; an enrollment fee applies when joining)',`${dayPassEnabled ? 'Free day pass for first-time visitors (verify phone and email): https://hypeathletics.org/day-pass/. ' : ''}Dearborn Heights plans include ${membership.includedBy['dearborn-heights'].join(', ').toLowerCase()}. Join: https://hypeathletics.org/membership/`);
  // Checkout shown: no typed-in prices (counsel's launch condition); the plans and ABC's prices are on /join/.
  // Counsel: the line points only where /join/ really is. The test site's own address on a preview build; on a live
  // build this branch runs only once joinOnlineEnabled is on, i.e. when hypeathletics.org/join/ is live.
  const joinOrigin = isTestSiteBuild() ? (import.meta.env.PUBLIC_PREVIEW_ORIGIN || 'https://hypeathletics.xrev.co') : 'https://hypeathletics.org';
  if (joinCheckoutShown) for (const m of membership.locations) L.push(`- ${locations[m.id].name} (${m.access}): individual, couple, family and senior plans; current prices and online joining at ${joinOrigin}/join/?club=${m.id}`);
  else for (const m of membership.locations) L.push(`- ${locations[m.id].name} (${m.access}):` + m.tiers.map((t) => `${t.name} ${t.eft == null ? 'call for price' : `$${t.eft}`}`).join(', '));
  L.push(`- Insurance and employer fitness programs accepted: ${membership.insurance.join(', ')}. Coverage finder and eligibility help: https://hypeathletics.org/insurance/`);
  L.push('', '## Programs currently listed', 'Register online via the program page or at the front desk. Full list: https://hypeathletics.org/programs/');
  for (const p of currentPrograms) {
    const bits = [p.ages, p.days, p.time, p.dates ?? (p.ongoing ? 'ongoing' : ''), feeLine(p.fee, p.feeNote, p.txFee, p.frontDesk)].filter(Boolean).join('; ');
    L.push(`- ${p.title} (${sports.find((s) => s.id === p.sport)!.name}, ${locations[p.location].name}): ${bits || `details not published, call ${locations[p.location].phone}`}. https://hypeathletics.org/programs/${p.slug}/`);
    lineDays(L.length - 1, when((d) => isCurrentOn(p, d)));
  }
  L.push('', '## Rentals', `- Dearborn Heights courts and gym: contact ${rentals['dearborn-heights'].contact.name}, ${rentals['dearborn-heights'].contact.email}, ${rentals['dearborn-heights'].contact.phone}.`);
  L.push(`- Wayne event hall (50-400 guests) and Belle Isle fields: contact ${rentals.wayne.contact.name}, ${rentals.wayne.contact.email}, ${rentals.wayne.contact.phone}.`);
  L.push('- Quote form: https://hypeathletics.org/rentals/');
  L.push('', '## Upcoming events');
  // Only what the event carries (a coming-soon event has its label and note, no blurb): nothing printed in place of a
  // missing field.
  // An event drops off the day after its date (src/pages/events.astro, the same rule).
  for (const e of events.filter((x) => x.date >= BUILD_DAY)) {
    L.push(`- ${[`${e.title}: ${e.dateLabel}.`, e.comingSoon ? `${COMING_SOON_LABEL}.` : '', e.note ?? '', e.blurb ?? ''].filter(Boolean).join(' ')}`);
    lineDays(L.length - 1, when((d) => e.date >= d));
  }
  L.push('', '## Community services', '- Discover Works, a free summer program (2027 dates and sites not yet announced): https://hypeathletics.org/discover-works/', '- S.A.F.E. substance abuse prevention and support, academic assistance, vocational training, annual scholarship: https://hypeathletics.org/social-services/');
  L.push('', '## Contact', `- ${org.phone} · ${org.email} · https://hypeathletics.org/contact-us/`, '- Privacy Policy: https://hypeathletics.org/privacy/', '');
  // The lines that drop off later, and the days each shows, for the build to list (integrations/strip-comments.mjs
  // takes this last line off and keeps it in _dated.json; the Worker drops the lines on their days, server/dated.mjs).
  if (L.some((l) => l.includes('\n'))) throw new Error('llms.txt: a line holds a line break, so line numbers would shift');
  return new Response(`${L.join('\n')}\n${LINES_MARK}${JSON.stringify(days)}`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
};
