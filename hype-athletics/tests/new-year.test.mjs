// New Year 2027 offer, against HYPE's own three Dearborn Heights plans as ABC showed them (read 2026-12-19 15:20 with
// ignorePlanAvailabilityWindow: they start 2027-01-01). Commit A (Chief of Staff, 2026-12-19): test site only; the
// real site stays off (Jamal: "leave the site as is right now"). Runs with the REAL OPEN_PLANS (own process, no seam).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePlan, promoState, promoSellable, waitlistState, sellablePlan, NEW_YEAR_2027, promoOn, priceOff, feeOff, freqOff, kindOff } from '../server/abc.js';
import { keyTerms, keyTermsText, money, planTitle } from '../server/join-flow.mjs';

const READ = JSON.parse(readFileSync(new URL('./fixtures/abc-new-year-2027-plans-2026-12-19.json', import.meta.url), 'utf8'));
const raw = (club, id) => READ.details[`${club}/${id}`].body.paymentPlan;
const IDS = { individual: '86b978b7a52b455ba107e73079407035', couple: 'ef304f42cc0b4625b3b9fa975a800458', family: 'dd8d6fef40904cbb8459b080a425391d' };
const DH = Object.values(IDS).map((id) => normalizePlan(raw('9554', id)));
const IN = '2027-01-05';
// The offer switched off and on, whatever the real switch says (the first test pins that one).
const OFF = { ...NEW_YEAR_2027, enabled: false };
const ON = { ...NEW_YEAR_2027, enabled: true };

test('switches: the real site is on (held for Jamal\'s go), the test site on; Dearborn Heights only; January 1 to 10, Detroit dates', async () => {
  // The three real-site switches always agree (privacy.astro's copy: tests/privacy-rules.test.mjs).
  assert.equal(NEW_YEAR_2027.enabled, true);
  assert.equal((await import('../src/data/new-year-banner.mjs')).NEW_YEAR_BANNER.realSiteEnabled, NEW_YEAR_2027.enabled);
  assert.ok(String(NEW_YEAR_2027.go || '').trim(), 'the go, or the line that waits for it');
  assert.equal(NEW_YEAR_2027.previewEnabled, true);
  assert.deepEqual(NEW_YEAR_2027.clubs, ['9554']);
  assert.deepEqual([NEW_YEAR_2027.start, NEW_YEAR_2027.end], ['2027-01-01', '2027-01-10']);
  assert.equal(promoOn(OFF), false);
  assert.equal(promoOn(OFF, { preview: true }), true);
  for (const notPreview of [undefined, {}, { preview: 'true' }, { preview: 1 }]) assert.equal(promoOn(OFF, notPreview), false, JSON.stringify(notPreview));
  assert.deepEqual(NEW_YEAR_2027.planIds['9554'], IDS);
  assert.deepEqual(NEW_YEAR_2027.planIds['9553'], {});
});

test('HYPE\'s three plans, as read: $27 enrollment plus the first month today, 11 more months, then ABC renews at $40 / $69 / $109', () => {
  assert.deepEqual(DH.map((p) => p.name), ['New Year Special - 2027', 'New Year Couple - 2027', 'New Year Family - 2027']);
  assert.deepEqual(DH.map((p) => p.dueToday.lines.map((l) => [l.name, l.total])),
    [[['Enrollment Fee', 2700], ['First Month Dues', 2700]], [['Enrollment Fee', 2700], ['First Month Dues', 6000]], [['Enrollment Fee', 2700], ['First Month Dues', 9900]]]);
  assert.deepEqual(DH.map((p) => p.dueToday.total), [5400, 8700, 12600]);
  assert.deepEqual(DH.map((p) => [p.dues[0].amount, p.dues[0].payments]), [[2700, '11'], [6000, '11'], [9900, '11']]);
  assert.deepEqual(DH.map((p) => [p.renewal.term, p.renewal.amount, p.renewal.frequency]),
    [['Auto Renew to Open', 4000, 'Monthly'], ['Auto Renew to Open', 6900, 'Monthly'], ['Auto Renew to Open', 10900, 'Monthly']]);
  assert.deepEqual(DH.map((p) => p.termMonths), [12, 12, 12]);
  // The flyer's amounts in the code are these: down = the Enrollment Fee, monthly = the first month and each month after.
  assert.deepEqual(NEW_YEAR_2027.offers['9554'].map((o) => [o.key, o.down, o.monthly]), [['individual', 2700, 2700], ['couple', 2700, 6000], ['family', 2700, 9900]]);
  // Counsel's fee, frequency and kind rules all pass as read.
  for (const p of DH) assert.deepEqual([feeOff(p), freqOff(p), kindOff(p)], [[], [], []], p.name);
});

test('front desk pass mode, January 1 to 10: Individual and Couple can be picked; Family stays at the desk (ABC allows 6 more people, the site\'s rule is 5); never by card, by name, at Wayne or outside the dates', () => {
  const desk = { deskPass: true, feeToday: IN };
  assert.deepEqual(DH.map((p) => p.additionalMembers), [0, 1, 6], 'ABC\'s own counts, read 2026-12-19');
  for (const day of ['2027-01-01', IN, '2027-01-10']) assert.deepEqual(promoSellable(DH, '9554', day, ON, desk).map((o) => o.key), ['individual', 'couple'], day);
  for (const day of ['2026-12-31', '2027-01-11']) assert.deepEqual(promoSellable(DH, '9554', day, ON, desk), [], day);
  for (const [key, name] of [['individual', 'Individual'], ['couple', 'Couple']]) {
    const p = sellablePlan(DH, IDS[key], '9554', IN, ON, desk);
    assert.deepEqual([p.planId, p.offerKey, p.offerName, planTitle(p)], [IDS[key], key, name, `${name}, New Year special`]);
    assert.deepEqual(p.fields.unknownRequired, [], `${key}: nothing the form can't collect`);
  }
  assert.equal(sellablePlan(DH, IDS.family, '9554', IN, ON, desk), null);
  // With ABC changed to 5 more people, Family joins them.
  const fam5 = normalizePlan({ ...raw('9554', IDS.family), additionalMembersAllowed: '5' });
  assert.equal(sellablePlan([DH[0], DH[1], fam5], IDS.family, '9554', IN, ON, desk).offerName, 'Family');
  // Never in card mode, switched off, at Wayne, or for a plan matched only by its name.
  for (const id of Object.values(IDS)) {
    assert.equal(sellablePlan(DH, id, '9554', IN, ON, { feeToday: IN }), null);
    assert.equal(sellablePlan(DH, id, '9554', IN, OFF, desk), null);
    assert.equal(sellablePlan(DH, id, '9553', IN, ON, desk), null);
    assert.equal(sellablePlan(DH, id, '9554', IN, { ...ON, planIds: { '9554': {}, '9553': {} } }, desk), null);
  }
  // An amount changed in ABC takes that plan off.
  const dearer = normalizePlan({ ...raw('9554', IDS.couple), schedules: [{ ...raw('9554', IDS.couple).schedules[0], scheduleAmount: '$61.00' }] });
  assert.equal(sellablePlan([DH[0], dearer], IDS.couple, '9554', IN, ON, desk), null);
});

test('test site, card mode, inside the dates: each offer matches its own plan, and none is sold', () => {
  const s = promoState(DH, '9554', IN, NEW_YEAR_2027, { preview: true });
  assert.equal(s.active, true);
  assert.deepEqual(s.offers.map((o) => [o.key, o.planId]), [['individual', IDS.individual], ['couple', IDS.couple], ['family', IDS.family]]);
  for (const id of Object.values(IDS)) {
    for (const day of [IN, '2026-12-19', '2026-12-31', '2027-01-11']) assert.equal(sellablePlan(DH, id, '9554', day, NEW_YEAR_2027, { preview: true }), null, `${id} ${day}`);
    for (const promo of [OFF, ON]) assert.equal(sellablePlan(DH, id, '9554', IN, promo), null, `${id} real site`);
  }
  assert.equal(promoState(DH, '9554', '2027-01-01', NEW_YEAR_2027, { preview: true }).active, true);
  assert.equal(promoState(DH, '9554', '2027-01-10', NEW_YEAR_2027, { preview: true }).active, true);
  assert.deepEqual(promoState(DH, '9554', IN, OFF), { active: false });
  assert.deepEqual(promoState(DH, '9553', IN, NEW_YEAR_2027, { preview: true }), { active: false });   // no Wayne option
});

test('even switched on, card mode still refuses them: not on OPEN_PLANS (not_open) until counsel\'s notes add them', () => {
  const on = { ...NEW_YEAR_2027, enabled: true };
  for (const p of DH) {
    assert.deepEqual(priceOff(p, '9554', on).map((x) => x.reason), ['not_open'], p.name);
    assert.equal(sellablePlan(DH, p.planId, '9554', IN, on), null, p.name);
  }
});

test('the amount rule: any change from the read takes the card off (never a guess)', () => {
  const base = raw('9554', IDS.couple);
  const variants = {
    'first month $61': { downPayments: [base.downPayments[0], { ...base.downPayments[1], total: '$61.00' }] },
    'enrollment $28': { downPayments: [{ ...base.downPayments[0], total: '$28.00' }, base.downPayments[1]], downPaymentTotalAmount: '$88.00' },
    'total only $27': { downPaymentTotalAmount: '$27.00' },
    'a third line today': { downPayments: [...base.downPayments, { name: 'Processing', total: '$0.00', tax: '$0.00' }] },
    'monthly $59': { schedules: [{ ...base.schedules[0], scheduleAmount: '$59.00' }, ...base.schedules.slice(1)] },
    'no renewal': { renewalInformation: undefined },
    'renewal None': { renewalInformation: { ...base.renewalInformation, term: 'None' } },
    'renewal $0': { renewalInformation: { ...base.renewalInformation, paymentAmount: '$0.00' } },
    '6 months': { termInMonths: 6 },
    'no length': { termInMonths: undefined },
  };
  for (const [name, change] of Object.entries(variants)) {
    const p = normalizePlan({ ...base, ...change });
    const s = promoState([DH[0], p, DH[2]], '9554', IN, NEW_YEAR_2027, { preview: true });
    assert.deepEqual(s.offers.map((o) => o.planId), [IDS.individual, null, IDS.family], name);
  }
});

test('key terms on the card: ABC\'s own renewal price after the 12 months ($40 / $69 / $109), never a typed number', () => {
  const now = new Date('2027-01-05T17:00:00Z');
  for (const [p, after, monthly] of [[DH[0], 4000, 2700], [DH[1], 6900, 6000], [DH[2], 10900, 9900]]) {
    const text = keyTermsText(keyTerms(p, { testSite: true, now }));
    assert.ok(text.includes(`Month to month after that, at ${money(after)} a month, until you cancel.`), `${p.name}: ${text}`);
    assert.ok(text.includes(` at ${money(monthly)} a month.`), p.name);
    assert.ok(text.includes(`Today: ${money(2700 + monthly)}`), p.name);
  }
});

test('Wayne: last year\'s in-club "New Years ... 20.26" plans never match a 2027 card', () => {
  const wayne = Object.keys(READ.details).filter((k) => k.startsWith('9553/')).map((k) => normalizePlan(READ.details[k].body.paymentPlan));
  assert.equal(wayne.length, 3);
  const both = { ...NEW_YEAR_2027, clubs: ['9554', '9553'] };
  const s = promoState(wayne, '9553', IN, both, { preview: true });
  assert.deepEqual(s.offers.map((o) => o.planId), [null, null, null]);
});

// ---------------------------------------------------------------- The legal reviewer's fallback card and fine print
// tests/fixtures/new-year-2027-join-fallback-card-wording.txt is a copy of prep/new-year-2027-join-fallback-card-
// wording-2026-12-19-from-the-legal-reviewer.txt.
const FB = readFileSync(new URL('./fixtures/new-year-2027-join-fallback-card-wording.txt', import.meta.url), 'utf8').split('\n');
const FB_PRICES = FB.filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
const FB_FINE = FB.filter((l) => /^\d\. /.test(l)).map((l) => l.replace(/^\d\. /, ''));

test('fallback card and fine print: the reviewer\'s words byte for byte, in order', () => {
  assert.equal(FB_PRICES.length, 3);
  assert.equal(FB_FINE.length, 6);
  assert.deepEqual(NEW_YEAR_2027.offers['9554'].map((o) => o.priceLine), FB_PRICES);
  assert.deepEqual(NEW_YEAR_2027.finePrint, FB_FINE);
  // The card reaches the page with its line; the old "$27 down" is gone.
  const s = promoState([], '9554', IN, NEW_YEAR_2027, { preview: true });
  assert.deepEqual(s.offers.map((o) => [o.planId, o.priceLine]), FB_PRICES.map((l) => [null, l]));
  assert.deepEqual(s.finePrint, FB_FINE);
  // The waitlist block (2026-12-19) shows the price lines and the fine print as they are, escaped, nothing added.
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.ok(page.includes("w.offers.filter((o: Json) => o.priceLine).map((o: Json) => `<li>${esc(o.priceLine)}</li>`).join('')"));
  assert.ok(page.includes("(w.finePrint || []).map((l: string) => `<li>${esc(l)}</li>`).join('')"));
  assert.equal(/\$\{money\(o\.down\)\} down/.test(page), false);
  const w = waitlistState('9554', '2026-12-19', NEW_YEAR_2027, { preview: true });
  assert.deepEqual(w.offers.map((o) => o.priceLine), FB_PRICES);
  assert.deepEqual(w.finePrint, FB_FINE);
});

// ---------------------------------------------------------------- Waitlist, not a sale (Jamal, 2026-12-19)
test('waitlist: test site only, Dearborn Heights only, from now through January 10; it names no plan and no amount due', () => {
  for (const day of ['2026-12-19', '2026-12-31', '2027-01-01', '2027-01-10']) assert.equal(waitlistState('9554', day, NEW_YEAR_2027, { preview: true }).active, true, day);
  assert.deepEqual(waitlistState('9554', '2027-01-11', NEW_YEAR_2027, { preview: true }), { active: false });
  assert.deepEqual(waitlistState('9554', 'garbage', NEW_YEAR_2027, { preview: true }), { active: false });
  assert.deepEqual(waitlistState('9554', '2026-12-19', OFF), { active: false });   // the real site, switched off
  assert.equal(waitlistState('9554', '2026-12-28', ON).active, true);              // and on
  assert.deepEqual(waitlistState('9553', '2026-12-19', NEW_YEAR_2027, { preview: true }), { active: false });   // no Wayne option
  const w = waitlistState('9554', '2026-12-19', NEW_YEAR_2027, { preview: true });
  assert.deepEqual(w.offers.map((o) => Object.keys(o).sort()), [['key', 'name', 'priceLine'], ['key', 'name', 'priceLine'], ['key', 'name', 'priceLine']]);
  assert.deepEqual(w.offers.map((o) => o.name), ['Individual', 'Couple', 'Family']);
  assert.equal(/planId|dueToday|down|monthly/.test(JSON.stringify(w)), false);
});

test('open (January 1 to 10): price lines as radio cards for the plans the server names, the form away; the regular cards never carry an offer plan', () => {
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.ok(page.includes('const plans = offerable(data.plans.filter((p: Json) => !p.offerKey), {'));
  assert.ok(page.includes('`<label><input type="radio" name="offer" value="${esc(o.planId)}" data-offer-plan /><span>${esc(o.priceLine)}</span></label>`'));
  assert.ok(page.includes('`<p>${esc(o.priceLine)}<br />${esc(FRONT_DESK_LINE)}</p>`'), 'an offer that can\'t be picked: the site\'s own front desk line');
  assert.ok(page.includes("$('[data-ny-soon]').hidden = open; $('[data-ny-prices]').hidden = open; $('[data-ny-open-plans]').hidden = !open;"));
  assert.ok(page.includes('if (nyForm) nyForm.hidden = open || sent || !(offerFirst || !nyForm.hidden);'));
});

test('the ads\' address, /join/?club=dearborn-heights&offer=new-year: the offer alone first, the regular plans behind "Other plans"; the key comes from the block', () => {
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.match(page, /data-ny data-reply-key="waitlist" data-offer="new-year" /);
  assert.ok(page.includes("let offerFirst = Boolean(nyBox) && new URLSearchParams(location.search).get('offer') === nyBox!.dataset.offer;"));
  // No active offer in the reply (after January 10, Wayne, switched off): the normal page.
  assert.ok(page.includes('if (soon && offerFirst) onlyOffer(soon); else renderPlans();'));
  const i = page.indexOf('function onlyOffer('); const only = page.slice(i, page.indexOf('\n  }\n', i));
  assert.match(only, /\$\('\[data-plans\]'\)\.innerHTML = '';/);
  assert.match(only, /if \(first\) pickPlan\(first\.planId\); else \{ st\.plan = null; renderSummary\(\); \}/);
  assert.match(page, /data-ny-others hidden>Other plans<\/button>/);
});

test('waitlist: /join/ draws no New Year plan of its own; only the server\'s open answer makes one selectable', () => {
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  const code = page.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const gone of ['promoBlock', 'st.promo', 'data.promo', 'offerKey = ', 'offerName = ', 'promo-plans', 'other-plans']) assert.equal(code.includes(gone), false, gone);
  // renderPlans draws only the regular card; the waitlist's radios are its form's options, named "option", never a plan.
  const body = (name) => { const i = code.indexOf(`function ${name}(`); return code.slice(i, code.indexOf('\n  }\n', i)); };
  assert.equal(/planCard\(/.test(body('renderPlans')), false);
  assert.equal(/data-plan\b/.test(body('renderSoon')), false);
  assert.match(body('renderSoon'), /name="option"/);
  assert.match(page, /<form class="ny-form" id="ny-form" data-ny-form data-user-data="helper" data-lead-kind="newyear-waitlist" data-lead-type="newyear_waitlist" data-placement="join_newyear" method="post" novalidate hidden>/);
});

test('waitlist form: mobile phone optional (legal reviewer, 2026-12-19), checked only when given, sent to user_data only when given', () => {
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  const input = (page.match(/<label for="ny-cell">([^<]*)<\/label>(<input[^>]*>)/) || []);
  assert.equal(input[1], 'Mobile phone (optional)');
  assert.equal(/\srequired\b/.test(input[2] || 'required'), false, 'the phone box is not required');
  for (const id of ['ny-first', 'ny-last', 'ny-email']) assert.match(page, new RegExp(`id="${id}"[^>]*\\srequired`), id);
  assert.match(page, /: v\('phone'\) && v\('phone'\)\.replace\(\/\\D\/g, ''\)\.length < 10 \? \['Please add a 10-digit mobile number\.', '#ny-cell'\]/);
  assert.match(page, /!v\('option'\) \? \['Please choose Individual, Couple or Family\.'/);
  assert.match(page, /person: \{ email: v\('email'\), \.\.\.\(v\('phone'\) \? \{ phone: v\('phone'\) \} : \{\}\), firstName: v\('firstName'\), lastName: v\('lastName'\) \}/);
});

test('waitlist: the page script names none of it (no "New Year", "waitlist", "newyear", ".ny-" in code), so a build without the block ships no trace', () => {
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 1);
  // Code only: // comments (at a line start or after a space or ; , { } ( )) and /* */ comments removed, as the build does.
  const code = scripts.join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;,{}()])\/\/.*$/gm, '$1');
  for (const t of ['New Year', 'waitlist', 'Waitlist', 'newyear', '.ny-', 'ny_']) assert.equal(code.includes(t), false, t);
  // The names it needs come from the block's attributes.
  assert.match(code, /const k = nyBox\?\.dataset\.replyKey;/);
  assert.match(code, /kind: f\.leadKind,/);
  assert.match(code, /lead_type: f\.leadType, placement: f\.placement/);
  // No HTML comment about it in the page markup: the block's notes live in the frontmatter (never emitted).
  const markup = page.slice(page.indexOf('\n---', 4) + 4);
  for (const c of markup.match(/<!--[\s\S]*?-->/g) || []) for (const t of ['New Year', 'waitlist', 'New years']) assert.equal(c.includes(t), false, c.slice(0, 80));
  // Its styles are inline and inside the gate, never in the page's shared stylesheet.
  const shared = (page.match(/<style is:global>([\s\S]*?)<\/style>/) || [])[1] || '';
  assert.ok(shared.length > 0);
  assert.equal(shared.includes('.ny'), false);
  assert.match(page, /\{waitlistBuilt && <style is:inline set:html=\{waitlistCss\} \/>\}/);
});

test('waitlist: the block, its form and its spam check are built only where they can show (test site, or the real site once switched on)', () => {
  const page = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.match(page, /const waitlistBuilt = preview \|\| NEW_YEAR_2027\.enabled === true;/);
  assert.match(page, /\{waitlistBuilt && <section class="ny" id="join-waitlist" data-ny data-reply-key="waitlist" data-offer="new-year" aria-labelledby="ny-title" hidden>/);
  // The one <LeadTurnstile /> sits inside that block.
  const i = page.indexOf('{waitlistBuilt && <section'); const j = page.indexOf('</section>}', i);
  assert.ok(i > 0 && j > i);
  assert.equal(page.split('<LeadTurnstile />').length - 1, 1);
  assert.ok(page.indexOf('<LeadTurnstile />') > i && page.indexOf('<LeadTurnstile />') < j);
});

test('fallback card and fine print: every amount in the words equals ABC\'s read (enrollment, monthly, due at sign-up, renewal, yearly fee)', () => {
  const amounts = (s) => (s.match(/\$\d+/g) || []).map((x) => Number(x.slice(1)) * 100);
  for (const [i, p] of DH.entries()) {
    const enroll = p.dueToday.lines.find((l) => l.name === 'Enrollment Fee').total;
    assert.deepEqual(amounts(FB_PRICES[i]), [enroll, p.dues[0].amount, p.dueToday.total], FB_PRICES[i]);
  }
  const renew = FB_FINE.find((l) => l.startsWith('After 12 months'));
  assert.deepEqual(amounts(renew), DH.map((p) => p.renewal.amount));
  assert.deepEqual(DH.map((p) => p.termMonths), [12, 12, 12]);
  const fee = FB_FINE.find((l) => /annual maintenance fee/.test(l));
  // feeShown keeps ABC's name as abcName and the date as month/day (`due` becomes the shown "Due June 1, 2027").
  for (const p of DH) assert.ok(p.fees.some((f) => f.abcName === 'Annual Fee - June 1st' && f.amount === amounts(fee)[0] && f.month === 6 && f.day === 1 && !f.off), p.name);
  // The dates line matches the offer's own dates.
  assert.deepEqual([NEW_YEAR_2027.start, NEW_YEAR_2027.end], ['2027-01-01', '2027-01-10']);
  assert.equal(FB_FINE[0], 'Offer runs January 1 to 10, 2027.');
});
