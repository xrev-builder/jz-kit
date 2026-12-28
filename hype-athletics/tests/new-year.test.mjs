// New Year 2027 offer, against HYPE's own three Dearborn Heights plans as ABC showed them (read 2026-12-19 15:20 with
// ignorePlanAvailabilityWindow: they start 2027-01-01). Since 2026-12-27 (Jamal): online, no waitlist, open as soon as he
// says go, the first 100 (the count itself: tests/offer-100.test.mjs). Runs with the REAL OPEN_PLANS (own process).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePlan, promoState, promoSellable, offerWords, slotCutoff, sellablePlan, NEW_YEAR_2027, promoOn, promoOver, priceOff, feeOff, freqOff, kindOff } from '../server/abc.js';
import { keyTerms, keyTermsText, money, planTitle, familyRuleLine, peopleCheck } from '../server/join-flow.mjs';

const READ = JSON.parse(readFileSync(new URL('./fixtures/abc-new-year-2027-plans-2026-12-19.json', import.meta.url), 'utf8'));
const raw = (club, id) => READ.details[`${club}/${id}`].body.paymentPlan;
const IDS = { individual: '86b978b7a52b455ba107e73079407035', couple: 'ef304f42cc0b4625b3b9fa975a800458', family: 'dd8d6fef40904cbb8459b080a425391d' };
const DH = Object.values(IDS).map((id) => normalizePlan(raw('9554', id)));
const IN = '2027-01-05';
// The offer switched off and on, whatever the real switch says.
const OFF = { ...NEW_YEAR_2027, enabled: false };
const ON = { ...NEW_YEAR_2027, enabled: true };

test('switches: the offer and the banner agree on the real site; the test site on; Dearborn Heights only; no first day and no last day; 100 spots; nothing freed', async () => {
  assert.equal((await import('../src/data/new-year-banner.mjs')).NEW_YEAR_BANNER.realSiteEnabled, NEW_YEAR_2027.enabled);
  if (NEW_YEAR_2027.enabled) assert.ok(String(NEW_YEAR_2027.go || '').trim(), 'the go, or the line that waits for it');
  assert.equal(NEW_YEAR_2027.previewEnabled, true);
  assert.deepEqual(NEW_YEAR_2027.clubs, ['9554']);
  assert.deepEqual([NEW_YEAR_2027.start, NEW_YEAR_2027.end, NEW_YEAR_2027.limit, NEW_YEAR_2027.releaseDays], [null, null, 100, 0]);
  assert.equal(promoOn(OFF), false);
  assert.equal(promoOn(OFF, { preview: true }), true);
  for (const notPreview of [undefined, {}, { preview: 'true' }, { preview: 1 }]) assert.equal(promoOn(OFF, notPreview), false, JSON.stringify(notPreview));
  assert.deepEqual(NEW_YEAR_2027.planIds['9554'], IDS);
  assert.deepEqual(NEW_YEAR_2027.planIds['9553'], {});
});

test('the words follow the one limit; the full line depends on whether slots can be freed; when it can start is one switch', () => {
  const w = offerWords(NEW_YEAR_2027);
  assert.deepEqual([w.tag, w.line, w.ended, w.full], ['New Year price: first 100 memberships', '12-month plan', '', 'The first 100 spots at HYPE Dearborn Heights are gone.']);
  assert.equal(w.fee, 'Plus a $40 yearly fee, due June 1. Nothing is charged online.');   // copy auditor and legal, 2026-12-28
  assert.equal(offerWords({ ...NEW_YEAR_2027, end: '2027-03-31' }).ended, 'This offer ended March 31.');
  assert.equal(offerWords({ ...NEW_YEAR_2027, releaseDays: 7 }).full, 'All 100 spots at HYPE Dearborn Heights are taken right now.');
  assert.equal(offerWords({ ...NEW_YEAR_2027, startWhen: 'today' }).pay, 'Your membership starts when you pay at the front desk.');
  assert.equal(offerWords({ ...NEW_YEAR_2027, startWhen: 'january1' }).pay, 'Your membership starts when you pay at the front desk, on or after January 1, 2027.');
  assert.equal(w.duplicate, 'This email or phone number already has one of the 100 spots at HYPE Dearborn Heights. Please call the front desk to change it.');   // legal PASS
  assert.ok(['today', 'january1'].includes(NEW_YEAR_2027.startWhen));
  const now = new Date('2027-01-08T12:00:00Z');
  assert.equal(slotCutoff(NEW_YEAR_2027, now), '');
  assert.equal(slotCutoff({ releaseDays: 7 }, now), '2027-01-01T12:00:00.000Z');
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

test('the last day: null means none, so only the limit or the switch closes it; an offer with a date still ends after it; anything else counts as over', () => {
  const desk = { deskPass: true, feeToday: IN };
  const until = (end) => ({ ...ON, end });
  for (const day of ['2026-12-28', '2027-01-11', '2027-05-31', '2031-01-01']) {
    assert.equal(promoOver(NEW_YEAR_2027, day), false, day);
    assert.equal(promoSellable(DH, '9554', day, ON, desk).length, 3, day);
  }
  assert.deepEqual(promoSellable(DH, '9554', '2027-05-31', { ...ON, enabled: false }, desk), [], 'the switch closes it');
  assert.equal(promoSellable(DH, '9554', '2027-03-31', until('2027-03-31'), desk).length, 3, 'its last day counts');
  assert.deepEqual(promoSellable(DH, '9554', '2027-04-01', until('2027-03-31'), desk), []);
  for (const bad of [undefined, '', 'soon', 0, false]) assert.equal(promoOver(until(bad), '2026-12-28'), true, String(bad));
  // No place compares the date by hand: null would read as "over".
  for (const f of ['../server/abc.js', '../server/join.js']) {
    const code = readFileSync(new URL(f, import.meta.url), 'utf8').replace(/(^|\s)\/\/.*$/gm, '').replace(/export const promoOver = .*/, '');
    assert.equal(/[<>]=? ?(promo|NEW_YEAR_2027)\.end/.test(code), false, f);
  }
});

test('ABC\'s own dates on the three plans, as read 2026-12-19: Individual has a last day, Couple and Family none; the site asks past them while the offer is on', () => {
  const list = READ.lists['9554?ignorePlanAvailabilityWindow=true&inClubPlans=true'].plans;
  const dates = Object.fromEntries(Object.entries(IDS).map(([k, id]) => { const p = list.find((x) => x.planId === id); return [k, [p.planStartDate, p.planEndDate || null]]; }));
  // As read 2026-12-19. HYPE has since removed the Individual plan's end date: the 2026-12-28 list has none on all three.
  assert.deepEqual(dates, { individual: ['2027-01-01', '2027-01-10'], couple: ['2027-01-01', null], family: ['2027-01-01', null] });
  const now = JSON.parse(readFileSync(new URL('./fixtures/abc-new-year-2027-list-2026-12-28.json', import.meta.url), 'utf8')).plans;
  for (const id of Object.values(IDS)) { const p = now.find((x) => x.planId === id); assert.deepEqual([p.planStartDate, p.planEndDate || null], ['2027-01-01', null]); }
  const join = readFileSync(new URL('../server/join.js', import.meta.url), 'utf8');
  assert.ok(join.includes("promoIdsFor(club, env).includes(planId) ? '?ignorePlanAvailabilityWindow=true' : ''"));
});

test('front desk pass mode: all three can be picked from the go on; Family with the site\'s own 5 more people; never by card, by name or at Wayne', () => {
  const desk = { deskPass: true, feeToday: IN };
  assert.deepEqual(DH.map((p) => p.additionalMembers), [0, 1, 6], 'ABC\'s own counts, read 2026-12-19');
  for (const day of ['2026-12-28', '2026-12-31', '2027-01-01', '2027-02-15']) assert.deepEqual(promoSellable(DH, '9554', day, ON, desk).map((o) => o.key), ['individual', 'couple', 'family'], day);
  for (const [key, name] of [['individual', 'Individual'], ['couple', 'Couple'], ['family', 'Family']]) {
    const p = sellablePlan(DH, IDS[key], '9554', IN, ON, desk);
    assert.deepEqual([p.planId, p.offerKey, p.offerName, planTitle(p)], [IDS[key], key, name, `${name}, New Year special`]);
    assert.deepEqual(p.fields.unknownRequired, [], `${key}: nothing the form can't collect`);
  }
  // Family: ABC allows 6 more, the pass 5, so the site's rule line shows and a sixth person is refused.
  const fam = sellablePlan(DH, IDS.family, '9554', IN, ON, desk);
  assert.equal(fam.additionalMembers, 5);
  assert.ok(familyRuleLine(fam));
  const kid = (n) => ({ firstName: `Kid${'abcdef'[n]}`, lastName: 'Jones', age: 9 });
  const adult = { firstName: 'Ann', lastName: 'Jones', age: 35 };
  assert.equal(peopleCheck(fam, [adult, kid(0), kid(1), kid(2), kid(3)], { household: true }).ok, true);
  assert.equal(peopleCheck(fam, [adult, kid(0), kid(1), kid(2), kid(3), kid(4)], { household: true }).code, 'kids');
  assert.equal(peopleCheck(fam, [adult, { ...adult, firstName: 'Bea' }], { household: true }).code, 'extra_adult');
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

test('test site, card mode: each offer matches its own plan, and none is sold', () => {
  const s = promoState(DH, '9554', IN, NEW_YEAR_2027, { preview: true });
  assert.equal(s.active, true);
  assert.deepEqual(s.offers.map((o) => [o.key, o.planId]), [['individual', IDS.individual], ['couple', IDS.couple], ['family', IDS.family]]);
  for (const id of Object.values(IDS)) {
    for (const day of [IN, '2026-12-19', '2026-12-31', '2027-01-11']) assert.equal(sellablePlan(DH, id, '9554', day, NEW_YEAR_2027, { preview: true }), null, `${id} ${day}`);
    for (const promo of [OFF, ON]) assert.equal(sellablePlan(DH, id, '9554', IN, promo), null, `${id} real site`);
  }
  assert.equal(promoState(DH, '9554', '2027-02-15', NEW_YEAR_2027, { preview: true }).active, true);
  assert.equal(promoState(DH, '9554', '2027-04-01', { ...NEW_YEAR_2027, end: '2027-03-31' }, { preview: true }).active, false);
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

// ---------------------------------------------------------------- the legal reviewer's price lines and fine print
// tests/fixtures/new-year-2027-join-fallback-card-wording.txt: the file of 2026-12-19, line 1 changed 2026-12-27.
const FB = readFileSync(new URL('./fixtures/new-year-2027-join-fallback-card-wording.txt', import.meta.url), 'utf8').split('\n');
const FB_PRICES = FB.filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
const FB_FINE = FB.filter((l) => /^\d\. /.test(l)).map((l) => l.replace(/^\d\. /, ''));
const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');

test('price lines and fine print: the reviewer\'s words byte for byte, in order; the page shows them escaped, nothing added', () => {
  assert.equal(FB_PRICES.length, 3);
  assert.equal(FB_FINE.length, 6);
  assert.deepEqual(NEW_YEAR_2027.offers['9554'].map((o) => o.priceLine), FB_PRICES);
  assert.deepEqual(NEW_YEAR_2027.finePrint, FB_FINE);
  assert.equal(FB_FINE[0], `First ${NEW_YEAR_2027.limit} ${NEW_YEAR_2027.gym} memberships signed up online, all plans combined, while they last.`);
  assert.equal(/only 100 memberships/i.test(JSON.stringify([NEW_YEAR_2027, offerWords()])), false, 'never "only 100 memberships" (Jamal, 2026-12-28)');
  assert.equal(/January 10|whichever comes first/.test(JSON.stringify([NEW_YEAR_2027, offerWords()])), false, 'no end date in any of its words');
  assert.ok(PAGE.includes("(w.finePrint || []).map((l: string) => `<li>${whole(l)}</li>`).join('')"));
  assert.ok(PAGE.includes('`<label class="ny-opt"><input type="radio" name="offer" value="${esc(o.planId)}" data-offer-plan />${dealBody(o)}</label>`'));
  // whole(): escaped first, then only a no-wrap span around each hyphenated word. Run here as the page has it.
  const made = /const whole = \(s: string\) => (esc\(s\)\.replace\((\/.*?\/g), '(.*?)'\));/.exec(PAGE);
  assert.ok(made, 'the page\'s whole()');
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/'/g, '&#39;');
  const whole = new Function('esc', 's', `return ${made[1]};`);
  for (const l of [...FB_PRICES, ...FB_FINE, offerWords().line, '<b>x-y</b>']) {
    const html = whole(esc, l);
    assert.equal(html.replace(/<span class="nw">|<\/span>/g, ''), esc(l), 'the words and the hyphen as written');
    assert.equal(/\w-\w/.test(html.replace(/<span class="nw">[^<]*<\/span>/g, '')), false, 'no hyphenated word outside a span');
  }
  assert.ok(whole(esc, offerWords().line).includes('<span class="nw">12-month</span> plan'));
  assert.ok(whole(esc, FB_PRICES[2]).endsWith('($126 due at <span class="nw">sign-up</span>)'));
  assert.ok(PAGE.includes('.join-page .ny .nw { white-space: nowrap; }'));
});

test('a choice card shows the reviewer\'s price line cut at its own punctuation, and the whole line for screen readers; any other line is shown whole', () => {
  const cut = /const dealParts = \(line: string\) => (\{.*\});\n/.exec(PAGE);
  const body = /const dealBody = \(o: Json\) => (\{[\s\S]*?`; \});\n/.exec(PAGE);
  assert.ok(cut && body, 'the page\'s dealParts and dealBody');
  const parts = new Function('line', cut[1].slice(1, -1));
  assert.deepEqual(FB_PRICES.map(parts), [
    { enr: '$27 enrollment', amt: '$27', per: '/month', due: '$54 due at sign-up' },
    { enr: '$27 enrollment', amt: '$60', per: '/month', due: '$87 due at sign-up' },
    { enr: '$27 enrollment', amt: '$99', per: '/month', due: '$126 due at sign-up' },
  ]);
  for (const l of ['Individual plan: call us', '', undefined]) assert.equal(parts(l), null);
  const same = (s) => String(s ?? '');
  const card = new Function('dealParts', 'whole', 'esc', 'o', body[1].slice(1, -1));
  const html = card(parts, same, same, { name: 'Couple', priceLine: FB_PRICES[1] });
  assert.ok(html.startsWith(`<span class="sr-only">${FB_PRICES[1]}</span>`));
  assert.equal((html.match(/aria-hidden="true"/g) || []).length, 4, 'the cut parts are not read twice');
  assert.ok(card(parts, same, same, { name: 'Couple', priceLine: 'Couple plan: call us' }).includes('Couple plan: call us'));
  // The big price follows the picked plan, so $27 never stands over a $60 or $99 choice.
  assert.ok(PAGE.includes('const o = st.offer && st.plan && st.offer.offers.find((x: Json) => x.planId === st.plan.planId);\n    if (o) dealHero(o);'));
  assert.ok(PAGE.includes("$('[data-ny-amt]').textContent = c ? c.amt : '';"));
});

test('every amount in the words equals ABC\'s read (enrollment, monthly, due at sign-up, renewal, yearly fee)', () => {
  const amounts = (s) => (s.match(/\$\d+/g) || []).map((x) => Number(x.slice(1)) * 100);
  for (const [i, p] of DH.entries()) {
    const enroll = p.dueToday.lines.find((l) => l.name === 'Enrollment Fee').total;
    assert.deepEqual(amounts(FB_PRICES[i]), [enroll, p.dues[0].amount, p.dueToday.total], FB_PRICES[i]);
  }
  const renew = FB_FINE.find((l) => l.startsWith('After 12 months'));
  assert.deepEqual(amounts(renew), DH.map((p) => p.renewal.amount));
  assert.deepEqual(DH.map((p) => p.termMonths), [12, 12, 12]);
  const fee = FB_FINE.find((l) => /annual maintenance fee/.test(l));
  for (const p of DH) assert.ok(p.fees.some((f) => f.abcName === 'Annual Fee - June 1st' && f.amount === amounts(fee)[0] && f.month === 6 && f.day === 1 && !f.off), p.name);
  assert.deepEqual(amounts(offerWords().fee), amounts(fee), 'the yearly fee said beside the choices is the same one');
});

// ---------------------------------------------------------------- the block on /join/
test('no waitlist anywhere in the site\'s code (Jamal, 2026-12-27: "there\'s no list to get on")', async () => {
  const { readdirSync } = await import('node:fs');
  const files = (dir) => readdirSync(new URL(dir, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}${e.name}/`) : [`${dir}${e.name}`]));
  for (const f of [...files('../src/'), ...files('../server/')].filter((x) => /\.(astro|ts|mjs|js)$/.test(x))) {
    const code = readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;,{}()])\/\/.*$/gm, '$1');
    assert.equal(/newyear-waitlist|Join the waitlist|You’re on the list/i.test(code), false, f);
  }
});

test('the ads\' address, /join/?club=dearborn-heights&offer=new-year: open, the offer alone first; full or over, the server\'s line above the regular plans', () => {
  assert.match(PAGE, /<section class="ny" id="join-offer" data-ny data-reply-key="offer" data-offer="new-year" aria-labelledby="ny-title" hidden>/);
  assert.ok(PAGE.includes("let offerFirst = Boolean(nyBox) && new URLSearchParams(location.search).get('offer') === nyBox!.dataset.offer;"));
  assert.ok(PAGE.includes("return w && (w.state === 'open' || w.state === 'full' || (w.state === 'ended' && offerFirst)) ? w : null;"));
  assert.ok(PAGE.includes("if (offer && offer.state === 'open' && offerFirst) onlyOffer(offer); else renderPlans();"));
  assert.ok(PAGE.includes("$('[data-ny-msg]').innerHTML = open ? '' : whole(w.message);"));
  assert.ok(PAGE.includes("$('[data-ny-fee]').textContent = open ? w.feeLine : '';"));
  // The block leads the page on that address, and every way out of the waiting state clears the flag.
  assert.ok(PAGE.includes("if (offerFirst) lead(offer ? (offer.state === 'open' ? '1' : 'full') : '');"));
  assert.ok(PAGE.includes("if (got.state === 'timeout' || !data) {\n      lead('');"));
  assert.ok(PAGE.includes("if (data.blocked) { lead('');"));
  assert.ok(PAGE.includes("if (!pre) lead('');"));
  assert.ok(PAGE.includes("offerFirst = false; lead('');"));
  // &who=couple and &who=family pick that plan; anything else the first that can be picked.
  assert.ok(PAGE.includes('pickPlan((can.find((o: Json) => o.key === st.who) || can[0]).planId);'));
  // The waiting state says nothing: shapes only, right after the block.
  assert.match(PAGE, /<\/section>\}\n\s+\{offerBuilt && <div class="ny-wait" aria-hidden="true">(?:<\/?(?:i|span)>)+<\/div>\}/);
  assert.match(PAGE, /data-ny-others hidden>Other plans<\/button>/);
  // "Other plans" picks the regular card it shows, so the bar never says the New Year total under a regular price.
  assert.match(PAGE, /data-ny-others\]'\)\.hidden = true; st\.plan = null; renderPlans\(\);/);
  // The regular cards never carry an offer plan; the claim's refusal shows the server's words on the details step.
  assert.ok(PAGE.includes('const plans = offerable(data.plans.filter((p: Json) => !p.offerKey), {'));
  assert.ok(PAGE.includes("if (r && r.status === 409 && res.error === 'offer' && res.message) { st.replan = true; err('details', res.message); return; }"));
});

test('the page script names none of it (no "New Year", "newyear", "join-offer", ".ny-" in code), so a build without the block ships no trace', () => {
  const scripts = [...PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 1);
  // Code only: // comments (at a line start or after a space or ; , { } ( )) and /* */ comments removed, as the build does.
  const code = scripts.join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;,{}()])\/\/.*$/gm, '$1');
  for (const t of ['New Year', 'new-year', 'newyear', 'join-offer', '.ny-', 'ny_']) assert.equal(code.includes(t), false, t);
  // No HTML comment about it in the page markup, and its styles are inline inside the gate, never in the shared stylesheet.
  const markup = PAGE.slice(PAGE.indexOf('\n---', 4) + 4);
  for (const c of markup.match(/<!--[\s\S]*?-->/g) || []) assert.equal(c.includes('New Year'), false, c.slice(0, 80));
  const shared = (PAGE.match(/<style is:global>([\s\S]*?)<\/style>/) || [])[1] || '';
  assert.ok(shared.length > 0);
  assert.equal(shared.includes('.ny'), false);
  assert.match(PAGE, /const offerBuilt = preview \|\| NEW_YEAR_OFFERS\.some\(\(o\) => o\.enabled === true\);/);
  // Styles and the small lead script first in the section, before anything is painted; each part inside the gate.
  assert.match(PAGE, /<section class="join-page">\n\s+\{offerBuilt && <style is:inline set:html=\{offerCss\} \/>\}\n\s+\{offerBuilt && <script is:inline set:html=\{offerLeadJs\} \/>\}\n/);
  assert.match(PAGE, /\{offerBuilt && <section class="ny" id="join-offer"/);
});
