// The checkout's two emails as HYPE-branded HTML (Jamal, 2026-12-19 18:00: "The emails look very ugly. Make them more
// aesthetically pleasing and hype branded."). Layout only: the plain part is byte for byte the old text, and the HTML's
// visible text is that same text (tags stripped, spaces normalised; "- " list markers shown as bullets), plus only the
// member email's gym footer. A retry sends the same pair. server/joinstore.js; scripts/render-join-emails.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as F from '../server/join-flow.mjs';
import { memberEmailHtml, staffAlertHtml, staffAlertLines, memberEmailFooterText, EMAIL_CLUBS, emailSite, sendMemberConfirm, alertStaff } from '../server/joinstore.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-19T15:00:00Z');
// The sample plan tests/sign-in-store.test.mjs uses (a test fixture, not a HYPE price).
const PLAN = {
  name: 'Individual - Month to Month', planId: 'p1', termMonths: 0, addons: [{ name: 'Locker', amount: 1000, recurring: true }],
  dueToday: { total: 13900, lines: [{ name: 'Enrollment Fee', total: 7000 }, { name: 'First Month Dues', total: 6900 }] },
  dues: [{ amount: 6900, payments: '0', firstDue: '01/16/2027' }], firstDueDate: '01/16/2027', fees: [],
};
const MEMBER = { firstName: 'Mary', lastName: 'Jones', email: 'mary@example.com', cellPhone: '3135550100' };

// What a reader sees: no <head>, no comments, tags gone, entities decoded, whitespace collapsed.
const visible = (html) => html.replace(/<head>[\s\S]*?<\/head>/i, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
// The plain text as a reader sees the layout: "- " list markers become bullets; nothing else changes.
const asLaid = (text) => text.split('\n').map((l) => l.replace(/^- /, '')).join(' ').replace(/\s+/g, ' ').trim();

const texts = () => {
  const out = [];
  for (const testSite of [false, true]) for (const chosen of [[], PLAN.addons]) {
    out.push({ testSite, text: F.memberEmailText(F.keyTerms(PLAN, { testSite, chosen, now: NOW })) });
  }
  return out;
};

test('member email HTML: its visible text is the stored text word for word, then only the gym footer', () => {
  for (const { text } of texts()) {
    for (const club of ['9554', '9553', '9003', undefined]) {
      const html = memberEmailHtml(text, { club, env: {} });
      const foot = memberEmailFooterText(club);
      assert.equal(visible(html), asLaid(text) + (foot ? ` ${foot}` : ''), `club ${club}`);
    }
  }
  assert.equal(memberEmailFooterText('9554'), 'HYPE Dearborn Heights · 23302 W. Warren Ave., Dearborn Heights, MI 48127 · (313) 436-0043');
  assert.equal(memberEmailFooterText('9553'), 'HYPE Wayne · 4635 Howe Rd., Wayne, MI 48184 · (734) 721-7400');
  assert.equal(memberEmailFooterText('9003'), '');   // the sandbox: no footer
  // A text it does not recognise still shows every line, in order (never dropped).
  const odd = 'Key terms\nSomething new\n- an item\n\nA closing line';
  assert.equal(visible(memberEmailHtml(odd, { club: '9554' })), `${asLaid(odd)} ${memberEmailFooterText('9554')}`);
});

test('member email HTML: Today set apart, the next step in its own panel, the held items only on the test site', () => {
  const real = F.memberEmailText(F.keyTerms(PLAN, { testSite: false, now: NOW }));
  const testText = F.memberEmailText(F.keyTerms(PLAN, { testSite: true, now: NOW }));
  const h = memberEmailHtml(real, { club: '9554' });
  assert.match(h, /class="hx-line hx-today"[^>]*background:#fdecef/);
  assert.match(h, />Today:<\/td><td class="hx-tx" align="right" style="font:700 30px/);
  // "Next step:" bold and inline, opening the same paragraph (never split off as a heading).
  assert.match(h, /class="hx-pn"[\s\S]*<div class="hx-tx"[^>]*><b style="[^"]*">Next step:<\/b> bring a photo ID/);
  assert.equal((h.match(/Next step:/g) || []).length, 1);
  assert.ok(!visible(h).includes('[late]'));
  assert.ok(visible(memberEmailHtml(testText, { club: '9554' })).includes('$[late] if a payment is more than 10 days late; $[returned] for a returned payment'));
});

test('both emails: one image (the logo from SITE_URL, on a black band), no tracking, no third-party links; dark mode; 600 px', () => {
  const text = F.memberEmailText(F.keyTerms(PLAN, { testSite: false, now: NOW }));
  const lines = staffAlertLines({ state: 'created', club: '9554', clubName: 'Dearborn Heights', planName: 'P', member: MEMBER, tx: 'x'.repeat(32), sourceLabel: 'Google Ads' });
  for (const env of [{ SITE_URL: 'https://hypeathletics.org' }, { SITE_URL: 'https://hypeathletics.xrev.co/' }, {}]) {
    const site = emailSite(env);
    for (const html of [memberEmailHtml(text, { club: '9554', env }), staffAlertHtml(lines, env)]) {
      const srcs = [...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1]);
      assert.deepEqual(srcs, [`${site}/email/logo.png`]);
      assert.equal((html.match(/<img\b/g) || []).length, 1);
      assert.match(html, /<td style="background:#0a0a0a;[^"]*"><img src="[^"]*\/email\/logo\.png" width="118" alt="HYPE Athletics"/);
      const hrefs = [...html.matchAll(/\shref="([^"]*)"/g)].map((m) => m[1]);
      for (const h of hrefs) assert.match(h, /^tel:\+1\d{10}$/, h);
      assert.ok(!/url\(|@import|<script|<link\b|<iframe|<form/i.test(html));
      assert.match(html, /@media \(prefers-color-scheme: dark\)/);
      assert.match(html, /<meta name="color-scheme" content="light dark">/);
      assert.match(html, /width="600"[^>]*style="width:100%;max-width:600px;/);
    }
  }
  assert.equal(emailSite({ SITE_URL: 'javascript:alert(1)' }), 'https://hypeathletics.org');
  assert.equal(emailSite({ SITE_URL: 'http://plain.example' }), 'https://hypeathletics.org');
});

test('EMAIL_CLUBS is the site\'s own club data (src/data/site.ts) and the confirmation page\'s "HYPE <gym>" naming', () => {
  const site = read('src/data/site.ts');
  for (const c of Object.values(EMAIL_CLUBS)) {
    assert.ok(site.includes(`street: '${c.street}',`), c.street);
    assert.ok(site.includes(`city: '${c.city}', region: '${c.region}', zip: '${c.zip}',`), c.city);
    assert.ok(site.includes(`phone: '${c.phone}', phoneHref: '${c.phoneHref}',`), c.phone);
  }
  assert.deepEqual(Object.keys(EMAIL_CLUBS).sort(), ['9553', '9554']);   // integer-like keys list in number order
  assert.equal(EMAIL_CLUBS['9554'].name, 'HYPE Dearborn Heights');
  assert.equal(EMAIL_CLUBS['9553'].name, 'HYPE Wayne');
});

test('staff alert HTML: every line in order, nothing added; the plain part is unchanged', () => {
  const base = { club: '9554', clubName: 'Dearborn Heights', planName: 'Individual - Month to Month', member: MEMBER, tx: 'abcdefgh12345678', sourceLabel: 'Google Ads', heard: 'Friend or family' };
  for (const extra of [{ state: 'created' }, { state: 'created', confirmFailed: true, similar: 2 }, { state: 'check', code: '409' }, { state: 'confirm_failed' }, { state: 'recon_none' }]) {
    const lines = staffAlertLines({ ...base, ...extra });
    assert.equal(visible(staffAlertHtml(lines, {})), lines.join(' ').replace(/\s+/g, ' ').trim(), extra.state);
  }
  const created = staffAlertLines({ ...base, state: 'created' });
  assert.deepEqual(created, [
    'New online membership. Please match it in ABC.', F.STAFF_SIGN_LINE, 'Club: Dearborn Heights (9554)', 'Plan: Individual - Month to Month',
    'Name: Mary Jones', 'Email: mary@example.com', 'Mobile: 3135550100', 'Came from: Google Ads', 'Heard about us: Friend or family', 'Pay Page reference: 12345678',
  ]);
});

test('sending: multipart, the text part byte for byte, the HTML from it; the sale and a retry send the same pair', async () => {
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, status: 200 }; };
  try {
    const real = { LEAD_RESEND_API_KEY: 'k', LEAD_FROM: 'HYPE Athletics <join@hypeathletics.org>', SITE_URL: 'https://hypeathletics.org' };
    const text = F.memberEmailText(F.keyTerms(PLAN, { testSite: false, now: NOW }));
    // The sale (join.js: text: terms.emailText, club) and the retry (text: row.confirm_text, club: row.club): same inputs.
    await sendMemberConfirm(real, { to: MEMBER.email, text, club: '9554' });
    await sendMemberConfirm(real, { to: MEMBER.email, text: String(text), club: '9554' });
    assert.equal(sent[0].text, text);
    assert.equal(sent[0].html, memberEmailHtml(text, { club: '9554', env: real }));
    assert.deepEqual(sent[1], sent[0]);
    assert.equal(sent[0].subject, F.MEMBER_EMAIL_SUBJECT);
    // Test site: [TEST] subject as before, held items in both parts.
    const tEnv = { LEAD_RESEND_API_KEY: 'k', JOIN_PREVIEW: 'true' };
    const tText = F.memberEmailText(F.keyTerms(PLAN, { testSite: true, now: NOW }));
    await sendMemberConfirm(tEnv, { to: MEMBER.email, text: tText, club: '9553' });
    assert.equal(sent[2].subject, `[TEST] ${F.MEMBER_EMAIL_SUBJECT}`);
    assert.equal(sent[2].text, tText);
    assert.ok(sent[2].html.includes('$[late]'));
    // Staff alert: text exactly the lines, HTML from them.
    const env = { LEAD_RESEND_API_KEY: 'k', JOIN_ALERT_TO: 'staff@example.com', JOIN_PREVIEW: 'true' };
    const args = { state: 'created', club: '9554', clubName: 'Dearborn Heights', planName: 'P', member: MEMBER, tx: 'x'.repeat(32) };
    await alertStaff(env, args);
    assert.equal(sent[3].subject, '[TEST] Online sign-up: created');
    assert.equal(sent[3].text, staffAlertLines(args).join('\n'));
    assert.equal(sent[3].html, staffAlertHtml(staffAlertLines(args), env));
  } finally { globalThis.fetch = realFetch; }
  // Both call sites pass the club: the sale's, and the retry's from the row (unsentConfirms selects club).
  const join = read('server/join.js');
  assert.match(join, /sendMemberConfirm\(env, \{ to: v\.member\.email, text: terms\.emailText, club \}\)/);
  assert.match(join, /sendMemberConfirm\(env, \{ to: row\.email, text: row\.confirm_text, club: row\.club \}\)/);
  assert.match(read('server/joinstore.js'), /SELECT tx, club, plan_id, plan_name, first_name, last_name, email, phone, confirm_text, confirm_tries FROM join_attempts/);
});
