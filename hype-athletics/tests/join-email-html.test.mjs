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

// Round 2 (Jamal, 2026-12-19: "Don't make price the star of the show"): the email shows the action first, so the
// "Next step:" part of the text (from that paragraph to the end) comes before the part above it ("Key terms"). Inside
// each part the order is the text's own, word for word.
const parts = (text) => {
  const at = text.indexOf('\n\nNext step: ');
  return at < 0 ? { next: '', ref: text } : { next: text.slice(at + 2), ref: text.slice(0, at) };
};
const shown = (text, club) => { const { next, ref } = parts(text); return [asLaid(next), asLaid(ref), memberEmailFooterText(club)].filter(Boolean).join(' '); };
// Sentences (and the list's "; " pieces), as a sorted list: the same set whatever the order of the two parts.
const sentences = (s) => s.split(/(?<=[.;:]) /).map((x) => x.trim()).filter(Boolean).sort();
// The text as the builder will store it once the two owner-approved breaks are in: the first Next step sentence alone,
// and "Your dues can also go up..." as its own list item.
const withBreaks = (text, sep) => text.replace(/(\nNext step: [^.]*\.) /, `$1${sep}`).replace(/( without a pass\.) (Your dues )/, '$1\n- $2');

test('member email HTML: every word of the stored text, the Next step part first, each part in its own order, then only the gym footer', () => {
  for (const { text } of texts()) {
    const { next, ref } = parts(text);
    assert.ok(next.startsWith('Next step: ') && ref.startsWith('Key terms\n'));
    for (const club of ['9554', '9553', '9003', undefined]) {
      const html = memberEmailHtml(text, { club, env: {} });
      const foot = memberEmailFooterText(club);
      const v = visible(html);
      // The exact order inside each part, and nothing between, before or after them but the footer.
      assert.equal(v, shown(text, club), `club ${club}`);
      assert.ok(v.startsWith(asLaid(next)) && v.indexOf(asLaid(ref)) === asLaid(next).length + 1);
      // The same sentences, each worded exactly as stored: none added, dropped or changed.
      assert.deepEqual(sentences(v), sentences(asLaid(text) + (foot ? ` ${foot}` : '')), `club ${club}`);
    }
    // The owner-approved breaks, once they are in the stored text, give the very same email (either kind of break).
    for (const sep of ['\n', '\n\n']) {
      const broken = withBreaks(text, sep);
      assert.notEqual(broken, text);
      assert.equal(broken.split('\n').filter((l) => l.startsWith('- Your dues ')).length, 1);
      assert.equal(memberEmailHtml(broken, { club: '9554' }), memberEmailHtml(text, { club: '9554' }), JSON.stringify(sep));
    }
  }
  assert.equal(memberEmailFooterText('9554'), 'HYPE Dearborn Heights · 23302 W. Warren Ave., Dearborn Heights, MI 48127 · (313) 436-0043');
  assert.equal(memberEmailFooterText('9553'), 'HYPE Wayne · 4635 Howe Rd., Wayne, MI 48184 · (734) 721-7400');
  assert.equal(memberEmailFooterText('9003'), '');   // the sandbox: no footer
  // A text it does not recognise still shows every line, in order (never dropped).
  const odd = 'Key terms\nSomething new\n- an item\n\nA closing line';
  assert.equal(visible(memberEmailHtml(odd, { club: '9554' })), `${asLaid(odd)} ${memberEmailFooterText('9554')}`);
  // Lines after the Next step paragraph stay with it, in order; a short list item with one "; " is not split.
  const more = 'Key terms\nToday: $5\n- a; b. C\n\nNext step: do this\nThen that.\n\nAnd a last line';
  assert.equal(visible(memberEmailHtml(more, {})), 'Next step: do this Then that. And a last line Key terms Today: $5 a; b. C');
});

// Every font size the HTML sets, in px: the "font:" shorthand and any font-size (0 is the spacer cells).
const fontSizes = (html) => [...html.replace(/<head>[\s\S]*?<\/head>/i, '').matchAll(/font(?:-size)?:[^;"]*?(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));

test('member email HTML: the Next step lead line is the largest text; no amount is larger than body text or bold; held items only on the test site', () => {
  const real = F.memberEmailText(F.keyTerms(PLAN, { testSite: false, now: NOW }));
  const testText = F.memberEmailText(F.keyTerms(PLAN, { testSite: true, now: NOW }));
  const stored = 'Key terms\nToday: $0\n- Covers 5 months.\n\nNext step: bring a photo ID to the front desk. These are the terms.';
  for (const text of [real, testText, stored, withBreaks(real, '\n\n')]) {
    const h = memberEmailHtml(text, { club: '9554' });
    // The action first: right under the logo row, "Next step:" bold and inline, opening its own sentence (never split
    // off as a heading), beside the red rule; its first sentence alone is the lead line.
    assert.match(h, /logo\.png"[^>]*><\/td><\/tr>\n<tr><td [^>]*><table [^>]*><tr><td style="border-left:3px solid #e1062c;[^"]*"><div class="hx-tx" style="font:400 19px\/[^"]*"><b style="font-weight:700;">Next step:<\/b> bring a photo ID[^<.]*\.<\/div>/);
    assert.equal((h.match(/Next step:/g) || []).length, 1);
    assert.ok(h.indexOf('Next step:') < h.indexOf('>Key terms<'));
    // No element is larger than the lead line, and only the lead line is that size.
    const sizes = fontSizes(h);
    assert.equal(Math.max(...sizes), 19);
    assert.equal(sizes.filter((s) => s === 19).length, 1);
    // Everything from "Key terms" down (every amount is there) is at most body size (15 px), and no amount is bold.
    assert.ok(Math.max(...fontSizes(h.slice(h.indexOf('>Key terms<')))) <= 15);
    for (const el of h.matchAll(/<(b|strong|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/g)) assert.ok(!el[2].includes('$'), el[0]);
    // Each amount sits in an ordinary list line (14 px, regular weight): its own cell, or a fee line inside one.
    let amounts = 0;
    for (const cellHtml of h.matchAll(/<td\b([^>]*)>((?:(?!<\/td>)[\s\S])*\$(?:(?!<\/td>)[\s\S])*)<\/td>/g)) {
      if (/<table/.test(cellHtml[2])) continue;
      amounts += 1;
      assert.match(cellHtml[1], /class="hx-tx" style="padding:0 0 9px;font:400 14px\//, cellHtml[0]);
      assert.ok(!/font|<b\b|<strong/.test(cellHtml[2]), cellHtml[0]);
    }
    assert.ok(amounts >= 1);
    assert.equal(h.split('$').length, text.split('$').length);   // every amount of the text is in the email
    assert.ok(!/<h[1-6]\b/.test(h));
  }
  const h = memberEmailHtml(real, { club: '9554' });
  // "Today" and the dated row are ordinary lines of the list, the same markup as the "- " items.
  const cell = (t) => new RegExp(`<td class="hx-tx" style="padding:0 0 9px;font:400 14px/1\\.55 [^"]*">${t}</td>`);
  assert.match(h, cell('Today: \\$139 \\(\\$70 enrollment fee, \\$69 first month\\)'));
  assert.match(h, cell('Jan 16: \\$69 \\(then every month\\)'));
  assert.match(h, cell('You can cancel within 3 business days of signing for a full refund\\.'));
  // The fees one to a line, and the sentence after them as its own list item.
  assert.match(h, /<div style="padding-top:5px;">\$20 for each guest you let in without a pass\.<\/div><\/td><\/tr><tr><td width="16"[^>]*><div [^>]*><\/div><\/td><td class="hx-tx"[^>]*>Your dues can also go up at renewal or if sales tax rises\.<\/td>/);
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

// Technical reviewer, 2026-12-19: the staff alert carries what a member typed.
test('staff alert HTML: a member name and email with <script>, quotes and & are shown escaped, never as markup', () => {
  const evil = { firstName: '<script>alert(1)</script>', lastName: 'O\'Brien "Bo" & Sons', email: '"><script>x</script>\'&@example.com', cellPhone: '3135550100' };
  const lines = staffAlertLines({ state: 'created', club: '9554', clubName: 'Dearborn "Heights" <b>', planName: 'P & <i>Q</i>', member: evil, tx: 'x'.repeat(24) + '"<&\'abcd', sourceLabel: '<img src=x onerror=1>', heard: '"quoted" & \'single\'' });
  const html = staffAlertHtml(lines, { SITE_URL: 'https://hypeathletics.org' });
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&quot;Bo&quot;'));
  assert.ok(/O(&#39;|&#x27;)Brien/.test(html));
  assert.ok(html.includes('&amp; Sons'));
  assert.ok(html.includes('&quot;&gt;&lt;script&gt;x&lt;/script&gt;'));
  assert.ok(!/<script/i.test(html));
  assert.ok(!/<(b|i)>/.test(html));
  assert.equal((html.match(/<img\b/g) || []).length, 1);   // the logo only: the typed <img> is text
  assert.ok(!/onerror=1>/.test(html.replace(/&lt;img src=x onerror=1&gt;/g, '')));
  // No typed character sits raw inside a tag: every tag is one the template wrote (its attribute values have no ", < or > ).
  for (const tag of html.match(/<[^>]*>/g)) {
    assert.match(tag, /^<(!doctype html|\/?[a-z]+(\s+[a-z-]+="[^"<>]*")*\s*)>$/, tag);
    assert.ok(!/alert|Brien|Bo|Sons|example\.com|onerror|quoted|single/.test(tag), tag);
  }
  // Outside the tags, no raw quote or angle bracket is left (text nodes carry them only as entities).
  const textOnly = html.replace(/<head>[\s\S]*?<\/head>/i, '').replace(/<[^>]*>/g, '');
  assert.ok(!/["'<>]/.test(textOnly), 'raw quote or bracket in text');
  // Still every line, word for word.
  assert.equal(visible(html), lines.join(' ').replace(/\s+/g, ' ').trim());
  // The member email escapes its text the same way.
  const m = memberEmailHtml('Key terms\nToday: $<b>1</b> ("x" & \'y\')\n- <script>z</script>; a; b; "c"\n\nNext step: <i>go</i> & "sign"', { club: '9554' });
  assert.ok(!/<script|<i>|<b>1/.test(m));
  assert.ok(!/["'<>]/.test(m.replace(/<head>[\s\S]*?<\/head>/i, '').replace(/<[^>]*>/g, '')));
});

test('emailSite: only an https:// origin with no path, query or fragment; anything else is the default', () => {
  const D = 'https://hypeathletics.org';
  for (const bad of [
    'https://evil.example/path', 'https://evil.example/email/logo.png', 'https://evil.example?x=1', 'https://evil.example/?x=1', 'https://evil.example#f',
    'http://hypeathletics.org', 'javascript:alert(1)', 'https://a.example"onerror="x', "https://a.example'x", 'https://a.example"><script>', '', '   ', undefined, null,
    'https://user:pw@evil.example', 'https://a.example\nhttps://b.example', 'https://a.example b', '//a.example', 'https://', 'https:///', 'https://.', 'https://-a.example', 'https://a..example',
  ]) {
    assert.equal(emailSite({ SITE_URL: bad }), D, String(bad));
  }
  assert.equal(emailSite(undefined), D);
  assert.equal(emailSite({}), D);
  assert.equal(emailSite({ SITE_URL: 'https://hypeathletics.xrev.co' }), 'https://hypeathletics.xrev.co');
  assert.equal(emailSite({ SITE_URL: 'https://hypeathletics.xrev.co/' }), 'https://hypeathletics.xrev.co');   // a bare trailing slash is not a path
  assert.equal(emailSite({ SITE_URL: ' https://HypeAthletics.org ' }), 'https://HypeAthletics.org');
  // Whatever SITE_URL holds, the one src in each email is an https origin + /email/logo.png.
  for (const bad of ['https://a.example"onerror="x', 'javascript:alert(1)', 'https://evil.example/p?q#r']) {
    for (const html of [memberEmailHtml('Key terms\nToday: $0', { club: '9554', env: { SITE_URL: bad } }), staffAlertHtml(['Head', 'Name: A B'], { SITE_URL: bad })]) {
      assert.deepEqual([...html.matchAll(/\ssrc="([^"]*)"/g)].map((x) => x[1]), [`${D}/email/logo.png`]);
      assert.ok(!/onerror|javascript:|evil\.example/.test(html));
    }
  }
});
