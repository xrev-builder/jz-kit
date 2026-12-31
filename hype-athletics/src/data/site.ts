// Single source of truth for site content.
// Everything here was taken from hypeathletics.org (crawled 18 Nov 2026).
// Lines marked VERIFY came from older posts or look inconsistent on the old site;
// confirm them with staff before launch.

import { MEMBERSHIP_TIERS } from './membership-tiers.mjs';
import { isTestSiteBuild, isJoinOnlineBuild } from '../lib/build-mode.mjs';
import { HOME_MEDIA } from './home-media.mjs';
import { gateHome } from '../lib/home-gate.mjs';
import type { HomeBPhotos } from './home-b';

export const org = {
  name: 'HYPE Athletics',
  expansion: 'Helping Youth Progress & Excel',
  founded: 2001,
  // The IRS record (exempt organizations file, read 2026-12-31): 501(c)(3), ruling March 2008, gifts deductible.
  legalName: 'Hype Athletics Community Inc',
  ein: '20-5698007',
  filingsUrl: 'https://projects.propublica.org/nonprofits/organizations/205698007',
  founder: 'Ali Sayed',
  email: 'info@hypeathletics.org',
  phone: '(313) 436-0043',
  phoneHref: '+13134360043',
  instagram: 'https://www.instagram.com/hypeathletics/',
  facebook: 'https://www.facebook.com/hypeathletics/',
  donateUrl: 'https://tms.ezfacility.com/OnlineRegistrations/Register.aspx?CompanyID=2870&GroupID=3888184',
  contactFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSfLzPILShn3N33_h85DBs0cyku7yfurhZcp_wg7SWTTfGgsaw/viewform',
  volunteerFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSd9OZ3EP3KUUEjKPrISrIRb5y6YOWwB6Lt33NK2VVnm2UM6Fw/viewform',
  incidentFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLScfpUdk7s62k3ANuKO5Ma9hYfUDGCmnRho9CnocX3gwboII_A/viewform',
  mission:
    'To create and strengthen infrastructures that support the positive development of Wayne County youth through athletic participation and competition, educational tutoring and literacy development, and social awareness including mentoring, counseling, life skills training and substance abuse education and prevention.',
};

export const hours = [
  { days: 'Monday – Friday', time: '6:00 AM – 11:00 PM' },
  { days: 'Saturday – Sunday', time: '8:00 AM – 8:00 PM' },
];

export const wayneHours = [
  { days: 'Monday – Friday', time: '6:00 AM – 10:00 PM' },
  { days: 'Saturday – Sunday', time: '8:00 AM – 8:00 PM' },
];

export type LocationId = 'dearborn-heights' | 'wayne' | 'belle-isle';

export const locations: Record<LocationId, {
  id: LocationId; name: string; fullName: string; short: string;
  street: string; city: string; region: string; zip: string;
  phone: string; phoneHref: string; mapsUrl: string;
  hours?: typeof hours; summary: string; highlights: string[];
}> = {
  'dearborn-heights': {
    id: 'dearborn-heights',
    name: 'Dearborn Heights',
    fullName: 'HYPE Recreation Center Dearborn Heights',
    short: 'Dearborn Hts',
    street: '23302 W. Warren Ave.',
    city: 'Dearborn Heights', region: 'MI', zip: '48127',
    phone: '(313) 436-0043', phoneHref: '+13134360043',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=23302+W+Warren+Ave+Dearborn+Heights+MI+48127',
    hours,
    summary: 'Our flagship center: eight basketball courts, an indoor track, an indoor soccer complex, a co-ed gym, a women-only gym and classroom space.',
    highlights: [
      'Eight basketball courts and an indoor track',
      'Indoor turf soccer complex',
      'Co-ed gym and women-only gym',
      'Women-only group fitness',
      'Personal training and nutrition',
      'Steam rooms and saunas',
      'Martial arts studio',
      'Café',
      'Child care for members',
    ],
  },
  wayne: {
    id: 'wayne',
    name: 'Wayne',
    fullName: 'HYPE Western Wayne Recreation Center',
    short: 'Wayne',
    street: '4635 Howe Rd.',
    city: 'Wayne', region: 'MI', zip: '48184',
    phone: '(734) 721-7400', phoneHref: '+17347217400',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=4635+Howe+Rd+Wayne+MI+48184',
    // Source: HYPE's printed "Wayne only special" flyer (brand/flyers/hype-flyer-new-year-2027-*, relayed by the
    // Chief of Staff 2026-12-16). Matches Wayne's Google listing ("Closes 10 PM", 2026-11-24).
    hours: wayneHours,
    summary: 'Courts, a full fitness floor, an indoor track, gymnastics, and an event hall for 50 to 400 guests.',
    highlights: [
      'Basketball and volleyball courts',
      'Fitness floor and weight room',
      'Indoor track',
      'Gymnastics with Michigan Academy of Gymnastics',
      'Event hall for 50–400 guests, with kitchen and catering',
      // 'Child care for members' removed until HYPE confirms what Wayne plans include (master list A14).
    ],
  },
  'belle-isle': {
    id: 'belle-isle',
    name: 'Belle Isle',
    fullName: 'Belle Isle Athletic Complex',
    short: 'Belle Isle',
    street: '2402 Vista Dr.',
    city: 'Detroit', region: 'MI', zip: '48207',
    phone: '(734) 721-7400 ext. 240', phoneHref: '+17347217400,240',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=2402+Vista+Dr+Detroit+MI+48207',
    summary: 'HYPE manages the 38-acre athletic complex on Belle Isle: ball diamonds, soccer fields, tennis, basketball, handball and a football field.',
    highlights: [
      '4 baseball/softball fields (2 fenced, 2 lit)',
      '9 tennis courts',
      '2 basketball courts',
      '6 soccer fields',
      '5 handball/racquetball courts',
      '1 football field',
    ],
  },
};

// ---------------------------------------------------------------- Programs

export type SportId =
  | 'basketball' | 'soccer' | 'volleyball' | 'martial-arts' | 'boxing'
  | 'football' | 'pickleball' | 'gymnastics' | 'adult-leagues' | 'speed-strength' | 'basketball-training'
  | 'family-events';

export { programs, currentPrograms, status, isCurrent, type Program } from './programs';

export type Sport = {
  id: SportId;
  name: string;
  nav: string;           // label in menus
  group: 'sports' | 'training' | 'adults' | 'community';
  photo: string;         // key into photos map
  headline: string;
  intro: string;
  extra?: 'gymnastics' | 'skillz';
};

export const sports: Sport[] = [
  { id: 'basketball', name: 'Basketball', nav: 'Basketball', group: 'sports', photo: 'basketball-camp',
    headline: 'Build confidence through basketball',
    intro: 'Whether your child is picking up a ball for the first time or competing at elite levels, our camps, clinics and leagues combine skill development, competition and a love for the game.' },
  { id: 'soccer', name: 'Soccer', nav: 'Soccer', group: 'sports', photo: 'dh-turf',
    headline: 'Soccer on our indoor turf',
    intro: 'Players of all ages and skill levels develop fundamentals, teamwork and sportsmanship through structured training and game play, year-round on our indoor turf in Dearborn Heights.' },
  { id: 'volleyball', name: 'Volleyball', nav: 'Volleyball', group: 'sports', photo: 'volleyball',
    headline: 'Volleyball for every level',
    intro: 'Drills, scrimmages and competitive play build agility, communication and confidence on the court. New players and experienced athletes both improve here.' },
  { id: 'martial-arts', name: 'Martial Arts', nav: 'Martial Arts', group: 'sports', photo: 'martial-arts',
    headline: 'Confidence and discipline on the mat',
    intro: 'Structured training in self-defense, striking and form builds strength, balance, focus and respect. Classes for ages 4 through adult.' },
  { id: 'boxing', name: 'Boxing', nav: 'Boxing', group: 'sports', photo: 'boxing',
    headline: 'Boxing fitness and training',
    intro: 'Young, old, in shape or out of shape, with no experience or as a competitive athlete: start whenever you are ready.' },
  { id: 'football', name: 'Football', nav: 'Football', group: 'sports', photo: 'football',
    headline: 'Football fundamentals and leadership',
    intro: 'When it runs, football training at HYPE covers position-specific skills, game strategy and technique in a safe, structured setting.' },
  { id: 'pickleball', name: 'Pickleball', nav: 'Pickleball', group: 'sports', photo: 'pickleball',
    headline: 'Pickleball for all ages',
    intro: 'One of the fastest-growing sports, in a fun and social setting. Learn the rules, fundamentals and strategy through drills and match play.' },
  { id: 'gymnastics', name: 'Gymnastics', nav: 'Gymnastics', group: 'sports', photo: 'gymnastics', extra: 'gymnastics',
    headline: 'Gymnastics at Western Wayne',
    intro: 'Classes for kids of all ages through our partnership with Michigan Academy of Gymnastics, building strength, flexibility, balance and confidence.' },
  { id: 'adult-leagues', name: 'Adult Leagues', nav: 'Adult Leagues', group: 'adults', photo: 'dh-new-courts',
    headline: 'Adult sports leagues',
    intro: 'Organized, competitive leagues for adults of all skill levels. Stay active, compete with friends and meet new people.' },
  { id: 'speed-strength', name: 'Speed & Strength', nav: 'Speed & Strength', group: 'training', photo: 'dh-training',
    headline: 'Speed, agility and strength',
    intro: 'Science-based sports performance training: periodized strength work, speed and agility development, plyometrics, core development and injury prevention.' },
  { id: 'basketball-training', name: 'Basketball Training', nav: 'Basketball Training', group: 'training', photo: 'team-elite', extra: 'skillz',
    headline: 'Small-group basketball training',
    intro: 'Skill development with professional trainers, grouped by age and level, from 3rd grade through high school.' },
  // Not here since 2026-12-18: 'family-events'. Events are not programs (Jamal: "For programs we should separate events
  // and programs. events are thing like daddy daughter dance. programs are things like leagues."): one-time events live
  // on /events/ (the `events` list below), and /family-events/ forwards there (public/_redirects, astro.config).
];

export const sportById = Object.fromEntries(sports.map((s) => [s.id, s])) as Record<SportId, Sport>;

export const gymnastics = {
  schedule: [
    { time: '4:30 – 5:15 PM', name: 'Kinder Gymnastics', ages: 'Ages 3–5' },
    { time: '5:15 – 6:00 PM', name: 'Super Kinder Gymnastics', ages: '' },
    { time: '6:00 – 6:45 PM', name: 'Parent & Tot', ages: 'Ages 1.5–3' },
    { time: '6:45 – 8:00 PM', name: 'Girls Red', ages: '' },
  ],
  pricing: [
    { name: 'Parent & Tot', price: '$58', per: 'month' },
    { name: 'Kinder / Super Kinder', price: '$72', per: 'month' },
    { name: 'Girls Red', price: '$98', per: 'month' },
    { name: 'Tumbling', price: '$80', per: 'month' },
    { name: 'Kids Playtime (ages 3–12, supervised)', price: '$5', per: 'visit' },
  ],
  fee: 'An annual registration fee of $25 applies to all students.',
};

// ---------------------------------------------------------------- Membership

// FREE DAY PASS SWITCH. false = the offer is hidden on every page, menu, button, FAQ and llms.txt,
// and /day-pass/ sends visitors to /membership/. Set to true to bring all of it back at once.
// Off since 2026-12-04: HYPE's CEO has not approved the offer or its rules yet.
export const dayPassEnabled = false;
// Online sign-up checkout at /join/ (ABC plans and Pay Page). Off unless the build sets PUBLIC_JOIN_ONLINE=1
// (src/lib/build-mode.mjs isJoinOnlineBuild; technical reviewer, 2026-12-19): off, the page redirects to /membership/
// and Join buttons follow joinHref below. The build stamp records it; deploy-live.py takes such a build only with
// `release --joining-on --jamal-said-go`. The preview shows the checkout either way.
export const joinOnlineEnabled = isJoinOnlineBuild();

export const membership = {
  signupUrl: 'https://signup.myiclubonline.com/iclub/signup/home.htm#plans?clubNumber=9554',
  dayPass: 'Free day pass',
  locations: [
    {
      id: 'dearborn-heights' as LocationId,
      access: 'Access to both HYPE facilities',
      // Prices: server/membership-tiers.mjs through src/data/membership-tiers.mjs (one copy, also read by the
      // checkout's price guard in server/abc.js).
      tiers: MEMBERSHIP_TIERS['dearborn-heights'] as { name: string; eft: number | null; card: number | null }[],
    },
    {
      id: 'wayne' as LocationId,
      access: 'Access to the Wayne facility',
      tiers: MEMBERSHIP_TIERS.wayne as { name: string; eft: number | null; card: number | null }[],
    },
  ],
  // Perks by center. VERIFY every line with HYPE's membership lead (questions sheet, prep/33).
  // Dearborn Heights list is from HYPE's own 2026 Instagram posts. Wayne's perks are not confirmed
  // anywhere, so Wayne shows only what the plan itself states.
  includedBy: {
    'dearborn-heights': ['Group fitness classes', 'Child care for young children while you work out', 'Women-only gym', 'Steam rooms and saunas', 'After-school tutoring for kids on your membership'],
    wayne: [],
  } as Record<string, string[]>,
  insurance: ['SilverSneakers', 'Silver&Fit', 'Renew Active', 'Active&Fit', 'Active&Fit Enterprise', 'Prime Fitness', 'Peerfit', 'Wellhub (formerly Gympass)'],
  guestPass: '$10 per guest pass. Members get three guest passes a year; member and guest must both be 18+ with valid ID.',
};

// ---------------------------------------------------------------- Rentals

export const rentals = {
  'dearborn-heights': {
    contact: { name: 'Zeinab Saab', email: 'zsaab@hypeathletics.org', phone: '(313) 436-0043', phoneHref: '+13134360043' },
    formUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSfAGWhxmEzl5xCf5RjG1g8Xguc2l2_1u27EFXzbWhQ32DJqRA/viewform',
    blurb: 'A premier gymnasium with eight basketball courts for tournaments, leagues, camps, training sessions, volleyball, futsal, expos and parties.',
    idealFor: ['Tournaments', 'Leagues', 'Camps', 'Training sessions', 'Volleyball', 'Futsal', 'Expos', 'Parties (bounce houses through partners like Jokers)', 'Field trips (book 3 weeks ahead)'],
  },
  wayne: {
    contact: { name: 'Jamie Strange', email: 'jstrange@hypeathletics.org', phone: '(734) 721-7400 ext. 240', phoneHref: '+17347217400,240' },
    blurb: 'An event hall for 50 to 400 guests with complimentary table and chair setup, optional in-house catering and kitchen rental.',
    idealFor: ['Bridal and baby showers', 'Business meetings and seminars', 'Luncheons and dinners', 'Retirement parties', 'Sports banquets', 'Weddings and receptions'],
  },
  'belle-isle': {
    contact: { name: 'Jamie Strange', email: 'jstrange@hypeathletics.org', phone: '(734) 721-7400 ext. 240', phoneHref: '+17347217400,240' },
    blurb: 'Season permits for leagues (minimum four teams), practice permits, and one-time field rentals across 38 acres.',
    rates: [
      { item: 'Ballfield, fenced', hourly: '$40', daily: '$450' },
      { item: 'Ballfield', hourly: '$35', daily: '$400' },
      { item: 'Soccer field', hourly: '$40', daily: '' },
      { item: 'Basketball court', hourly: '$25', daily: '$500' },
      { item: 'Tennis court', hourly: '$15', daily: '' },
      { item: 'Sand volleyball, weekdays', hourly: '$25', daily: '$300' },
      { item: 'Sand volleyball, weekends', hourly: '$35', daily: '$500' },
    ],
    extras: [
      { item: 'Ballfield lining', price: '$45' },
      { item: 'Ballfield lights', price: '$45' },
      { item: 'Soccer field lining', price: '$275' },
      { item: 'Football field lining', price: '$400' },
      { item: 'Quidditch field lining', price: '$500' },
    ],
    rules: [
      'Leagues must submit their playing schedule before permits are issued.',
      'Plan for playoffs and rainouts within your league schedule.',
      'Allow up to 14 days to process a request after we receive your schedule.',
      'Requests must list field names and numbers, days, dates and times.',
      'Special events and large groups are priced separately. Contact us.',
    ],
  },
};

// ---------------------------------------------------------------- Events

// An event on the Events page. `comingSoon`: announced, registration not open. It shows the "Coming soon" label and
// its `note`, and also gets a row in the home page's "Next at HYPE" block until its date (src/components/NextEvent.astro),
// with no Register button. No field is required beyond title and dates: leave out what HYPE has not confirmed (gym,
// time, price, link), and nothing is printed in its place. An event without a `location` is left out of the JSON-LD.
export type SiteEvent = {
  title: string;
  date: string;              // ISO date
  dateLabel: string;
  location?: LocationId;
  blurb?: string;
  contact?: string;
  href?: string;
  comingSoon?: boolean;
  note?: string;             // the line under the date (coming-soon events)
  photo?: string;            // a photo key on ON_SITE_APPROVED (src/data/share-photos.ts), with its alt exactly as passed
  photoAlt?: string;
};

export const events: SiteEvent[] = [
  // Daddy Daughter Dance: "coming soon" (HYPE staff by text, Jamal agreed 2026-12-18: "For daddy daughter dance can we
  // just make it as an event coming soon", "So we can start registration when playbook activated", "It's Friday Feb
  // 12"). Wording passed by General Counsel 2026-12-18, exactly. No time, no gym (Jamal thinks Wayne, the old listing
  // said Dearborn Heights, nothing confirms either), no price and never "Free", no link: LeagueApps listing 5259743 is
  // still the cooking class (server/events.js HIDDEN_LA_IDS keeps it off the page). No "as listed on" date: the date
  // came from HYPE staff, not LeagueApps. When registration opens, price, time and gym come from the real listing and go
  // to counsel first. It was a program until 2026-12-18; its old addresses 301 to /events/ (public/_redirects).
  // Photo: licensed stock, not taken at HYPE (see daddy-daughter-dance in src/lib/program-photos.mjs).
  {
    title: 'Daddy Daughter Dance',
    date: '2027-02-12',
    dateLabel: 'Friday, February 12, 2027',
    comingSoon: true,
    note: 'Registration is not open yet. Check back here.',
    photo: 'daddy-daughter-dance',
    photoAlt: 'Silhouettes of a man and a girl in a dress dancing by a window',
  },
  {
    title: 'HYPE 26th Anniversary Gala',
    date: '2027-04-08',
    dateLabel: 'Thursday, April 8, 2027',
    // Venue not announced (the source gives the date only). Add `location` once HYPE confirms it.
    blurb: 'Our annual celebration of 26 years of youth programs in Wayne County. Venue, sponsorship and ticket details will be announced soon.',
    contact: 'Sponsorship questions: Ali Faraj, afaraj@hypeathletics.org',
    // Its own page (HYPE staff, 2026-12-18: their QR code goes to hypeathletics.org/gala2027), built from this entry
    // alone: src/pages/gala2027.astro. No venue, time, price or ticket link until HYPE gives them.
    href: '/gala2027/',
  },
  // Discover Works (was Summer Discovery) 2027 is not listed as a dated event: HYPE has not announced a 2027 enrollment date.
];
export const COMING_SOON_LABEL = 'Coming soon';

export const closures2026 = {
  facility: [
    { label: 'Thanksgiving Day', date: '2026-11-26' },
    { label: 'Christmas Day', date: '2026-12-25' },
  ],
};

// Holiday hours per gym, from HYPE's two holiday flyers (staff by text to Jamal, 2026-12-18: "Both facilities have
// different hours"). Times copied exactly from the flyers; nothing else is said about the holidays. Each line drops off
// the Hours & closures page after its date (at build and in the browser). Sunday Dec 13 on both flyers was already
// past, so it is left out.
export type HolidayHours = { date: string; label: string; hours: string };
// CONFIRM WITH HYPE BEFORE THE LIVE SITE (counsel, 2026-12-18): the Dearborn Heights flyer carries no gym label; it is
// read as Dearborn Heights only because staff said the two gyms' hours differ and the other flyer is labelled WAYNE
// HOURS. Fine for the test site. Enforced, not only noted: until this is true, a real-site build shows no Dearborn
// Heights holiday hours (src/pages/facility-updates.astro). Set it to true only on HYPE's word, through the Chief of
// Staff.
export const dhHolidayHoursConfirmed = false;
export const holidayHours: Record<'dearborn-heights' | 'wayne', HolidayHours[]> = {
  // CONFIRM WITH HYPE BEFORE LIVE: see dhHolidayHoursConfirmed just above.
  'dearborn-heights': [
    { date: '2026-12-24', label: 'Christmas Eve', hours: 'Open until 3:00 PM' },   // CONFIRM WITH HYPE BEFORE LIVE
    { date: '2026-12-25', label: 'Christmas Day', hours: 'Closed' },               // CONFIRM WITH HYPE BEFORE LIVE
    { date: '2026-12-31', label: 'New Year’s Eve', hours: 'Open until 3:00 PM' },  // CONFIRM WITH HYPE BEFORE LIVE
    { date: '2027-01-01', label: 'New Year’s Day', hours: 'Open 8 AM to 4 PM' },   // CONFIRM WITH HYPE BEFORE LIVE
  ],
  // The flyer labelled WAYNE HOURS.
  wayne: [
    { date: '2026-12-24', label: 'Christmas Eve', hours: 'Open until 4:00 PM' },
    { date: '2026-12-25', label: 'Christmas Day', hours: 'Closed' },
    { date: '2026-12-31', label: 'New Year’s Eve', hours: 'Open until 6:00 PM' },
    { date: '2027-01-01', label: 'New Year’s Day', hours: 'Open 8 AM to 8 PM' },
  ],
};

// ---------------------------------------------------------------- People

export const leadership = [
  { name: 'Ali Sayed', role: 'Founder & Chief Executive Officer', photo: 'ali-sayed' },
  { name: 'Bilal Amen', role: 'Chief Operating Officer', photo: 'bilal-amen' },
  { name: 'Maha Sabbagh', role: 'Chief Financial Officer', photo: 'maha-sabbagh' },
  { name: 'Ali Faraj', role: 'Chief Administrative Officer', photo: 'ali-faraj' },
];

export const trainers = {
  fitness: [
    { name: 'Anthony Frezzell', role: 'Head Personal Trainer', bio: 'Former college athlete with 8+ years in fitness. Certified in strength and conditioning, corrective exercise, nutrition and sports performance. Every client starts with a full assessment.' },
    { name: 'Nesrine Saad', role: 'Certified Personal Trainer · Women’s Wellness Coach', bio: 'ISSA-certified trainer focused on helping women build strength and confidence through sustainable, realistic routines: training, stretching, nutrition and rest.' },
    { name: 'Tiffany Meckel', role: 'Personal Trainer · Group Fitness Instructor', bio: 'High-energy, results-focused workouts targeting core, glutes and full body, from Zumba classes to one-on-one sessions.' },
    { name: 'Felicia Sparks', role: 'Personal Trainer · Toning & Strength', bio: 'Customized programs for toning, muscle building, fat loss and healthy bulking, in one-on-one and small-group sessions.' },
    { name: 'May Saab', role: 'Personal Trainer', bio: 'Certified personal trainer, corrective exercise specialist and sports nutrition coach with 5+ years of experience in strength, HIIT, plyometrics and bootcamp formats.' },
  ],
  basketball: [
    { name: 'Jamey Petree', role: 'Elite Basketball Trainer', bio: '20+ years developing players from youth to professionals. Many of his athletes have earned NCAA Division I and II scholarships. Runs HYPE Skillz.' },
    { name: 'Austin Molan', role: 'Basketball Trainer · Live Play Specialist', bio: 'Metro Detroit trainer with 5+ years developing youth through college players. His philosophy: train how you play.' },
    { name: 'Coach Swish', role: 'Basketball Trainer · Skill Specialist', bio: 'A long-time HYPE trainer specializing in dribbling and shooting, focused on building confidence and a lifelong love for the game.' },
    { name: 'Ameer Gaston-Rashid', role: 'Coach · Mentor', bio: 'Melvindale High varsity standout (Defensive Player of the Year, Downriver Dream Team, All-Metro West) who went on to play three years at Adrian College.' },
    { name: 'Bryan Ban', role: 'Basketball Coach', bio: '14+ years coaching. Runs group training for boys in K–8th grade and girls in 2nd–6th grade.' },
    { name: 'Jaylen Barnes', role: 'Basketball Coach', bio: '' },
  ],
};

export const sponsors = [
  { name: 'Al-Ameer Restaurant', file: 'al-ameer-rest.png' },
  { name: 'Arab American Chamber of Commerce', file: 'arab-american-chamber-of-com.png' },
  { name: 'Beaumont', file: 'beaumont.png' },
  { name: 'The Law Offices of Berry & Berri', file: 'berry-berri.png' },
  { name: 'Biomedical', file: 'biomedical.png' },
  { name: 'Clinical Biotech Lab', file: 'clinical-biotech-lab.png' },
  { name: 'Dearborn Heights Raiders', file: 'dearborn-hts-raiders.png' },
  { name: 'Fairlane Car Wash', file: 'fairlane-car-wash.png' },
  { name: 'Four Seasons', file: 'four-seasons.png' },
  { name: 'Fwaz Agency', file: 'fwaz-agency.png' },
  { name: 'Hammoud, Dakhlallah & Associates PLLC', file: 'hammoud-dakhlallah-associates-pllc.png' },
];

// ---------------------------------------------------------------- Discover Works (was Summer Discovery)
// Renamed by HYPE (staff by text to Jamal, 2026-12-18: "Summer Discovery is now Discover Works"). Name only.

export const discoverWorks = {
  // 2027 is not announced. Everything below describes the 2026 program and is labelled that way on the page.
  status: '2027 dates and sites will be posted here when they are announced',
  highlights: [
    { label: 'Cost', value: 'Free' },
    { label: 'Grades', value: 'Incoming 1–10' },
    { label: 'Length', value: '5 weeks' },
    { label: 'Daily', value: '3 hours of academics + enrichment' },
    { label: 'Meals', value: 'Breakfast & lunch daily' },
  ],
  sites: [
    'HYPE Dearborn Heights',
    'HYPE Wayne',
    'Riverside Middle School (Crestwood Schools, Dearborn Heights)',
    'WISE Academy (Dearborn Heights)',
    'Garden City Public Schools',
    'MAYA School (Dearborn)',
    'Allendale Elementary (MelNAP, Melvindale)',
    'Melvindale High School (MelNAP, Allen Park)',
    'Wayne Memorial High School (Wayne-Westland Schools)',
    'John Glenn High School (Wayne-Westland Schools, Westland)',
  ],
  hiringUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSfNKD7GLawM4FHvmb12PYb5XTc_VvY-rjjEsTY1CSW0UW3wVw/viewform',
  campPhoneExt: '(313) 436-0043 ext. 125',
};

// ---------------------------------------------------------------- Facility tour
// Spaces without a photo show a "photo coming soon" panel. Add photos to src/assets/photos and set `photo`.
// position: the photo's object-position (default center). The stage is 4:5 on phones and 16:10 from 640 px up, so a
// portrait photo needs it to keep its subject in the 16:10 crop.
// widths: the image widths to build (default 640, 960, 1400). Give a smaller list when the source is narrower than
// 1400 px, so the largest size is the source itself and nothing is upscaled.
// positionWide: the object-position from 640 px up (the 16:10 stage), when one value cannot keep the subject in frame
// in both the 4:5 and the 16:10 crop. Without it, position is used for both.
// video: a silent clip (in public/video/) played over the photo, which stays as its poster. Muted, looped, no
// controls, hidden from screen readers; loaded only when its slide is shown. Only the women-only gym has one.
// No label on any photo. The "Stock photo" label (and the photoNote field that drew it) was removed on Jamal's word,
// 2026-12-18 ("why in the fuck would you ever put this on this or any site"). It must not come back, on this photo or
// any other; if a picture cannot be shown without a label, the picture is swapped. Tests fail any build that shows one.
export type Space = {
  id: string; name: string; location: LocationId; photo?: string; alt?: string; icon: string;
  position?: string; positionWide?: string; video?: string; widths?: number[];
  stat?: string; text: string; access: ('Members' | 'Programs' | 'Rentable' | 'Open to all')[];
};
// Women-only gym slide media. dh-womens-gym and /video/womens-gym.mp4: from HYPE's own women's gym video (Chief of
// Staff, 2026-12-18), the face hidden. The still (1440 x 2560 portrait) is the poster; the 10 s silent clip plays over
// it only while this slide is the one showing (src/lib/tour-video.mjs), never with reduced motion or Save-Data.
// Facility tour only: never a share image, used nowhere else.
// TEST SITE ONLY (counsel, 2026-12-18, a condition before any live deploy): counsel passed the clip and still for the
// test site only, and rules on the live site after the room is confirmed against HYPE's real photos of the women-only
// gym. So only a PUBLIC_PREVIEW build gets them; the real-site build keeps the slide as it was ("Photo coming soon"),
// and integrations/preview-only.mjs removes both files from a real-site dist/ and fails the build on any reference.
// Do not lift this without counsel's ruling through the Chief of Staff.
// isTestSiteBuild: PUBLIC_PREVIEW exactly "1" (src/lib/build-mode.mjs); anything else means the real site.
export const womensGymMedia: Pick<Space, 'photo' | 'alt' | 'position' | 'positionWide' | 'video'> = isTestSiteBuild()
  ? { photo: 'dh-womens-gym', alt: 'A woman training on a machine in the women-only gym', position: 'center 65%', positionWide: 'center 30%',
      video: '/video/womens-gym.mp4' }
  : {};
export const spaces: Space[] = [
  { id: 'courts', name: 'Basketball courts', location: 'dearborn-heights', photo: 'dh-courts-flags-wide', alt: 'Hardwood basketball courts under a row of flags at HYPE Dearborn Heights', icon: 'Trophy', stat: '8 courts',
    text: 'Eight hardwood courts and an indoor track above them. Home to our leagues, camps, tournaments and open gym.', access: ['Members', 'Programs', 'Rentable'] },
  { id: 'turf', name: 'Indoor turf', location: 'dearborn-heights', photo: 'dh-soccer-field', alt: 'The indoor turf soccer field', icon: 'Goal', stat: 'Full field',
    text: 'A fully finished indoor soccer complex for clinics, futsal, game days and year-round training.', access: ['Programs', 'Rentable'] },
  { id: 'fitness', name: 'Cardio & fitness floor', location: 'dearborn-heights', photo: 'dh-fitness', alt: 'Rows of treadmills on the fitness floor', icon: 'HeartPulse',
    text: 'Rows of treadmills, bikes and ellipticals.', access: ['Members'] },
  { id: 'strength', name: 'Strength & turf lane', location: 'dearborn-heights', photo: 'dh-gym', alt: 'Strength equipment and a turf lane for sled work', icon: 'Dumbbell',
    text: 'Racks, cable machines and a turf lane for sled pushes, sprints and functional work.', access: ['Members'] },
  { id: 'machines', name: 'Machine circuit', location: 'dearborn-heights', photo: 'dh-equipment', alt: 'Strength machines on the fitness floor', icon: 'Settings2',
    text: 'A full line of selectorized strength machines for every muscle group.', access: ['Members'] },
  // Photo and clip: the test-site-only block just above the spaces list (counsel, 2026-12-18).
  { id: 'womens-gym', name: 'Women-only gym', location: 'dearborn-heights', icon: 'Users', ...womensGymMedia,
    text: 'A private gym and group fitness classes for women only.', access: ['Members'] },
  // dh-sauna: Jamal's own photo of the sauna, AI-enhanced by him; counsel allowed it on his confirmation that the room
  // looks like this (2026-12-17). No label. 863 x 1152 portrait, so widths stop at the source. Not a share image (not
  // ruled on).
  { id: 'sauna', name: 'Steam rooms & saunas', location: 'dearborn-heights', photo: 'dh-sauna',
    alt: 'Wood benches and a tiled floor inside the sauna', position: 'center 65%', widths: [640, 863], icon: 'Flame',
    text: 'Steam rooms and saunas for recovery after a workout.', access: ['Members'] },
  // dh-martial-arts-studio: a still from HYPE's own Tae Kwon Do video ("Taekwondo 1.mp4", 18.9 s), a student's jump
  // kick to a pad a coach holds; 1080 x 1350 portrait. Counsel PASS 2026-12-17 for this tour slide: site only, never a
  // share image (share-photos.ts), the instructor is never named, no retouching of lettering on clothing.
  { id: 'studio', name: 'Martial arts studio', location: 'dearborn-heights', photo: 'dh-martial-arts-studio',
    alt: 'A student jumps to kick a pad held by a coach in the martial arts studio', icon: 'Swords',
    position: 'center 35%', widths: [640, 960, 1080],
    text: 'Home of Tae Kwon Do and boxing. Open to non-members for classes.', access: ['Programs', 'Open to all'] },
  // after-school-tutoring: free stock, NOT taken at HYPE (Pexels 5905959; license record in
  // research/stock-photo-after-school-tutoring-2026-12-17/). No faces. Counsel PASS 2026-12-17 with conditions: site
  // only, never a share image; the alt says nothing about HYPE. Counsel's third condition, a "Stock photo" label on
  // the slide, was removed on Jamal's word, 2026-12-18, and must not come back (see the Space type above); counsel is
  // told through the Chief of Staff, and if counsel will not allow the picture unlabelled, the picture is swapped.
  // The studio slide never names the instructor (counsel, same day).
  { id: 'kids', name: 'Child care & after-school tutoring', location: 'dearborn-heights', photo: 'after-school-tutoring',
    alt: 'Children writing in notebooks at a table', icon: 'Baby',
    text: 'Child care for young children while you work out, plus after-school tutoring for kids on your membership.', access: ['Members'] },
  { id: 'cafe', name: 'Café', location: 'dearborn-heights', photo: 'meals', alt: 'Fresh prepared meals from the café', icon: 'Coffee',
    text: 'Food and snacks for players, families and members, right inside the center.', access: ['Open to all'] },

  { id: 'wayne-courts', name: 'Gymnasium', location: 'wayne', photo: 'wayne-courts', alt: 'Courts under red roof trusses at HYPE Wayne', icon: 'Trophy',
    text: 'Basketball and volleyball courts under a high-truss roof. Home of the HYPE Wayne leagues.', access: ['Members', 'Programs', 'Rentable'] },
  { id: 'wayne-fitness', name: 'Fitness floor', location: 'wayne', photo: 'wayne-gym', alt: 'The Wayne fitness floor under the HYPE Athletics sign', icon: 'HeartPulse',
    text: 'Cardio and strength equipment on an open floor overlooking the gym.', access: ['Members'] },
  { id: 'wayne-weights', name: 'Weight room', location: 'wayne', photo: 'wayne-weights', alt: 'The weight room at HYPE Wayne', icon: 'Dumbbell',
    text: 'Free weights, racks and benches.', access: ['Members'] },
  { id: 'wayne-turf', name: 'Training turf', location: 'wayne', photo: 'wayne-turf', alt: 'Turf area with battle ropes', icon: 'Zap',
    text: 'Functional training space with battle ropes and room to move.', access: ['Members', 'Programs'] },
  { id: 'wayne-track', name: 'Indoor track', location: 'wayne', photo: 'wayne-track', alt: 'The indoor track at HYPE Wayne', icon: 'Footprints',
    text: 'Walk or run indoors all year.', access: ['Members'] },
  { id: 'wayne-hall', name: 'Event hall', location: 'wayne', photo: 'wayne-hall', alt: 'The event hall set with round tables for a banquet', icon: 'PartyPopper', stat: '50–400 guests',
    text: 'Banquets, weddings, showers and meetings, with table setup included, catering and a kitchen.', access: ['Rentable'] },
  { id: 'wayne-gymnastics', name: 'Gymnastics', location: 'wayne', photo: 'gymnastics', alt: 'Young gymnasts stretching on a mat', icon: 'Sparkles',
    text: 'Friday classes with Michigan Academy of Gymnastics, from Parent & Tot to tumbling.', access: ['Programs'] },

  { id: 'belle-isle-fields', name: 'Athletic complex', location: 'belle-isle', photo: 'belle-isle', alt: 'The Athletic Field sign and ball diamonds on Belle Isle', icon: 'Trees', stat: '38 acres',
    text: '4 ball diamonds, 6 soccer fields, 9 tennis courts, 2 basketball courts, 5 handball courts and a football field.', access: ['Rentable', 'Programs'] },
];

// ---------------------------------------------------------------- Conversion settings
export const portals = {
  // VERIFY: iClub member sign-in for the HYPE club. Join links come from the old site.
  membershipLogin: 'https://www.myiclubonline.com/iclub/members',
  programsLoginDH: 'https://hypedearborn.leagueapps.com/login',
  programsLoginWayne: 'https://hypewayne.leagueapps.com/login',
  // Add App Store / Google Play links here if HYPE has a member app; buttons appear automatically.
  appStore: '',
  googlePlay: '',
};

export const joinUrl: Record<'dearborn-heights' | 'wayne', string> = {
  // The old site only published club 9554 (Dearborn Heights in the ABC export). Wayne is club 9553 in ABC.
  // VERIFY BEFORE LAUNCH: open the Wayne link in a browser and confirm Wayne's plans and prices show.
  // Not tested as of 2026-12-04. If online join is off for 9553, HYPE's membership lead must switch it on in ABC.
  'dearborn-heights': 'https://signup.myiclubonline.com/iclub/signup/home.htm#plans?clubNumber=9554',
  wayne: 'https://signup.myiclubonline.com/iclub/signup/home.htm#plans?clubNumber=9553',
};

// WHERE "JOIN" GOES (one place for every join button). While the online checkout is shown (joinOnlineEnabled, or any
// preview build, where /join/ is always up) every join button opens /join/ in the same tab, with the gym already chosen
// when the button knows it (/join/ reads ?club=dearborn-heights or ?club=wayne and accepts only those two real gyms).
// While it isn't shown (the live site today) every button keeps its old target: the membership plans, or ABC's own
// sign-up page for a gym. The member login (portals.membershipLogin) is not a join link.
export const joinCheckoutShown = joinOnlineEnabled || isTestSiteBuild();
export function joinHref(gym?: 'dearborn-heights' | 'wayne'): string {
  if (joinCheckoutShown) return gym ? `/join/?club=${gym}` : '/join/';
  return gym ? joinUrl[gym] : '/membership/#plans';
}

// For src/components/HomePage.astro only, so it needs no import lines of its own (see the note there).
// The home page's media set (src/data/home-media.mjs), gated by the media ledger: everything on the test site, only
// 'live' items on the real site. The gate compares each tour swap with its slide's own photo here (src/lib/home-gate.mjs).
export const homeBPhotos: HomeBPhotos = gateHome(HOME_MEDIA, {
  testSite: isTestSiteBuild(),
  ownPhoto: Object.fromEntries(spaces.map((s) => [s.id, s.photo])),
});
export { isTestSiteBuild } from '../lib/build-mode.mjs';
export { motionAttr } from '../lib/motion-policy.mjs';
