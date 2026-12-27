// New Year 2027 home banner (commit B, 2026-12-19). The words are the legal reviewer's file, byte for byte:
// prep/new-year-2027-home-banner-wording-2026-12-19-from-the-legal-reviewer.txt (tests/new-year-banner.test.mjs pins
// each line), with the yearly fee sentence as the reviewer corrected it on 2026-12-27. Facts: HYPE's Instagram post of 2026-12-19 and ABC's three Dearborn Heights plans (read 15:20).
//
// REAL SITE OFF: realSiteEnabled stays false until Jamal's go (he expects December 23). Never a timer: the build only
// includes the banner when this is true, or on the test-site build.
// Dates, in the browser on Detroit's date: shown through January 10, with the waitlist line and button before
// January 1 and the line and button below from January 1 to January 10 (src/components/NewYearBanner.astro).
// After January 10 it hides itself (and is built hidden, so without the script it never shows).
export const NEW_YEAR_BANNER = Object.freeze({
  realSiteEnabled: false,
  showUntil: '2027-01-10',     // last day shown, Detroit time
  buttonFrom: '2027-01-01',    // the special's first day: the button appears
  buttonUntil: '2027-01-10',
  eyebrow: 'January 1 – January 10',
  heading: 'New Year\'s Membership Special',
  line: 'Join in 2027 from $27 a month.',
  items: Object.freeze([
    'Individual plan, $27 enrollment, $27/month',
    'Couple plan, $27 enrollment, $60/month',
    'Family plan, $27 enrollment, $99/month',
  ]),
  small: '12-month membership, first month due at sign-up. Then month to month at $40 / $69 / $109. $40 yearly fee, first charged June 1, 2027.',
  footer: 'HYPE Dearborn Hts. 23302 W. Warren Ave., 313-436-0043',
  phone: '313-436-0043',
  // The button's address is the site's own join rule for Dearborn Heights (src/components/NewYearBanner.astro joinHref),
  // /join/?club=dearborn-heights while the checkout is shown; /join/ accepts only the gym names, not ABC's club number.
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
