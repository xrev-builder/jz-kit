// Everyone on a front desk pass (Jamal, 2026-12-27). The first real online sign-up was a Couple: the form asked for the
// partner, the request never carried them, and they were lost. These tests take the PAGE'S OWN request code
// (src/pages/join.astro, submit handler and submitDesk) and follow it through the server to the row, the staff email
// and the ABC note. ABC's plans are its own read of 2026-12-17 (tests/fixtures/abc-allowed-plans-2026-12-17T1939.json).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transform } from 'esbuild';
import * as F from '../server/join-flow.mjs';
import { handleJoin } from '../server/join.js';
import { purgeOldContacts, whoElseLines } from '../server/joinstore.js';

const PAGE = readFileSync(new URL('../src/pages/join.astro', import.meta.url), 'utf8');
const READ = JSON.parse(readFileSync(new URL('./fixtures/abc-allowed-plans-2026-12-17T1939.json', import.meta.url), 'utf8')).results;
const COUPLE = '29174b883efe4ceb8a7e1c5a10f37c18';
const FAMILY = '5be264942bb1471c8dbb35f548b82790';
const SINGLE = '52148a47fd584eebb15e7406b05cacd5';
const Y = new Date().getFullYear();
const born = (age) => `${Y - age}-01-01`;
const TODAY = `${Y}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;

// The few statements a pass runs, with every column kept as written.
class Db {
  constructor() { this.rows = new Map(); this.failInsert = false; }
  prepare(sql) {
    const db = this;
    return { bind: (...a) => ({
      async first() {
        if (/FROM join_attempts WHERE tx = \?1 AND state = 'desk_pass'/.test(sql)) return db.rows.get(a[0]) || null;
        if (/join_counters/.test(sql)) return /^\s*SELECT/.test(sql) ? { n: 0 } : { n: 1 };
        return null;   // no saved plan list
      },
      async all() { return { results: [] }; },
      async run() {
        const ins = /^INSERT INTO join_attempts \(([^)]*)\)/.exec(sql);
        if (ins) {
          if (db.failInsert) throw new Error('D1_ERROR');
          if (db.rows.has(a[ins[1].split(', ').indexOf('tx')])) return { meta: { changes: 0 } };
          const row = Object.fromEntries(ins[1].split(', ').map((c, i) => [c, a[i]]));
          db.rows.set(row.tx, row); return { meta: { changes: 1 } };
        }
        if (/^UPDATE join_attempts SET first_name = ''/.test(sql)) {
          assert.match(sql, /people = NULL/); assert.match(sql, /OR people IS NOT NULL/);
          for (const r of db.rows.values()) if (r.created_at < a[0]) Object.assign(r, { first_name: '', people: null });
          return { meta: { changes: 1 } };
        }
        if (/^UPDATE join_attempts SET/.test(sql)) {
          const r = db.rows.get(a[0]);
          if (r) for (const m of sql.matchAll(/(\w+) = (?:\?(\d+)|'([^']*)')(?=,| WHERE)/g)) r[m[1]] = m[2] ? a[Number(m[2]) - 1] : m[3];
          return { meta: { changes: r ? 1 : 0 } };
        }
        return { meta: { changes: 1 } };
      },
    }) };
  }
}

let real; let log; let calls; let logs;
beforeEach(() => {
  real = globalThis.fetch; log = console.log; calls = []; logs = [];
  console.log = (...a) => logs.push(a.join(' '));
  globalThis.fetch = async (u, init = {}) => {
    const url = String(u); calls.push({ url, method: init.method || 'GET', body: init.body });
    const j = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
    if (url.includes('challenges.cloudflare.com')) return j({ success: true });
    if (url.includes('api.resend.com')) return j({ id: 'x' });
    if (/\/prospects$/.test(url)) return j({ status: { message: 'success' }, result: { prospectId: 'c'.repeat(32) } });
    if (/\/notes$/.test(url)) return j({ status: { message: 'success' } });
    const plan = /\/9554\/clubs\/plans\/([0-9a-f]{32})/.exec(url);
    if (plan && [COUPLE, FAMILY, SINGLE].includes(plan[1])) return j(READ[`9554/${plan[1]}`].body);
    if (/\/clubs$/.test(url)) return j({ status: { message: 'success' }, club: {} });
    return j({}, 404);
  };
});
afterEach(() => { globalThis.fetch = real; console.log = log; });

const ENV = () => ({ JOIN_ENABLED: 'true', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 's', JOIN_DB: new Db(), TURNSTILE_SECRET: 's', JOIN_ALERT_TO: 'staff@example.com',
  LEAD_RESEND_API_KEY: 'r', JOIN_MIN_AGE: '16', LEAD_FROM: 'HYPE <join@hypeathletics.org>', ABC_AGREEMENTS_ENABLED: '', ABC_PROSPECTS_ENABLED: 'true', ABC_PAYPAGE_OFF: 'true' });

// The page's own code: what the submit handler keeps, and the body submitDesk posts.
const cut = (from, to) => { const i = PAGE.indexOf(from); assert.ok(i > 0, from); const j = PAGE.indexOf(to, i); assert.ok(j > i, to); return PAGE.slice(i, j); };
async function pageRequest(env, planId, { first, people = [], household = false, page = {}, source = {} }) {
  const plans = await (await handleJoin(new Request('https://hype.test/api/join/plans?club=9554'), env, 'plans')).json();
  const plan = plans.plans.find((p) => p.planId === planId);
  assert.ok(plan, `${planId} is not listed`);
  const desk = cut('async function submitDesk(', 'function showPass(');
  const at = desk.indexOf('body: JSON.stringify(') + 'body: JSON.stringify('.length;
  const body = desk.slice(at, desk.indexOf(') });\n      res = await r.json();', at));
  const ts = `globalThis.run = (m: Json, people: Json[]) => {
    ${cut('  const passPeople =', '\n\n')}
    ${cut('st.secondaries = deskMode()', "track('details_submit'")}
    return ${body};
  };`;
  const { code } = await transform(ts, { loader: 'ts' });
  const st = { club: '9554', plan, deskRequest: 'ab'.repeat(16) };
  const ctx = { st, $: () => ({ value: '' }), ageOn: F.ageOn, localDay: () => TODAY, deskMode: () => true, householdBox: () => ({ checked: household }), pageData: () => page, tsToken: 't', window: { hypeSource: () => source } };
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx);
  return { st, body: JSON.parse(JSON.stringify(ctx.run(first, people))) };
}
const post = async (env, body, headers = {}) => {
  calls = [];
  const res = await handleJoin(new Request('https://hype.test/api/join/prospect', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }), env, 'prospect');
  const mail = calls.filter((c) => c.url.includes('api.resend.com')).map((c) => JSON.parse(c.body));
  const note = calls.filter((c) => /\/notes$/.test(c.url)).map((c) => JSON.parse(c.body).note.text)[0] || '';
  return { status: res.status, d: await res.json(), mail, note, abc: calls.filter((c) => c.method === 'POST' && c.url.includes('abcfinancial')), row: env.JOIN_DB.rows.get('ab'.repeat(16)) };
};
const MARY = { firstName: 'Mary', lastName: 'Jones', email: 'mary@example.com', cellPhone: '3135550100', birthday: born(36) };
const ANN = { firstName: 'Ann', lastName: 'Smith', birthday: born(35) };
const KIDS = [[9, 'Sam'], [12, 'Lee'], [15, 'Kim'], [3, 'Joe']].map(([a, n]) => ({ firstName: n, lastName: 'Jones', birthday: born(a) }));
const PEOPLE_COUPLE = [{ first: 'Ann', last: 'Smith', age: 35 }];

test('Couple, from the page\'s request to the row, the staff email and the ABC note: the partner is on all three; ages only, no birth date leaves the page', async () => {
  const env = ENV();
  const { body } = await pageRequest(env, COUPLE, { first: MARY, people: [ANN] });
  assert.deepEqual(body.secondaries, [{ firstName: 'Ann', lastName: 'Smith', age: 35 }]);
  assert.equal(body.member.age, 36);
  assert.equal(/birthday|-01-01/.test(JSON.stringify(body)), false, 'no birth date in the request');
  const o = await post(env, body);
  assert.deepEqual([o.status, o.d.state], [200, 'pass']);
  assert.deepEqual(JSON.parse(o.row.people), { people: PEOPLE_COUPLE });
  assert.equal(o.mail.length >= 1, true);
  const staff = o.mail.find((m) => m.to[0] === 'staff@example.com');
  assert.ok(staff.text.includes('Who else is on it: 1 more person\nAlso on it: Ann Smith, adult\n'), staff.text);
  assert.equal(staff.text.includes(F.FAMILY_CHECK_LINE), false, 'the ID check is for Family passes');
  assert.ok(staff.html.includes('Ann Smith, adult'));
  assert.match(o.note, /Plan: .*\. Also on it: Ann Smith\. Due at sign-up/);
  // Different last names are fine: there is no last-name rule (legal, 2026-12-27).
  assert.equal(/last name/i.test(staff.text), false);
  // The names reach no log line, and no outside service but HYPE's email and ABC.
  assert.equal(logs.some((l) => /Ann|Smith|Mary|Jones/.test(l)), false, logs.join('\n'));
  for (const c of calls) if (/Ann|Smith/.test(String(c.body || ''))) assert.match(c.url, /api\.resend\.com|\/notes$/);
});

test('Family, from the page\'s request: all five others, each with "adult" or "child, age N" and the ID check; the tick is on the row', async () => {
  const env = ENV();
  const { body } = await pageRequest(env, FAMILY, { first: MARY, people: [ANN, ...KIDS], household: true });
  const o = await post(env, body);
  assert.equal(o.status, 200, JSON.stringify(o.d));
  const saved = JSON.parse(o.row.people);
  assert.deepEqual(saved.people.map((p) => [p.first, p.last, p.age]), [['Ann', 'Smith', 35], ['Sam', 'Jones', 9], ['Lee', 'Jones', 12], ['Kim', 'Jones', 15], ['Joe', 'Jones', 3]]);
  assert.equal(saved.same_address_ticked, true);
  const staff = o.mail.find((m) => m.to[0] === 'staff@example.com');
  for (const w of ['Ann Smith, adult', 'Sam Jones, child, age 9', 'Lee Jones, child, age 12', 'Kim Jones, child, age 15', 'Joe Jones, child, age 3']) {
    assert.ok(staff.text.includes(`Also on it: ${w}. Check ID and address before activating`), w);
    assert.ok(staff.html.includes(w), w);
  }
  assert.ok(staff.text.includes('Who else is on it: 5 more people') && staff.text.includes('Same address: they ticked'));
  assert.match(o.note, /Also on it: Ann Smith, Sam Jones, Lee Jones, Kim Jones, Joe Jones\./);
  // HYPE's answer on people who aren't there has a slot; empty today, so no line.
  assert.equal(F.ABSENT_PEOPLE_LINE, '');
  assert.equal(staff.text.includes('absent'), false);
  // The same request again: the same names from the row, no second email.
  const again = await post(env, body);
  assert.deepEqual(again.d.pass.people, ['Ann Smith', 'Sam Jones', 'Lee Jones', 'Kim Jones', 'Joe Jones']);
  assert.equal(again.mail.length, 0);
});

test('refused on the server, in plain words, with nothing saved, sent or written to ABC', async () => {
  const cases = [
    ['Couple alone', COUPLE, { people: [] }, 'none'],
    ['Family alone', FAMILY, { people: [], household: true }, 'none'],
    ['Family, box not ticked', FAMILY, { people: [ANN] }, 'household'],
    ['Family, two extra adults', FAMILY, { people: [ANN, { ...ANN, firstName: 'Bea' }], household: true }, 'extra_adult'],
    ['Family, five kids', FAMILY, { people: [...KIDS, { ...KIDS[0], firstName: 'Max' }], household: true }, 'kids'],
    ['Couple, two more', COUPLE, { people: [ANN, { ...ANN, firstName: 'Bea' }] }, 'too_many'],
    ['no birth date', COUPLE, { people: [{ ...ANN, birthday: '' }] }, 'age'],
    ['no last name', COUPLE, { people: [{ ...ANN, lastName: '' }] }, 'names'],
    ['a birth date alone', COUPLE, { people: [{ firstName: '', lastName: '', birthday: born(30) }] }, 'names'],
  ];
  for (const [label, plan, form, code] of cases) {
    const env = ENV();
    const { body } = await pageRequest(env, plan, { first: MARY, ...form });
    const o = await post(env, body);
    assert.deepEqual([o.status, o.d.error, o.d.code, o.d.message], [400, 'people', code, F.PEOPLE_LINES[code]], label);
    assert.deepEqual([o.row, o.mail.length, o.abc.length], [undefined, 0, 0], label);
  }
  // An older open page that never sends them is refused too, never a pass with someone missing.
  const env = ENV();
  const { body } = await pageRequest(env, COUPLE, { first: MARY, people: [ANN] });
  delete body.secondaries;
  assert.equal((await post(env, body)).d.code, 'none');
});

test('a single parent\'s 18 year old is the second adult; a plan for one person needs nobody and saves none', async () => {
  const env = ENV();
  const kid18 = { firstName: 'Sam', lastName: 'Jones', birthday: born(18) };
  const o = await post(env, (await pageRequest(env, FAMILY, { first: MARY, people: [kid18, KIDS[1]], household: true })).body);
  assert.equal(o.status, 200);
  assert.ok(o.mail[0].text.includes('Sam Jones, adult'));
  const one = ENV();
  const s = await post(one, (await pageRequest(one, SINGLE, { first: MARY })).body);
  assert.deepEqual([s.status, s.row.people], [200, null]);
  assert.equal(/Also on it|Who else/.test(s.mail[0].text + s.note), false);
});

test('the ad ids are on the pass row as on a card sign-up; a child, an opt-out, GPC or an unknown age means no ad upload; still a lead', async () => {
  const source = { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'c1', gclid: 'abc123' };
  const page = { fbc: 'fb.1.1700000000000.abc', fbp: 'fb.1.1700000000000.123', ga_client_id: '11.22', page_path: '/join/', consent_ad_user_data: 'granted' };
  const run = async (plan, form, change = (b) => b, headers = {}) => { const env = ENV(); const { body } = await pageRequest(env, plan, { first: MARY, source, page, ...form }); return (await post(env, change(body), headers)).row; };
  const a = await run(COUPLE, { people: [ANN] });
  assert.deepEqual([a.gclid, a.utm_source, a.utm_campaign, a.fbc, a.fbp, a.ga_client_id, a.page_path], ['abc123', 'google', 'c1', page.fbc, page.fbp, '11.22', '/join/']);
  assert.deepEqual([a.gpc, a.opt_out, a.has_minor, a.ads_upload_ok, a.state], [0, 0, 0, 1, 'desk_pass']);
  assert.match(a.email_sha256, /^[0-9a-f]{64}$/);
  const kids = await run(FAMILY, { people: [ANN, KIDS[0]], household: true });
  assert.deepEqual([kids.has_minor, kids.ads_upload_ok], [1, 0]);
  const out = await run(COUPLE, { people: [ANN] }, undefined, { Cookie: 'hype_dns=1' });
  assert.deepEqual([out.opt_out, out.ads_upload_ok], [1, 0]);
  const gpc = await run(COUPLE, { people: [ANN], page: { ...page, gpc: true } });
  assert.deepEqual([gpc.gpc, gpc.ads_upload_ok], [1, 0]);
  const unknown = await run(COUPLE, { people: [ANN] }, (b) => { delete b.member.age; return b; });
  assert.equal(unknown, undefined);   // refused since 2026-12-31: the plan asks for a date of birth
});

test('real names: kept as typed on the row, the pass and the staff email, for both people; plain letters only in what goes to ABC', async () => {
  const cases = [
    ['José', 'O’Neil', 'Jose', "O'Neil"], ["D'Angelo", 'Al-Hassan', "D'Angelo", 'Al-Hassan'], ['Søren', 'Łukasik', 'Soren', 'Lukasik'],
    ['Mary Ann', 'El-Sayed Jr.', 'Mary Ann', 'El-Sayed Jr'], ['Zoë', 'Muñoz García', 'Zoe', 'Munoz Garcia'], ["‘Ali", 'Weiß', 'Ali', 'Weiss'],
  ];
  for (const [first, last, abcFirst, abcLast] of cases) {
    assert.deepEqual([F.passName('firstName', first), F.passName('lastName', last)], [{ value: first, problem: '' }, { value: last, problem: '' }]);
    const env = ENV();
    const { body } = await pageRequest(env, COUPLE, { first: { ...MARY, firstName: first, lastName: last }, people: [{ ...ANN, firstName: first, lastName: last }] });
    const o = await post(env, body);
    assert.equal(o.status, 200, `${first} ${last}: ${JSON.stringify(o.d)}`);
    assert.deepEqual([o.row.first_name, o.row.last_name, o.d.pass.firstName, o.d.pass.lastName], [first, last, first, last]);
    assert.deepEqual(JSON.parse(o.row.people).people[0], { first, last, age: 35 });
    const staff = o.mail.find((m) => m.to[0] === 'staff@example.com');
    assert.ok(staff.text.includes(`Name: ${first} ${last}\n`) && staff.text.includes(`Also on it: ${first} ${last}, adult`), staff.text);
    const sent = JSON.parse(o.abc.find((c) => /\/prospects$/.test(c.url)).body).prospects[0].prospect.personal;
    assert.deepEqual([sent.firstName, sent.lastName], [abcFirst, abcLast]);
    assert.ok(o.note.includes(`Also on it: ${abcFirst} ${abcLast}. `), o.note);
  }
});

test('a name in another alphabet gets its pass; ABC is not sent a guess, and staff are told to add them by hand', async () => {
  const env = ENV();
  const o = await post(env, (await pageRequest(env, COUPLE, { first: { ...MARY, firstName: 'محمد', lastName: 'علي' }, people: [ANN] })).body);
  assert.deepEqual([o.status, o.row.first_name, o.d.pass.lastName, o.abc.length, o.row.prospect_state], [200, 'محمد', 'علي', 0, 'failed']);
  assert.ok(o.mail[0].text.includes('Name: محمد علي\n') && o.mail[0].text.includes('add them by hand'));
});

test('a name that is too long says so and points to the front desk; not a name asks to check it; the same for both people, and on the page', async () => {
  const long = 'Christopher-Alexander';
  for (const [who, name, code] of [['first', long, 'long_name'], ['other', long, 'long_name'], ['first', 'Ann!', 'format'], ['other', '3rd', 'format'], ['first', '<b>Ann</b>', 'format'], ['other', "'-", 'format']]) {
    const env = ENV();
    const { body } = await pageRequest(env, COUPLE, { first: who === 'first' ? { ...MARY, firstName: name } : MARY, people: [who === 'other' ? { ...ANN, firstName: name } : ANN] });
    const o = await post(env, body);
    assert.deepEqual([o.status, o.d.error, o.d.code, o.d.message, o.row, o.mail.length], [400, 'people', code, F.PEOPLE_LINES[code], undefined, 0], `${who} ${name}`);
  }
  assert.match(F.PEOPLE_LINES.long_name, /too long .* front desk/);
  assert.equal(/check|letters/i.test(F.PEOPLE_LINES.long_name), false, 'never says it is misspelled');
  assert.equal(F.PEOPLE_LINES.format, 'Please check each person’s name. Enter it as it appears on their ID.');
  assert.equal(F.PARTNER_NOTE, 'The second person on this membership. Their name and date of birth, as on their ID.');
  // The boxes don't cut a long name short, so the person sees why; the page runs the server's own check.
  assert.equal((PAGE.match(/name="(firstName|lastName)" autocomplete="(given|family)-name" maxlength="60"/g) || []).length >= 2, true);
  assert.equal(/f\('(firstName|lastName)', '[^']*', `maxlength="(15|19)"/.test(PAGE), false);
  assert.ok(PAGE.includes("const { problem } = passName(i.name, v); return problem ? nameLine(problem) : '';"));
});

test('names (CTO, 2026-12-27): over 60 characters typed is too long whatever they are; a web address never stays one; St.John gets its space and J.R. stays', async () => {
  const dots = `Ann${'.'.repeat(100)}`; const marks = `A${'\u0301'.repeat(100)}`;
  for (const n of [dots, marks]) for (const f of ['firstName', 'lastName']) assert.equal(F.passName(f, n).problem, 'long');
  for (const [who, name] of [['first', dots], ['other', marks]]) {
    const env = ENV();
    const { body } = await pageRequest(env, COUPLE, { first: who === 'first' ? { ...MARY, firstName: name } : MARY, people: [who === 'other' ? { ...ANN, firstName: name } : ANN] });
    const o = await post(env, body);
    assert.deepEqual([o.status, o.d.code, o.d.message, o.row, o.mail.length], [400, 'long_name', F.PEOPLE_LINES.long_name, undefined, 0], who);
  }
  assert.deepEqual([F.passName('lastName', 'St.John'), F.passName('firstName', 'J.R.')], [{ value: 'St. John', problem: '' }, { value: 'J.R.', problem: '' }]);
  // A web address as the name of both people: spaces on the row, the pass and in every email; "evil.com" nowhere.
  const env = ENV();
  const { body } = await pageRequest(env, COUPLE, { first: { ...MARY, firstName: 'www.evil.com' }, people: [{ ...ANN, firstName: 'www.evil.com' }] });
  const o = await post(env, body);
  assert.deepEqual([o.status, o.row.first_name, o.d.pass.firstName, JSON.parse(o.row.people).people[0].first], [200, 'www. evil. com', 'www. evil. com', 'www. evil. com']);
  assert.ok(o.mail.length > 0 && o.mail[0].text.includes('Name: www. evil. com Jones'));
  assert.equal(/evil\.com/.test(JSON.stringify([o.row, o.d, o.mail, o.abc.map((c) => c.body)])), false);
});

test('kept a year, then cleared with the other contact fields; the column is in the schema and the migration', async () => {
  const db = new Db(); db.rows.set('old', { tx: 'old', created_at: '2020-01-01T00:00:00.000Z', first_name: 'A', people: '{}' });
  await purgeOldContacts(db);
  assert.deepEqual([db.rows.get('old').first_name, db.rows.get('old').people], ['', null]);
  assert.match(readFileSync(new URL('../deploy/join-schema.sql', import.meta.url), 'utf8'), /\n  people TEXT,\n/);
  assert.match(readFileSync(new URL('../deploy/join-migrate.sh', import.meta.url), 'utf8'), /pass_code people"/);
});

test('the page: HYPE\'s Family rules, the required tick (never pre-ticked), what to bring from its one place; the pass lists the names', () => {
  assert.equal(F.HOUSEHOLD_LINE, 'Everyone on this membership is family and lives at the same address.');
  assert.ok(PAGE.includes('data-people-rules hidden>{FAMILY_RULES.map((l) => <li>{l}</li>)}</ul>'));
  assert.ok(PAGE.includes('<input type="checkbox" data-household /> <span>{HOUSEHOLD_LINE}</span>'));
  assert.equal(PAGE.split('{FAMILY_BRING_LINE}').length - 1, 2, 'the form and the pass');
  assert.equal(PAGE.includes('proof of age'), false, 'its words are in server/join-flow.mjs only');
  assert.ok(PAGE.includes("$('[data-pass-people-names]').textContent = others.join(', ');"));
  assert.ok(PAGE.includes("if (r && r.status === 400 && res.error === 'people' && res.message) { err('details', res.message); return; }"));
  // The page and the server run the same check.
  assert.ok(PAGE.includes('const c = peopleCheck(st.plan, passPeople(people), { household: householdBox().checked });'));
  assert.deepEqual(whoElseLines({ others: [{ firstName: 'Bo', lastName: 'Li', age: 0 }] }).slice(1), ['Also on it: Bo Li, child, under 1']);
});
