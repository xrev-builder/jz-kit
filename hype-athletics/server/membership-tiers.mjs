// The typed membership prices, monthly, in whole dollars (eft: bank draft, card: credit card). ONE copy: the site's
// pages read it through src/data/site.ts (membership.locations[].tiers), and the checkout's price guard reads it in
// server/abc.js (EXPECTED), so an ABC plan is offered online only while ABC's dues equal the price printed here
// (CTO, 2026-12-17). Plain JS so the server and its tests can import it. It lives in server/ because the preview
// Worker upload ships server/ modules as flat siblings only (deploy/deploy-preview.py); src/data/membership-tiers.mjs
// only re-exports it.
export const MEMBERSHIP_TIERS = {
  'dearborn-heights': [
    { name: 'Individual', eft: 40, card: 43 },
    { name: 'Adult Couple', eft: 69, card: 72 },
    { name: 'Family', eft: 109, card: 112 },
    { name: 'Senior (59+)', eft: 29, card: 32 },
    { name: 'Senior Couple', eft: 46, card: 49 },
  ],
  // Wayne's regular price is Wayne's own ABC "Wayne Only" plans (Jamal's later decision, 2026-12-16, replacing the
  // earlier "Individual $40 only" note). Bank-draft prices as ABC lists them (/api/join/plans?club=9553, read
  // 2026-12-17): Individual $25, Couple $45, Family $79, Senior $20 a month, 12 months. Senior Couple: no Wayne plan
  // in the checkout, so "Call" (null). Card price: HYPE's own site shows $3 more (28/48/82/23) (VERIFY in ABC).
  wayne: [
    { name: 'Individual', eft: 25, card: 28 },
    { name: 'Adult Couple', eft: 45, card: 48 },
    { name: 'Family', eft: 79, card: 82 },
    { name: 'Senior (59+)', eft: 20, card: 23 },
    { name: 'Senior Couple', eft: null, card: null },
  ],
};
