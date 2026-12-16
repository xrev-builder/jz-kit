# Weekly purge Worker (live site), NOT DEPLOYED

**What it does:** once a week (Mondays, 09:00 UTC) it clears contact details on sign-up records older than 1 year:
- first name, last name, email and phone
- email_hash, email_sha256 and phone_sha256

It keeps where the person came from: UTMs, channel, the heard-about answer, ad ids and consent. Rows still `pending` or `check` are skipped until they're settled.

**Why a separate Worker:** the live site runs on Cloudflare Pages, and Pages Functions can't run Cron Triggers. The test site doesn't need this Worker: its own Worker (deploy/worker.js) has the weekly schedule.

**Backup:** the same purge also runs at the start of every new sign-up (server/joinstore.js `startAttempt`).

## Files
- `deploy/purge-worker.js`: the Worker. Only a `scheduled` handler; it serves no pages.
- `deploy/purge-worker.wrangler.toml`: name `hype-join-purge`, the cron and the JOIN_DB binding.

## Deploy (only once the live site and its D1 database exist, and with Jamal's go)
1. In `deploy/purge-worker.wrangler.toml`, replace `LIVE_D1_NAME` and `LIVE_D1_ID` with the live database. It must be the same database the Pages project binds as JOIN_DB.
2. From `hype-athletics/deploy/`: `npx wrangler deploy -c purge-worker.wrangler.toml`
3. Check: in the dashboard, Workers > hype-join-purge > Triggers shows the cron. Or test one run with `npx wrangler dev -c purge-worker.wrangler.toml --test-scheduled`, then open `/__scheduled?cron=0+9+*+*+1`.
4. Logs: `npx wrangler tail hype-join-purge` should show `purge: done` after the next Monday run.

## Notes
- No secrets and no public URL (`workers_dev = false`).
- What it clears and what it keeps is decided in `purgeOldContacts` (server/joinstore.js). Change it there, not here.
