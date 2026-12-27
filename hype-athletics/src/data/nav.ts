// Order follows the revenue model: memberships first, then programs, facilities (which sell both), rentals.
import { dayPassEnabled } from './site';
import { isEmptySportLinkOn } from './open-sports';
import { currentPrograms, currentOn, bucketsFor, ageRange } from './programs';
import { BUILD_DAY } from '../lib/build-date.mjs';
export type NavLink ={ label: string; href: string; desc?: string };
export type NavGroup = { title: string; links: NavLink[] };
export type NavItem = { label: string; href: string; groups?: NavGroup[] };

// General Counsel, 2026-12-18: the group showing with only the Tae Kwon Do 17+ class is acceptable, so the rule stays
// 'open-to-adults'. Standing rule: never call that class "adults-only" or "18+" anywhere a visitor reads (its label
// says "ages 17+"). 'adults-only' below is only the name of the stricter switch setting.
// The Programs menu's Adults group: which programs count (one switch):
//   'open-to-adults' (default until counsel answers): the group shows while any link has something behind it, so a
//     program whose ages include adults (today Tae Kwon Do, ages 17+) is enough.
//   'adults-only': the group shows only while at least one current program is entirely 18 and over.
export const ADULTS_GROUP_RULE: 'open-to-adults' | 'adults-only' = 'open-to-adults';
const TKD_ADULTS = 'tae-kwon-do-adults';
export function adultLinks(programs = currentPrograms, rule: typeof ADULTS_GROUP_RULE = ADULTS_GROUP_RULE): NavLink[] {
  const openToAdults = programs.filter((p) => bucketsFor(p).includes('adults'));
  const adultsOnly = programs.filter((p) => { const r = ageRange(p); return !!r && r[0] >= 18; });
  if (rule === 'adults-only' && !adultsOnly.length) return [];
  return [
    ...(openToAdults.length ? [{ label: 'Adult programs', href: '/programs/?age=adults', desc: 'Every program open to adults' }] : []),
    // Dropped by the empty-sport rule below while nothing is open (today).
    { label: 'Adult Leagues', href: '/adult-leagues/' },
    ...(programs.some((p) => p.slug === TKD_ADULTS) ? [{ label: 'Tae Kwon Do, ages 17+', href: `/programs/${TKD_ADULTS}/` }] : []),
  ];
}

const navAllOn = (day: string): NavItem[] => [
  {
    label: 'Membership',
    href: '/membership/',
    groups: [
      {
        title: 'Join HYPE',
        links: [
          { label: 'Plans & pricing', href: '/membership/', desc: 'Individual, couple, family, senior' },
          ...(dayPassEnabled ? [{ label: 'Free day pass', href: '/day-pass/', desc: 'Try us before you join' }] : []),
          { label: 'Use your insurance', href: '/insurance/', desc: 'SilverSneakers, Renew Active & more' },
          { label: 'Facility tour', href: '/facilities/' },
        ],
      },
    ],
  },
  {
    label: 'Programs',
    href: '/programs/',
    groups: [
      {
        title: 'Youth sports',
        links: [
          { label: 'Basketball', href: '/basketball/' },
          { label: 'Soccer', href: '/soccer/' },
          { label: 'Volleyball', href: '/volleyball/' },
          { label: 'Martial Arts', href: '/martial-arts/' },
          { label: 'Boxing', href: '/boxing/' },
          { label: 'Football', href: '/football/' },
          { label: 'Gymnastics', href: '/gymnastics/' },
          { label: 'Pickleball', href: '/pickleball/' },
        ],
      },
      {
        title: 'Teams & camps',
        links: [
          { label: 'All programs', href: '/programs/', desc: 'Filter by age, sport and location' },
          { label: 'Travel Basketball (AAU)', href: '/travel-basketball-aau/' },
          { label: 'Wolves HYPE Soccer', href: '/hype-wolves-soccer/' },
          { label: 'Discover Works', href: '/discover-works/', desc: 'Free summer program' },
        ],
      },
      // Its own group (Jamal, 2026-12-18: "there should be an adult section under programs for any adult leagues etc.").
      // Only what the site's own program list holds: each link shows only while it has something behind it (see
      // adultLinks below), and the group drops out when none does.
      { title: 'Adults', links: adultLinks(currentOn(day)) },
      {
        title: 'Training',
        links: [
          { label: 'Personal Training', href: '/personal-group-fitness/' },
          { label: 'Basketball Training', href: '/basketball-training/' },
          { label: 'Speed & Strength', href: '/speed-strength/' },
          { label: 'Meal Plans', href: '/personalized-meal-plans/' },
        ],
      },
    ],
  },
  { label: 'Facilities', href: '/facilities/' },
  { label: 'Rentals', href: '/rentals/' },
  {
    label: 'Locations',
    href: '/dearborn-heights/',
    groups: [
      {
        title: 'Our centers',
        links: [
          { label: 'Dearborn Heights', href: '/dearborn-heights/', desc: '23302 W. Warren Ave.' },
          { label: 'Wayne', href: '/wayne/', desc: '4635 Howe Rd.' },
          { label: 'Belle Isle', href: '/belle-isle/', desc: 'Athletic complex, Detroit' },
          { label: 'Hours & closures', href: '/facility-updates/' },
        ],
      },
    ],
  },
  // Its own tab (HYPE staff by text to Jamal, 2026-12-18: "I think Events needs to be in it's own tab at the top");
  // it was a link under About.
  { label: 'Events', href: '/events/' },
  {
    label: 'About',
    href: '/about-us/',
    groups: [
      {
        title: 'HYPE',
        links: [
          { label: 'Our story', href: '/about-us/' },
          { label: 'Community services', href: '/social-services/' },
          { label: 'Leadership', href: '/meet-the-team/' },
          { label: 'Trainers & coaches', href: '/our-trainers/' },
        ],
      },
      {
        title: 'Get involved',
        links: [
          { label: 'Donate', href: '/donate/' },
          { label: 'Volunteer', href: '/volunteer/' },
          { label: 'Careers', href: '/careers/' },
          { label: 'FAQ', href: '/faq/' },
          { label: 'Contact', href: '/contact-us/' },
        ],
      },
    ],
  },
];

// A sport with nothing open is left out of the menus (src/data/open-sports.ts; General Counsel, 2026-12-17).
// navOn(day): the menus as a build on that day has them (the header's dated parts, src/components/Header.astro).
export const navOn = (day: string): NavItem[] => navAllOn(day).map((item) => (item.groups
  ? { ...item, groups: item.groups.map((g) => ({ ...g, links: g.links.filter((l) => !isEmptySportLinkOn(l.href, day)) })).filter((g) => g.links.length) }
  : item));
export const nav: NavItem[] = navOn(BUILD_DAY);
