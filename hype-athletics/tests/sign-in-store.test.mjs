// Sign the agreement in store (General Counsel, corrected 2026-12-19): every string pinned to the legal reviewer's file,
// byte for byte; the other-fees line per build; the member email and the staff sentence; ABC's own email off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as F from '../server/join-flow.mjs';

// A byte-for-byte copy in the repo of prep/checkout-sign-in-store-wording-2026-12-19-from-the-legal-reviewer.txt.
const FILE = readFileSync(new URL('./fixtures/checkout-sign-in-store-wording-2026-12-19.txt', import.meta.url), 'utf8');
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
  // 3: the legal reviewer's later ruling (2026-12-19 evening, launch without the email sending domain), byte for byte
  // from its own file; it replaces this file's item 3, whose last sentence said an email was sent. The file is a
  // byte-for-byte copy in the repo of prep/checkout-done-screen-wording-2026-12-19-evening-from-the-legal-reviewer.txt.
  const DONE = read('tests/fixtures/checkout-done-screen-wording-2026-12-19-evening.txt');
  const doneLine = DONE.split('\n').find((l) => l.startsWith("You're in. "));
  assert.equal(F.CONFIRM_SCREEN_LINE('HYPE <gym, address>'), doneLine);
  assert.match(DONE, /^Then a button: Save or print your terms$/m);
  assert.ok(read('src/pages/join.astro').includes('data-track="terms_print">Save or print your terms</button>'));
  assert.equal(quoted('3. CONFIRMATION SCREEN').startsWith("You're in. Bring a photo ID to the front desk at [gym, address] to pick up your membership card and sign your membership agreement."), true);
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
  assert.ok(page.includes("if (agreeNeeded() && !($('[data-agree]') as HTMLInputElement).checked) { err('details', AGREE_MISSING_LINE);"));
  // The tick is needed everywhere except the front desk pass mode (legal reviewer, 2026-12-27: no tick there).
  assert.ok(page.includes('const agreeNeeded = () => !deskMode();'));
  assert.ok(page.includes("$('[data-agree-row]').hidden = !agreeNeeded();"));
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
    // Counsel's other-fees line as two items (the approved break): the fees, then the dues sentence, last.
    assert.equal(kt.items[kt.items.length - 1], F.DUES_RISE_LINE);
    assert.equal(kt.items[kt.items.length - 2], F.otherFeesItems(testSite)[0]);
    assert.equal(kt.items.slice(-2).join(' '), F.otherFeesLine(testSite));
    assert.equal(kt.items[kt.items.length - 3], F.CANCEL_LINE);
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
  assert.ok(parts[0].endsWith(`\n- ${F.otherFeesItems(false)[0]}\n- ${F.DUES_RISE_LINE}`));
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
  assert.match(page, /keyTerms\(p, \{ groupPlans: groupPlans \|\| \[\], chosen, testSite: preview, deskPass: deskMode\(\) \}\)/);
  // The online sale's box: termsOf unchanged, no lead line (the pass mode branch is deskTerms, legal 2026-12-27).
  assert.match(page, /box\.innerHTML = deskMode\(\) \? keyTermsHtml\(deskTerms\(termsOf\(p, st\.addons, st\.groupPlans\)\), DESK_TERMS_LEAD\) : keyTermsHtml\(termsOf\(p, st\.addons, st\.groupPlans\)\);/);
  const join = read('server/join.js');
  assert.match(join, /const testSite = env\.JOIN_PREVIEW === 'true';/);
  assert.match(join, /keyTerms\(plan, \{ groupPlans: list\.plans \|\| \[\], chosen: plan\.addons\.filter\(\(a\) => !a\.held && allowedAddons\.has\(a\.name\)\), testSite \}\)/);
  assert.match(join, /emailText: memberEmailText\(kt\)/);
  assert.match(join, /sendMemberConfirm\(env, \{ to: v\.member\.email, text: terms\.emailText, club \}\)/);
  assert.match(join, /saveEmailResult\(env\.JOIN_DB, tx, 'confirm'/);
  const store = read('server/joinstore.js');
  assert.match(store, /\.\.\.\(state === 'created' \? \[STAFF_SIGN_LINE\] : \[\]\)/);
  assert.match(store, /subject: `\$\{test\}\$\{MEMBER_EMAIL_SUBJECT\}`, text: String\(text\)/);
  assert.match(read('server/abc.js'), /sendAgreementEmail: 'false',/);
});

test('terms version (ruling A): sha256 of the one shared render; the page carries it, sends it with the tick; the stamp records it', async () => {
  const { createHash } = await import('node:crypto');
  const v = await F.termsVersion();
  assert.match(v, /^[0-9a-f]{64}$/);
  assert.equal(v, createHash('sha256').update(F.termsCanonical(), 'utf8').digest('hex'));
  assert.equal(await F.termsVersion(), v);   // the same every call
  // Pinned (technical reviewer, 2026-12-19, on a705d6d): any change to the agreed wording fails here on purpose and
  // needs a deliberate re-pin.
  assert.equal(v, 'f5d7c4e63a3ba5e3b6209d1abb1694a47464d1614d70d5954db20f45323eef7b');
  const c = F.termsCanonical();
  // It covers the box line, the line under it, the key terms box on both sites (the other-fees line each way), and the
  // email's next-step paragraph: a change to any of them changes the version.
  for (const part of [F.AGREE_LINE, F.SIGN_IN_STORE_LINE, F.otherFeesItems(false)[0], F.otherFeesItems(true)[0], F.DUES_RISE_LINE, F.CANCEL_LINE, F.MEMBER_EMAIL_NEXT_STEP]) {
    assert.ok(c.includes(part), part.slice(0, 40));
  }
  assert.equal(F.TERMS_LABEL, 'sign-in-store v1');
  const page = read('src/pages/join.astro');
  assert.match(page, /const termsVersionShown = await termsVersion\(\);/);
  assert.match(page, /data-terms-version=\{termsVersionShown\}/);
  assert.match(page, /agreed: \(\$\('\[data-agree\]'\) as HTMLInputElement\)\.checked === true, termsVersion: root\.dataset\.termsVersion \|\| '',/);
  assert.match(page, /if \(res\.error === 'terms_changed'\)/);
  const stamp = read('integrations/build-stamp.mjs');
  assert.match(stamp, /joinOnline: isJoinOnlineBuildNode\(\), termsVersion: await termsVersion\(\),/);
});

test('byte-identical (ruling D): the email\'s key terms are the page box\'s text for the same plan, add-ons, site flag and clock', async () => {
  const now = new Date('2026-12-19T15:00:00Z');
  for (const testSite of [false, true]) {
    for (const chosen of [[], PLAN.addons]) {
      // The page renders keyTerms(p, { groupPlans, chosen, testSite: preview }) into the box (join.astro renderKeyTerms);
      // the Worker builds keyTerms(plan, { groupPlans, chosen, testSite }) and sends memberEmailText of it. One function.
      const page = F.keyTerms(PLAN, { groupPlans: [], chosen, testSite, now });
      const server = F.keyTerms(PLAN, { groupPlans: [], chosen, testSite, now });
      const pageText = F.keyTermsText(page);
      assert.equal(F.memberEmailText(server).split('\n\n')[0], pageText);
      assert.deepEqual(pageText.split('\n').slice(1), [...page.rows.map(([a, b, c]) => `${a}: ${b}${c ? ` (${c})` : ''}`), ...page.items.map((t) => `- ${t}`)]);
    }
  }
});

test('approved breaks (2026-12-19), made in keyTerms: the dues sentence its own item after the fees; page box items equal the email\'s "- " lines for the reference plans on both builds', () => {
  for (const testSite of [false, true]) {
    // The words are counsel's line exactly: the two items joined with one space.
    const [fees, dues] = F.otherFeesItems(testSite);
    assert.equal(`${fees} ${dues}`, F.otherFeesLine(testSite));
    assert.equal(dues, 'Your dues can also go up at renewal or if sales tax rises.');
    assert.ok(fees.startsWith('Other fees, only if they apply: ') && fees.endsWith(' without a pass.'));
    for (const p of F.REF_PLANS) {
      const kt = F.keyTerms(p, { testSite, now: F.REF_NOW });
      // The page renders exactly kt.items, one <li> each (join.astro renderKeyTerms); the email's "- " lines are the same.
      const emailItems = F.memberEmailText(kt).split('\n\n')[0].split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
      assert.deepEqual(emailItems, kt.items, `${p.planId} ${testSite}`);
      assert.deepEqual(kt.items.slice(-2), [fees, dues]);
      assert.equal(F.memberEmailText(kt).split('\n').filter((l) => l === `- ${dues}`).length, 1);
    }
  }
  // The page shows each fee on its own line, as the email does: line breaks only (every word and ";" kept).
  const page = read('src/pages/join.astro');
  assert.ok(page.includes('<ul>${kt.items.map((t: string) => `<li>${ktItem(t)}</li>`).join(\'\')}</ul>'));
  assert.ok(page.includes("return parts.map((p, i) => `<span class=\"kt-line\">${esc(p)}${i < parts.length - 1 ? ';' : ''}</span>`).join('');"));
  assert.match(page, /\.join-page \.keyterms \.kt-line \{ display: block; \}/);
});

test('site flag: the page uses its build\'s preview, the Worker JOIN_PREVIEW; both false on the real site, true on the test site', async () => {
  const page = read('src/pages/join.astro');
  assert.match(page, /const preview = isTestSiteBuild\(\);/);
  assert.match(page, /data-preview=\{preview \? '1' : ''\}/);
  assert.match(page, /const preview = root\.dataset\.preview === '1';/);
  const { testSiteBuild } = await import('../src/lib/build-mode.mjs');
  assert.equal(testSiteBuild(undefined), false);   // the real-site build: no PUBLIC_PREVIEW
  assert.equal(testSiteBuild('1'), true);          // the test-site build
  // Real site: deploy-live.py refuses JOIN_PREVIEW anywhere (SANDBOX_NAMES) and never binds it; test site: set "true".
  const live = read('deploy/deploy-live.py');
  assert.match(live, /SANDBOX_NAMES = \([^)]*'JOIN_PREVIEW'/);
  assert.equal(/'name': 'JOIN_PREVIEW'/.test(live), false);
  const prev = read('deploy/deploy-preview.py');
  assert.match(prev, /\{'type': 'plain_text', 'name': 'JOIN_PREVIEW', 'text': 'true'\}/);
});

test('member email send: to the member only, counsel\'s subject, [TEST] on the test site, nothing without a key', async () => {
  const { sendMemberConfirm, alertStaff } = await import('../server/joinstore.js');
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200 }; };
  try {
    const kt = F.keyTerms(PLAN, { testSite: true, now: new Date('2026-12-19T15:00:00Z') });
    const member = { firstName: 'Mary', lastName: 'Jones', email: 'mary@example.com', cellPhone: '3135550100' };
    const text = F.memberEmailText(kt);
    assert.deepEqual(await sendMemberConfirm({ LEAD_RESEND_API_KEY: 'k', JOIN_PREVIEW: 'true' }, { to: member.email, text }), { sent: 1, status: 200 });
    assert.deepEqual(sent[0].body.to, ['mary@example.com']);
    assert.equal(sent[0].body.subject, `[TEST] ${F.MEMBER_EMAIL_SUBJECT}`);
    assert.equal(sent[0].body.text, text);
    assert.ok(sent[0].body.text.includes('$[late]'));   // test site: placeholders
    assert.equal(sent[0].body.from, 'HYPE Website <onboarding@resend.dev>');   // the test site's own sender
    const real = { LEAD_RESEND_API_KEY: 'k', LEAD_FROM: 'HYPE Athletics <join@hypeathletics.org>' };
    await sendMemberConfirm(real, { to: member.email, text: F.memberEmailText(F.keyTerms(PLAN, { testSite: false })) });
    assert.equal(sent[1].body.subject, F.MEMBER_EMAIL_SUBJECT);
    assert.equal(sent[1].body.from, 'HYPE Athletics <join@hypeathletics.org>');
    assert.ok(!sent[1].body.text.includes('[late]'));
    assert.deepEqual(await sendMemberConfirm({}, { to: member.email, text }), { sent: 0, status: 0 });
    assert.deepEqual(await sendMemberConfirm(real, { to: '', text }), { sent: 0, status: 0 });
    assert.deepEqual(await sendMemberConfirm({ LEAD_RESEND_API_KEY: 'k' }, { to: member.email, text }), { sent: 0, status: 0 });   // no fallback sender on the real site
    assert.equal(sent.length, 2);
    // Staff alert: counsel's sentence on a sale only.
    const env = { LEAD_RESEND_API_KEY: 'k', JOIN_ALERT_TO: 'staff@example.com' };
    await alertStaff(env, { state: 'created', club: '9554', clubName: 'Dearborn Heights', planName: 'P', member, tx: 'x'.repeat(32) });
    assert.ok(sent[2].body.text.startsWith(`New online membership. Please match it in ABC.\n${F.STAFF_SIGN_LINE}\nClub: `));
    await alertStaff(env, { state: 'check', club: '9554', clubName: 'Dearborn Heights', planName: 'P', member, tx: 'x'.repeat(32) });
    assert.ok(!sent[3].body.text.includes(F.STAFF_SIGN_LINE));
  } finally { globalThis.fetch = realFetch; }
});
