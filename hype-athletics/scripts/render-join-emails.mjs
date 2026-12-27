// Render every email the site can send about a person to files, WITHOUT SENDING (Jamal, 2026-12-19: HYPE-branded emails;
// the pictures go to him before anything is published). Writes, into the folder given (made if missing):
//   customer-front-desk-pass-<gym>.html and .txt   the pass emailed to the person (DESK_PASS_EMAIL; proposed words)
//   staff-front-desk-pass-<gym>, staff-tour, staff-rental, staff-insurance, staff-waitlist   the staff alerts
// and, for the card checkout (off on the real site today):
//   member-<site>-<gym>.html and .txt   the member email (real site and test site; Dearborn Heights, Wayne, no gym)
//   staff-<state>.html and .txt         the staff alert (created, created with the email retry note, check, confirm_failed)
//   index.txt                           each file's subject line
// Every person, plan and amount here is made up. The same functions the site sends with make the files.
// The member email uses the SAMPLE plan from the tests (tests/sign-in-store.test.mjs PLAN: $70 enrollment fee, $69 a
// month) WITHOUT its add-on (Jamal's rule: no lockers anywhere he is shown). It is a test fixture, not a HYPE price:
// label the screenshots "sample plan".
// No network, no Resend call. The logo loads from SITE_URL (default the test site, https://hypeathletics.xrev.co).
//   node scripts/render-join-emails.mjs /tmp/join-emails
//   SITE_URL=https://hypeathletics.org node scripts/render-join-emails.mjs /tmp/join-emails
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as F from '../server/join-flow.mjs';
import { memberEmailHtml, staffAlertLines, staffAlertHtml, deskPassEmailHtml, deskPassEmailText, DESK_PASS_SUBJECT, deskPassAlertHtml, deskPassAlertLines } from '../server/joinstore.js';
import { alertEmail } from '../server/lead.js';

const out = process.argv[2];
if (!out) { console.error('usage: node scripts/render-join-emails.mjs <folder>'); process.exit(2); }
mkdirSync(out, { recursive: true });
const env = { SITE_URL: process.env.SITE_URL || 'https://hypeathletics.xrev.co' };
const NOW = new Date('2026-12-19T15:00:00Z');
const PLAN = {
  name: 'Individual - Month to Month', planId: 'p1', termMonths: 0, addons: [],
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

// The front desk pass: the person's copy and the staff alert, both gyms.
for (const [gym, club, clubName] of [['dearborn-heights', '9554', 'Dearborn Heights'], ['wayne', '9553', 'Wayne']]) {
  const pass = { email: MEMBER.email, club, clubName, firstName: MEMBER.firstName, lastName: MEMBER.lastName, member: MEMBER, planName: 'Sample plan · Month to month', due: '$139', submitted: 'Dec 27, 2026, 2:05 PM', abc: 'noted' };
  write(`customer-front-desk-pass-${gym}`, DESK_PASS_SUBJECT, deskPassEmailHtml(pass, env), deskPassEmailText(pass));
  write(`staff-front-desk-pass-${gym}`, `Online sign-up: ${MEMBER.firstName} ${MEMBER.lastName}, HYPE ${clubName}`, deskPassAlertHtml(pass, env), deskPassAlertLines(pass).join('\n'));
}
// The website forms' staff alerts.
const who = { name: 'Sample Member', phone: MEMBER.cellPhone, email: MEMBER.email };
const SRC = { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'sample campaign', landing_page: '/' };
for (const [name, lead] of [
  ['tour', { kind: 'tour', ...who, location: 'dearborn-heights', when: 'Weekday evening', page: '/facilities/' }],
  ['rental', { kind: 'rental', ...who, location: 'wayne', eventType: 'Birthday party', date: '2027-01-16', guests: '40', time: '2 PM to 5 PM', message: 'We would like the event hall and one court.', page: '/rentals/' }],
  ['insurance', { kind: 'insurance', name: 'Sample', phone: MEMBER.cellPhone, insurer: 'SilverSneakers', page: '/insurance/' }],
  ['waitlist', { kind: 'newyear-waitlist', ...who, option: 'Couple', location: 'dearborn-heights', page: '/join/' }],
]) {
  const m = alertEmail(lead, SRC, env);
  write(`staff-${name}`, m.subject, m.html, m.text);
}

for (const [siteName, testSite] of [['real', false], ['test', true]]) {
  const text = F.memberEmailText(F.keyTerms(PLAN, { testSite, chosen: [], now: NOW }));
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
