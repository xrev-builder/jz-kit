// Scheduled jobs for the LIVE sign-up database (CTO, 2026-12-16). Pages Functions can't run Cron Triggers, so this
// small Worker, its own script, runs them. No fetch handler: it serves nothing. Deploy notes: deploy/PURGE-WORKER.md.
// NOT DEPLOYED: the live site isn't up, and deploying needs Jamal's go.
//
// - '0 9 * * 1' (Mondays 09:00 UTC): privacy purge. Names, emails, phones and their hashes on sign-up records older
//   than 1 year are cleared; the source data stays (Jamal, 2026-12-16). Rows still pending or waiting on a staff
//   check are skipped. Purge-on-insert (server/joinstore.js startAttempt) stays as the backup.
// - '*/15 * * * *' (every 15 minutes): the follow-up check (server/join.js reconcileStale, CTO launch item A). A
//   sign-up left 'pending', 'check' or 'queued' for over 10 minutes is looked up at ABC with ONE read, marked, and
//   sent to staff. One sign-up per run (CTO, until the Workers plan is known). Never re-sends a sign-up, never
//   releases a lock. Needs the ABC keys and the staff alert settings (PURGE-WORKER.md); without them it does nothing.
import { purgeOldContacts } from '../server/joinstore.js';
import { reconcileStale } from '../server/join.js';

export const RECONCILE_CRON = '*/15 * * * *';
export const RECONCILE_PER_RUN = 1;

export default {
  async scheduled(event, env, ctx) {
    if (!env.JOIN_DB) { console.error('scheduled: JOIN_DB is not bound'); return; }
    if (event && event.cron === RECONCILE_CRON) {
      ctx.waitUntil(reconcileStale(env, new Date(), RECONCILE_PER_RUN).then(
        (r) => console.log(`reconcile: checked ${r.checked}`),          // a count only, no member data
        (e) => console.error('reconcile: failed', String(e && e.message)),
      ));
      return;
    }
    ctx.waitUntil(purgeOldContacts(env.JOIN_DB).then(
      () => console.log('purge: done'),
      (e) => console.error('purge: failed', String(e && e.message)),   // D1 error text only, no member data
    ));
  },
};
