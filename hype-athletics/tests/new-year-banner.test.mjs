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

test('the words: exactly the legal reviewer\'s file, in order, byte for byte', () => {
  assert.equal(WORDS.length, 9);
  assert.deepEqual([B.eyebrow, B.heading, B.line, ...B.items, B.small, B.footer, B.button.label], WORDS);
  // The button follows the site's join rule for Dearborn Heights (/join/ accepts only the gym names).
  assert.match(read('src/components/NewYearBanner.astro'), /\{joinCheckoutShown && \(\n\s+<a href=\{`\$\{joinHref\('dearborn-heights'\)\}#join-waitlist`\} class="btn btn-primary btn-lg ny-btn" data-ny-button/);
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
  assert.equal(/Wayne|Howe/.test(JSON.stringify(B)), false);   // Dearborn Heights only until ABC has a Wayne 2027 plan
});

test('the switch: on for the real site (held for Jamal\'s go: tests/build-new-year-banner.test.mjs); built on the test site; hidden until the script shows it', () => {
  assert.equal(B.realSiteEnabled, true);
  const c = read('src/components/NewYearBanner.astro');
  assert.match(c, /const show = testSite \|\| B\.realSiteEnabled === true;/);
  assert.match(c, /const testSite = isTestSiteBuild\(\);/);
  assert.match(c, /aria-labelledby="ny-banner-h" hidden>/);
  // Not a join: the button goes to the waitlist, so it sends its own event (join_click stays for real join buttons).
  assert.match(c, /data-ny-button data-track="waitlist_click" data-placement="ny_banner" hidden>/);
  // The date override is honoured only on the test-site build.
  assert.match(c, /if \(el\.dataset\.testSite === '1'\) \{\n\s+const d = new URLSearchParams\(location\.search\)\.get\('banner-date'\);/);
  assert.match(c, /data-test-site=\{testSite \? '1' : undefined\}/);
  assert.equal(/setTimeout|setInterval|Date\.parse/.test(c), false);
  // Nothing of it in a build without it: no bundled <script> or <style> block; both are inline, inside the condition.
  const body = c.slice(c.lastIndexOf('---') + 3);
  assert.equal(/<script>|<style>/.test(c), false);
  assert.match(body, /^\n\{show && \(\n  <>\n    <style is:inline set:html=\{css\} \/>/);
  assert.match(body, /<script is:inline set:html=\{js\} \/>\n  <\/>\n\)\}\n$/);
  const home = read('src/components/HomePage.astro');
  assert.match(home, /<NewYearBanner \/>\n\n  <!-- 1b · The next event/);
  assert.ok(home.indexOf('<NewYearBanner />') > home.indexOf('</section>'));   // under the hero
});

test('waitlist for now: the line and the button are the /join/ block\'s own words; the button goes to that block; the offer line and checkout label are not shown', () => {
  const c = read('src/components/NewYearBanner.astro');
  const join = read('src/pages/join.astro');
  const soon = c.match(/\nconst SOON = '([^']+)';\n/)[1];
  const label = c.match(/\nconst WAITLIST_LABEL = '([^']+)';\n/)[1];
  assert.equal(soon, 'Not open yet. Join the waitlist and we’ll email you when it opens.');
  assert.ok(join.includes(`<p class="ny-soon" data-ny-soon>${soon}</p>`), 'the /join/ block has the same line');
  assert.equal(label, 'Join the waitlist');
  assert.ok(join.includes(`aria-controls="ny-form">${label}</button>`), 'the /join/ block has the same button words');
  assert.match(c, /<p class="ny-line" data-open=\{B\.line\}>\{SOON\}<\/p>/);
  assert.match(c, /data-placement="ny_banner" hidden><span data-open=\{B\.button\.label\}>\{WAITLIST_LABEL\}<\/span><Icon/);
  // The reviewer's offer line and join label are only the words the script puts in from January 1.
  const body = c.slice(c.lastIndexOf('---') + 3);
  for (const later of ['{B.line}', '{B.button.label}']) assert.deepEqual([body.split(later).length - 1, body.includes(`data-open=${later}`)], [1, true], later);
  // The block it links to, and /join/ scrolling to it once it shows.
  assert.match(join, /<section class="ny" id="join-waitlist" data-ny /);
  // The address is read before show() writes the step's name into it (until 2026-12-27 it was read after, so the page
  // never scrolled to the block).
  assert.match(join, /if \(!soonScrolled && nyBox\.id && \(offerFirst \|\| arrivedHash === `#\$\{nyBox\.id\}`\)\) \{ soonScrolled = true; nyBox\.scrollIntoView\(/);
  assert.ok(join.indexOf('const arrivedHash = location.hash;') > 0 && join.indexOf('const arrivedHash = location.hash;') < join.indexOf('history.replaceState('));
  // The home page imports nothing new for it (its built styles keep their order on the real site).
  assert.equal(/^import .*(server\/|pages\/join)/m.test(c), false);
});

test('the dates: shown through January 10 (Detroit), with the waitlist button the whole time', () => {
  assert.deepEqual([B.showUntil, B.buttonFrom, B.buttonUntil], ['2027-01-10', '2027-01-01', '2027-01-10']);
  assert.deepEqual([B.buttonFrom, B.buttonUntil], [NEW_YEAR_2027.start, NEW_YEAR_2027.end]);
  // The page's rule, as the script applies it to Detroit's YYYY-MM-DD.
  const state = (today) => ({ shown: today <= B.showUntil, button: today <= B.showUntil && today <= B.buttonUntil });
  assert.deepEqual(state('2026-12-23'), { shown: true, button: true });
  assert.deepEqual(state('2026-12-31'), { shown: true, button: true });
  assert.deepEqual(state('2027-01-01'), { shown: true, button: true });
  assert.deepEqual(state('2027-01-10'), { shown: true, button: true });
  assert.deepEqual(state('2027-01-11'), { shown: false, button: false });
  const c = read('src/components/NewYearBanner.astro');
  assert.match(c, /new Date\(\)\.toLocaleDateString\('en-CA', \{ timeZone: 'America\/Detroit' \}\)/);
  assert.match(c, /today <= showUntil\) \{\n\s+el\.hidden = false;/);
  assert.match(c, /\/\^\\\\d\{4\}-\\\\d\{2\}-\\\\d\{2\}\$\/\.test\(today\)/);   // the regex survives the template string
  assert.match(c, /btn\.hidden = !\(today <= buttonUntil\);/);
});

test('the script, run: waitlist words before January 1, the reviewer\'s join words and join_click from January 1 to 10, hidden after', async () => {
  const vm = await import('node:vm');
  const c = read('src/components/NewYearBanner.astro');
  const js = vm.runInNewContext(c.match(/\nconst js = (`[\s\S]*?`);\n/)[1]);
  const at = (day) => {
    const line = { textContent: 'SOON', dataset: { open: B.line } }; const label = { textContent: 'WAIT', dataset: { open: B.button.label } };
    const btn = { hidden: true, dataset: { track: 'waitlist_click' } };
    const el = { hidden: true, dataset: { showUntil: B.showUntil, buttonFrom: B.buttonFrom, buttonUntil: B.buttonUntil, testSite: '1' },
      querySelector: () => btn, querySelectorAll: () => [line, label] };
    vm.runInNewContext(js, { document: { querySelector: () => el }, location: { search: `?banner-date=${day}` }, URLSearchParams, Date });
    return [el.hidden, btn.hidden, line.textContent, label.textContent, btn.dataset.track];
  };
  for (const day of ['2026-12-28', '2026-12-31']) assert.deepEqual(at(day), [false, false, 'SOON', 'WAIT', 'waitlist_click'], day);
  for (const day of ['2027-01-01', '2027-01-10']) assert.deepEqual(at(day), [false, false, 'Join in 2027 from $27 a month.', 'Join Dearborn Heights', 'join_click'], day);
  assert.deepEqual(at('2027-01-11').slice(0, 2), [true, true]);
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
  assert.ok(B.small.includes(`Then month to month at ${money(i.after)} / ${money(c.after)} / ${money(f.after)}.`));
  assert.ok(B.small.includes(`${money(B.typed.yearlyFee)} yearly fee, first charged June 1, 2027.`));
  // The year is ABC's own, on all three plans.
  for (const key of ['individual', 'couple', 'family']) assert.ok(plan(key).fees.some((x) => x.abcName === 'Annual Fee - June 1st' && x.year === 2027), key);
  assert.ok(B.line.includes(`from ${money(i.monthly)} a month`));   // kept in the reviewer's file; not shown while the waitlist holds
  // And the join offer in server/abc.js uses the same amounts.
  assert.deepEqual(NEW_YEAR_2027.offers['9554'].map((o) => [o.down, o.monthly]), [i, c, f].map((x) => [x.enrollment, x.monthly]));
});
