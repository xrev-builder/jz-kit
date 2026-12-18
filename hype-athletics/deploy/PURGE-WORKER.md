# Scheduled Worker for the live site (`hype-join-purge`), NOT DEPLOYED

The live site runs on Cloudflare Pages, and Pages Functions can't run Cron Triggers, so this small Worker runs the live
site's two scheduled jobs. It serves no pages (`workers_dev = false`, no fetch handler). The test site doesn't need it:
its own Worker (deploy/worker.js) runs both jobs.

**1. Weekly purge** (Mondays 09:00 UTC, cron `0 9 * * 1`). Clears contact details on sign-up records older than 1 year:
first name, last name, email and phone, and email_hash, email_sha256 and phone_sha256. It keeps where the person came
from: UTMs, channel, the heard-about answer, ad ids and consent. Rows still `pending` or `check` are skipped until
they're settled. Backup: the same purge runs at the start of every new sign-up (server/joinstore.js `startAttempt`).

**2. Follow-up check of unsettled sign-ups** (every 15 minutes, cron `*/15 * * * *`; CTO launch item A). A sign-up
still `pending`, `check` or `queued` after 10 minutes is looked up at ABC with ONE read (GET /members, members created
within a day of the sign-up), marked found / none / unknown, and staff get an email. One sign-up per run (CTO, until
the account's Workers plan and its Cron CPU limit are known). It never re-sends a sign-up and never releases a lock.
The code is `reconcileStale` in server/join.js, the same code the test site runs.

**This Worker must be deployed and checked BEFORE the live write switch (`ABC_AGREEMENTS_ENABLED`) is ever turned on.**
Without it the live site has no follow-up check: a sign-up cut off mid-call would stay unsettled with no staff email.

## Files
- `deploy/purge-worker.js`: the Worker. A `scheduled` handler only; the cron decides which job runs.
- `deploy/purge-worker.wrangler.toml`: name `hype-join-purge`, both crons, `ABC_DAILY_CAP`, the JOIN_DB binding.

## Setup (only once the live site and its D1 database exist, and with Jamal's go)
1. **Database.** In `deploy/purge-worker.wrangler.toml`, replace `LIVE_D1_NAME` and `LIVE_D1_ID` with the live
   database. It must be the same database the Pages project binds as JOIN_DB. Bring it up to date first:
   `deploy/join-migrate.sh <live-db-name> --remote` (adds `recon_at`, `recon_result`, `alert_sent`, `alert_status` and the index).
2. **Secrets** (from `hype-athletics/deploy/`; each prompts for the value, which is typed by Jamal, never pasted in chat):
   - `npx wrangler secret put ABC_APP_ID -c purge-worker.wrangler.toml`
   - `npx wrangler secret put ABC_APP_KEY -c purge-worker.wrangler.toml`
   - `npx wrangler secret put JOIN_ALERT_TO -c purge-worker.wrangler.toml` (the same staff address list as the Pages project)
   - `npx wrangler secret put LEAD_RESEND_API_KEY -c purge-worker.wrangler.toml` (the site's one Resend key name)
   - Optional, as on the Pages project: `LEAD_FROM` (the verified sender). Without it the email comes from Resend's
     default sender.
   - Do NOT set `JOIN_PREVIEW` here: on the live Worker staff emails must not carry the `[TEST]` prefix.
   - Without the ABC keys the follow-up check does nothing; without JOIN_ALERT_TO and the Resend key it marks rows but
     no email goes out. Both must be set.
3. **Cap.** `ABC_DAILY_CAP` in the toml must equal the live site's cap (1500). Both count against the same daily
   counter in the shared database.
4. **Deploy:** `npx wrangler deploy -c purge-worker.wrangler.toml`
5. **Check, before the write switch goes on:**
   - Dashboard: Workers > hype-join-purge > Triggers shows both crons.
   - `npx wrangler tail hype-join-purge`: within 15 minutes a line `reconcile: checked 0` (no sign-ups yet), and
     `purge: done` after the next Monday run. No member data is ever logged.
   - Local dry run of either job: `npx wrangler dev -c purge-worker.wrangler.toml --test-scheduled`, then open
     `/__scheduled?cron=*/15+*+*+*+*` or `/__scheduled?cron=0+9+*+*+1`. With live keys, that dry run is a real ABC
     read against the live database, so only with Jamal's go.

## Notes
- What the purge clears is decided in `purgeOldContacts` (server/joinstore.js); what the follow-up check does is
  decided in `reconcileStale` (server/join.js). Change them there, not here.
- The follow-up check's per-run limit is `RECONCILE_PER_RUN` in purge-worker.js (1). Raise it only once the Workers plan
  is confirmed (the Free plan allows 10 ms of CPU per Cron run).
