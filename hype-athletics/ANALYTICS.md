# Analytics & tracking

The site measures every step of HYPE's revenue model. Tracking is built in and switched on with
environment variables, so nothing loads until an ID is set and nothing slows the first paint.

## Turn it on (Cloudflare Pages → Settings → Environment variables)

| Variable | What it enables |
|---|---|
| `PUBLIC_GTM_ID` | Google Tag Manager container (`GTM-XXXXXXX`), the ONLY tag on the site (2026-12-19). GA4, Google Ads and the Meta Pixel live in the container. Unset or malformed: nothing loads. The old `PUBLIC_GA4_ID`, `PUBLIC_META_PIXEL_ID` and `PUBLIC_CF_BEACON_TOKEN` are no longer read. |
| `PUBLIC_GTM_PATH` | Google tag gateway (technical reviewer's ruling F, 2026-12-19): set to `/hx/` once the gateway is on in Cloudflare, and the container loads from `/hx/?id=GTM-…` on the site's own domain, falling back to www.googletagmanager.com if that fails. The `/hx/?id=` address form is unverified (the setup pages showed no re-tagged snippet on 2026-12-19): check the gateway's re-tag screen first. Empty: loads from www.googletagmanager.com as before. The site serves nothing under `/hx/` (tested). |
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
configured), `outbound_click` (web links to other sites only; never tel:, mailto: or sms:), `social_click`.

Generic clicks (technical reviewer's ruling D, 2026-12-19): `cta_click` for any link or button whose click sent no
named event. Params: `link_text` (up to 100 characters), `placement` (the nearest section's id, else
header/nav/footer), `link_domain` and `link_path` (links only, no query string), `page`. A click never sends both a
named event and `cta_click`: the generic listener runs after every other handler and stays quiet when any of them
pushed an event. Never for submit buttons (their form sends the named event), disabled controls, or anything inside
`[data-no-cta]` (the insurer picker and the insurance lead form). Contact links send their contact event once: a
`data-track="phone_click"` tel: link no longer also sends the automatic one, and the /join/ front-desk links
(`[data-fd-call]`, `a[data-call]`) send only the page's own `phone_click` with its placement.

Sale events (/join/): `purchase` (GA4 only: transaction_id, value = amount paid today, currency, gym, plan_tab,
plan_type, plan_term, source_channel, source_label, heard_about, items) and `ads_purchase` (value, currency,
event_id only; pushed only when the server allows ads for that sale and the browser shows no opt-out). Before
`ads_purchase`, `lead_submit` and `tour_submit` the site may push `user_data` and clears it right after (container
item 6 below; GA4 and Google Ads both read it).

**Count change from the 2026-12-19 release (technical reviewer's ruling 7).** Named-event counts drop from this
release, because three double counts were fixed: `outbound_click` now counts web links (http and https) only, where
every tel:, mailto: and sms: click used to send it too; `phone_click` no longer counts twice on the plan picker's
call-to-join tel: link or on the /join/ front-desk links. Compare phone and outbound numbers across this date with
that in mind.

## The GTM container (HYPE's account; set up there, not in this code)

HYPE's container: GTM-TLDQ7VB4, passed as `PUBLIC_GTM_ID` on real-site builds only (the test site gets none). The
full build spec is the technical reviewer's
(`/home/jamal/work/xrev/clients/hype-athletics/research/gtm-container-spec-2026-12-19-from-the-technical-reviewer.md`);
this section must agree with it.

The site pushes, before GTM loads, on every page: `ads_page` (true only on the pages in `src/lib/pixel-pages.mjs`)
and `ads_ok` (`ads_page` and no opt-out and no Global Privacy Control). On /join/ only it also pushes `ads_conv_ok`
(no opt-out and no GPC). The Google consent default (analytics_storage always granted):
- `ads_ok` true: ad_storage, ad_user_data and ad_personalization granted.
- /join/ with `ads_conv_ok` true: ad_storage and ad_user_data granted, ad_personalization denied (measurement only, no
  remarketing).
- Otherwise all three denied.

The container must:

1. **GA4**: Google tag on All Pages (Initialization); GA4 event tags for the funnel events above and `purchase` (flat
   parameters, mapped by data-layer variable, with items). Cross-domain linking for hypedearborn.leagueapps.com,
   hypewayne.leagueapps.com and signup.myiclubonline.com, in the GA4 data stream's tag settings.
2. **Meta Pixel and Google Ads remarketing**: fire only on a page view where `ads_ok` equals true. That trigger
   condition keeps them off /join/, /insurance/, health and children's pages, and off for anyone who opted out or
   sends GPC (the legal reviewer's binding rule 1; the privacy page's "Your choices" depends on it).
3. **Google Ads conversion and Conversion Linker on `ads_purchase`** (value, currency, transaction id = event_id). The
   site pushes `ads_purchase` only on /join/, only when the server allowed ads for that sale (no GPC, opt-out, denied
   consent, minor or insurance plan) and the browser shows no opt-out, and Google's consent default there is the
   measurement-only one above. The conversion never fires on `purchase`. The Conversion Linker also fires on the
   `ads_ok` page view. No Meta Pixel loads on /join/: Meta gets the sale from the server (Conversions API, same event
   id). Do not import the GA4 purchase into Google Ads (it would count the sale twice).
4. Meta event mapping (Pixel, on `ads_ok` pages only): `join_start` → InitiateCheckout, `lead_submit` → Lead,
   `tour_submit` → Schedule, `program_register_click` → AddToCart, `donate_click` → Donate, phone/email → Contact.
   Never `insurance_submit`.
5. On `privacy_optout` the site updates consent to denied (on /join/ too) and pauses any loaded pixel (fbq consent
   revoke).
6. **`user_data`: the one name for email and phone (technical reviewer's rulings A, 1, 2 and 7, 2026-12-19).**
   - **The rule.** Every present and future form sends its email and phone to the data layer through one helper,
     `sendWithUserData()` in `src/lib/user-data.mjs`, under one name, `user_data`. Nothing else on the site may push
     `user_data` (a test fails if anything does). A form with an email or phone field either uses the helper and is
     marked `data-user-data="helper"`, or is on the named skip list in `tests/build-user-data-forms.test.mjs` and is
     marked `data-user-data="skip:<reason>"` (today: the insurance forms only). A built test fails on any
     other form with an email or phone field. So Tag Manager always finds the email and phone in the same place.
   - **Format** (Google's): `user_data: { email, phone_number, address: { first_name, last_name, city, region,
     postal_code, country: 'US' } }`. The address set goes whole or not at all, never the street. The tour and rental
     forms send email (when given) and phone only. Raw values; Tag Manager hashes them; the site stores nothing.
   - **Order.** Sale: `{ user_data }`, `purchase`, `ads_purchase`, `{ user_data: undefined }`. Tour and rental:
     `{ user_data }`, `tour_submit` or `lead_submit`, `{ user_data: undefined }`. Free day pass (a lead; /day-pass/
     is an ad page): `{ user_data }`, `daypass_verified`, `{ user_data: undefined }`, email and phone only; a pass
     is issued only to someone who ticked "I'm 18 or older" (required by the form and the server). The events go out
     the same way whether or not `user_data` does.
   - **The helper refuses by itself** (the event still goes, without `user_data`) on Global Privacy Control, the
     privacy-choices opt-out, a never-ad page, the page's ad answer not allowing it (`ads_conv_ok` for the /join/ sale,
     `ads_ok` for the forms), and the caller's facts minor, insurance and senior, each of which must be given as true
     or false. The sale counts the server's ads answer being false as a possible minor or insurance plan.
   - **In the container:** one User-Provided Data variable in **manual** mode reading the data-layer value
     `user_data` (no automatic detection, no CSS selectors). Use it in the Google Ads conversion tag's "Include
     user-provided data" and in the GA4 event tags for `purchase`, `lead_submit`, `tour_submit` and `daypass_verified`
     (user-provided data on the Google tag). `daypass_verified` is a GA4 key event and has its own Google Ads
     conversion, "Website day pass". Never map email or phone as a GA4 event parameter of their own: they exist only inside
     `user_data`.
   - Tests: `tests/user-data.test.mjs` (fields, every refusal, order, only-the-helper grep),
     `tests/build-user-data-forms.test.mjs`, `tests/build-tracking.test.mjs` (built JS: `user_data` only as its own push
     and its clear).

**GA4 remarketing audiences (technical reviewer, 2026-12-19).** They exclude anyone who viewed a page that is not
on `PIXEL_PAGES` (`src/lib/pixel-pages.mjs`), `/join/` or `/privacy/`, plus anyone who clicked toward insurance or
chose a senior plan. GA4 holds the allowed paths as a fixed list, copied in `tests/fixtures/ga4-audience-allowlist.json`;
`tests/ga4-audiences.test.mjs` fails when `PIXEL_PAGES` changes, so a change to the ad page list must change the
audiences (Chief of Staff, Analytics Admin API) and that fixture with it.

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
