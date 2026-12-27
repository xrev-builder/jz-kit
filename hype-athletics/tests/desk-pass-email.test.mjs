// The front desk pass emailed to the person (Jamal, 2026-12-27), behind DESK_PASS_EMAIL. The words are passed
// by the legal reviewer as written (2026-12-27) and pinned here. When it is sent, saved and
// skipped is in tests/join.test.mjs (the pass endpoint).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAMILY_BRING_LINE } from '../server/join-flow.mjs';
import { deskPassEmailText, deskPassEmailHtml, sendDeskPassEmail, DESK_PASS_SUBJECT, CLUB_MAPS, EMAIL_CLUBS, REPLY_FALLBACK } from '../server/joinstore.js';

const ARGS = { email: 'mary@example.com', club: '9554', firstName: 'Mary', lastName: 'Jones', planName: 'Individual · Month to month', due: '$139' };
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const visible = (html) => decode(html.replace(/<head>[\s\S]*?<\/head>/i, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

test('pass email: the words, both gyms, plain text', () => {
  assert.equal(DESK_PASS_SUBJECT, 'Your HYPE front desk pass');
  assert.equal(deskPassEmailText(ARGS), [
    'Hi Mary,', '',
    "You're almost in. Show this at the HYPE Dearborn Heights front desk and we'll finish your membership.", '',
    'Name: Mary Jones', 'Gym: HYPE Dearborn Heights', 'Plan: Individual · Month to month', 'Due at sign-up: $139', '',
    'Nothing has been charged. Your membership starts when you pay at the front desk.', '',
    'Bring a photo ID.', '',
    'HYPE Dearborn Heights', '23302 W. Warren Ave., Dearborn Heights, MI 48127', '(313) 436-0043', `Directions: ${CLUB_MAPS['9554']}`,
  ].join('\n'));
  const wayne = deskPassEmailText({ ...ARGS, club: '9553' });
  for (const s of ['Show this at the HYPE Wayne front desk', 'Gym: HYPE Wayne', '4635 Howe Rd., Wayne, MI 48184', '(734) 721-7400', CLUB_MAPS['9553']]) assert.ok(wayne.includes(s), s);
  // The directions links are the site's own, one per gym.
  const site = readFileSync(new URL('../src/data/site.ts', import.meta.url), 'utf8');
  assert.deepEqual(Object.keys(CLUB_MAPS).sort(), Object.keys(EMAIL_CLUBS).sort());
  for (const u of Object.values(CLUB_MAPS)) assert.ok(site.includes(`mapsUrl: '${u}'`), u);
});

test('pass email HTML: the same words in the same order; the logo is the only picture; the phone and Directions are links; dark mode; 600 px', () => {
  for (const club of ['9554', '9553']) {
    const html = deskPassEmailHtml({ ...ARGS, club }, { SITE_URL: 'https://hypeathletics.org' });
    const c = EMAIL_CLUBS[club];
    // The text's "Label: value" lines are a table, and its link a button above the address.
    assert.equal(visible(html), [`Hi Mary, You're almost in. Show this at the ${c.name} front desk and we'll finish your membership.`,
      `Name Mary Jones Gym ${c.name} Plan Individual · Month to month Due at sign-up $139`,
      'Nothing has been charged. Your membership starts when you pay at the front desk. Bring a photo ID. Directions',
      `${c.name} ${c.street}, ${c.city}, ${c.region} ${c.zip} ${c.phone}`].join(' '));
    assert.deepEqual([...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1]), ['https://hypeathletics.org/email/logo.png']);
    assert.deepEqual([...html.matchAll(/\shref="([^"]*)"/g)].map((m) => decode(m[1])), [CLUB_MAPS[club], `tel:${c.phoneHref}`]);
    assert.match(html, /@media \(prefers-color-scheme: dark\)/);
    assert.match(html, /width="600"[^>]*style="width:100%;max-width:600px;/);
    assert.ok(!/<script|<form|<iframe|<link\b|url\(/i.test(html));
  }
});

test('pass email, Couple and Family: the others by name, never an age; a Family pass says what to bring (one place: FAMILY_BRING_LINE)', () => {
  const others = [{ firstName: 'Ann', lastName: 'Smith', age: 35 }, { firstName: 'Sam', lastName: 'Jones', age: 9 }];
  const couple = deskPassEmailText({ ...ARGS, others: others.slice(0, 1) });
  assert.ok(couple.includes('Name: Mary Jones\nAlso on this membership: Ann Smith\nGym: ') && couple.includes('\nBring a photo ID.\n'));
  const fam = { ...ARGS, others, family: true };
  for (const s of [deskPassEmailText(fam), visible(deskPassEmailHtml(fam, {}))]) {
    assert.ok(s.includes('Ann Smith, Sam Jones') && s.includes(FAMILY_BRING_LINE), s);
    // Nobody's age, and nobody called an adult or a child: checked on the email without the what-to-bring line, whose own
    // words are "each adult" and "each child".
    const rest = s.replace(FAMILY_BRING_LINE, '');
    assert.equal(/\bage\b|child|adult|\b(35|9)\b/i.test(rest), false, rest);
    assert.equal(s.includes('Bring a photo ID.'), false);
  }
});

test('pass email: what a person typed is escaped', () => {
  const html = deskPassEmailHtml({ ...ARGS, firstName: '<img src=x onerror=1>', lastName: '"O\'Brien" & Co', planName: '<b>P</b>' }, {});
  assert.equal((html.match(/<img\b/g) || []).length, 1);
  assert.ok(html.includes('&lt;img src=x onerror=1&gt;') && html.includes('&quot;O&#39;Brien&quot; &amp; Co') && html.includes('&lt;b&gt;P&lt;/b&gt;'));
});

test('pass email: to the person, from LEAD_FROM, replies to info@; no key, sender or address sends nothing; a failure never throws', async () => {
  const real = globalThis.fetch; const sent = [];
  const env = { LEAD_RESEND_API_KEY: 'k', LEAD_FROM: 'HYPE Athletics <info@hypeathletics.org>', SITE_URL: 'https://hypeathletics.org' };
  try {
    globalThis.fetch = async (u, init) => { sent.push(JSON.parse(init.body)); return { ok: true, status: 200 }; };
    assert.deepEqual(await sendDeskPassEmail(env, ARGS), { sent: 1, status: 200 });
    assert.deepEqual([sent[0].from, sent[0].to, sent[0].reply_to, sent[0].subject], [env.LEAD_FROM, ['mary@example.com'], REPLY_FALLBACK, DESK_PASS_SUBJECT]);
    assert.equal(REPLY_FALLBACK, 'info@hypeathletics.org');
    assert.deepEqual([sent[0].text, sent[0].html], [deskPassEmailText(ARGS), deskPassEmailHtml(ARGS, env)]);
    await sendDeskPassEmail({ ...env, JOIN_PREVIEW: 'true' }, ARGS);
    assert.equal(sent[1].subject, `[TEST] ${DESK_PASS_SUBJECT}`);
    for (const [e, a] of [[{ ...env, LEAD_RESEND_API_KEY: '' }, ARGS], [{ ...env, LEAD_FROM: '' }, ARGS], [env, { ...ARGS, email: '' }], [env, { ...ARGS, club: '9003' }]]) assert.deepEqual(await sendDeskPassEmail(e, a), { sent: 0, status: 0 });
    assert.equal(sent.length, 2);
    globalThis.fetch = async () => ({ ok: false, status: 422 });
    assert.deepEqual(await sendDeskPassEmail(env, ARGS), { sent: 0, status: 422 });
    globalThis.fetch = async () => { throw new Error('network'); };
    assert.deepEqual(await sendDeskPassEmail(env, ARGS), { sent: 0, status: 0 });
  } finally { globalThis.fetch = real; }
});
