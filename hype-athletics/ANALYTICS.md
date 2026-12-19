# Analytics & tracking

The site measures every step of HYPE's revenue model. Tracking is built in and switched on with
environment variables, so nothing loads until an ID is set and nothing slows the first paint.

## Turn it on (Cloudflare Pages → Settings → Environment variables)

| Variable | What it enables |
|---|---|
| `PUBLIC_GTM_ID` | Google Tag Manager container (`GTM-XXXXXXX`), the ONLY tag on the site (2026-12-19). GA4, Google Ads and the Meta Pixel live in the container. Unset or malformed: nothing loads. The old `PUBLIC_GA4_ID`, `PUBLIC_META_PIXEL_ID` and `PUBLIC_CF_BEACON_TOKEN` are no longer read. |
| `PUBLIC_TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET` | Spam protection on every lead form (tour, rentals, insurance) through `src/components/LeadTurnstile.astro`, and on /join/. |
| `LEAD_RESEND_API_KEY` and/or `LEAD_WEBHOOK_URL` | Delivers form submissions (see `server/lead.js`). `LEAD_RESEND_API_KEY` is the site's one Resend key name. |
| `JOIN_DB` + `JOIN_EVENT_SALT` | The per-visitor limit on lead forms (5 an hour, 10 a day; `server/lead.js`). Without both, leads are not counted. |

Rebuild after changing `PUBLIC_*` variables (they're read at build time).

## Funnels by revenue stream

| Stream | Funnel events | Conversion (mark as key event in GA4) |
|---|---|---|
| **Memberships (P0)** | `join_click` → `plan_select` → `join_start` | `join_start` (hand-off to iClub signup). Also `tour_submit`. |
| **Programs (P1)** | `program_filter` → page view of `/programs/<slug>/` → `program_register_click` | `program_register_click` (hand-off to LeagueApps) |
| **Rentals** | `rental_click` → `form_start` → `lead_submit` | `lead_submit` |
| **Donations** | `donate_click` | `donate_click` (hand-off to EZFacility) |
| **Contact** | `phone_click`, `text_click`, `email_click`, `directions_click` | Count as micro-conversions |

Every event carries useful parameters where they apply: `placement` (which button: `hero`, `header`,
`mobile_bar`, `plan_picker` …), `plan`, `location`, `pay`, `program`, `sport`, `page`.

Other events: `tour_view` / `tour_location` (facility tour engagement), `portal_click` (member logins),
`age_shortcut`, `form_fallback` (form couldn't send and showed call/email instead; should be 0 once
configured), `outbound_click`, `social_click`.

Sale events (/join/): `purchase` (GA4 only: transaction_id, value = amount paid today, currency, gym, plan_tab,
plan_type, plan_term, source_channel, source_label, heard_about, items) and `ads_purchase` (value, currency,
event_id only; pushed only when the server allows ads for that sale and the browser shows no opt-out).

## The GTM container (HYPE's account; set up there, not in this code)

The site pushes, before GTM loads, on every page: `ads_page` (true only on the pages in `src/lib/pixel-pages.mjs`)
and `ads_ok` (`ads_page` and no opt-out and no Global Privacy Control), and the Google consent default (ad_storage,
ad_user_data, ad_personalization denied unless `ads_ok`; analytics_storage granted). The container must:

1. **GA4**: Google tag on All Pages; GA4 event tags for the funnel events above and `purchase` (with items). Cross-domain
   linking for hypedearborn.leagueapps.com, hypewayne.leagueapps.com and signup.myiclubonline.com (was in the old
   gtag config).
2. **Meta Pixel and Google Ads (every tag, including remarketing and conversion linker)**: fire only when the data-layer
   variable `ads_ok` equals true. That trigger condition is what keeps them off /insurance/, health and children's
   pages, and off for anyone who opted out or sends GPC (the legal reviewer's binding rule 1; the privacy page's
   "Your choices" depends on it). Never fire on `purchase`; Google Ads conversion fires on `ads_purchase`
   (value, currency, transaction id = event_id). /join/ is not an ad page, so no Meta Pixel loads there: Meta gets
   the sale from the server (Conversions API, same event id).
3. Meta event mapping (Pixel, on ad pages only): `join_start` → InitiateCheckout, `lead_submit` → Lead,
   `tour_submit` → Schedule, `program_register_click` → AddToCart, `donate_click` → Donate, phone/email → Contact.
   Never `insurance_submit`.
4. On `privacy_optout` the site updates consent to denied and pauses any loaded pixel (fbq consent revoke).

Not in the site's code: the CSP allows frames only from ABC's pay page and Cloudflare Turnstile (public/_headers,
deploy/worker.js). If a Google or Meta tag needs an iframe, its host must be added there first (unverified which).

## Attribution

Links to LeagueApps, iClub, EZFacility and Michigan Academy get `utm_source=hypeathletics.org`,
`utm_medium=website` and `utm_campaign=<page>` when clicked, so registrations and joins can be traced
back to the page that sent them. GA4 cross-domain linking is configured for the LeagueApps and iClub
domains.

## Weekly scorecard to watch

1. Membership trial starts (`join_start`) and tours booked (`tour_submit`), by location
2. Program registration clicks by sport, and the share coming from `/programs/` vs. sport pages
3. Rental leads by space
4. Calls from the site (`phone_click`), by page
5. Core Web Vitals on mobile (the Cloudflare beacon is no longer loaded; GTM is the only tag)
