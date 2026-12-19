// Sign the agreement in store (General Counsel, corrected 2026-12-19): every string pinned to the legal reviewer's file,
// byte for byte; the other-fees line per build; the member email and the staff sentence; ABC's own email off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as F from '../server/join-flow.mjs';

const FILE = readFileSync('/home/jamal/work/xrev/clients/hype-athletics/prep/checkout-sign-in-store-wording-2026-12-19-from-the-legal-reviewer.txt', 'utf8');
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// The first "..." after a numbered heading in the file (each item's text is in double quotes).
const quoted = (head, n = 0) => {
  const at = FILE.indexOf(head); assert.ok(at >= 0, `heading ${head} not in the file`);
  const all = [...FILE.slice(at).matchAll(/^"(.*)"$/gm)].map((m) => m[1]);
  return all[n];
};

test('each string is the legal reviewer\'s text, byte for byte', () => {
  assert.equal(F.AGREE_LINE, quoted('1. CHECKBOX'));
  assert.equal(F.SIGN_IN_STORE_LINE, quoted('2. LINE UNDER THE CHECKBOX'));
  assert.equal(F.CONFIRM_SCREEN_LINE('[gym, address]'), quoted('3. CONFIRMATION SCREEN'));
  const subject = (FILE.match(/^Subject: "(.*)"$/m) || [])[1];
  assert.equal(F.MEMBER_EMAIL_SUBJECT, subject);
  assert.equal(F.MEMBER_EMAIL_NEXT_STEP, quoted('4. CONFIRMATION EMAIL', 0));
  // Heading 4 says the standalone cancel paragraph was removed (counsel, 2026-12-19); none is quoted under it, and the
  // code has none.
  assert.match(FILE, /^4\. CONFIRMATION EMAIL .*standalone cancel paragraph REMOVED 2026-12-19\)/m);
  const four = FILE.slice(FILE.indexOf('4. CONFIRMATION EMAIL'), FILE.indexOf('5. ADDED TO THE EMAIL STAFF GET'));
  assert.equal([...four.matchAll(/^"(.*)"$/gm)].length, 1);
  assert.equal('MEMBER_EMAIL_CANCEL' in F, false);
  assert.equal(F.STAFF_SIGN_LINE, quoted('5. ADDED TO THE EMAIL STAFF GET'));
  // 6: the test site shows the file's line exactly, placeholders and all.
  assert.equal(F.otherFeesLine(true), quoted('6. OTHER-FEES LINE'));
  assert.equal(F.AGREE_MISSING_LINE, quoted('7. ERROR when the box is not ticked'));
});

test('7: the unticked-box error on /join/ is counsel\'s line; the old wording is gone', () => {
  const page = read('src/pages/join.astro');
  assert.ok(page.includes("if (!($('[data-agree]') as HTMLInputElement).checked) { err('details', AGREE_MISSING_LINE);"));
  assert.equal(page.includes('Please read and agree to the membership agreement.'), false);
});

test('other-fees line: the real site leaves out exactly the late-payment and returned-payment items', () => {
  const full = quoted('6. OTHER-FEES LINE');
  const real = full.replace('; $[late] if a payment is more than 10 days late', '').replace('; $[returned] for a returned payment', '');
  assert.notEqual(real, full);
  assert.equal(F.otherFeesLine(false), real);
  assert.equal(F.otherFeesLine(undefined), real);   // anything but true is the real site
  assert.ok(!/\[late\]|\[returned\]|10 days late|returned payment/.test(F.otherFeesLine(false)));
});

const PLAN = {
  name: 'Individual - Month to Month', planId: 'p1', termMonths: 0, addons: [{ name: 'Locker', amount: 1000, recurring: true }],
  dueToday: { total: 13900, lines: [{ name: 'Enrollment Fee', total: 7000 }, { name: 'First Month Dues', total: 6900 }] },
  dues: [{ amount: 6900, payments: '0', firstDue: '01/16/2027' }], firstDueDate: '01/16/2027', fees: [],
};

test('key terms box: the other-fees line is the last item, directly above the box to tick, on every plan', () => {
  for (const testSite of [true, false]) {
    const kt = F.keyTerms(PLAN, { testSite, chosen: PLAN.addons, now: new Date('2026-12-19T15:00:00Z') });
    assert.equal(kt.items[kt.items.length - 1], F.otherFeesLine(testSite));
    assert.equal(kt.items[kt.items.length - 2], F.CANCEL_LINE);
    assert.deepEqual(kt.rows[0], ['Today', '$139', '$70 enrollment fee, $69 first month']);
    assert.ok(kt.items.includes('Locker: $10 a month until you cancel, billed separately.'));
  }
});

test('member email: the key terms box as shown, then counsel\'s next-step paragraph; the cancel line once; no ids', () => {
  const kt = F.keyTerms(PLAN, { testSite: false, now: new Date('2026-12-19T15:00:00Z') });
  const text = F.memberEmailText(kt);
  const parts = text.split('\n\n');
  assert.equal(parts.length, 2);
  assert.equal(parts[0], F.keyTermsText(kt));
  assert.ok(parts[0].startsWith('Key terms\nToday: $139 ($70 enrollment fee, $69 first month)\n'));
  assert.ok(parts[0].endsWith(`\n- ${F.otherFeesLine(false)}`));
  assert.equal(parts[1], F.MEMBER_EMAIL_NEXT_STEP);
  assert.equal(text.split('To cancel, give 30 days').length - 1, 1);   // once, inside the key terms box
});

test('wiring: the page, the Worker, the staff alert and ABC\'s own email', () => {
  const page = read('src/pages/join.astro');
  assert.ok(page.includes('<span data-agree-text>{AGREE_LINE}</span>'));
  assert.match(page, /<p class="small sign-in-store" id="j-sign-in-store" data-sign-in-store>\{SIGN_IN_STORE_LINE\}<\/p>/);
  // The line sits directly under the box to tick.
  assert.ok(page.includes('<span data-agree-text>{AGREE_LINE}</span></label>\n                <p class="small sign-in-store" id="j-sign-in-store" data-sign-in-store>'));
  // Counsel, 2026-12-19: no agreement panel and no lock on /join/; the box is tickable from the start; no ABC agreement
  // read from the page.
  assert.ok(page.includes('<input type="checkbox" data-agree aria-describedby="j-sign-in-store" />'));
  for (const gone of ['data-terms-panel', 'data-terms ', 'data-terms-missing', 'data-agree-why', 'loadTerms', 'agreeLock', 'termsOk', '/api/join/terms', 'readTerms', 'TERMS_GUARD_LINE', 'AGREE_WHY_LINE', 'terms_open']) {
    assert.equal(page.includes(gone), false, gone);
  }
  assert.match(page, /CONFIRM_SCREEN_LINE\(`HYPE \$\{c\.name\}, \$\{c\.street\}, \$\{c\.city\}`\)/);
  assert.ok(!page.includes('Your agreement is on its way to your email'));
  assert.match(page, /keyTerms\(p, \{ groupPlans: st\.groupPlans \|\| \[\], chosen, testSite: preview \}\)/);
  const join = read('server/join.js');
  assert.match(join, /testSite: env\.JOIN_PREVIEW === 'true'/);
  assert.match(join, /sendMemberConfirm\(env, \{ member: v\.member, kt \}\)/);
  assert.match(join, /saveEmailResult\(env\.JOIN_DB, tx, 'confirm'/);
  const store = read('server/joinstore.js');
  assert.match(store, /\.\.\.\(state === 'created' \? \[STAFF_SIGN_LINE\] : \[\]\)/);
  assert.match(store, /subject: `\$\{test\}\$\{MEMBER_EMAIL_SUBJECT\}`, text: memberEmailText\(kt\)/);
  assert.match(read('server/abc.js'), /sendAgreementEmail: 'false',/);
});

test('member email send: to the member only, counsel\'s subject, [TEST] on the test site, nothing without a key', async () => {
  const { sendMemberConfirm, alertStaff } = await import('../server/joinstore.js');
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200 }; };
  try {
    const kt = F.keyTerms(PLAN, { testSite: true, now: new Date('2026-12-19T15:00:00Z') });
    const member = { firstName: 'Mary', lastName: 'Jones', email: 'mary@example.com', cellPhone: '3135550100' };
    assert.deepEqual(await sendMemberConfirm({ LEAD_RESEND_API_KEY: 'k', JOIN_PREVIEW: 'true' }, { member, kt }), { sent: 1, status: 200 });
    assert.deepEqual(sent[0].body.to, ['mary@example.com']);
    assert.equal(sent[0].body.subject, `[TEST] ${F.MEMBER_EMAIL_SUBJECT}`);
    assert.equal(sent[0].body.text, F.memberEmailText(kt));
    assert.ok(sent[0].body.text.includes('$[late]'));   // test site: placeholders
    await sendMemberConfirm({ LEAD_RESEND_API_KEY: 'k' }, { member, kt: F.keyTerms(PLAN, { testSite: false }) });
    assert.equal(sent[1].body.subject, F.MEMBER_EMAIL_SUBJECT);
    assert.ok(!sent[1].body.text.includes('[late]'));
    assert.deepEqual(await sendMemberConfirm({}, { member, kt }), { sent: 0, status: 0 });
    assert.deepEqual(await sendMemberConfirm({ LEAD_RESEND_API_KEY: 'k' }, { member: { ...member, email: '' }, kt }), { sent: 0, status: 0 });
    assert.equal(sent.length, 2);
    // Staff alert: counsel's sentence on a sale only.
    const env = { LEAD_RESEND_API_KEY: 'k', JOIN_ALERT_TO: 'staff@example.com' };
    await alertStaff(env, { state: 'created', club: '9554', clubName: 'Dearborn Heights', planName: 'P', member, tx: 'x'.repeat(32) });
    assert.ok(sent[2].body.text.startsWith(`New online membership. Please match it in ABC.\n${F.STAFF_SIGN_LINE}\nClub: `));
    await alertStaff(env, { state: 'check', club: '9554', clubName: 'Dearborn Heights', planName: 'P', member, tx: 'x'.repeat(32) });
    assert.ok(!sent[3].body.text.includes(F.STAFF_SIGN_LINE));
  } finally { globalThis.fetch = realFetch; }
});
