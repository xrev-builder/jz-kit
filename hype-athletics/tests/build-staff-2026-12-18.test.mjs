// HYPE staff's changes of 2026-12-18 (Bassam's texts to Jamal, relayed by the Chief of Staff), checked on a BUILT
// site (dist/). Run after a build, naming which build it is:
//   PUBLIC_PREVIEW=1 npm run build && HYPE_BUILD=preview node --test tests/build-staff-2026-12-18.test.mjs
//   npm run build && HYPE_BUILD=live node --test tests/build-staff-2026-12-18.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { readShown, readShipped } from './built-page.mjs';

const MODE = process.env.HYPE_BUILD;
const DIST = process.env.HYPE_DIST || 'dist';
const skip = !MODE ? 'set HYPE_BUILD=preview or HYPE_BUILD=live after a build' : false;

function allFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...allFiles(p)); else out.push(p);
  }
  return out;
}
const rel = (f) => relative(DIST, f).split(sep).join('/');
const read = (p) => readShown(join(DIST, p));            // as shown on the build day
const readEvery = (p) => readShipped(join(DIST, p));   // with every later day's parts read back, for "never" checks
const htmlPages = () => allFiles(DIST).filter((f) => f.endsWith('.html'));
const isStub = (html) => /http-equiv="refresh"/i.test(html);
const ogRecord = () => JSON.parse(readFileSync(new URL('../.astro/og-sources.json', import.meta.url), 'utf8'));
// Counsel 2026-12-18 on both logos: on their own page only, and no claimed relationship next to them.
const CLAIM = /official partner|sponsored by|in partnership with|endorsed by|affiliated with/i;

// 1. "Summer Discovery is now Discover Works." The name only; the 2026 facts stay, labelled 2026.
test('Discover Works: the new name everywhere, the old name nowhere, /summer-discovery/ forwards to /discover-works/', { skip }, () => {
  assert.ok(existsSync(join(DIST, 'discover-works', 'index.html')), '/discover-works/ was not built');
  const page = read('discover-works/index.html');
  assert.match(page, /<h1[^>]*>[\s\S]*?Discover Works[\s\S]*?<\/h1>/);
  for (const fact of ['The 2026 program', 'Where it ran in 2026', 'Incoming 1–10', '5 weeks']) assert.ok(page.includes(fact), `the 2026 fact "${fact}" is gone`);
  const old = allFiles(DIST).filter((f) => /\.(html|txt|xml|json|js)$/.test(f) && readShipped(f).includes('Summer Discovery')).map(rel);
  assert.deepEqual(old, [], 'the old name is still shown');
  // The old page is a forward now, never a page of its own; the old Wayne address skips straight to the new one.
  const stub = join(DIST, 'summer-discovery', 'index.html');
  if (existsSync(stub)) assert.ok(isStub(readFileSync(stub, 'utf8')) && readFileSync(stub, 'utf8').includes('/discover-works/'), '/summer-discovery/ is a page, not a forward');
  const redirects = read('_redirects').split('\n').map((l) => l.trim().split(/\s+/));
  for (const from of ['/summer-discovery/', '/summer-discovery-at-wayne/']) {
    assert.deepEqual(redirects.find((r) => r[0] === from)?.slice(1), ['/discover-works/', '301'], from);
  }
  for (const f of allFiles(DIST).filter((x) => /sitemap[^/]*\.xml$/.test(x))) {
    const t = readShipped(f);
    assert.ok(!t.includes('/summer-discovery'), `${rel(f)} lists the old address`);
  }
  const map = allFiles(DIST).filter((x) => /sitemap[^/]*\.xml$/.test(x)).map((f) => readShipped(f)).join(' ');
  assert.ok(map.includes('/discover-works/'), 'the sitemap does not list /discover-works/');
});

test('Discover Works logo: on its own page only, as sent, with no claimed relationship; never a share image', { skip }, () => {
  const LOGO = /\/_astro\/discover-works-logo\.[A-Za-z0-9_-]+\.(jpg|jpeg|webp|avif)/;
  const page = read('discover-works/index.html');
  assert.ok(LOGO.test(page), 'the logo is not on /discover-works/');
  assert.match(page, /<img [^>]*alt="Discover Works logo"/);
  assert.ok(!CLAIM.test(page.replace(/<[^>]*>/g, ' ')), 'a relationship claim on the page');
  const elsewhere = htmlPages().filter((f) => rel(f) !== 'discover-works/index.html' && LOGO.test(readShipped(f))).map(rel);
  assert.deepEqual(elsewhere, [], 'the logo is on another page');
  const shared = Object.entries(ogRecord().pages).filter(([, v]) => /logo/.test(v.key));
  assert.deepEqual(shared, [], 'a logo became a share image');
});

// 3. Holiday hours per gym, copied exactly from the two flyers; past lines left out; Dearborn Heights (an unlabelled
// flyer) only on the test site until HYPE confirms it (counsel, 2026-12-18).
const HOURS = {
  wayne: [['2026-12-24', 'Christmas Eve', 'Open until 4:00 PM'], ['2026-12-25', 'Christmas Day', 'Closed'],
    ['2026-12-31', 'New Year’s Eve', 'Open until 6:00 PM'], ['2027-01-01', 'New Year’s Day', 'Open 8 AM to 8 PM']],
  'dearborn-heights': [['2026-12-24', 'Christmas Eve', 'Open until 3:00 PM'], ['2026-12-25', 'Christmas Day', 'Closed'],
    ['2026-12-31', 'New Year’s Eve', 'Open until 3:00 PM'], ['2027-01-01', 'New Year’s Day', 'Open 8 AM to 4 PM']],
};
test('holiday hours: each gym\'s lines exactly as the flyers, none past the build day; Dearborn Heights on the test site only', { skip }, () => {
  const html = read('facility-updates/index.html');
  const day = process.env.HYPE_BUILD_DATE || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });
  const unesc = (s) => s.replace(/&#39;|&#x27;/g, '\'').replace(/&amp;/g, '&');
  const block = (g) => (html.match(new RegExp(`<div class="gym"[^>]*data-gym="${g}"[\\s\\S]*?</ul>`)) || [])[0];
  const src = readFileSync(new URL('../src/data/site.ts', import.meta.url), 'utf8');
  const confirmed = /export const dhHolidayHoursConfirmed = true;/.test(src);
  for (const [g, rows] of Object.entries(HOURS)) {
    const want = rows.filter(([d]) => d >= day);
    const b = block(g);
    const shown = g === 'wayne' || confirmed || MODE === 'preview';
    if (!shown || !want.length) { assert.equal(b, undefined, `${g}: holiday hours shown`); continue; }
    assert.ok(b, `${g}: no holiday hours block`);
    const got = [...b.matchAll(/<li[^>]*data-date="([^"]+)"[^>]*>[\s\S]*?<span class="h4"[^>]*>([^<]*)<\/span>\s*<span class="chip"[^>]*>([^<]*)<\/span>/g)].map((m) => [m[1], unesc(m[2]), unesc(m[3])]);
    assert.deepEqual(got, want, `${g}: lines`);
  }
  // On a real-site build while unconfirmed, no Dearborn Heights holiday time is anywhere on the page.
  if (MODE === 'live' && !confirmed) assert.ok(!/Open until 3:00 PM|Open 8 AM to 4 PM/.test(readEvery('facility-updates/index.html')), 'Dearborn Heights holiday hours on the real site before HYPE confirmed them');
  assert.ok(!/December 13|Dec 13/.test(readEvery('facility-updates/index.html')), 'the past Sunday Dec 13 line');
});

// 4. Events is its own top-level tab, no longer under About (staff: "Events needs to be in it's own tab at the top").
test('menu: Events is a top-level tab linking /events/, and no longer a link inside the About menu', { skip }, () => {
  const html = read('index.html');
  const header = (html.match(/<header\b[\s\S]*?<\/header>/) || [])[0];
  assert.ok(header, 'no header');
  const primary = (header.match(/<nav class="primary"[\s\S]*?<\/nav>/) || [])[0];
  assert.ok(primary, 'no primary nav');
  // Exactly one link to /events/ in the desktop menu, and it is a top-level tab (class nav-link), so none in a dropdown.
  const links = [...primary.matchAll(/<a [^>]*href="\/events\/"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.equal(links.length, 1, `${links.length} links to /events/ in the desktop menu`);
  assert.match(links[0][0], /class="nav-link/);
  assert.equal(links[0][1].replace(/<[^>]*>/g, '').trim(), 'Events');
  // Seven top-level items, About last.
  const tops = [...primary.matchAll(/<(?:button|a) [^>]*class="nav-link[^"]*"[^>]*>([\s\S]*?)<\/(?:button|a)>/g)].map((m) => m[1].replace(/<[^>]*>/g, '').trim());
  assert.deepEqual(tops, ['Membership', 'Programs', 'Facilities', 'Rentals', 'Locations', 'Events', 'About']);
});

// 5. The gala's own page for HYPE's QR code (www.hypeathletics.org/gala2027): only what the site already says.
test('gala page: /gala2027/ with the title, date, blurb and contact only; linked from its Events card; /gala2026/ forwards to it', { skip }, () => {
  assert.ok(existsSync(join(DIST, 'gala2027', 'index.html')), '/gala2027/ was not built');
  const html = read('gala2027/index.html');
  const text = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/&#39;/g, '\'').replace(/\s+/g, ' ');
  for (const s of ['HYPE 26th Anniversary Gala', 'Thursday, April 8, 2027', 'Venue, sponsorship and ticket details will be announced soon.', 'Sponsorship questions: Ali Faraj, afaraj@hypeathletics.org']) assert.ok(text.includes(s), `missing "${s}"`);
  // No venue, time, price or ticket link until HYPE gives them; no Event JSON-LD without a place.
  const main = (html.match(/<main\b[\s\S]*?<\/main>/) || [html])[0];
  assert.ok(!/\b\d{1,2}(:\d{2})?\s*(AM|PM)\b|\$\s*\d|tickets? (on sale|available)|buy tickets/i.test(main.replace(/<[^>]*>/g, ' ')), 'a time, price or ticket line');
  assert.ok(!/eventbrite|ticket[^"]*\.(com|org)|leagueapps/i.test(main), 'a ticket link');
  assert.ok(!/"@type":"Event"/.test(html), 'Event JSON-LD without a place');
  assert.match(read('events/index.html'), /<a href="\/gala2027\/"[^>]*>/, 'the Events gala card does not link /gala2027/');
  const r = read('_redirects').split('\n').map((l) => l.trim().split(/\s+/)).find((x) => x[0] === '/gala2026/');
  assert.deepEqual(r?.slice(1), ['/gala2027/', '301']);
  const stub = join(DIST, 'gala2026', 'index.html');
  if (existsSync(stub)) assert.ok(readFileSync(stub, 'utf8').includes('/gala2027/'), '/gala2026/ does not forward to /gala2027/');
});

// 2. The Michigan Wolves HYPE logo ("That's their logo") on the Wolves HYPE Soccer page; the page name stays.
// Counsel holds it for the real site until HYPE's written OK (media ledger, src/data/media-approvals.mjs, 'test'): a
// real-site build has no logo on the page, and the page stands without it.
test('Wolves HYPE Soccer logo: on its own page only (test site; none on the real site while held), with its alt, no claimed relationship; the page name unchanged', { skip }, () => {
  const LOGO = /\/_astro\/michigan-wolves-hype-logo\.[A-Za-z0-9_-]+\.(jpg|jpeg|webp|avif)/;
  const page = read('hype-wolves-soccer/index.html');
  if (MODE === 'preview') {
    assert.ok(LOGO.test(page), 'the logo is not on /hype-wolves-soccer/');
    assert.match(page, /<img [^>]*alt="Michigan Wolves HYPE logo"/);
  } else {
    assert.ok(!/michigan-wolves-hype-logo|alt="Michigan Wolves HYPE logo"/.test(page), 'the held logo is on the real site');
    assert.match(page, /href="https:\/\/hypedearborn\.leagueapps\.com\/events\/5018229-hype-wolves-soccer-tryouts"/, 'the tryout link left with the logo');
  }
  assert.match(page, /<h1[^>]*>[\s\S]*?Wolves HYPE Soccer[\s\S]*?<\/h1>/);
  assert.ok(!CLAIM.test(page.replace(/<[^>]*>/g, ' ')), 'a relationship claim on the page');
  const elsewhere = htmlPages().filter((f) => rel(f) !== 'hype-wolves-soccer/index.html' && LOGO.test(readShipped(f))).map(rel);
  assert.deepEqual(elsewhere, [], 'the logo is on another page');
});

// Jamal, 2026-12-18: "For programs we should separate events and programs." Family Events is no longer a program
// sport: /family-events/ forwards to /events/, and no page links it or lists it as a sport.
test('events out of programs: /family-events/ forwards to /events/; no page links it; it is no programs filter choice', { skip }, () => {
  const r = read('_redirects').split('\n').map((l) => l.trim().split(/\s+/)).find((x) => x[0] === '/family-events/');
  assert.deepEqual(r?.slice(1), ['/events/', '301']);
  const stub = join(DIST, 'family-events', 'index.html');
  assert.ok(existsSync(stub) && isStub(readFileSync(stub, 'utf8')) && readFileSync(stub, 'utf8').includes('/events/'), '/family-events/ is not a forward to /events/');
  const linking = htmlPages().filter((f) => !isStub(readShipped(f)) && /href="\/family-events\/"/.test(readShipped(f))).map(rel);
  assert.deepEqual(linking, []);
  assert.ok(!/value="family-events"/.test(readEvery('programs/index.html')), 'Family Events is a choice in the programs filter');
  for (const f of allFiles(DIST).filter((x) => /sitemap[^/]*\.xml$/.test(x))) assert.ok(!readShipped(f).includes('/family-events/'), `${rel(f)} lists /family-events/`);
});

// Jamal, 2026-12-18: "there should be an adult section under programs for any adult leagues etc." The Programs menu:
// Youth sports, Teams & camps, Adults, Training; Adults holds only links with something behind them.
test('menu: Programs has the groups Youth sports, Teams & camps, Adults, Training; Adults links only to what is open', { skip }, () => {
  const html = read('index.html');
  const primary = (html.match(/<nav class="primary"[\s\S]*?<\/nav>/) || [])[0];
  assert.ok(primary, 'no primary nav');
  const btn = primary.search(/>\s*Programs\s*<svg/);
  assert.ok(btn > 0, 'no Programs menu');
  // From the Programs button to the next top-level tab (Facilities).
  const next = primary.indexOf('class="nav-link', btn + 20);
  const block = primary.slice(btn, next > 0 ? next : undefined);
  const titles = [...block.matchAll(/<p class="eyebrow plain"[^>]*>([^<]*)<\/p>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  // Adults drops out only when none of its links has anything behind it; the programs list today has Tae Kwon Do 17+.
  const adults = (block.match(/>Adults<\/p>\s*<ul[^>]*>([\s\S]*?)<\/ul>/) || [])[1];
  if (adults) {
    assert.deepEqual(titles, ['Youth sports', 'Teams & camps', 'Adults', 'Training']);
    const links = [...adults.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    assert.ok(links.length > 0);
    for (const h of links) assert.ok(['/programs/?age=adults', '/adult-leagues/', '/programs/tae-kwon-do-adults/'].includes(h), `Adults links ${h}`);
    // A link to a program page only while that page is built; the sport page only while it is linked by the rule.
    if (links.includes('/programs/tae-kwon-do-adults/')) assert.ok(existsSync(join(DIST, 'programs', 'tae-kwon-do-adults', 'index.html')));
  } else {
    assert.deepEqual(titles, ['Youth sports', 'Teams & camps', 'Training']);
  }
  assert.ok(!block.includes('Teams, camps'), 'the old group title');
  // Counsel, 2026-12-18: the Tae Kwon Do 17+ class is never called "adults-only" or "18+" anywhere a visitor reads.
  const words = (h) => h.replace(/<(script|style|template)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ');
  const NEVER = /adults[ -]only|\b18\s*\+/i;
  // On every day the pages will show: the whole header with each later day's menus, and both pages.
  const everyHeader = (readEvery('index.html').match(/<header\b[\s\S]*?<\/header>/) || [''])[0];
  assert.ok(everyHeader.includes('Programs'), 'no header to check');
  assert.ok(!NEVER.test(words(everyHeader)), 'the Programs menu calls a program adults-only or 18+');
  assert.ok(!NEVER.test(words(readEvery('programs/index.html'))), '/programs/ calls a program adults-only or 18+');
  if (existsSync(join(DIST, 'programs', 'tae-kwon-do-adults', 'index.html'))) assert.ok(!NEVER.test(words(readEvery('programs/tae-kwon-do-adults/index.html'))), 'the Tae Kwon Do 17+ page says adults-only or 18+');
});

// Chief of Staff, 2026-12-18: the four-group Programs panel (1014 px) hung from its button ran past the right edge at
// 1180 px. A panel's width is fixed by its column count (220 px columns, 28 px gaps, 24 px padding, 1 px border), so a
// built page can say honestly which panels fit hanging from their button and that the others are centred under the
// bar. The pixel check itself is the Chief of Staff's screenshots at 1024, 1180, 1280 and 1440.
test('menu: every dropdown with 3 or more groups is centred under the header bar (li.wide), and every panel fits the narrowest desktop width', { skip }, () => {
  const html = read('index.html');
  const primary = (html.match(/<nav class="primary"[\s\S]*?<\/nav>/) || [])[0];
  assert.ok(primary, 'no primary nav');
  const DESKTOP_MIN = 1120; // Header.astro: the desktop menu shows from 1120 px.
  const items = primary.split(/<li\b/).slice(1).filter((s) => /data-menu-btn/.test(s.slice(0, s.indexOf('</button>'))));
  assert.ok(items.length > 0, 'no dropdowns');
  for (const it of items) {
    const cols = +((it.match(/--cols:(\d+)/) || [])[1] || 0);
    const width = cols * 220 + (cols - 1) * 28 + 48 + 2;
    const name = (it.match(/data-menu-btn[^>]*>\s*([^<]+)/) || [])[1]?.trim();
    const wide = /^[^>]*class="[^"]*\bwide\b/.test(it);
    assert.equal(wide, cols >= 3, `${name}: ${cols} groups, centred ${wide}`);
    if (wide) assert.ok(width <= DESKTOP_MIN - 32, `${name}: ${width} px panel is wider than ${DESKTOP_MIN} px less margins`);
  }
  // The centring rule is in the built stylesheet.
  const css = allFiles(DIST).filter((f) => f.endsWith('.css')).map((f) => readShipped(f)).join('\n');
  // (Scoped: each class may carry its data-astro-cid attribute.) Centred by left and right 0 with auto margins at its
  // content width; never by left 50% (which capped the width at half the bar, 2026-12-18).
  const rule = (css.match(/\.wide[^{}]*>[^{}]*\.menu[^{}]*\{([^}]*)\}/) || [])[1];
  assert.ok(rule, 'no centring rule for wide menus');
  // The minifier may merge left/right into inset-inline and split margin-inline, so either form passes.
  assert.match(rule, /width:max-content/);
  assert.match(rule, /(left:0\b[\s\S]*right:0\b|inset-inline:0\b)/);
  assert.match(rule, /(margin-inline:auto|margin-left:auto[\s\S]*margin-right:auto)/);
  assert.ok(!/left:50%|translate/.test(rule), 'the wide menu is placed with left: 50% or a transform');
});

// /programs/: the adults shortcut sets the existing Adults age filter, and shows only while a listed program is open
// to adults.
test('/programs/: "For adults: See adult programs" links to ?age=adults exactly while a listed program is open to adults', { skip }, () => {
  const html = read('programs/index.html');
  const anyAdults = [...html.matchAll(/data-ages="([^"]*)"/g)].some((m) => m[1].split(' ').includes('adults'));
  const shortcut = /<p class="for-adults"[^>]*>For adults: <a href="\/programs\/\?age=adults"[^>]*data-adults-shortcut[^>]*>See adult programs<\/a><\/p>/.test(html);
  assert.equal(shortcut, anyAdults, anyAdults ? 'no adults shortcut' : 'an adults shortcut with no program open to adults');
  assert.match(html, /<input type="radio" name="age" value="adults"/);
});

// Home "Next at HYPE": each event card carries the "Event" tag; no program card does.
test('home Next at HYPE: every event card is tagged Event; no program card is', { skip }, () => {
  const html = read('index.html');
  const items = [...html.matchAll(/<li\b[^>]*class="[^"]*\bne\b[^"]*"[\s\S]*?<\/li>\s*(?=<li\b[^>]*class="[^"]*\bne\b|<\/ol>)/g)].map((m) => m[0]);
  assert.ok(items.length > 0, 'no Next at HYPE items');
  for (const li of items) {
    const isEvent = /class="[^"]*\bne-soon\b/.test(li);
    const tagged = /<span class="ne-kind"[^>]*>Event<\/span>/.test(li);
    assert.equal(tagged, isEvent, `${(li.match(/data-slug="([^"]*)"/) || [])[1]}: ${isEvent ? 'an event without' : 'a program with'} the Event tag`);
  }
});

// Jamal, 2026-12-18 (on /join/, "space this out better"): the Senior "Just me / With partner" switch sits in its own
// labelled, indented block that shows and hides with the switch; the block's spacing is CSS (screenshots check it).
test('join: the Senior switch is in its own block, labelled by its visible "Senior plan for" line, hidden with the switch', { skip }, (t) => {
  if (!existsSync(join(DIST, 'join', 'index.html'))) { t.skip('no /join/ page in this build'); return; }
  const html = read('join/index.html');
  // The real-site /join/ carries no checkout (no "Who is it for?" block): nothing to check there.
  if (!html.includes('id="q-who"')) {
    assert.ok(!html.includes('data-partner-wrap') && !html.includes('Senior plan for'), 'a Senior block without its "Who is it for?" block');
    t.skip('this build\'s /join/ has no checkout ("Who is it for?" block)');
    return;
  }
  const wrap =(html.match(/<div class="partner-wrap"[^>]*data-partner-wrap[^>]*hidden[^>]*>[\s\S]*?<\/div>\s*<\/div>/) || [])[0];
  assert.ok(wrap, 'no hidden partner block');
  assert.match(wrap, /<p class="partner-label" id="q-partner"[^>]*>Senior plan for<\/p>/);
  assert.match(wrap, /role="radiogroup" aria-labelledby="q-partner" data-seg="partner"/);
  assert.ok(wrap.includes('>Just me</button>') && wrap.includes('>With partner</button>'));
  // The block sits between the main row and the helper line.
  const i = html.search(/\sdata-who[\s>]/), j = html.indexOf('data-partner-wrap'), k = html.indexOf('data-who-hint');
  assert.ok(i > 0 && i < j && j < k, 'order: row, Senior block, helper line');
  const src = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
  assert.match(src, /\(\$\('\[data-partner-wrap\]'\) as HTMLElement\)\.hidden = partnerSeg\.hidden;/);
});
