// New Year 2027 home banner (2026-12-19; an online offer for the first 100 since 2026-12-27, Jamal: "there's no list to get
// on ... I want to advertise like the first 100 to sign up"). The words are the legal reviewer's, pinned line by line in
// tests/fixtures/new-year-2027-home-banner-wording.txt (tests/new-year-banner.test.mjs). Facts: HYPE's Instagram post of
// 2026-12-19 and ABC's three Dearborn Heights plans (read 15:20).
//
// REAL SITE OFF: the build only includes the banner when realSiteEnabled is true (always together with server/abc.js
// NEW_YEAR_2027.enabled, with Jamal's go), or on the test-site build.
// It is built hidden. The script asks the server (/api/join/offer) and shows it only while the offer is open, or with
// the closed line once every spot is taken; never if the server doesn't answer. No last day (Jamal, 2026-12-27).
export const NEW_YEAR_BANNER = Object.freeze({
  realSiteEnabled: true,   // held for Jamal's go (server/abc.js NEW_YEAR_2027.go)
  showUntil: null,     // the offer's last day (NEW_YEAR_2027.end): none. A date here is the last day shown, Detroit time
  eyebrow: 'New Year price: first 100 memberships',   // Jamal's ruling, 2026-12-28 (server/abc.js offerWords tag)
  heading: 'New Year\'s Membership Special',
  line: 'HYPE Dearborn Heights. 12-month plan. Sign up online.',   // the gym first: Wayne's card can be right under this one
  items: Object.freeze([
    'Individual plan, $27 enrollment, $27/month',
    'Couple plan, $27 enrollment, $60/month',
    'Family plan, $27 enrollment, $99/month',
  ]),
  small: '12-month membership, first month due at sign-up. $40 yearly fee, first charged June 1, 2027.',
  terms: 'First 100 HYPE Dearborn Heights memberships signed up online, all plans combined, while they last.',
  // Folded under "Offer terms": the later prices are never beside the offer's (Jamal; legal, 2026-12-28). Legal's own line,
  // the same as on /join/ (server/abc.js finePrint).
  fold: 'Offer terms',
  after: 'After 12 months, renews month to month at $40 / $69 / $109.',
  footer: 'HYPE Dearborn Hts. 23302 W. Warren Ave., 313-436-0043',
  phone: '313-436-0043',
  // The button goes to the ads' own address on /join/ (src/components/NewYearBanner.astro).
  button: Object.freeze({ label: 'Join Dearborn Heights' }),
  // The typed amounts in the words above, in cents, with the ABC plan each comes from (NEW_YEAR_2027.planIds['9554']).
  // tests/new-year-banner.test.mjs checks every one against ABC's read; a change in ABC fails the test before a deploy.
  typed: Object.freeze({
    individual: { enrollment: 2700, monthly: 2700, after: 4000 },
    couple: { enrollment: 2700, monthly: 6000, after: 6900 },
    family: { enrollment: 2700, monthly: 9900, after: 10900 },
    yearlyFee: 4000,
  }),
});

// Wayne's own card (Chief of Staff, 2026-12-28), under the one above and with its own switch, so either gym shows alone. The
// words are the same but for its prices, its gym's name, address and phone; each card's line names its gym because both can
// be on the page together. Pinned in tests/fixtures/new-year-2027-wayne-home-banner-wording.txt, amounts checked against
// ABC's read of 2026-12-28 (tests/new-year-wayne.test.mjs).
export const NEW_YEAR_WAYNE_BANNER = Object.freeze({
  realSiteEnabled: false,   // always together with server/abc.js NEW_YEAR_WAYNE_2027.enabled, with Jamal's go for Wayne
  showUntil: null,
  eyebrow: NEW_YEAR_BANNER.eyebrow,
  heading: NEW_YEAR_BANNER.heading,
  line: 'HYPE Wayne. 12-month plan. Sign up online.',
  items: Object.freeze([
    'Individual plan, $27 enrollment, $15/month',
    'Couple plan, $27 enrollment, $35/month',
    'Family plan, $27 enrollment, $69/month',
  ]),
  small: NEW_YEAR_BANNER.small,
  terms: 'First 100 HYPE Wayne memberships signed up online, all plans combined, while they last.',
  fold: NEW_YEAR_BANNER.fold,
  after: 'After 12 months, renews month to month at $25 / $45 / $79.',
  footer: 'HYPE Wayne. 4635 Howe Rd., 734-721-7400',
  phone: '734-721-7400',
  button: Object.freeze({ label: 'Join Wayne' }),
  typed: Object.freeze({
    individual: { enrollment: 2700, monthly: 1500, after: 2500 },
    couple: { enrollment: 2700, monthly: 3500, after: 4500 },
    family: { enrollment: 2700, monthly: 6900, after: 7900 },
    yearlyFee: 4000,
  }),
});
