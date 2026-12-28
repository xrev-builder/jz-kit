// New Year 2027 home banner (commit B, 2026-12-19): the legal reviewer's words byte for byte, the switch, the dates,
// and every typed amount checked against ABC's own read (tests/fixtures/abc-new-year-2027-plans-2026-12-19.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEW_YEAR_BANNER as B } from '../src/data/new-year-banner.mjs';
import { NEW_YEAR_2027, normalizePlan } from '../server/abc.js';
import { money } from '../server/join-flow.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// The reviewer's file (copied from prep/new-year-2027-home-banner-wording-2026-12-19-from-the-legal-reviewer.txt):
// every line that is one quoted string, in order.
const WORDS = read('tests/fixtures/new-year-2027-home-banner-wording.txt').split('\n').filter((l) => /^".*"$/.test(l)).map((l) => l.slice(1, -1));
const ABC = JSON.parse(read('tests/fixtures/abc-new-year-2027-plans-2026-12-19.json')).details;
const plan = (key) => normalizePlan(ABC[`9554/${NEW_YEAR_2027.planIds['9554'][key]}`].body.paymentPlan);

test('the words: exactly the pinned file, in order, byte for byte; the same as the offer block\'s', async () => {
  const { offerWords } = await import('../server/abc.js');
  assert.equal(WORDS.length, 11);
  assert.deepEqual([B.eyebrow, B.heading, B.line, ...B.items, B.small, B.terms, B.after, B.footer, B.button.label], WORDS);
  assert.deepEqual([B.eyebrow, B.line, B.terms], [offerWords().tag, `${NEW_YEAR_2027.gym}. ${offerWords().line}. Sign up online.`, NEW_YEAR_2027.finePrint[0]]);
  assert.ok(NEW_YEAR_2027.finePrint.includes(B.after));
  // The later prices are only inside the folded terms, never beside the offer's (Jamal, 2026-12-28).
  const banner = read('src/components/NewYearBanner.astro');
  assert.match(banner, /<details class="ny-more small"><summary>\{B\.fold\}<\/summary><p>\{B\.after\}<\/p><\/details>/);
  assert.equal(banner.split('B.after').length, 2);
  assert.equal(B.showUntil, NEW_YEAR_2027.end);
  // The tiles split each plan line at its commas; the pieces put back together are the reviewer's line exactly, and the
  // whole line is in each tile for screen readers.
  for (const item of B.items) {
    const [name, enrollment, monthly] = item.split(', ');
    assert.equal([name, enrollment, monthly].join(', '), item);
    assert.match(monthly, /^\$\d+\/month$/);
  }
  assert.match(read('src/components/NewYearBanner.astro'), /<span class="sr-only">\{t\.item\}<\/span>/);
  assert.ok(B.footer.includes(B.phone));
  assert.equal(B.footer.split(B.phone).length, 2);   // the phone appears once (it becomes the call link)
  assert.equal(/Wayne|Howe|January 1\b/.test(JSON.stringify(B)), false);   // Dearborn Heights only, and no January 1 start
});

test('the switch: the real site only together with the offer; built on the test site; hidden until the server says it is open', () => {
  assert.equal(B.realSiteEnabled, NEW_YEAR_2027.enabled);
  const c = read('src/components/NewYearBanner.astro');
  assert.match(c, /const shown = CARDS\.filter\(\(\{ B \}\) => testSite \|\| B\.realSiteEnabled === true\)/);   // each card by its own switch
  assert.match(c, /const testSite = isTestSiteBuild\(\);/);
  assert.match(c, /aria-labelledby=\{id\} hidden>/);
  // Dearborn Heights' card first, with the same id, address and question as before there was a second one.
  assert.ok(c.includes("const CARDS = [\n  { B: NEW_YEAR_BANNER, gym: undefined, id: 'ny-banner-h', href: `${joinHref('dearborn-heights')}&offer=new-year`, find: '[data-ny-banner]', ask: '/api/join/offer' },\n"));
  // A join button, to the ads' own address on /join/ (join.astro data-offer).
  assert.match(c, /\{joinCheckoutShown && \(\n\s+<a href=\{href\} class="btn btn-primary btn-lg ny-btn" data-ny-button data-ny-while-open data-track="join_click" data-placement="ny_banner">/);
  // The date override is honoured only on the test-site build.
  assert.match(c, /if \(el\.dataset\.testSite === '1'\) \{\n\s+const d = new URLSearchParams\(location\.search\)\.get\('banner-date'\);/);
  assert.match(c, /data-test-site=\{testSite \? '1' : undefined\}/);
  assert.equal(/setTimeout|setInterval|Date\.parse/.test(c), false);
  // Nothing of it in a build without it: no bundled <script> or <style> block; both are inline, inside the condition.
  const body = c.slice(c.lastIndexOf('---') + 3);
  assert.equal(/<script>|<style>/.test(c), false);
  assert.match(body, /^\n\{shown\.map\(\(\{[^}]*\}, n\) => \(\n  <>\n    \{n === 0 && <style is:inline set:html=\{shown\.length > 1 \? css \+ css2 : css\} \/>\}/);
  assert.match(body, /<script is:inline set:html=\{js\(find, ask\)\} \/>\n  <\/>\n\)\)\}\n$/);
  // The home page imports nothing new for it (its built styles keep their order on the real site).
  assert.equal(/^import .*(server\/|pages\/join)/m.test(c), false);
  const home = read('src/components/HomePage.astro');
  assert.match(home, /<NewYearBanner \/>\n\n  <!-- 1b · The next event/);
  assert.ok(home.indexOf('<NewYearBanner />') > home.indexOf('</section>'));   // under the hero
});

test('the script, run: open shows it on any day; full shows only the closed line; ended, off or an error keep it hidden; for an offer with a last day, after it nothing is asked', async () => {
  const vm = await import('node:vm');
  const js = vm.runInNewContext(read('src/components/NewYearBanner.astro').match(/\nconst js = \(find: string, ask: string\) => (`[\s\S]*?`);\n/)[1], { find: '[data-ny-banner]', ask: '/api/join/offer' });
  // dataset as the browser has it: no showUntil at all when the attribute is left out.
  assert.equal(B.showUntil, null);
  const at = async (day, reply, until) => {
    const line = { textContent: B.line }; const parts = [{ hidden: false }, { hidden: false }]; const asked = [];
    const el = { hidden: true, dataset: { ...(until ? { showUntil: until } : {}), testSite: '1' }, querySelector: () => line, querySelectorAll: () => parts };
    const fetch = (u) => { asked.push(u); return reply === 'down' ? Promise.reject(new Error('x')) : Promise.resolve({ ok: reply !== 500, json: async () => reply }); };
    vm.runInNewContext(js, { document: { querySelector: () => el }, location: { search: `?banner-date=${day}` }, URLSearchParams, Date, fetch });
    await new Promise((r) => setTimeout(r, 5));
    return [el.hidden, line.textContent, parts.map((p) => p.hidden), asked];
  };
  const ASK = ['/api/join/offer'];
  for (const day of ['2026-12-28', '2027-01-11', '2027-05-31']) assert.deepEqual(await at(day, { state: 'open' }), [false, B.line, [false, false], ASK], day);
  assert.deepEqual(await at('2026-12-30', { state: 'full', message: 'The first 100 spots are gone.' }), [false, 'The first 100 spots are gone.', [true, true], ASK]);
  for (const reply of [{ state: 'ended' }, { state: 'off' }, null, 500, 'down']) assert.equal((await at('2026-12-30', reply))[0], true, JSON.stringify(reply));
  assert.deepEqual(await at('2027-03-31', { state: 'open' }, '2027-03-31'), [false, B.line, [false, false], ASK]);
  assert.deepEqual(await at('2027-04-01', { state: 'open' }, '2027-03-31'), [true, B.line, [false, false], []]);
});

test('every typed amount equals ABC\'s read: enrollment, monthly, the renewal after 12 months, the yearly fee', () => {
  for (const key of ['individual', 'couple', 'family']) {
    const p = plan(key); const t = B.typed[key];
    assert.equal(p.dueToday.lines.find((l) => l.name === 'Enrollment Fee').total, t.enrollment, key);
    assert.equal(p.dueToday.lines.find((l) => l.name === 'First Month Dues').total, t.monthly, key);
    assert.equal(p.dues[0].amount, t.monthly, key);
    assert.equal(p.renewal.amount, t.after, key);
    assert.equal(p.termMonths, 12, key);
    // feeShown keeps ABC's name as abcName and the date as month/day/year (`due` becomes the shown "Due June 1, 2027").
    assert.ok(p.fees.some((f) => f.abcName === 'Annual Fee - June 1st' && f.amount === B.typed.yearlyFee && f.month === 6 && f.day === 1 && !f.off), key);
  }
  // The words carry exactly these amounts.
  const [i, c, f] = ['individual', 'couple', 'family'].map((k) => B.typed[k]);
  assert.deepEqual(B.items, [
    `Individual plan, ${money(i.enrollment)} enrollment, ${money(i.monthly)}/month`,
    `Couple plan, ${money(c.enrollment)} enrollment, ${money(c.monthly)}/month`,
    `Family plan, ${money(f.enrollment)} enrollment, ${money(f.monthly)}/month`,
  ]);
  assert.equal(B.after, `After 12 months, renews month to month at ${money(i.after)} / ${money(c.after)} / ${money(f.after)}.`);
  assert.ok(B.small.includes(`${money(B.typed.yearlyFee)} yearly fee, first charged June 1, 2027.`));
  // The year is ABC's own, on all three plans.
  for (const key of ['individual', 'couple', 'family']) assert.ok(plan(key).fees.some((x) => x.abcName === 'Annual Fee - June 1st' && x.year === 2027), key);
  // And the join offer in server/abc.js uses the same amounts.
  assert.deepEqual(NEW_YEAR_2027.offers['9554'].map((o) => [o.down, o.monthly]), [i, c, f].map((x) => [x.enrollment, x.monthly]));
});
