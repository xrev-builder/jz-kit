# HYPE Athletics website

The rebuilt hypeathletics.org. A fast static site (Astro) built around HYPE's revenue priorities:

1. **Sell memberships**: plan picker, 7-day free trial, tour booking, sticky "Join" bar on phones
2. **Fill programs and teams**: every program with ages, days, dates and fees; find-by-age filter; one page per program
3. **Rentals and donations**: on-site quote form with call/text/email to the right coordinator

No page builder, no plugins, no database. Every change is a commit.

## Run it

```bash
npm install
npm run dev       # http://localhost:4321
npm run build     # static site in dist/
npm run preview   # serve dist/
```

## Where things live

| What | File |
|---|---|
| Programs: dates, ages, fees, registration links | `src/data/programs.ts` |
| Locations, hours, membership prices, rentals, events, people, facility tour spaces, portal links | `src/data/site.ts` |
| Menu | `src/data/nav.ts` |
| Photos | `src/assets/photos/`, `src/assets/team/`, `src/assets/sponsors/` |
| Design tokens (color, type, motion) | `src/styles/global.css` |
| Form handler (served by the Worker, `deploy/worker.js`) | `server/lead.js` |
| Tracking plan | `ANALYTICS.md` |

**Add a program:** one entry in `src/data/programs.ts`. It shows up on the finder, its sport page,
its location page, its own page at `/programs/<slug>/`, the sitemap and `/llms.txt`. Programs whose
`end` date has passed drop off automatically at the next build.

**Add a facility photo:** drop it in `src/assets/photos/` and set `photo` on the space in `spaces`
(`src/data/site.ts`). Spaces without photos show a "Photo coming soon" panel.

## Shareable preview: https://hypeathletics.xrev.co

A Cloudflare Worker serves the built site (`deploy/worker.js`): pages, CSS and JS are bundled into the Worker at deploy time, and images and fonts live in Workers KV. Only new image files are uploaded, which keeps deploys well under the free plan’s 1,000 KV writes per day. Preview builds show a
"Preview" banner, send `noindex`, and block crawlers in robots.txt so they never compete with
hypeathletics.org in search. Forms show call/email buttons on the preview.

Redeploy after any change:

```bash
PUBLIC_PREVIEW=1 npm run build
python3 deploy/deploy-preview.py
```

The deploy ends by warming both gyms' saved plan lists (`deploy/warm_plans.py`), so the membership picker has prices before visitors arrive. The real site has online joining off (`JOIN_ENABLED` empty), so its /api/join never calls ABC and there is nothing to warm there (tests/deploy-live.test.mjs). Each gym's line says whether ABC was read (billed, about 23 ABC calls for both gyms when the lists are cold) or the saved copy answered (free); a failed read is reported and exits non-zero.

## Going live on hypeathletics.org: a Cloudflare Worker (`deploy/deploy-live.py`)

Production is a Worker, not Pages (technical reviewer, 2026-12-19): the same `deploy/worker.js` and `server/` modules
as the test site, with its own Worker, D1 and KV in HYPE's Cloudflare account. `deploy/deploy-live.py` is written and
NOT RUN: the reviewer reads it first, and nobody runs it without Jamal's go. Build once (`npm run build`, no
`PUBLIC_PREVIEW`; the build writes `.astro/build-stamp.json`, which ties dist/ to its commit and to a hash of the source
it saw; deploy-live recomputes that hash from `git archive` of the commit and refuses on any difference), then `stage`
(before launch only; staging hostname, noindex), then `cutover --plan` (read-only: prints the exact DNS records it would
delete and the hostnames it would attach and detach, and saves that plan) and, on Jamal's go on that plan,
`cutover --jamal-said-go` (refuses if the live records changed since the plan; replaces the apex and www web records,
attaches hypeathletics.org and www, removes staging; any failure prints what was done and the rollback). After launch:
`release --jamal-said-go` (a build at most 48 hours old). To go back to an earlier release: `restore <commit>` (local
only), then the release command it prints: `HYPE_BUILD_ID=<commit> ... release --restored --jamal-said-go`, and for a
build with online sign-ups also `--joining-prospects` (sign-ups on, no card) or `--joining-paused` (sign-ups off), because
such a build is refused without one. To undo a cutover: `rollback --jamal-said-go`
(tries every record, then prints what is still missing). Each stage and release is kept in the HYPE client folder's
`releases/` (newest 3). Its docstring lists the settings, the token's scopes and every refusal.
`restore` works in a clean checkout that was never built: it puts back dist/, `.astro/build-stamp.json` and
`.astro/og-sources.json` (the share photo record the built-site tests read). **Releases kept before this fix (2026-12-27)
don't have `og-sources.json` and need a rebuild of that commit first:** `restore` stops before changing anything and
prints the exact build command and where to copy the one file. The kept pages are still the ones released. The built-site
tests also compare the pages with the checkout's stored lists (`tests/fixtures/live-*.json`), so restore in a checkout
whose lists were stored from that same release.
Emergency fallback (restore re-runs today's live build tests on the old dist/): Cloudflare's own Worker rollback. Per
Cloudflare's docs (Workers > Versions & deployments > Rollbacks, read 2026-12-19): it can go back to any of the 100
most recently published versions, and versions older than 30 days may be deleted. To roll back in the dashboard:
Worker > Deployments > the version's menu > Rollback. Or run `wrangler rollback [<VERSION_ID>] --name hype-athletics-live`
(that syntax is unverified). "Resources connected to your Worker will not be changed": KV, D1 and other storage state is
not versioned. Here that means pages and code go back, but KV files whose names never change (og/<slug>.jpg) keep their
newest content. The docs do not say whether secrets roll back (unverified). After launch, not
before: HSTS and the full CSP (reviewer's note).
DNS is NOT on Cloudflare yet: as of 2026-12-15 the nameservers are GoDaddy (ns05/ns06.domaincontrol.com), and the
Google Workspace email records live there. Nothing runs before the domain is on Cloudflare.

`functions/` and `public/_headers` are the old Pages files: the live deploy never reads them (tests/deploy-live.test.mjs).
The Worker sets every header rule in `public/_headers` itself, page by page (tested against the file), and
`public/_redirects` is read into the Worker.

Every live release (CTO, 2026-12-17), before upload:
- Page content depends on the day a build is made (finished programs drop off, "Starts ..." labels, the home page's upcoming list, the footer year). `HYPE_BUILD_DATE=YYYY-MM-DD` fixes that day for a build (`src/lib/build-date.mjs`); unset, it is today in Detroit. The build records the day it used in `.astro/og-sources.json`.
- Check the candidate against the last release, built with the stored manifest's date (the `buildDate` field in `tests/fixtures/live-pages.on.json` or `.off.json`, by the build's mode): `HYPE_BUILD_DATE=<that date> npm run build`, then `HYPE_BUILD=live node --test tests/build-join-links.test.mjs tests/build-share.test.mjs tests/build-home.test.mjs`, with `HYPE_WRITE_LIVE_MANIFEST` and `HYPE_WRITE_OG_SOURCES` unset. They must pass. A build made with another date fails before any page is compared, and the message names the date to use.
- There are two stored records per kind, one per mode (2026-12-19), so a joining-on and a joining-off release both pass from the same commit: `tests/fixtures/live-pages.on.json` / `.off.json` (`{ buildDate, joinOnline, pages }`) record every live page as last released, and `tests/fixtures/live-og-sources.on.json` / `.off.json` (`{ buildDate, joinOnline, pages }`, page to share-photo key) record every share image's photo. The tests pick the file by `joinOnline` in the build's own stamp (`.astro/build-stamp.json`), and each file's `joinOnline` must match it. The write modes write only the file for the build's own mode, so write the `.on` files from a joining-on build (`PUBLIC_JOIN_ONLINE=1`) and the `.off` files from a joining-off build. Share-image changes can't be seen in the page HTML (the image URL stays the same), so the second test lists each page whose share photo changed: those go on Jamal's sheet of new public imagery. When a release means to change either, rewrite both on purpose from that release's own live build, made with today's date (no `HYPE_BUILD_DATE`): `npm run build`, then `HYPE_BUILD=live HYPE_WRITE_LIVE_MANIFEST=1 HYPE_WRITE_OG_SOURCES=1 node --test tests/build-join-links.test.mjs tests/build-home.test.mjs`. Commit both with the release. Otherwise the tests fail on the intended change, as they should on an unintended one.
- The real release build uses today's date (no `HYPE_BUILD_DATE`); the fixed date is for the comparison only.
- Until the fixed date is in, a manifest failure on a later day must be read page by page, never rewritten blindly.

### Stopping online sign-ups in trouble (runbook)
In this order:
1. **Seconds, no build:** `env -u CLOUDFLARE_API_TOKEN python3 deploy/join-switch.py live off`. It clears `JOIN_ENABLED` on the live Worker by a settings change: every `/api/join/*` call except `version` answers 404 and makes 0 ABC calls. It sends the full binding list back (secrets by name only), then checks that nothing else changed: every binding, the compatibility date and flags, and the build that `https://hypeathletics.org/api/join/version` answers. If anything else changed, it puts every other binding back and exits 2, and the stop stays in place (the put-back never undoes a stop). If only that version read failed, it exits 3: the stop took effect, so check `https://hypeathletics.org/api/join/version` by hand. Allow about 5 seconds for the stop to reach the edge, then probe at +5 s and +15 s (in the test-site drill, prices still answered 200 at +2 s and 404 at +5 s). Add `--dry-run` to see the plan without sending anything, and use `show` to see the switches. `preview` instead of `live` works on the test site.
2. **If needed, the off release:** a joining-off build released with `deploy/deploy-live.py` (no `--joining-on`), so the Join buttons stop pointing at `/join/`. Its stored records (`tests/fixtures/live-*.off.json`) are already in the repo, so no commit is needed first.

To restore: `env -u CLOUDFLARE_API_TOKEN python3 deploy/join-switch.py live restore` puts back the value the last `off` saved (`--dry-run` first if you want). With no saved value it refuses. Sign-ups come back on only if everything else is intact: on any other difference it puts the rest back and leaves sign-ups off (exit 2). To look without changing anything: `env -u CLOUDFLARE_API_TOKEN python3 deploy/join-switch.py live show`. If step 2 was done, release the joining-on build again (`release --joining-on`).

Safety net, OFF (2026-12-27): `JOIN_REFUSED_TO_PROSPECT` "true" makes the site add the person to ABC as a prospect after a definite refusal of their sale (only the codes in `server/abc.js` `PROSPECT_ON_REFUSAL`; never a time-out, 'check' or 'queued'), once per sale, counted on the ABC cap. The row's `prospect_state` (added, timeout, failed, cap) has no personal fields; the staff alert says whether it was made. It writes to HYPE's ABC: on only with Jamal's go (`HYPE_LIVE_JOIN_REFUSED_TO_PROSPECT=true` for deploy-live). Needs `join-migrate.sh` (prospect_state, prospect_http, prospect_id).

New Year 2027 offer, Dearborn Heights only (server/abc.js `NEW_YEAR_2027`): the ads' address is `/join/?club=dearborn-heights&offer=new-year` (the offer leads the page, Individual picked; add `&who=couple` or `&who=family` to pick that plan); online only, through the front desk pass, open as soon as it is switched on, for the first `limit` (100) people, all three plans together; no last day (`end: null`; a date there would be the last day, Detroit): it closes at the limit or when it is switched off. Switch it off once it is full: while it is on, every read of the gym's plans costs 3 more billed ABC calls. The count is the D1 table `offer_slots`, taken by one conditional statement in one transaction with the pass (server/joinstore.js `startOfferPass`); `deploy/join-migrate.sh` makes the table and must run before the release. `releaseDays` (0, off) would free unpaid slots; mark paid ones as kept first. One spot by hand, from the PC: `python3 deploy/offer-slot.py free <database> <id>` (a fake sign-up or a mistake) or `keep` (paid); it only shows what it would do until `--apply` is added, and the sign-up record always stays. `startWhen` is the one switch for when a membership can start. The real site needs two switches on together, in one build, with Jamal's go in `go`: `NEW_YEAR_2027.enabled` and `NEW_YEAR_BANNER.realSiteEnabled` (src/data/new-year-banner.mjs). The ads' address: `/join/?club=dearborn-heights&offer=new-year`. Test site, any day: `JOIN_TEST_DATE` for /join/, `/?banner-date=2027-01-01` for the banner.

The same offer at Wayne (2026-12-28, server/abc.js `NEW_YEAR_WAYNE_2027`): its own prices ($15 / $35 / $69), its own 100 (`ny2027-wayne` in `offer_slots`; one per email and phone at each gym), its own home card and its own ads' address, `/join/?club=wayne&offer=new-year` (`&who=` as above). Off on the real site, on on the test site. Either gym opens alone. Switching Wayne on, in one release: Jamal's go for Wayne in its `go`, `NEW_YEAR_WAYNE_2027.enabled`, `NEW_YEAR_WAYNE_BANNER.realSiteEnabled`, and `GYM_LIST_EDITION` (server/joinstore.js) moved from 'b' to 'c', or the plan list saved while it was off hides the offer for up to 6 hours (tests/new-year-wayne.test.mjs fails without it). `/api/join/offer` answers for Dearborn Heights, `?club=9553` for Wayne.

Front desk pass (2026-12-27; Jamal: sign-ups without a card). `deploy-live.py release --joining-prospects --jamal-said-go` (Jamal's go) binds JOIN_ENABLED "true", ABC_AGREEMENTS_ENABLED '', ABC_PROSPECTS_ENABLED and ABC_PAYPAGE_OFF "true", then reads them back and checks /api/join/agreement and /api/join/paypage answer 503 before anything else. The page goes from details to "Finish at the front desk", then shows the pass (a random XXXX-XXXX code, first name, gym, plan, "Due at sign-up"); staff get one alert at JOIN_ALERT_TO (reply_to the person); ABC gets one prospect and one note with the code (each on the cap, no retry). The row is a plain join_attempts row, state `desk_pass`, with `pass_code` (run `join-migrate.sh` first). The person's own copy by email is OFF: `DESK_PASS_EMAIL` "true" (`HYPE_LIVE_DESK_PASS_EMAIL=true` for deploy-live) sends one per new pass, only after the legal reviewer passes the words and with Jamal's go; its result is on the row (confirm_sent, confirm_status). Meta: with `META_CAPI_ENABLED` "true" (off on every site today) each new pass sends one server-side CompleteRegistration (hashed email, phone and name, no value, never Purchase), under a sale's opt-out rules and only for an adult with nobody else on the plan; the result is the row's meta_state. Test site: JOIN_DESK_PASS_PREVIEW shows it with no ABC write.

To release a joining-on build while sign-ups stay paused (2026-12-27): `python3 deploy/deploy-live.py release --joining-paused --jamal-said-go` binds everything `--joining-on` binds except `JOIN_ENABLED` '' and reads back that sign-ups answer 404. Reopening is still `join-switch.py live restore` (it needs the value its last `off` saved on this PC).

Login: `CLOUDFLARE_API_TOKEN` wins when it is set, and on this PC it may hold a DNS-only token, so the commands above clear it with `env -u CLOUDFLARE_API_TOKEN` and use the wrangler login, which expires in about an hour. On HTTP 401 it says so: run `npx wrangler whoami` to refresh it, then run the command again. The saved value and the log live outside the repo, in `~/.local/state/hype-join-switch/` (or `HYPE_JOIN_SWITCH_DIR`).

The production build (no `PUBLIC_PREVIEW`) is indexable; its forms post to `/api/lead`, served by the Worker (`server/lead.js`).

## Free day pass (`/day-pass/`)

Replaces the old 7-day trial. A visitor enters name, mobile, email, center and visit day; we text one
6-digit code and email another; both must be entered to get a pass (e.g. `HYPE-7K3Q9P`). The pass is
shown on screen, texted and emailed to them, and emailed to the front desk. One free pass per phone
number or email every 180 days; codes expire after 10 minutes and 5 wrong tries.

Logic lives in `server/daypass.js` (served by the Worker, test site and production).

To send real codes, set these in Cloudflare (encrypted):

| Variable | Purpose |
|---|---|
| `DAYPASS` | KV namespace binding (stores pending codes and issued passes) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` (or `TWILIO_MESSAGING_SERVICE_SID`) | Text-message codes |
| `LEAD_RESEND_API_KEY`, `LEAD_FROM` | Email codes and pass confirmations (the site's one Resend key name: lead forms, join alerts and day pass) |
| `DAYPASS_NOTIFY_TO` | Front-desk inbox for issued passes. Required, no default: unset, the day pass answers "not available" |
| `LEAD_TEST` | `true` on the preview: every day pass email goes only to `LEAD_ALERT_TO`, marked `[TEST]` |

**The site keeps the forms (2026-12-27, Jamal: "The site needs to keep the forms themselves"):** every lead form post
the site accepts (tour, insurance, rental) is saved in the D1 table `lead_submissions` (same database
as the sign-ups, `JOIN_DB`) after the spam check, validation, rate limit and Turnstile, and before any email. Fields the
form did not send are NULL. `send_status` goes from `pending` to `sent` or `failed` with Resend's HTTP status in
`send_http` (0: no answer; NULL: no email configured) and `sent_at` when sent. If the save fails, the log line
`lead-store-error` says so (form kind and step only) and the email still goes; the visitor's answer, and the call/email
fallback when sending fails, are unchanged. Name, phone, email, insurer and message are cleared after 1 year, like the
sign-up rows (`purgeOldContacts`). Live D1 needs `deploy/join-migrate.sh <db> --remote` before the release that brings
this (the release refuses until the table exists). Forms still `pending` or `failed` are the ones to follow up by hand:
`SELECT created_at, kind, location, name, phone, email, send_status, send_http FROM lead_submissions WHERE send_status != 'sent' ORDER BY created_at DESC`.

**Live sender (2026-12-27):** hypeathletics.org is verified in Resend, so the live site's `LEAD_FROM` is an
@hypeathletics.org sender again. `deploy/deploy-live.py` allows only @hypeathletics.org senders (the interim
`HYPE Athletics Website <hype@xrev.co>` allowance, `INTERIM_SENDER`, is removed), and a release reads `LEAD_FROM` back
from the Worker. Every site email sets `reply_to`: the visitor's or member's email when valid, else
`info@hypeathletics.org`. Set `HYPE_LIVE_LEAD_FROM` to the info@ sender before the next release: a release with the
old xrev.co value is refused.

The preview at hypeathletics.xrev.co runs in demo mode (`DAYPASS_DEMO=true`): codes are shown on screen
instead of being sent, so the flow can be tried without SMS/email accounts. Never set it in production.

## Online sign-up (`/join/`), built, not live

Gym, then plan (from ABC's live plan data), then details, then a review with ABC's terms, then payment on ABC's Pay Page (iframe), then the result.
Page: `src/pages/join.astro`. API: `server/join.js` (switches listed at the top), ABC helpers: `server/abc.js`,
Served by the Worker (`deploy/worker.js`, which refuses the sandbox club on production with `namesSandbox`). Tests (mocked, no ABC calls): `npm test`.

- Live site: off (`joinOnlineEnabled = false` in `src/data/site.ts`; the page redirects to /membership/, never in the sitemap, always noindex).
- Preview: on, with labeled sample plans until `ABC_APP_ID` and `ABC_APP_KEY` are set as Worker secrets.
- ABC's Pay Page loads in the payment step (HYPE's ppsId, one for both clubs). It only returns a transaction id; nothing is charged.
- Every write is off: `ABC_AGREEMENTS_ENABLED` (the real sale) and `ABC_PROSPECTS_ENABLED`. Each needs Jamal's go.
- Wayne is blocked in `server/abc.js` (ABC price $40 vs site $25). The "Cc fee" add-on is held until Jamal confirms it.
- No card or bank number ever touches this site; the agreement is never auto-retried; `sendAgreementEmail` is always "false".

## Search & AI answers (SEO/GEO)

- Every page: unique title and description, canonical URL, Open Graph image, breadcrumbs
- Structured data: NGO, ExerciseGym/SportsActivityLocation with hours and address, membership Offers,
  SportsEvent for every dated program, FAQPage, BreadcrumbList
- `/llms.txt`: a plain-text fact sheet for AI assistants, generated from the same data
- `robots.txt` welcomes search engines and AI crawlers; `sitemap-index.xml` lists every page
- All old WordPress URLs keep working (same paths, or 301s in `public/_redirects`)

## Needs confirming with staff (Ali)

- **Program details still missing** (shown as "To be announced"): Elite Football ages,
  HYPE Elite Basketball Camp ages and description, Drop-in Pickleball days/times/fee, Fearless walk-in fee
  and ages, Skillz session times and what the $360 package covers, varsity and spring league game times,
  current Sports Performance session dates
- **iClub links**: confirm the member login URL and whether Wayne has its own club number (both centers
  currently use club 9554 from the old site), in `portals` / `joinUrl` in `src/data/site.ts`
- **Member app**: if members use a mobile app, add store links in `portals`
- **Wayne Senior Couple price**: old site lists $38 for both bank draft and card
- **Form delivery**: choose an inbox/webhook and set `LEAD_RESEND_API_KEY` or `LEAD_WEBHOOK_URL`
- **Insurance page (`/insurance/`)**: for each program in `src/data/insurance.ts`, fill `hype.centers`, `hype.covers`
  and `hype.cost` (cards show "details coming soon" until then); confirm the carrier shortcuts in `carriers`;
  confirm activation steps at the front desk; insurance check requests go to `LEAD_TO_INSURANCE` (default info@)
- **Insurance logo badges**: the small badges on `/insurance/` are each brand's own official site icon
  (`src/assets/insurance/<id>.png`, 64×64). Prime Fitness has none yet (shows initials). Replace any file with an
  official partner-kit logo to upgrade it.
- **Day pass texts**: a Twilio account (or similar) and a sending number for verification codes
- **Day pass rules**: confirm what a day pass includes, the 18+ requirement, and the one-per-180-days limit
- **Photos** for: women-only gym, steam/sauna, martial arts studio, child care, and real program photos
  to replace the stock images on some sport pages
- **Testimonials**: real member and parent quotes (with permission) would strengthen the membership page
- **Hours**: the FAQ's Mon–Fri 6 AM–11 PM, Sat–Sun 8 AM–8 PM is used for both centers
