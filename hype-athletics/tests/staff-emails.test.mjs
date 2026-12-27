// Every staff email about a person on one HYPE design (Jamal, 2026-12-27: "to all of us staff is professional and branded
// properly"): the front desk pass alert, and the tour, rental, insurance and New Year waitlist alerts. Recipients and
// reply_to are tested in tests/join.test.mjs and tests/lead.test.mjs; they did not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertEmail } from '../server/lead.js';
import { deskPassAlertHtml, deskPassAlertLines } from '../server/joinstore.js';

const ENV = { SITE_URL: 'https://hypeathletics.org' };
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const visible = (html) => decode(html.replace(/<head>[\s\S]*?<\/head>/i, ' ').replace(/<wbr>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const hrefs = (html) => [...html.matchAll(/\shref="([^"]*)"/g)].map((m) => decode(m[1]));

const PASS = { clubName: 'Wayne', planName: 'Couple · 12 months', due: '$110', member: { firstName: 'Mary', lastName: 'Jones', email: 'mary@example.com', cellPhone: '3135550100' }, submitted: 'Dec 27, 2026, 2:05 PM', abc: 'noted' };
const P = { name: 'Mary Jones', phone: '313-555-0100', email: 'mary@example.com' };
const LEADS = {
  tour: { kind: 'tour', ...P, location: 'dearborn-heights', when: 'Evening' },
  rental: { kind: 'rental', ...P, location: 'wayne', eventType: 'Birthday party', date: '2027-01-16', guests: '40', time: '2 PM to 5 PM', message: 'Two lines\nof text' },
  insurance: { kind: 'insurance', name: 'Mary', phone: P.phone, insurer: 'SilverSneakers' },
  waitlist: { kind: 'newyear-waitlist', name: P.name, email: P.email, option: 'Couple', location: 'dearborn-heights' },
};
const SRC = { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'winter', landing_page: '/' };

test('staff emails: the same frame on all of them: the logo on black, the name, dark mode, 600 px, no tracking', () => {
  const all = [deskPassAlertHtml(PASS, ENV), ...Object.values(LEADS).map((l) => alertEmail(l, SRC, ENV).html)];
  const frame = (h) => h.slice(0, h.indexOf('</td></tr>\n<tr><td'));   // everything down to the end of the logo row
  for (const h of all) {
    assert.equal(frame(h), frame(all[0]));
    assert.deepEqual([...h.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1]), ['https://hypeathletics.org/email/logo.png']);
    assert.match(h, /@media \(prefers-color-scheme: dark\)/);
    assert.match(h, /max-width:600px/);
    assert.match(h, /font:700 26px[^>]*>Mary/);
    assert.ok(!/<script|<form|<iframe|<link\b|url\(/i.test(h));
    for (const u of hrefs(h)) assert.match(u, /^(tel:|sms:)\+13135550100$|^mailto:mary@example\.com$/);
  }
});

test('pass alert: what happened and what to do, the person, every line of the plain text; the phone and email are links', () => {
  const h = deskPassAlertHtml(PASS, ENV);
  const v = visible(h);
  assert.ok(v.startsWith('Online sign-up Mary Jones Someone asked to join online and will pay at the front desk. Nobody has been charged. Please call them. Call (313) 555-0100 Email'), v);
  for (const l of deskPassAlertLines(PASS).slice(1, -1)) {
    const [, label, value] = /^([^:]+): (.*)$/.exec(l);
    if (label === 'Name') continue;   // the heading
    assert.ok(v.includes(`${label} ${label === 'Mobile' ? '(313) 555-0100' : value}`), l);
  }
  assert.ok(v.endsWith('Reply to this email to write to them.'));
  assert.deepEqual(hrefs(h), ['tel:+13135550100', 'mailto:mary@example.com', 'mailto:mary@example.com', 'tel:+13135550100']);
  assert.ok(!v.includes('TEST'));
  assert.ok(visible(deskPassAlertHtml(PASS, { ...ENV, JOIN_PREVIEW: 'true' })).startsWith('TEST from the preview site.'));
});

test('form alerts: each says what happened, where, and what to do next; the details; where they came from', () => {
  const say = {
    tour: 'Tour request Mary Jones They asked for a tour at HYPE Dearborn Heights. Please call them to set a time.',
    rental: 'Rental inquiry Mary Jones They asked about renting space at HYPE Wayne. Please reply with availability and pricing.',
    insurance: 'Insurance check Mary They asked if their insurance or fitness program covers a membership. Please call them to confirm their coverage.',
    waitlist: 'New Year waitlist Mary Jones They joined the New Year special waitlist at HYPE Dearborn Heights. Please email them when the New Year special opens.',
  };
  for (const [k, lead] of Object.entries(LEADS)) {
    const { html, text } = alertEmail(lead, SRC, ENV);
    const v = visible(html);
    assert.ok(v.startsWith(say[k]), `${k}: ${v.slice(0, 220)}`);
    assert.match(v, /Where they came from Source google \/ cpc Campaign winter First page seen \//);
    // Whatever the plain text lists, the HTML shows.
    for (const l of text.split('\n').filter((x) => /^[A-Z][^:]*: /.test(x) && !x.startsWith('Where they'))) assert.ok(v.includes(l.slice(l.indexOf(': ') + 2)), `${k}: ${l}`);
  }
  const rental = alertEmail(LEADS.rental, {}, ENV).html;
  assert.ok(visible(rental).includes('Gym HYPE Wayne Event type Birthday party Preferred date 2027-01-16 Guests or players 40 Start and end time 2 PM to 5 PM'));
  // No phone: no call or text button. No email: no email button, and the note says to call.
  assert.deepEqual(hrefs(alertEmail(LEADS.waitlist, {}, ENV).html), ['mailto:mary@example.com', 'mailto:mary@example.com']);
  const ins = alertEmail(LEADS.insurance, {}, ENV);
  assert.deepEqual(hrefs(ins.html), ['tel:+13135550100', 'sms:+13135550100', 'tel:+13135550100']);
  assert.ok(visible(ins.html).endsWith('They left no email address, so please call.'));
  // Belle Isle keeps its own name; a test-site lead says so, in the subject too.
  assert.ok(visible(alertEmail({ ...LEADS.rental, location: 'belle-isle' }, {}, ENV).html).includes('renting space at Belle Isle.'));
  const t = alertEmail(LEADS.tour, {}, { ...ENV, LEAD_TEST: 'true' });
  assert.ok(t.subject.startsWith('[TEST] ') && visible(t.html).startsWith('TEST from the preview site.'));
});

test('an email address in the table may wrap after its "@" only as a layout hint: the address and its link are whole', () => {
  for (const h of [deskPassAlertHtml(PASS, ENV), alertEmail(LEADS.tour, SRC, ENV).html]) {
    assert.equal((h.match(/<wbr>/g) || []).length, 1);
    assert.match(h, /href="mailto:mary@example\.com" class="hx-tx" style="[^"]*font-size:14px;">mary@<wbr>example\.com<\/a>/);
  }
});

test('scripts/render-join-emails.mjs writes every email to files and sends nothing', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, readFileSync, readdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os'); const { join } = await import('node:path'); const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/render-join-emails.mjs', import.meta.url));
  assert.equal(/\bfetch\(|sendDeskPassEmail|sendMemberConfirm|alertStaff|alertDeskPass|handleLead/.test(readFileSync(script, 'utf8')), false, 'nothing that sends');
  const out = mkdtempSync(join(tmpdir(), 'hype-emails-'));
  try {
    const r = spawnSync(process.execPath, [script, out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const files = readdirSync(out);
    for (const n of ['customer-front-desk-pass-dearborn-heights', 'customer-front-desk-pass-wayne', 'staff-front-desk-pass-dearborn-heights', 'staff-front-desk-pass-wayne', 'staff-tour', 'staff-rental', 'staff-insurance', 'staff-waitlist', 'member-real-wayne', 'staff-created']) {
      assert.ok(files.includes(`${n}.html`) && files.includes(`${n}.txt`), n);
      assert.match(readFileSync(join(out, `${n}.html`), 'utf8'), /^<!doctype html>[\s\S]*\/email\/logo\.png[\s\S]*<\/html>$/, n);
    }
    assert.match(readFileSync(join(out, 'index.txt'), 'utf8'), /customer-front-desk-pass-wayne: Your HYPE front desk pass/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('staff emails: what a person typed is escaped and never becomes a link of its own', () => {
  const evil = { kind: 'rental', name: '<script>x</script>', phone: '3135550100', email: 'a"onclick=x@example.com', location: 'wayne', message: '<a href="https://evil.example">hi</a> & "q"' };
  const h = alertEmail(evil, { utm_campaign: '<img src=x>' }, ENV).html;
  assert.ok(!/<script|evil\.example">/i.test(h));
  assert.equal((h.match(/<img\b/g) || []).length, 1);
  assert.deepEqual(hrefs(h), ['tel:+13135550100', 'sms:+13135550100', 'tel:+13135550100']);   // that address is not one: no mailto
  const p = deskPassAlertHtml({ ...PASS, planName: '<b>x</b>', member: { ...PASS.member, firstName: '"<i>' } }, ENV);
  assert.ok(p.includes('&lt;b&gt;x&lt;/b&gt;') && p.includes('&quot;&lt;i&gt;'));
});
