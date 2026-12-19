// Render the checkout's two emails to files, WITHOUT SENDING (Jamal, 2026-12-19: HYPE-branded emails; the pictures go to
// him before anything is published). Writes, into the folder given (made if missing):
//   member-<site>-<gym>.html and .txt   the member email (real site and test site; Dearborn Heights, Wayne, no gym)
//   staff-<state>.html and .txt         the staff alert (created, created with the email retry note, check, confirm_failed)
//   index.txt                           each file's subject line
// The member email uses the SAMPLE plan from the tests (tests/sign-in-store.test.mjs PLAN: $70 enrollment fee, $69 a
// month, a $10 locker). It is a test fixture, not a HYPE price: label the screenshots "sample plan".
// No network, no Resend call. The logo loads from SITE_URL (default the test site, https://hypeathletics.xrev.co).
//   node scripts/render-join-emails.mjs /tmp/join-emails
//   SITE_URL=https://hypeathletics.org node scripts/render-join-emails.mjs /tmp/join-emails
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as F from '../server/join-flow.mjs';
import { memberEmailHtml, staffAlertLines, staffAlertHtml } from '../server/joinstore.js';

const out = process.argv[2];
if (!out) { console.error('usage: node scripts/render-join-emails.mjs <folder>'); process.exit(2); }
mkdirSync(out, { recursive: true });
const env = { SITE_URL: process.env.SITE_URL || 'https://hypeathletics.xrev.co' };
const NOW = new Date('2026-12-19T15:00:00Z');
const PLAN = {
  name: 'Individual - Month to Month', planId: 'p1', termMonths: 0, addons: [{ name: 'Locker', amount: 1000, recurring: true }],
  dueToday: { total: 13900, lines: [{ name: 'Enrollment Fee', total: 7000 }, { name: 'First Month Dues', total: 6900 }] },
  dues: [{ amount: 6900, payments: '0', firstDue: '01/16/2027' }], firstDueDate: '01/16/2027', fees: [],
};
const MEMBER = { firstName: 'Sample', lastName: 'Member', email: 'member@example.com', cellPhone: '3135550100' };
const index = [];
const write = (name, subject, html, text) => {
  writeFileSync(join(out, `${name}.html`), html);
  writeFileSync(join(out, `${name}.txt`), text);
  index.push(`${name}: ${subject}`);
};

for (const [siteName, testSite] of [['real', false], ['test', true]]) {
  const text = F.memberEmailText(F.keyTerms(PLAN, { testSite, chosen: PLAN.addons, now: NOW }));
  for (const [gym, club] of [['dearborn-heights', '9554'], ['wayne', '9553'], ['no-gym', '']]) {
    write(`member-${siteName}-${gym}`, `${testSite ? '[TEST] ' : ''}${F.MEMBER_EMAIL_SUBJECT}`, memberEmailHtml(text, { club, env }), text);
  }
}
const base = { club: '9554', clubName: 'Dearborn Heights', planName: PLAN.name, member: MEMBER, tx: 'sample-pay-page-ref-0000ab12', sourceLabel: 'Google Ads', heard: 'Friend or family' };
for (const [name, extra] of [['created', {}], ['created-email-retry', { confirmFailed: true, similar: 1 }], ['check', { state: 'check', code: '409' }], ['confirm_failed', { state: 'confirm_failed' }]]) {
  const args = { ...base, state: 'created', ...extra };
  const lines = staffAlertLines(args);
  write(`staff-${name}`, `Online sign-up: ${args.state}`, staffAlertHtml(lines, env), lines.join('\n'));
}
writeFileSync(join(out, 'index.txt'), index.join('\n') + '\n');
console.log(`wrote ${index.length} emails (html and txt) to ${out}; nothing was sent`);
