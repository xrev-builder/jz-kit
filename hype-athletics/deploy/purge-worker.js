// Weekly privacy purge for the LIVE sign-up database (CTO, 2026-12-16). Pages Functions can't run Cron Triggers,
// so this small Worker, its own script, does it: names, emails, phones and their hashes on sign-up records older
// than 1 year are cleared, and the source data stays (Jamal, 2026-12-16). Rows still pending or waiting on a staff
// check are skipped. Purge-on-insert (server/joinstore.js startAttempt) stays as the backup.
// No fetch handler: it serves nothing. Deploy notes: deploy/PURGE-WORKER.md. NOT DEPLOYED: the live site isn't up.
import { purgeOldContacts } from '../server/joinstore.js';

export default {
  async scheduled(event, env, ctx) {
    if (!env.JOIN_DB) { console.error('purge: JOIN_DB is not bound'); return; }
    ctx.waitUntil(purgeOldContacts(env.JOIN_DB).then(
      () => console.log('purge: done'),
      (e) => console.error('purge: failed', String(e && e.message)),   // D1 error text only, no member data
    ));
  },
};
