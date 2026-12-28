// The production deploy (deploy/deploy-live.py, technical reviewer 2026-12-19): written, NOT RUN. These tests run its
// checks with no network (a fake Cloudflare API), read its source for the order of steps, run the real Worker code in
// production mode, and check the build stamp (integrations/build-stamp.mjs). Reviewer's points 1-5 and 9 each have a test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { namesSandbox, handleJoin } from '../server/join.js';
import { commitOf, fileRecord, sourceHash, hashLines } from '../integrations/build-stamp.mjs';
import { createHash } from 'node:crypto';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC = readFileSync(join(ROOT, 'deploy', 'deploy-live.py'), 'utf8');
const py = existsSync('/usr/bin/python3') || existsSync('/usr/local/bin/python3');
const noPy = !py && 'no python3';

const runPy = (body) => {
  const r = spawnSync('python3', ['-I', '-c', [
    'import sys, json, os, tempfile, importlib.util, datetime',
    `spec = importlib.util.spec_from_file_location('dl', ${JSON.stringify(join(ROOT, 'deploy', 'deploy-live.py'))})`,
    'dl = importlib.util.module_from_spec(spec); spec.loader.exec_module(dl)',
    body,
  ].join('\n')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
};

test('deploy-live: every refusal (test-site build, sandbox settings, write switches, joining, sandbox secrets)', { skip: noPy }, () => {
  const o = runPy([
    'REAL = "<html><head><title>HYPE</title></head></html>"',
    'TEST = "<html><head><meta name=\\"robots\\" content=\\"noindex, nofollow\\"></head></html>"',
    'b = dl.bindings("a" * 40, "ns1", "ns2", "d1")',
    'pt = lambda n, t: {"type": "plain_text", "name": n, "text": t}',
    'print(json.dumps({',
    '  "clean": dl.refusals({}, REAL, b, ["LEAD_RESEND_API_KEY", "TURNSTILE_SECRET", "JOIN_EVENT_SALT"]),',
    '  "preview": dl.refusals({"PUBLIC_PREVIEW": "1"}, REAL),',
    '  "previewTrue": dl.refusals({"PUBLIC_PREVIEW": "true"}, REAL),',
    '  "envSandbox": dl.refusals({"JOIN_SANDBOX": "true", "JOIN_SANDBOX_KEY": "k"}, REAL),',
    '  "noindex": dl.refusals({}, TEST),',
    '  "bindSandbox": dl.refusals({}, REAL, b + [pt("JOIN_PREVIEW", "true")]),',
    '  "writes": dl.refusals({}, REAL, b + [pt("ABC_AGREEMENTS_ENABLED", "true")]),',
    '  "joining": dl.refusals({}, REAL, [x for x in b if x["name"] != "JOIN_ENABLED"] + [pt("JOIN_ENABLED", "true")]),',
    '  "secret": dl.refusals({}, REAL, b, ["JOIN_SANDBOX_KEY", "JOIN_ENABLED"]),',
    '  "names": [x["name"] for x in b],',
    '  "joinEnabled": [x.get("text") for x in b if x["name"] == "JOIN_ENABLED"],',
    '}))',
  ].join('\n'));
  assert.deepEqual(o.clean, []);
  assert.equal(o.preview.length, 1);
  assert.deepEqual(o.previewTrue, []);   // only exactly "1" is the test-site build (src/lib/build-mode.mjs)
  assert.equal(o.envSandbox.length, 2);
  assert.match(o.noindex.join(' '), /noindex/);
  assert.match(o.bindSandbox.join(' '), /JOIN_PREVIEW/);
  assert.match(o.writes.join(' '), /ABC_AGREEMENTS_ENABLED/);
  assert.match(o.joining.join(' '), /JOIN_ENABLED is set/);
  assert.match(o.secret.join(' '), /secret named JOIN_SANDBOX_KEY/);
  assert.match(o.secret.join(' '), /secret named JOIN_ENABLED/);
  assert.deepEqual(o.names, ['SITE', 'DAYPASS', 'JOIN_DB', 'SITE_URL', 'JOIN_ENABLED', 'ABC_AGREEMENTS_ENABLED', 'META_CAPI_ENABLED', 'JOIN_BUILD_ID', 'JOIN_CARD_DRAFT_SECOND_PASS', 'JOIN_REFUSED_TO_PROSPECT', 'DESK_PASS_EMAIL', 'TOUR_TO_ABC']);
  assert.deepEqual(o.joinEnabled, ['']);
});

test('deploy-live switches: JOIN_CARD_DRAFT_SECOND_PASS is always bound, empty by default, "true" only when set exactly; anything else refused; never a secret', { skip: noPy }, () => {
  const o = runPy([
    'cases = {"none": {}, "empty": {"HYPE_LIVE_JOIN_CARD_DRAFT_SECOND_PASS": ""}, "on": {"HYPE_LIVE_JOIN_CARD_DRAFT_SECOND_PASS": "true"},',
    '  "spaced": {"HYPE_LIVE_JOIN_CARD_DRAFT_SECOND_PASS": " true "}, "yes": {"HYPE_LIVE_JOIN_CARD_DRAFT_SECOND_PASS": "yes"}, "TRUE": {"HYPE_LIVE_JOIN_CARD_DRAFT_SECOND_PASS": "TRUE"}}',
    'r = {k: list(dl.switch_env(v)) for k, v in cases.items()}',
    'val = lambda b: [x["text"] for x in b if x["name"] == "JOIN_CARD_DRAFT_SECOND_PASS"]',
    'REAL = "<html></html>"',
    'b = dl.bindings("a" * 40, "ns1", "ns2", "d1")',
    'print(json.dumps({"r": r, "default": val(b), "on": val(dl.bindings("a" * 40, "ns1", "ns2", "d1", switches=r["on"][0])),',
    '  "junk": val(dl.bindings("a" * 40, "ns1", "ns2", "d1", switches={"JOIN_CARD_DRAFT_SECOND_PASS": "yes"})),',
    '  "secret": dl.refusals({}, REAL, b, ["JOIN_CARD_DRAFT_SECOND_PASS"]), "clean": dl.refusals({}, REAL, b, [])}))',
  ].join('\n'));
  assert.deepEqual(o.r.none, [{ JOIN_CARD_DRAFT_SECOND_PASS: '', JOIN_REFUSED_TO_PROSPECT: '', DESK_PASS_EMAIL: '', TOUR_TO_ABC: '', META_CAPI_ENABLED: '' }, []]);
  assert.deepEqual(o.r.empty, [{ JOIN_CARD_DRAFT_SECOND_PASS: '', JOIN_REFUSED_TO_PROSPECT: '', DESK_PASS_EMAIL: '', TOUR_TO_ABC: '', META_CAPI_ENABLED: '' }, []]);
  assert.deepEqual(o.r.on, [{ JOIN_CARD_DRAFT_SECOND_PASS: 'true', JOIN_REFUSED_TO_PROSPECT: '', DESK_PASS_EMAIL: '', TOUR_TO_ABC: '', META_CAPI_ENABLED: '' }, []]);
  assert.deepEqual(o.r.spaced, [{ JOIN_CARD_DRAFT_SECOND_PASS: 'true', JOIN_REFUSED_TO_PROSPECT: '', DESK_PASS_EMAIL: '', TOUR_TO_ABC: '', META_CAPI_ENABLED: '' }, []]);
  for (const k of ['yes', 'TRUE']) { assert.equal(o.r[k][0].JOIN_CARD_DRAFT_SECOND_PASS, ''); assert.match(o.r[k][1].join(' '), /HYPE_LIVE_JOIN_CARD_DRAFT_SECOND_PASS must be empty \(off\) or "true"/, k); }
  assert.deepEqual(o.default, ['']);
  assert.deepEqual(o.on, ['true']);
  assert.deepEqual(o.junk, ['']);
  assert.match(o.secret.join(' '), /secret named JOIN_CARD_DRAFT_SECOND_PASS: it is bound as a plain value from HYPE_LIVE_JOIN_CARD_DRAFT_SECOND_PASS/);
  assert.deepEqual(o.clean, []);
  // The test site binds it empty too (deploy/deploy-preview.py).
  const preview = readFileSync(new URL('../deploy/deploy-preview.py', import.meta.url), 'utf8');
  assert.match(preview, /\{'type': 'plain_text', 'name': 'JOIN_CARD_DRAFT_SECOND_PASS', 'text': ''\}/);
});

test('deploy-live switches: JOIN_REFUSED_TO_PROSPECT is always bound, empty by default (it writes to ABC), "true" only when set exactly; never a secret; the test site binds it empty', { skip: noPy }, () => {
  const o = runPy([
    'val = lambda b: [x["text"] for x in b if x["name"] == "JOIN_REFUSED_TO_PROSPECT"]',
    'REAL = "<html></html>"',
    'on, onBad = dl.switch_env({"HYPE_LIVE_JOIN_REFUSED_TO_PROSPECT": "true"})',
    'yes, yesBad = dl.switch_env({"HYPE_LIVE_JOIN_REFUSED_TO_PROSPECT": "yes"})',
    'b = dl.bindings("a" * 40, "ns1", "ns2", "d1")',
    'print(json.dumps({"default": val(b), "on": val(dl.bindings("a" * 40, "ns1", "ns2", "d1", switches=on)), "onBad": onBad,',
    '  "yes": yes, "yesBad": yesBad, "secret": dl.refusals({}, REAL, b, ["JOIN_REFUSED_TO_PROSPECT"])}))',
  ].join('\n'));
  assert.deepEqual(o.default, ['']);
  assert.deepEqual(o.on, ['true']); assert.deepEqual(o.onBad, []);
  assert.equal(o.yes.JOIN_REFUSED_TO_PROSPECT, '');
  assert.match(o.yesBad.join(' '), /HYPE_LIVE_JOIN_REFUSED_TO_PROSPECT must be empty \(off\) or "true"/);
  assert.match(o.secret.join(' '), /secret named JOIN_REFUSED_TO_PROSPECT: it is bound as a plain value from HYPE_LIVE_JOIN_REFUSED_TO_PROSPECT/);
  const preview = readFileSync(new URL('../deploy/deploy-preview.py', import.meta.url), 'utf8');
  assert.match(preview, /\{'type': 'plain_text', 'name': 'JOIN_REFUSED_TO_PROSPECT', 'text': ''\}/);
});

test('deploy-live switches: DESK_PASS_EMAIL (the pass emailed to the person) is always bound, empty by default, "true" only when set exactly; the test site binds it empty', { skip: noPy }, () => {
  const o = runPy([
    'val = lambda b: [x["text"] for x in b if x["name"] == "DESK_PASS_EMAIL"]',
    'on, onBad = dl.switch_env({"HYPE_LIVE_DESK_PASS_EMAIL": "true"}); yes, yesBad = dl.switch_env({"HYPE_LIVE_DESK_PASS_EMAIL": "yes"})',
    'print(json.dumps({"default": val(dl.bindings("a" * 40, "ns1", "ns2", "d1")), "on": val(dl.bindings("a" * 40, "ns1", "ns2", "d1", switches=on)), "onBad": onBad, "yes": yes["DESK_PASS_EMAIL"], "yesBad": yesBad}))',
  ].join('\n'));
  assert.deepEqual([o.default, o.on, o.onBad, o.yes], [[''], ['true'], [], '']);
  assert.match(o.yesBad.join(' '), /HYPE_LIVE_DESK_PASS_EMAIL must be empty \(off\) or "true"/);
  assert.match(readFileSync(new URL('../deploy/deploy-preview.py', import.meta.url), 'utf8'), /\{'type': 'plain_text', 'name': 'DESK_PASS_EMAIL', 'text': ''\}/);
});

test('deploy-live switches: META_CAPI_ENABLED is bound exactly once, "false" by default, "true" only when set exactly; never a secret', { skip: noPy }, () => {
  const o = runPy([
    'val = lambda b: [x["text"] for x in b if x["name"] == "META_CAPI_ENABLED"]',
    'on, onBad = dl.switch_env({"HYPE_LIVE_META_CAPI_ENABLED": "true"}); yes, yesBad = dl.switch_env({"HYPE_LIVE_META_CAPI_ENABLED": "yes"})',
    'b = dl.bindings("a" * 40, "ns1", "ns2", "d1")',
    'print(json.dumps({"default": val(b), "on": val(dl.bindings("a" * 40, "ns1", "ns2", "d1", switches=on)), "onBad": onBad,',
    '  "yes": val(dl.bindings("a" * 40, "ns1", "ns2", "d1", switches=yes)), "yesBad": yesBad, "secret": dl.refusals({}, "<html></html>", b, ["META_CAPI_ENABLED"])}))',
  ].join('\n'));
  assert.deepEqual([o.default, o.on, o.onBad, o.yes], [['false'], ['true'], [], ['false']]);
  assert.match(o.yesBad.join(' '), /HYPE_LIVE_META_CAPI_ENABLED must be empty \(off\) or "true"/);
  assert.match(o.secret.join(' '), /secret named META_CAPI_ENABLED/);
});

// JOINING ON (technical reviewer, 2026-12-19): release --joining-on only, with every check.
const JOIN_ENV_OK = { HYPE_LIVE_JOIN_ALERT_TO: 'desk@hypeathletics.org, manager@hypeathletics.org', HYPE_LIVE_LEAD_FROM: 'HYPE Athletics <join@hypeathletics.org>',
  HYPE_LIVE_ABC_DAILY_CAP: '1500', HYPE_LIVE_ABC_SALE_RESERVE: '200' };
const TVX = 'a'.repeat(64);
const CODE_OK = { termsVersion: TVX, openPlans: { '9554': { ['d'.repeat(32)]: 'Individual MTM: one person, month to month.' }, '9553': { ['e'.repeat(32)]: 'Wayne Only Individual - MTM: one person, month to month.' } } };
const SECRETS_OK = ['ABC_APP_ID', 'ABC_APP_KEY', 'JOIN_EVENT_SALT', 'TURNSTILE_SECRET', 'LEAD_RESEND_API_KEY'];

test('deploy-live joining: bindings turn the checkout on only with the values; without them both switches are bound empty', { skip: noPy }, () => {
  const o = runPy([
    `vals, bad = dl.joining_env(${JSON.stringify(JOIN_ENV_OK)})`,
    'on = dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=vals)',
    'off = dl.bindings("a" * 40, "ns1", "ns2", "d1")',
    'REAL = "<html></html>"',
    'print(json.dumps({"bad": bad, "on": {x["name"]: x.get("text") for x in on if x["type"] == "plain_text"},',
    '  "off": {x["name"]: x.get("text") for x in off if x["type"] == "plain_text"},',
    '  "refOn": dl.refusals({}, REAL, on, [], joining=True), "refOnNoFlag": dl.refusals({}, REAL, on, []),',
    '  "prospects": dl.refusals({}, REAL, on + [{"type": "plain_text", "name": "ABC_PROSPECTS_ENABLED", "text": "true"}], [], joining=True),',
    '  "secretSwitch": dl.refusals({}, REAL, on, ["JOIN_ENABLED"], joining=True),',
    '  "crons": [dl.crons(False), dl.crons(True)]}))',
  ].join('\n'));
  assert.deepEqual(o.bad, []);
  assert.equal(o.on.JOIN_ENABLED, 'true'); assert.equal(o.on.ABC_AGREEMENTS_ENABLED, 'true');
  assert.equal(o.on.JOIN_MIN_AGE, '18'); assert.equal(o.on.ABC_DAILY_CAP, '1500'); assert.equal(o.on.ABC_SALE_RESERVE, '200');
  assert.equal(o.on.LEAD_FROM, 'HYPE Athletics <join@hypeathletics.org>'); assert.equal(o.on.META_CAPI_ENABLED, 'false');
  assert.equal(o.off.JOIN_ENABLED, ''); assert.equal(o.off.ABC_AGREEMENTS_ENABLED, '');
  for (const n of ['JOIN_ALERT_TO', 'LEAD_FROM', 'ABC_DAILY_CAP', 'ABC_SALE_RESERVE', 'JOIN_MIN_AGE']) assert.equal(n in o.off, false, n);
  assert.deepEqual(o.refOn, []);
  assert.match(o.refOnNoFlag.join(' '), /JOIN_ENABLED is set/);
  assert.match(o.prospects.join(' '), /ABC_PROSPECTS_ENABLED is set/);
  assert.match(o.secretSwitch.join(' '), /secret named JOIN_ENABLED/);
  assert.deepEqual(o.crons, [[{ cron: '0 9 * * 1' }], [{ cron: '0 9 * * 1' }, { cron: '*/15 * * * *' }]]);
});

test('deploy-live joining: the environment values are required and checked (alert list, HYPE sender, cap above reserve)', { skip: noPy }, () => {
  const o = runPy([
    `OK = ${JSON.stringify(JOIN_ENV_OK)}`,
    'cases = {"none": {}, "resend": {**OK, "HYPE_LIVE_LEAD_FROM": "HYPE Website <onboarding@resend.dev>"},',
    '  "lookalike": {**OK, "HYPE_LIVE_LEAD_FROM": "join@hypeathletics.org.evil.com"}, "alerts": {**OK, "HYPE_LIVE_JOIN_ALERT_TO": "desk"},',
    '  "cap0": {**OK, "HYPE_LIVE_ABC_DAILY_CAP": "0"}, "reserveHigh": {**OK, "HYPE_LIVE_ABC_SALE_RESERVE": "1500"}, "capText": {**OK, "HYPE_LIVE_ABC_DAILY_CAP": "lots"},',
    '  "alertTrail": {**OK, "HYPE_LIVE_JOIN_ALERT_TO": "desk@hypeathletics.org,"}, "alertLead": {**OK, "HYPE_LIVE_JOIN_ALERT_TO": ",desk@hypeathletics.org"},',
    '  "alertDbl": {**OK, "HYPE_LIVE_JOIN_ALERT_TO": "desk@hypeathletics.org,,manager@hypeathletics.org"}, "alertSpaced": {**OK, "HYPE_LIVE_JOIN_ALERT_TO": " desk@hypeathletics.org , manager@hypeathletics.org "}}',
    'print(json.dumps({k: dl.joining_env(v)[1] for k, v in cases.items()}))',
  ].join('\n'));
  assert.equal(o.none.length, 4);
  assert.match(o.resend.join(' '), /@hypeathletics\.org sender/);
  assert.match(o.lookalike.join(' '), /@hypeathletics\.org sender/);
  assert.match(o.alerts.join(' '), /comma list of email addresses/);
  assert.match(o.cap0.join(' '), /DAILY_CAP must be a whole number above 0/);
  assert.match(o.reserveHigh.join(' '), /RESERVE must be below/);
  assert.match(o.capText.join(' '), /DAILY_CAP must be a whole number/);
  // JOIN_ALERT_TO strict, like the lead lists (reviewer, 2026-12-19): any empty entry is refused; spaces are fine.
  for (const k of ['alertTrail', 'alertLead', 'alertDbl']) assert.match(o[k].join(' '), /HYPE_LIVE_JOIN_ALERT_TO must be a comma list of email addresses \(no empty entries\)/, k);
  assert.deepEqual(o.alertSpaced, []);
});

// Lead forms (technical reviewer, 2026-12-19 17:34): plain values in every stage and release, never secrets.
const LEAD_OK = { HYPE_LIVE_LEAD_FROM: 'HYPE Website <web@hypeathletics.org>', HYPE_LIVE_LEAD_TO_TOUR: 'desk@hypeathletics.org',
  HYPE_LIVE_LEAD_TO_RENTAL_DH: 'events@hypeathletics.org, desk@hypeathletics.org', HYPE_LIVE_LEAD_TO_RENTAL_WAYNE: 'wayne@hypeathletics.org' };
const LEAD_NAMES = ['LEAD_FROM', 'LEAD_TO_TOUR', 'LEAD_TO_INSURANCE', 'LEAD_TO_RENTAL_DH', 'LEAD_TO_RENTAL_WAYNE', 'LEAD_ALERT_TO'];

test('deploy-live lead forms: none set binds none with the not_configured line; some set needs the four together; addresses checked', { skip: noPy }, () => {
  const o = runPy([
    `OK = ${JSON.stringify(LEAD_OK)}`,
    'cases = {"none": {}, "ok": OK, "okIns": {**OK, "HYPE_LIVE_LEAD_TO_INSURANCE": "ins@hypeathletics.org", "HYPE_LIVE_LEAD_ALERT_TO": "jamal@hypeathletics.org"},',
    '  "onlyTour": {"HYPE_LIVE_LEAD_TO_TOUR": "desk@hypeathletics.org"}, "onlyFrom": {"HYPE_LIVE_LEAD_FROM": OK["HYPE_LIVE_LEAD_FROM"]},',
    '  "noWayne": {k: v for k, v in OK.items() if k != "HYPE_LIVE_LEAD_TO_RENTAL_WAYNE"},',
    '  "resend": {**OK, "HYPE_LIVE_LEAD_FROM": "HYPE Website <onboarding@resend.dev>"}, "badTo": {**OK, "HYPE_LIVE_LEAD_TO_TOUR": "desk"},',
    '  "badIns": {**OK, "HYPE_LIVE_LEAD_TO_INSURANCE": "a@b.org,"}, "badAlert": {**OK, "HYPE_LIVE_LEAD_ALERT_TO": "x"},',
    '  "dblComma": {**OK, "HYPE_LIVE_LEAD_TO_RENTAL_DH": "a@hypeathletics.org,,b@hypeathletics.org"}, "leadComma": {**OK, "HYPE_LIVE_LEAD_TO_TOUR": ",desk@hypeathletics.org"},',
    '  "alertComma": {**OK, "HYPE_LIVE_LEAD_ALERT_TO": "jamal@hypeathletics.org, "}, "spaced": {**OK, "HYPE_LIVE_LEAD_TO_RENTAL_WAYNE": " a@hypeathletics.org ,  b@hypeathletics.org "}}',
    'r = {k: list(dl.lead_env(v)) for k, v in cases.items()}',
    'print(json.dumps(r))',
  ].join('\n'));
  assert.deepEqual(o.none[0], {}); assert.deepEqual(o.none[1], []); assert.match(o.none[2], /503 not_configured/);
  assert.deepEqual(o.ok[1], []); assert.equal(o.ok[2], '');
  assert.deepEqual(Object.keys(o.ok[0]).sort(), ['LEAD_FROM', 'LEAD_TO_RENTAL_DH', 'LEAD_TO_RENTAL_WAYNE', 'LEAD_TO_TOUR']);
  assert.deepEqual(o.okIns[1], []); assert.equal(o.okIns[0].LEAD_ALERT_TO, 'jamal@hypeathletics.org');
  assert.match(o.onlyTour[1].join(' '), /partly set: also set HYPE_LIVE_LEAD_FROM, HYPE_LIVE_LEAD_TO_RENTAL_DH, HYPE_LIVE_LEAD_TO_RENTAL_WAYNE/);
  assert.match(o.onlyFrom[1].join(' '), /partly set/);   // joining off: LEAD_FROM alone is "some set"
  assert.match(o.noWayne[1].join(' '), /also set HYPE_LIVE_LEAD_TO_RENTAL_WAYNE /);
  assert.match(o.resend[1].join(' '), /@hypeathletics\.org sender/);
  assert.match(o.badTo[1].join(' '), /HYPE_LIVE_LEAD_TO_TOUR must be a comma list/);
  assert.match(o.badIns[1].join(' '), /HYPE_LIVE_LEAD_TO_INSURANCE must be a comma list/);
  assert.match(o.badAlert[1].join(' '), /HYPE_LIVE_LEAD_ALERT_TO must be a comma list/);
  // Strict lists: any empty entry (trailing, leading or doubled comma) is refused; spaces around addresses are fine.
  assert.match(o.dblComma[1].join(' '), /HYPE_LIVE_LEAD_TO_RENTAL_DH must be a comma list of email addresses \(no empty entries\)/);
  assert.match(o.leadComma[1].join(' '), /HYPE_LIVE_LEAD_TO_TOUR must be a comma list/);
  assert.match(o.alertComma[1].join(' '), /HYPE_LIVE_LEAD_ALERT_TO must be a comma list/);
  assert.deepEqual(o.spaced[1], []);
  assert.equal(o.onlyFrom[2], '');   // LEAD_FROM alone is "some set": no not_configured note, a refusal instead
});

// hypeathletics.org is verified in Resend (2026-12-27): only @hypeathletics.org senders. The interim value
// 'HYPE Athletics Website <hype@xrev.co>' (INTERIM_SENDER) is refused like any other @xrev.co address.
const XREV_FROM = 'HYPE Athletics Website <hype@xrev.co>';
const INFO_FROM = 'HYPE Athletics <info@hypeathletics.org>';
test('deploy-live sender: only @hypeathletics.org passes; the old interim xrev value, any other @xrev.co, another domain or a quoted value is refused; bound text is exact', { skip: noPy }, () => {
  const o = runPy([
    `OK = ${JSON.stringify(LEAD_OK)}`,
    `JOK = ${JSON.stringify(JOIN_ENV_OK)}`,
    `X = ${JSON.stringify(INFO_FROM)}`,
    `XREV = ${JSON.stringify(XREV_FROM)}`,
    'cases = {"info": X, "bareInfo": "info@hypeathletics.org", "named": "HYPE Athletics Website <info@hypeathletics.org>", "xrev": XREV,',
    '  "otherXrev": "HYPE Athletics Website <jamal@xrev.co>", "xrevBare": "hype@xrev.co", "xrevName": "HYPE <hype@xrev.co>",',
    '  "otherDomain": "HYPE Athletics Website <hype@example.com>", "quoted1": "\'" + X + "\'", "quoted2": \'"\' + X + \'"\'}',
    'lead = {k: dl.lead_env({**OK, "HYPE_LIVE_LEAD_FROM": v})[1] for k, v in cases.items()}',
    'join = {k: dl.joining_env({**JOK, "HYPE_LIVE_LEAD_FROM": v})[1] for k, v in cases.items()}',
    'leads, _, _n = dl.lead_env({**OK, "HYPE_LIVE_LEAD_FROM": X})',
    'jv, _ = dl.joining_env({**JOK, "HYPE_LIVE_LEAD_FROM": X})',
    'bound = lambda b: [x["text"] for x in b if x["name"] == "LEAD_FROM"]',
    'print(json.dumps({"lead": lead, "join": join, "off": bound(dl.bindings("a" * 40, "ns1", "ns2", "d1", leads=leads)),',
    '  "on": bound(dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=jv, leads=leads))}))',
  ].join('\n'));
  for (const which of ['lead', 'join']) {
    for (const k of ['info', 'bareInfo', 'named']) assert.deepEqual(o[which][k], [], `${which} ${k}`);
    for (const k of ['xrev', 'otherXrev', 'xrevBare', 'xrevName', 'otherDomain', 'quoted1', 'quoted2']) {
      assert.match(o[which][k].join(' '), /HYPE_LIVE_LEAD_FROM must be an @hypeathletics\.org sender \(no xrev\.co or onboarding@resend\.dev in production\)/, `${which} ${k}`);
    }
  }
  // The bound LEAD_FROM is exactly the value, no quote characters, once, joining off and on.
  assert.deepEqual(o.off, [INFO_FROM]);
  assert.deepEqual(o.on, [INFO_FROM]);
  assert.equal(/['"]/.test(o.on[0]), false);
  // The interim allowance is gone.
  assert.equal(SRC.includes('INTERIM_SENDER'), false);
  assert.equal(SRC.includes('xrev.co>'), false);
});

test('deploy-live release read-back: the Worker\'s LEAD_FROM must equal the bound value (absent both ways is fine)', { skip: noPy }, () => {
  const o = runPy([
    `X = ${JSON.stringify(XREV_FROM)}`,
    'b = [{"type": "plain_text", "name": "LEAD_FROM", "text": X}]',
    'def run(binds, worker):',
    '  try: dl.check_lead_from(binds, lambda: {"bindings": worker}); return "PASSED"',
    '  except SystemExit as e: return str(e)',
    'print(json.dumps({"same": run(b, b), "other": run(b, [{"type": "plain_text", "name": "LEAD_FROM", "text": "x@hypeathletics.org"}]),',
    '  "missing": run(b, []), "secret": run(b, [{"type": "secret_text", "name": "LEAD_FROM"}]),',
    '  "quoted": run(b, [{"type": "plain_text", "name": "LEAD_FROM", "text": "\'" + X + "\'"}]),',
    '  "bothAbsent": run([], []), "extra": run([], b)}))',
  ].join('\n'));
  assert.equal(o.same, 'PASSED');
  assert.equal(o.bothAbsent, 'PASSED');
  for (const k of ['other', 'missing', 'secret', 'quoted', 'extra']) assert.match(o[k], /the Worker's LEAD_FROM reads back as .*, not the bound/, k);
  const rel = SRC.slice(SRC.indexOf('def release():'), SRC.indexOf('def rollback_steps('));
  assert.match(rel, /\('check_lead_from', lambda: check_lead_from\(ctx\['binds'\], read_settings\)\)/);
  // read_settings is the GET of this Worker's settings (also used by the paused read-back), defined once in release().
  assert.match(rel, /\n\s+read_settings = lambda: dp\.api\('GET', f'\{cfg\["api"\]\}\/workers\/scripts\/\{SCRIPT\}\/settings'\)\n/);
  assert.equal((rel.match(/read_settings = /g) || []).length, 1);
});

test('deploy-live lead forms: bound as plain text joining off and on, LEAD_FROM once; secrets with those names refused; LEAD_TEST never', { skip: noPy }, () => {
  const o = runPy([
    `leads, _, _n = dl.lead_env({**${JSON.stringify(LEAD_OK)}, "HYPE_LIVE_LEAD_TO_INSURANCE": "ins@hypeathletics.org"})`,
    `jv, _ = dl.joining_env(${JSON.stringify(JOIN_ENV_OK)})`,
    'off = dl.bindings("a" * 40, "ns1", "ns2", "d1", leads=leads)',
    'on = dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=jv, leads=leads)',
    'none = dl.bindings("a" * 40, "ns1", "ns2", "d1", leads={})',
    'REAL = "<html></html>"',
    `NAMES = ${JSON.stringify(LEAD_NAMES)}`,
    'print(json.dumps({"off": [[x["type"], x["name"], x["text"]] for x in off if x["name"].startswith("LEAD_")],',
    '  "onNames": [x["name"] for x in on], "noneNames": [x["name"] for x in none],',
    '  "refOff": dl.refusals({}, REAL, off, ["LEAD_RESEND_API_KEY"]), "refOn": dl.refusals({}, REAL, on, [], joining=True),',
    '  "secrets": {n: dl.refusals({}, REAL, off, [n]) for n in NAMES},',
    '  "leadTestEnv": dl.refusals({"LEAD_TEST": "true"}, REAL), "leadTestBind": dl.refusals({}, REAL, off + [{"type": "plain_text", "name": "LEAD_TEST", "text": "true"}])}))',
  ].join('\n'));
  assert.deepEqual(o.off, [
    ['plain_text', 'LEAD_FROM', 'HYPE Website <web@hypeathletics.org>'], ['plain_text', 'LEAD_TO_TOUR', 'desk@hypeathletics.org'],
    ['plain_text', 'LEAD_TO_INSURANCE', 'ins@hypeathletics.org'], ['plain_text', 'LEAD_TO_RENTAL_DH', 'events@hypeathletics.org, desk@hypeathletics.org'],
    ['plain_text', 'LEAD_TO_RENTAL_WAYNE', 'wayne@hypeathletics.org']]);
  assert.equal(o.onNames.filter((n) => n === 'LEAD_FROM').length, 1);
  for (const n of ['LEAD_TO_TOUR', 'LEAD_TO_RENTAL_DH', 'LEAD_TO_RENTAL_WAYNE', 'JOIN_ALERT_TO']) assert.ok(o.onNames.includes(n), n);
  assert.deepEqual(o.noneNames.filter((n) => n.startsWith('LEAD_')), []);
  assert.deepEqual(o.refOff, []); assert.deepEqual(o.refOn, []);
  for (const n of LEAD_NAMES) assert.match(o.secrets[n].join(' '), new RegExp(`secret named ${n}: it is bound as a plain value.*delete the secret first`), n);
  assert.match(o.leadTestEnv.join(' '), /LEAD_TEST is set/);
  assert.match(o.leadTestBind.join(' '), /the Worker would get LEAD_TEST/);
});

test('deploy-live joining_problems: stamp joining on with the code\'s terms version, OPEN_PLANS with notes, secrets, D1 terms columns', { skip: noPy }, () => {
  const o = runPy([
    `TV = ${JSON.stringify(TVX)}; CODE = ${JSON.stringify(CODE_OK)}; SEC = ${JSON.stringify(SECRETS_OK)}`,
    'D1 = {"join_attempts": dl.expected_schema()["join_attempts"]}',
    'ST = {"joinOnline": True, "termsVersion": TV}',
    'noNote = {**CODE, "openPlans": {"9554": {"d" * 32: " "}, "9553": CODE["openPlans"]["9553"]}}',
    // Every case but the lead ones has the four lead values set (lead_env of LEAD_OK).
    `LEADS = dl.lead_env(${JSON.stringify(LEAD_OK)})[0]`,
    `FROM_ONLY = dl.lead_env({"HYPE_LIVE_LEAD_FROM": ${JSON.stringify(LEAD_OK.HYPE_LIVE_LEAD_FROM)}})[0]`,
    'jp = lambda *a, **k: dl.joining_problems(*a, **{"leads": LEADS, **k})',
    'print(json.dumps({',
    '  "ok": jp(ST, CODE, SEC, D1),',
    '  "leadsFromOnly": jp(ST, CODE, SEC, D1, leads=FROM_ONLY), "leadsNone": jp(ST, CODE, SEC, D1, leads={}),',
    '  "leadsDefault": dl.joining_problems(ST, CODE, SEC, D1),',
    '  "off": jp({**ST, "joinOnline": False}, CODE, SEC, D1),',
    '  "noTv": jp({"joinOnline": True}, CODE, SEC, D1),',
    '  "otherTv": jp({**ST, "termsVersion": "b" * 64}, CODE, SEC, D1),',
    '  "noWayne": jp(ST, {**CODE, "openPlans": {"9554": CODE["openPlans"]["9554"]}}, SEC, D1),',
    '  "noNote": jp(ST, noNote, SEC, D1),',
    '  "noSalt": jp(ST, CODE, [s for s in SEC if s != "JOIN_EVENT_SALT"], D1),',
    '  "fromSecret": jp(ST, CODE, SEC + ["LEAD_FROM"], D1),',
    '  "oldD1": jp(ST, CODE, SEC, {"join_attempts": [c for c in D1["join_attempts"] if c not in ("terms_version", "terms_agreed_at")]}),',
    '  "env": jp(ST, CODE, SEC, D1, ["HYPE_LIVE_ABC_DAILY_CAP is not set"]),',
    '  "offOk": dl.joining_off_problems({"joinOnline": False}), "offBad": dl.joining_off_problems(ST),',
    '}))',
  ].join('\n'));
  assert.deepEqual(o.ok, []);
  // --joining-on needs the lead forms working (reviewer, 2026-12-19): only LEAD_FROM names the three missing; none, or
  // no leads passed, names all four.
  const MISSING = (names) => names.map((n) => `--joining-on needs the lead forms working: HYPE_LIVE_${n} is not set (the Worker's ${n})`);
  assert.deepEqual(o.leadsFromOnly, MISSING(['LEAD_TO_TOUR', 'LEAD_TO_RENTAL_DH', 'LEAD_TO_RENTAL_WAYNE']));
  assert.deepEqual(o.leadsNone, MISSING(['LEAD_FROM', 'LEAD_TO_TOUR', 'LEAD_TO_RENTAL_DH', 'LEAD_TO_RENTAL_WAYNE']));
  assert.deepEqual(o.leadsDefault, o.leadsNone);
  assert.match(o.off.join(' '), /PUBLIC_JOIN_ONLINE=1/);
  assert.match(o.noTv.join(' '), /no key-terms version/);
  assert.match(o.otherTv.join(' '), /not the code's/);
  assert.match(o.noWayne.join(' '), /no plan for gym 9553/);
  assert.match(o.noNote.join(' '), /has no note/);
  assert.match(o.noSalt.join(' '), /no secret JOIN_EVENT_SALT/);
  assert.match(o.fromSecret.join(' '), /secret named LEAD_FROM/);
  assert.match(o.oldD1.join(' '), /terms columns terms_version, terms_agreed_at/);
  assert.match(o.env.join(' '), /DAILY_CAP is not set/);
  assert.deepEqual(o.offOk, []);
  assert.match(o.offBad.join(' '), /only release --joining-on/);
});

test('deploy-live joining: stage, cutover and a plain release refuse a joining-on build; --joining-on is for release only', () => {
  const prep = SRC.slice(SRC.indexOf('def prepare('), SRC.indexOf('def keep_release('));
  assert.match(prep, /if not joining:\n\s+bad \+= joining_off_problems\(stamp\)/);
  assert.match(prep, /if joining and step != 'release':/);
  assert.match(prep, /bad \+= joining_problems\(stamp, code_facts\(\), secrets, actual, join_env_bad, leads=lead_vals\)/);
  assert.match(prep, /lead_vals, lead_bad, lead_note = lead_env\(os\.environ\)\n\s+bad \+= lead_bad/);
  assert.match(prep, /binds = bindings\(build, site_ns, daypass_ns, db, joining=join_vals, leads=lead_vals, switches=switch_vals, paused=paused, prospects=prospects\)\n/);
  // The switches come from switch_env, and a bad value is a refusal before anything is uploaded (2026-12-21).
  assert.match(prep, /switch_vals, switch_bad = switch_env\(os\.environ\)\n\s+bad \+= switch_bad/);
  const plan = SRC.slice(SRC.indexOf('def cutover_plan('), SRC.indexOf('def plan_text('));
  assert.match(plan, /bad = joining_off_problems\(kept or \{\}\)/);
  const rel = SRC.slice(SRC.indexOf('def release():'), SRC.indexOf('def release_rollback_steps('));
  assert.match(rel, /joining = '--joining-on' in sys\.argv/);
  assert.match(rel, /check_terms_version\(f'https:\/\/\{DOMAIN\}', ctx\['stamp'\]\['termsVersion'\]\)/);
  assert.ok(rel.indexOf("need_go('release')") < rel.indexOf('prepare('));
  assert.match(SRC, /if '--joining-on' in sys\.argv and step != 'release':/);
  assert.match(SRC, /^RECON_CRON = '\*\/15 \* \* \* \*'/m);
  assert.match(SRC, /^JOIN_MIN_AGE = '18'/m);
});

test('deploy-live joining: the live Worker must answer the build\'s key-terms version, or the release stops', { skip: noPy }, () => {
  const o = runPy([
    'def tryit(got):',
    '  try: dl.check_terms_version("https://x", "a" * 64, read=lambda u: {"build": "b", "termsVersion": got}); return "ok"',
    '  except SystemExit as e: return str(e)',
    'print(json.dumps({"same": tryit("a" * 64), "other": tryit("c" * 64), "none": tryit(None)}))',
  ].join('\n'));
  assert.equal(o.same, 'ok');
  assert.match(o.other, /not the build's/);
  assert.match(o.none, /answers key-terms version none/);
});

test('deploy-live: settings are required, staging is a subdomain other than www, releases live in the client folder', { skip: noPy }, () => {
  const o = runPy([
    'def tryit(env):',
    '  try: return dl.settings(env)["staging"]',
    '  except SystemExit as e: return "STOP: " + str(e)',
    'base = {"CLOUDFLARE_API_TOKEN": "t", "HYPE_CF_ACCOUNT": "acc", "HYPE_CF_ZONE": "zone"}',
    'print(json.dumps({"r": [tryit({}), tryit({**base, "HYPE_LIVE_STAGING_HOST": "staging.hypeathletics.org"}),',
    '  tryit({**base, "HYPE_LIVE_STAGING_HOST": "www.hypeathletics.org"}), tryit({**base, "HYPE_LIVE_STAGING_HOST": "hypeathletics.xrev.co"}),',
    '  tryit({**base, "HYPE_LIVE_STAGING_HOST": "hypeathletics.org"})], "rel": dl.releases_dir({}),',
    '  "override": dl.releases_dir({"HYPE_LIVE_RELEASES": "/elsewhere/releases"}), "blank": dl.releases_dir({"HYPE_LIVE_RELEASES": "  "})}))',
  ].join('\n'));
  const [none, ok, www, other, apex] = o.r;
  assert.match(none, /^STOP: Missing settings: CLOUDFLARE_API_TOKEN, HYPE_CF_ACCOUNT, HYPE_CF_ZONE, HYPE_LIVE_STAGING_HOST/);
  assert.equal(ok, 'staging.hypeathletics.org');
  for (const x of [www, other, apex]) assert.match(x, /^STOP: HYPE_LIVE_STAGING_HOST must be a subdomain/);
  // Durable and outside the repo (reviewer): the HYPE client folder's releases/, a fixed absolute path, so a run from a
  // clean export elsewhere still keeps its releases there. An environment value overrides it; a blank one does not.
  assert.equal(o.rel, '/home/jamal/work/xrev/clients/hype-athletics/releases');
  assert.equal(o.override, '/elsewhere/releases');
  assert.equal(o.blank, '/home/jamal/work/xrev/clients/hype-athletics/releases');
});

test('deploy-live point 2: dist/ must be the real-site build of this commit, unchanged since the build', { skip: noPy }, () => {
  const W = 'a'.repeat(40);
  const o = runPy([
    `W = ${JSON.stringify(W)}`,
    'files = {"index.html": "1", "og/a.jpg": "2"}',
    'H = "h" * 64',
    'good = {"commit": W, "clean": True, "sourceHash": H, "preview": False, "builtAt": "2026-12-19T12:00:00Z", "privacyDate": "2026-12-19", "files": dict(files)}',
    'print(json.dumps({',
    '  "good": dl.stamp_problems(good, W, files, H),',
    '  "none": dl.stamp_problems(None, W, files, H),',
    '  "older": dl.stamp_problems({**good, "commit": "b" * 40}, W, files, H),',
    '  "exportOk": dl.stamp_problems({**good, "clean": False}, W, files, H),',
    '  "source": dl.stamp_problems(good, W, files, "x" * 64),',
    '  "exportChanged": dl.stamp_problems({**good, "clean": False}, W, files, "x" * 64),',
    '  "noHash": dl.stamp_problems({k: v for k, v in good.items() if k != "sourceHash"}, W, files, H),',
    '  "preview": dl.stamp_problems({**good, "preview": True}, W, files, H),',
    '  "changed": dl.stamp_problems(good, W, {**files, "og/a.jpg": "3", "new.html": "4"}, H),',
    '  "noPrivacy": dl.stamp_problems({k: v for k, v in good.items() if k != "privacyDate"}, W, files, H),',
    '  "emptyPrivacy": dl.stamp_problems({**good, "privacyDate": ""}, W, files, H),',
    '}))',
  ].join('\n'));
  assert.deepEqual(o.good, []);
  assert.match(o.none.join(), /build-stamp\.json is missing/);
  assert.match(o.older.join(), new RegExp(`built from b{40}, not ${W}`));
  // An export (no git, so not git-clean) passes only on a matching source hash; the commit name alone proves nothing.
  assert.deepEqual(o.exportOk, []);
  assert.match(o.source.join(), /sourceHash differs/);
  assert.match(o.exportChanged.join(), /sourceHash differs: a changed, new or missing file; the build was also not git-clean/);
  assert.match(o.noHash.join(), /sourceHash differs/);
  assert.match(o.preview.join(), /test-site build/);
  assert.match(o.changed.join(), /2 files in dist\/ differ from the build/);
  // The privacy page's effective date (src/lib/privacy-date.mjs) must be in the stamp, or stage refuses.
  for (const k of ['noPrivacy', 'emptyPrivacy']) assert.match(o[k].join(), /no privacy effective date: build with HYPE_PRIVACY_EFFECTIVE_DATE/, k);
});

test('build stamp: clean only from a real git status with untracked files; HYPE_BUILD_ID never makes a build clean', async () => {
  const W = 'c'.repeat(40);
  const seen = [];
  const git = (head, status) => (cmd, args) => { seen.push(args.join(' ')); return args[0] === 'rev-parse' ? `${head}\n` : status; };
  const noGit = () => { throw new Error('no git'); };
  assert.deepEqual(commitOf('/x', { HYPE_BUILD_ID: W }, noGit), { commit: W, clean: false });   // an export
  assert.deepEqual(commitOf('/x', { HYPE_BUILD_ID: 'abc' }, noGit), { commit: '', clean: false });
  assert.deepEqual(commitOf('/x', { HYPE_BUILD_ID: W }, git(W, '')), { commit: W, clean: true });
  assert.deepEqual(commitOf('/x', { HYPE_BUILD_ID: W }, git('d'.repeat(40), '')), { commit: W, clean: false });   // HEAD is another commit
  assert.deepEqual(commitOf('/x', {}, git(W, '')), { commit: W, clean: true });
  assert.deepEqual(commitOf('/x', {}, git(W, ' M src/x.ts\n')), { commit: W, clean: false });
  assert.deepEqual(commitOf('/x', {}, git(W, '?? src/pages/new-page.astro\n')), { commit: W, clean: false });   // untracked counts
  assert.deepEqual(commitOf('/x', {}, noGit), { commit: '', clean: false });
  assert.ok(seen.includes('status --porcelain --untracked-files=normal -- .'), seen.join(' | '));
  assert.equal(seen.some((s) => /untracked-files=no(\s|$)/.test(s)), false);
  // The source hash skips what is never source: node_modules, dist, .astro, .git, __pycache__, .DS_Store, *.bak.
  const s = mkdtempSync(join(tmpdir(), 'src-'));
  for (const dir of ['src', 'node_modules/x', 'dist', '.astro', 'deploy/__pycache__']) mkdirSync(join(s, dir), { recursive: true });
  writeFileSync(join(s, 'src', 'a.ts'), 'a');
  const before = await sourceHash(s);
  for (const f of ['node_modules/x/i.js', 'dist/index.html', '.astro/build-stamp.json', 'deploy/__pycache__/m.pyc', 'src/.DS_Store', 'src/a.ts.bak']) writeFileSync(join(s, f), 'junk');
  assert.equal(await sourceHash(s), before);
  writeFileSync(join(s, 'src', 'a.ts'), 'b');
  assert.notEqual(await sourceHash(s), before);
  assert.equal(hashLines({ 'b.txt': '2', 'a.txt': '1' }), createHash('sha256').update('a.txt\t1\nb.txt\t2\n').digest('hex'));
});

test('build stamp point 2: the build and deploy-live hash the same source; one changed byte or a new file is refused', { skip: noPy }, async () => {
  // A real repo with the project in a subfolder, as in the real one.
  const repo = mkdtempSync(join(tmpdir(), 'repo-'));
  const P = join(repo, 'hype-athletics');
  for (const dir of ['src/pages', 'deploy', 'node_modules/x']) mkdirSync(join(P, dir), { recursive: true });
  writeFileSync(join(P, '.gitignore'), 'node_modules/\ndist/\n.astro/\n__pycache__/\n');
  writeFileSync(join(P, 'src/pages/index.astro'), '<h1>home</h1>\n');
  writeFileSync(join(P, 'deploy/x.py'), 'print(1)\n');
  writeFileSync(join(P, 'node_modules/x/i.js'), 'ignored');
  writeFileSync(join(repo, 'README.md'), 'outside the project');
  const g = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  g('init', '-q'); g('add', '-A'); g('commit', '-q', '-m', 'x');
  const C = g('log', '-1', '--format=%H');
  const py = () => runPy(`print(json.dumps(dl.source_hash(${JSON.stringify(C)}, root=${JSON.stringify(P)})))`);
  const fromGit = py();
  assert.equal(await sourceHash(P), fromGit, 'the build and deploy-live disagree on the same source');
  writeFileSync(join(P, 'src/pages/index.astro'), '<h1>homE</h1>\n');   // one changed byte, not committed
  assert.notEqual(await sourceHash(P), fromGit);
  writeFileSync(join(P, 'src/pages/index.astro'), '<h1>home</h1>\n');
  writeFileSync(join(P, 'src/pages/new.astro'), 'new');                 // a new file, never committed
  assert.notEqual(await sourceHash(P), fromGit);
  assert.equal(py(), fromGit);   // git's side never changes with the working tree
  assert.notEqual(fromGit, createHash('sha256').update('').digest('hex'), 'the archive was empty');
});

test('deploy-live: git archive runs from the repo top, and an empty archive is refused, never hashed', { skip: noPy }, () => {
  const o = runPy([
    'import io, tarfile, subprocess, types',
    'empty = io.BytesIO(); tarfile.open(fileobj=empty, mode="w").close()',
    'calls = []',
    'def run(args, cwd=None, **k):',
    '  calls.append({"args": args[1:], "cwd": cwd})',
    '  if args[1:3] == ["rev-parse", "--show-toplevel"]: return types.SimpleNamespace(stdout="/repo\\n")',
    '  if args[1:3] == ["rev-parse", "--show-prefix"]: return types.SimpleNamespace(stdout="hype-athletics/\\n")',
    '  return types.SimpleNamespace(stdout=empty.getvalue())',
    'dl.subprocess.run = run',
    'try: dl.source_hash("c" * 40, root="/repo/hype-athletics"); msg = "PASSED"',
    'except SystemExit as e: msg = str(e)',
    'print(json.dumps({"msg": msg, "archive": calls[-1]}))',
  ].join('\n'));
  assert.match(o.msg, /git archive of c{40} held no source files\. Nothing was uploaded\./);
  assert.deepEqual(o.archive, { args: ['archive', '--format=tar', `${'c'.repeat(40)}:hype-athletics`], cwd: '/repo' });
});

test('build stamp: every dist/ file, written last in the build', async () => {
  const d = mkdtempSync(join(tmpdir(), 'stamp-'));
  mkdirSync(join(d, 'og'));
  writeFileSync(join(d, 'index.html'), 'home'); writeFileSync(join(d, 'og', 'a.jpg'), 'jpg'); writeFileSync(join(d, '_headers'), 'x');
  const rec = await fileRecord(d);
  assert.deepEqual(Object.keys(rec).sort(), ['_headers', 'index.html', 'og/a.jpg']);
  assert.equal(rec['index.html'], '4ea140588150773ce3aace786aeef7f4049ce100fa649c94fbbddb960f1da942');   // sha256("home")
  const cfg = readFileSync(join(ROOT, 'astro.config.mjs'), 'utf8');
  // Last, after every step that changes dist/ (previewOnly, then stripComments: integrations/strip-comments.mjs).
  assert.match(cfg, /integrations: \[[^\]]*previewOnly\(\), stripComments\(\), buildStamp\(\)\]/, 'buildStamp is not the last integration');
});

test('deploy-live point 10: cutover refuses a build more than 48 hours old', { skip: noPy }, () => {
  const o = runPy([
    'now = datetime.datetime(2026, 12, 21, 12, 0, tzinfo=datetime.timezone.utc)',
    'print(json.dumps([dl.age_problem(x, now) for x in ["2026-12-20T12:00:00Z", "2026-12-19T12:00:00Z", "2026-12-19T11:00:00Z", "junk", "2026-12-19T12:00:00", "2026-12-25T00:00:00Z"]]))',
  ].join('\n'));
  assert.equal(o[0], '');
  assert.equal(o[1], '');   // exactly 48 hours
  assert.match(o[2], /built 49 hours ago \(limit 48\)/);
  assert.match(o[3], /unreadable/);
  assert.match(o[4], /unreadable/);   // no time zone
  assert.match(o[5], /in the future/);
  assert.match(SRC, /old = age_problem\(saved\.get\('builtAt'\)\)/);
});

test('deploy-live point 5: the D1 tables and columns must be exactly join-schema.sql', { skip: noPy }, () => {
  const o = runPy([
    'exp = dl.expected_schema()',
    'act = {t: list(c) for t, c in exp.items()}',
    'act["join_attempts"] = [c for c in act["join_attempts"] if c != "opt_out"] + ["surprise"]',
    'act.pop("join_counters"); act["stray"] = ["x"]',
    'rows = {"SELECT": [{"name": "join_counters"}, {"name": "sqlite_sequence"}, {"name": "_cf_KV"}, {"name": "d1_migrations"}]}',
    'q = lambda sql: rows["SELECT"] if sql.startswith("SELECT") else [{"name": "a"}, {"name": "b"}]',
    'def bad():',
    '  try: dl.table_columns(lambda sql: [{"name": "x; DROP"}] if sql.startswith("SELECT") else []); return "PASSED"',
    '  except SystemExit as e: return str(e)',
    'print(json.dumps({"tables": sorted(exp), "attempts": len(exp["join_attempts"]), "same": dl.schema_problems(exp, exp),',
    '  "diff": dl.schema_problems(exp, act), "internal": dl.table_columns(q), "bad": bad()}))',
  ].join('\n'));
  for (const t of ['join_attempts', 'join_counters', 'join_plan_cache', 'lead_submissions', 'offer_slots']) assert.ok(o.tables.includes(t), t);
  assert.ok(o.attempts > 10);
  assert.deepEqual(o.same, []);
  assert.ok(o.diff.includes('table join_counters is missing'));
  assert.ok(o.diff.includes('table stray is not in join-schema.sql'));
  assert.ok(o.diff.some((x) => /^join_attempts lacks opt_out/.test(x)));
  assert.ok(o.diff.includes('join_attempts has columns not in join-schema.sql: surprise'));
  assert.deepEqual(o.internal, { join_counters: ['a', 'b'] });   // sqlite_, _cf_ and d1_ tables are D1's own
  assert.match(o.bad, /Unexpected table name/);
});

test('deploy-live point 9 and cutover records: staging collisions; only apex/www web records are replaced', { skip: noPy }, () => {
  const o = runPy([
    'H = "staging.hypeathletics.org"',
    'mine = [{"hostname": H, "service": dl.SCRIPT}]',
    'other = [{"hostname": H, "service": "someone-else"}]',
    'mx = [{"type": "MX", "name": H, "content": "mail.example"}]',
    'recs = [{"id": "1", "type": "A", "name": "hypeathletics.org", "content": "1.2.3.4", "ttl": 600, "proxied": False},',
    '  {"id": "2", "type": "CNAME", "name": "www.hypeathletics.org", "content": "hypeathletics.org", "ttl": 1, "proxied": False, "comment": None},',
    '  {"id": "3", "type": "MX", "name": "hypeathletics.org", "content": "aspmx.l.google.com", "priority": 1},',
    '  {"id": "4", "type": "TXT", "name": "hypeathletics.org", "content": "v=spf1"}, {"id": "5", "type": "A", "name": "shop.hypeathletics.org", "content": "9.9.9.9"}]',
    'print(json.dumps({"free": dl.staging_problems([], [], H), "taken": dl.staging_problems(mx, [], H),',
    '  "otherWorker": dl.staging_problems(mx, other, H), "ours": dl.staging_problems([{"type": "AAAA", "name": H}], mine, H),',
    '  "web": [r["id"] for r in dl.web_records(recs)], "body": dl.restore_body(recs[1])}))',
  ].join('\n'));
  assert.deepEqual(o.free, []);
  assert.match(o.taken.join(), /already has DNS records \(MX staging\.hypeathletics\.org\)/);
  assert.equal(o.otherWorker.length, 1);
  assert.deepEqual(o.ours, []);   // its own Custom Domain record from an earlier stage
  assert.deepEqual(o.web, ['1', '2']);   // never MX, TXT or another name
  assert.deepEqual(o.body, { type: 'CNAME', name: 'www.hypeathletics.org', content: 'hypeathletics.org', ttl: 1, proxied: false });
});

test('deploy-live: releases keep the newest 3; two KV namespaces with one title stop the deploy', { skip: noPy }, () => {
  const o = runPy([
    'd = tempfile.mkdtemp()',
    'for i in range(5):',
    '  os.makedirs(os.path.join(d, f"r{i}"))',
    '  json.dump({"stagedAt": f"2026-12-1{i}T00:00:00+00:00"}, open(os.path.join(d, f"r{i}", "record.json"), "w"))',
    'os.makedirs(os.path.join(d, "notes"))',
    'gone = dl.prune(d)',
    'def dup():',
    '  try: dl.pick_namespace([{"id": "1", "title": "t"}, {"id": "2", "title": "t"}], "t"); return "PASSED"',
    '  except SystemExit as e: return str(e)',
    'print(json.dumps({"gone": sorted(gone), "left": sorted(os.listdir(d)), "dup": dup(),',
    '  "one": dl.pick_namespace([{"id": "1", "title": "t"}, {"id": "2", "title": "u"}], "t"), "none": dl.pick_namespace([], "t")}))',
  ].join('\n'));
  assert.deepEqual(o.gone, ['r0', 'r1']);
  assert.deepEqual(o.left, ['notes', 'r2', 'r3', 'r4']);
  assert.match(o.dup, /2 KV namespaces are titled t/);
  assert.equal(o.one, '1');
  assert.equal(o.none, null);
});

// 2026-12-19 cutover: the detach DELETE answered 2xx with an empty body, and json.loads stopped the cutover after the
// detach had worked. An empty 2xx is success; every other shape still stops.
test('deploy-live detach: an empty 2xx reply is success; a JSON reply must say success; no status, a non-2xx or non-JSON stops', { skip: noPy }, () => {
  const o = runPy([
    'seen = []',
    'def fake(reply):',
    '  def t(method, url, *args):',
    '    seen.append([method, url, list(args)])',
    '    return reply',
    '  return t',
    'def run(reply):',
    '  try: return ["ok", dl.api_delete("https://api.example/x", fake(reply))]',
    '  except SystemExit as e: return ["stop", str(e)]',
    'cases = {"empty204": "\\n204", "empty200": "\\n200", "blank200": "  \\n200", "json": json.dumps({"success": True, "result": {"id": "d1"}}) + "\\n200",',
    '  "jsonFalse": json.dumps({"success": False, "errors": [{"code": 1}]}) + "\\n200", "notJson": "<html>oops</html>\\n200",',
    '  "err500": "\\n500", "json404": json.dumps({"success": False, "errors": ["gone"]}) + "\\n404", "noStatus": "", "garbage": "{}\\nabc"}',
    'r = {k: run(v) for k, v in cases.items()}',
    'det = []',
    'dl.domains = lambda cfg, h: [{"id": "dom1", "service": dl.SCRIPT}, {"id": "dom2", "service": "other"}]',
    'dl.detach({"api": "https://api.example/acc"}, "staging.example", delete=lambda u: det.append(u))',
    'src_ok = "(delete or api_delete)(" in open(spec.origin).read()',
    'print(json.dumps({"r": r, "args": seen[0], "det": det, "src": src_ok}))',
  ].join('\n'));
  for (const k of ['empty204', 'empty200', 'blank200']) assert.deepEqual(o.r[k], ['ok', null], k);
  assert.deepEqual(o.r.json, ['ok', { id: 'd1' }]);
  for (const k of ['jsonFalse', 'notJson', 'err500', 'json404', 'noStatus', 'garbage']) assert.equal(o.r[k][0], 'stop', k);
  assert.match(o.r.err500[1], /HTTP 500/);
  assert.match(o.r.notJson[1], /HTTP 200, a reply that is not JSON/);
  assert.match(o.r.noStatus[1], /no HTTP status/);
  // curl is asked to append the status on its own line; DELETE, the given URL.
  assert.deepEqual(o.args, ['DELETE', 'https://api.example/x', ['-w', '\n%{http_code}']]);
  // detach deletes only this Worker's domain, through api_delete by default.
  assert.deepEqual(o.det, ['https://api.example/acc/workers/domains/dom1']);
  assert.ok(o.src);
});

// prepare() end to end against a fake Cloudflare API: every refusal before any write. Points 1, 2, 3, 5 and 9.
const PREPARE = (scenario) => runPy([
  // JSON in, as a string: JSON's true/false/null are not Python (json.loads turns them into True/False/None).
  `S = json.loads(${JSON.stringify(JSON.stringify(scenario))})`,
  `W = ${JSON.stringify('a'.repeat(40))}`,
  'd = tempfile.mkdtemp(); dist = os.path.join(d, "dist"); os.makedirs(dist)',
  'open(os.path.join(dist, "index.html"), "w").write("<html>home</html>")',
  'dl.DIST = dist; dl.STAMP = os.path.join(d, "stamp.json")',
  'files = dl.file_record()',
  'now = datetime.datetime.now(datetime.timezone.utc)',
  'built = (now - datetime.timedelta(hours=S.get("ageHours", 1))).isoformat()',
  'json.dump({"commit": S.get("stampCommit", W), "clean": True, "sourceHash": "h" * 64, "preview": False, "builtAt": built, "privacyDate": S.get("privacyDate", "2026-12-19"), "files": files}, open(dl.STAMP, "w"))',
  'dl.OG_SOURCES = os.path.join(d, "og.json")   # the share photo record, as integrations/og-images.mjs writes it',
  'json.dump({"dist": dist + "/", "buildDate": "2026-12-27", "pages": {"index.html": {"slug": "home", "key": "dh-courts"}}}, open(dl.OG_SOURCES, "w"))',
  'if S.get("touch"): open(os.path.join(dist, "index.html"), "w").write("<html>changed</html>")',
  'dl.dp.build_id = lambda: W',
  'dl.source_hash = lambda build: S.get("gitHash", "h" * 64)   # git archive of the commit (tested for real above)',
  'dl.dp.check_build = lambda mode: None',
  'for k in dl.LEAD_ENV.values(): os.environ.pop(k, None)',
  'os.environ.update(S.get("env", {}))',
  'exp = dl.expected_schema()',
  'if S.get("dropColumn"): exp = {**exp, "join_attempts": [c for c in exp["join_attempts"] if c != "opt_out"]}',
  'writes, reads = [], []',
  'cfg = dl.settings({"CLOUDFLARE_API_TOKEN": "t", "HYPE_CF_ACCOUNT": "acc", "HYPE_CF_ZONE": "zone", "HYPE_LIVE_STAGING_HOST": "staging.hypeathletics.org", "HYPE_LIVE_RELEASES": d})',
  'def api(method, url, *args):',
  '  reads.append(url)',
  '  if "/query" in url:',
  '    sql = json.loads(args[-1])["sql"]',
  '    if sql.startswith("SELECT"): return [{"results": [{"name": t} for t in exp]}]',
  '    t = sql.split(\'"\')[1]; return [{"results": [{"name": c} for c in exp[t]]}]',
  '  if method != "GET": writes.append((method, url)); return {"id": "new"}',
  '  if url == cfg["api"]: return {}',
  '  if "workers/domains?hostname=hypeathletics.org" in url: return [{"hostname": "hypeathletics.org", "service": dl.SCRIPT}] if S.get("live") else []',
  '  if "workers/domains?hostname=staging" in url: return []',
  '  if "dns_records?name.exact=staging" in url: return S.get("stagingRecords", [])',
  '  if url.endswith("/workers/scripts"): return [{"id": dl.SCRIPT}] if S.get("workerExists") else [{"id": "other"}]',
  '  if url.endswith("/secrets"):',
  '    if S.get("secretsFail"): raise SystemExit("GET secrets failed: [{\\"code\\": 10000, \\"message\\": \\"Authentication error\\"}]")',
  '    return [{"name": n, "type": "secret_text"} for n in S.get("secrets", [])]',
  '  if "/storage/kv/namespaces" in url: return [] if S.get("noNs") else [{"id": "site1", "title": dl.SITE_NS_TITLE}, {"id": "dp1", "title": dl.DAYPASS_NS_TITLE}]',
  '  if "/d1/database?name=" in url: return [{"name": dl.D1_NAME, "uuid": "db1"}]',
  '  if url.endswith("/schedules"): name = url.split("/workers/scripts/")[1].split("/")[0]; return {"schedules": [{"cron": c} for c in S.get("crons", {}).get(name, [])]}',
  '  raise AssertionError("unexpected " + url)',
  'dl.dp.api = api',
  'if S.get("kept") is not None:   # a kept release record, as keep_release writes it',
  '  os.makedirs(os.path.join(d, W), exist_ok=True)',
  '  json.dump({"build": W, "files": files if S["kept"] == "same" else {**files, "x.html": "9"}}, open(os.path.join(d, W, "record.json"), "w"))',
  'if S.get("viaRestore"):   # keep the release, spoil dist/ and the stamp, then put the kept release back',
  '  dl.keep_release(cfg, {"build": W, "stamp": json.load(open(dl.STAMP)), "files": files, "site_ns": "s", "daypass_ns": "p", "d1": "db1"}, "release")',
  '  open(os.path.join(dist, "index.html"), "w").write("junk"); open(os.path.join(dist, "extra.html"), "w").write("x"); open(dl.STAMP, "w").write("{}"); os.remove(dl.OG_SOURCES)',
  '  os.environ["HYPE_LIVE_RELEASES"] = d; sys.argv = ["deploy-live.py", "restore", W]',
  '  dl.restore()',
  'try:',
  '  ctx = dl.prepare(cfg, S.get("step", "stage"), restored=bool(S.get("restored")), joining=bool(S.get("joining")), paused=bool(S.get("paused")), prospects=bool(S.get("prospects"))); out = {"ok": True, "d1": ctx["d1"], "kv": [ctx["site_ns"], ctx["daypass_ns"]], "binds": {b["name"]: b.get("text") for b in ctx["binds"] if b["type"] == "plain_text"}}',
  'except SystemExit as e:',
  '  out = {"ok": False, "msg": str(e)}',
  'out["writes"] = writes; out["secretsRead"] = any(u.endswith("/secrets") for u in reads)',
  'print(json.dumps(out))',
].join('\n'));

// release --joining-paused (2026-12-27): live today is a joining-on build with sign-ups paused (JOIN_ENABLED ''); this
// mode keeps that state through a release.
test('deploy-live --joining-paused: the only binding that differs from --joining-on is JOIN_ENABLED (\'\'); same cron', { skip: noPy }, () => {
  const o = runPy([
    `vals, bad = dl.joining_env(${JSON.stringify(JOIN_ENV_OK)})`,
    `leads, _, _n = dl.lead_env(${JSON.stringify(LEAD_OK)})`,
    'sw, _ = dl.switch_env({})',
    'on = dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=vals, leads=leads, switches=sw)',
    'pz = dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=vals, leads=leads, switches=sw, paused=True)',
    'off = dl.bindings("a" * 40, "ns1", "ns2", "d1", leads=leads, switches=sw)',
    'key = lambda b: json.dumps(b, sort_keys=True)',
    'diff = sorted({b["name"] for b in on if key(b) not in {key(x) for x in pz}} | {b["name"] for b in pz if key(b) not in {key(x) for x in on}})',
    'REAL = "<html></html>"',
    'print(json.dumps({"bad": bad, "diff": diff, "sameNames": [b["name"] for b in on] == [b["name"] for b in pz],',
    '  "on": {b["name"]: b.get("text") for b in on if b["type"] == "plain_text"}, "pz": {b["name"]: b.get("text") for b in pz if b["type"] == "plain_text"},',
    '  "refPz": dl.refusals({}, REAL, pz, [], joining=True), "pzNoJoining": dl.bindings("a" * 40, "ns1", "ns2", "d1", paused=True) == off[:0] + dl.bindings("a" * 40, "ns1", "ns2", "d1"),',
    '  "crons": dl.crons(True)}))',
  ].join('\n'));
  assert.deepEqual(o.bad, []);
  assert.deepEqual(o.diff, ['JOIN_ENABLED']);
  assert.equal(o.sameNames, true);
  assert.equal(o.on.JOIN_ENABLED, 'true');
  assert.equal(o.pz.JOIN_ENABLED, '');
  assert.equal(o.pz.ABC_AGREEMENTS_ENABLED, 'true');
  for (const n of ['JOIN_ALERT_TO', 'LEAD_FROM', 'ABC_DAILY_CAP', 'ABC_SALE_RESERVE', 'JOIN_MIN_AGE']) assert.equal(o.pz[n], o.on[n], n);
  assert.deepEqual(o.refPz, []);
  assert.equal(o.pzNoJoining, true, 'paused alone binds nothing more than joining off');
  assert.deepEqual(o.crons, [{ cron: '0 9 * * 1' }, { cron: '*/15 * * * *' }]);
  // release passes joining for both modes (every joining check, the cron) and paused only with its own flag.
  const rel = SRC.slice(SRC.indexOf('def release():'), SRC.indexOf('def release_rollback_steps('));
  assert.match(rel, /paused = '--joining-paused' in sys\.argv\n\s+prospects = '--joining-prospects' in sys\.argv\n\s+if joining \+ paused \+ prospects > 1:\n\s+raise SystemExit\('Refused: only one of --joining-on, --joining-paused and --joining-prospects\. Nothing was uploaded\.'\)/);
  assert.match(rel, /ctx = prepare\(cfg, 'release', restored=restored, joining=joining or paused or prospects, paused=paused, prospects=prospects\)/);
  assert.match(rel, /\('check_terms_version', [^\n]*\n\s+if joining or paused or prospects else \[\]\)/);
  assert.match(rel, /\('check_paused', lambda: check_paused\(f'https:\/\/\{DOMAIN\}', ctx\['build'\], read_settings\)\)\] if paused else \[\]/);
  assert.match(rel, /\('check_lead_from', lambda: check_lead_from\(ctx\['binds'\], read_settings\)\)/);
  const prep = SRC.slice(SRC.indexOf('def prepare('), SRC.indexOf('def keep_release('));
  assert.match(prep, /binds = bindings\(build, site_ns, daypass_ns, db, joining=join_vals, leads=lead_vals, switches=switch_vals, paused=paused, prospects=prospects\)/);
  assert.match(prep, /'joining': bool\(joining\), 'paused': bool\(paused\), 'prospects': bool\(prospects\)/);
});

test('deploy-live --joining-prospects bindings: as --joining-on except ABC_AGREEMENTS_ENABLED \'\', plus ABC_PROSPECTS_ENABLED and ABC_PAYPAGE_OFF "true"; refusals', { skip: noPy }, () => {
  const o = runPy([
    'J = {"JOIN_ALERT_TO": "a@b.co", "LEAD_FROM": "HYPE <x@hypeathletics.org>", "ABC_DAILY_CAP": "300", "ABC_SALE_RESERVE": "100", "JOIN_MIN_AGE": "18"}',
    'on = dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=J)',
    'pr = dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=J, prospects=True)',
    'pt = lambda bs: {b["name"]: b.get("text") for b in bs if b["type"] == "plain_text"}',
    'REAL = "<html></html>"',
    'noOff = [b for b in pr if b["name"] != "ABC_PAYPAGE_OFF"]',
    'agOn = [dict(b, text="true") if b["name"] == "ABC_AGREEMENTS_ENABLED" else b for b in pr]',
    'print(json.dumps({"on": pt(on), "pr": pt(pr), "refPr": dl.refusals({}, REAL, pr, [], prospects=True),',
    '  "refPrAsJoining": dl.refusals({}, REAL, pr, [], joining=True), "refNoOff": dl.refusals({}, REAL, noOff, [], prospects=True),',
    '  "refAgOn": dl.refusals({}, REAL, agOn, [], prospects=True), "secret": dl.refusals({}, REAL, pr, ["ABC_PROSPECTS_ENABLED"], prospects=True),',
    '  "aloneNoJoining": pt(dl.bindings("a" * 40, "ns1", "ns2", "d1", prospects=True)) == pt(dl.bindings("a" * 40, "ns1", "ns2", "d1")),',
    '  "sandbox": list(dl.SANDBOX_NAMES), "settings": dl.PROSPECTS_SETTINGS}))',
  ].join('\n'));
  const diff = [...new Set([...Object.keys(o.on), ...Object.keys(o.pr)])].filter((k) => o.on[k] !== o.pr[k]).sort();
  assert.deepEqual(diff, ['ABC_AGREEMENTS_ENABLED', 'ABC_PAYPAGE_OFF', 'ABC_PROSPECTS_ENABLED']);
  assert.deepEqual([o.pr.JOIN_ENABLED, o.pr.ABC_AGREEMENTS_ENABLED, o.pr.ABC_PROSPECTS_ENABLED, o.pr.ABC_PAYPAGE_OFF], ['true', '', 'true', 'true']);
  assert.deepEqual(o.settings, { JOIN_ENABLED: 'true', ABC_AGREEMENTS_ENABLED: '', ABC_PROSPECTS_ENABLED: 'true', ABC_PAYPAGE_OFF: 'true' });
  assert.deepEqual(o.refPr, []);
  assert.match(o.refPrAsJoining.join(' '), /ABC_PROSPECTS_ENABLED is set/);
  assert.match(o.refNoOff.join(' '), /--joining-prospects needs ABC_PAYPAGE_OFF bound "true"/);
  assert.match(o.refAgOn.join(' '), /ABC_AGREEMENTS_ENABLED is set/);
  assert.match(o.secret.join(' '), /secret named ABC_PROSPECTS_ENABLED/);
  assert.equal(o.aloneNoJoining, true, 'prospects without the joining values binds nothing more');
  assert.ok(o.sandbox.includes('JOIN_DESK_PASS_PREVIEW'), 'the test-site switch is refused on the real site');
  // prepare: release only, alone; the command line refuses stage and cutover.
  for (const [s, j, pz] of [['stage', true, false], ['cutover', true, false], ['release', false, false], ['release', true, true]]) {
    const p = PREPARE({ step: s, joining: j, paused: pz, prospects: true });
    assert.equal(p.ok, false, s);
    assert.match(p.msg, /--joining-prospects is for release only, on its own/, s);
    assert.deepEqual(p.writes, [], s);
  }
  for (const step of ['stage', 'cutover']) {
    const r = spawnSync('python3', [join(ROOT, 'deploy', 'deploy-live.py'), step, '--joining-prospects', '--jamal-said-go'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.notEqual(r.status, 0, step);
    assert.match(r.stderr, /--joining-prospects is for release only: stage and cutover go with joining off\. Nothing changed\./, step);
  }
  const preview = readFileSync(new URL('../deploy/deploy-preview.py', import.meta.url), 'utf8');
  assert.match(preview, /\{'type': 'plain_text', 'name': 'JOIN_DESK_PASS_PREVIEW', 'text': 'true'\}/);
  assert.equal(/'name': 'ABC_PROSPECTS_ENABLED'/.test(preview), false, 'the test site never binds the ABC prospect switch');
});

test('deploy-live --joining-prospects read-back: the four switches exactly, the version, then agreement and Pay Page shut; anything else stops', { skip: noPy }, () => {
  const o = runPy([
    'B = "b" * 40',
    'GOOD = {"JOIN_ENABLED": "true", "ABC_AGREEMENTS_ENABLED": "", "ABC_PROSPECTS_ENABLED": "true", "ABC_PAYPAGE_OFF": "true"}',
    'def run(over=None, ag=(503, "not_enabled"), pp=(503, "paypage_not_ready"), ver=None):',
    '  s = dict(GOOD, **(over or {}))',
    '  binds = [{"type": "plain_text", "name": k, "text": v} for k, v in s.items() if v is not None]',
    '  seq = list(ver or [(200, B)])',
    '  posts = []',
    '  def read(u): st, b = seq.pop(0) if len(seq) > 1 else seq[0]; return st, {"build": b}',
    '  def post(u, body): posts.append(u); return (ag if u.endswith("/agreement") else pp)[0], {"error": (ag if u.endswith("/agreement") else pp)[1]}',
    '  try: dl.check_prospects("https://x", B, lambda: {"bindings": binds}, read, post, sleep=lambda n: None); return ["PASSED", posts]',
    '  except SystemExit as e: return [str(e), posts]',
    'print(json.dumps({"ok": run(), "agOn": run({"ABC_AGREEMENTS_ENABLED": "true"}), "ppOn": run({"ABC_PAYPAGE_OFF": ""}), "missing": run({"ABC_PROSPECTS_ENABLED": None}),',
    '  "agOpen": run(ag=(403, "verify")), "ppOpen": run(pp=(200, None)), "spread": run(ver=[(200, "c" * 40), (200, B)]), "old": run(ver=[(200, "c" * 40)])}))',
  ].join('\n'));
  assert.equal(o.ok[0], 'PASSED');
  assert.deepEqual(o.ok[1], [...Array(3).fill('https://x/api/join/agreement'), ...Array(3).fill('https://x/api/join/paypage')], 'each probe 3 times in a row');
  for (const k of ['agOn', 'ppOn', 'missing']) { assert.match(o[k][0], /reads back as .*, not .*Stop sign-ups now \(a person decides\): env -u CLOUDFLARE_API_TOKEN python3 deploy\/join-switch\.py live off/, k); assert.deepEqual(o[k][1], [], k); }
  assert.match(o.agOpen[0], /POST https:\/\/x\/api\/join\/agreement answered 403 'verify', not 503 'not_enabled': a card path may be open/);
  assert.match(o.ppOpen[0], /POST https:\/\/x\/api\/join\/paypage answered 200 None, not 503 'paypage_not_ready'/);
  assert.equal(o.spread[0], 'PASSED');
  assert.match(o.old[0], /api\/join\/version answered 200 with build c{40}, not b{40}/);
  assert.deepEqual(o.old[1], [], 'no POST before the new Worker answers');
});

test('deploy-live check_prospects while the new Worker spreads: 3 versions in a row, then 3 of each 503 in a row; old 404s wait, a 2xx stops at once', { skip: noPy }, () => {
  const o = runPy([
    'B, OLD = "b" * 40, "c" * 40',
    'GOOD = {"JOIN_ENABLED": "true", "ABC_AGREEMENTS_ENABLED": "", "ABC_PROSPECTS_ENABLED": "true", "ABC_PAYPAGE_OFF": "true"}',
    'binds = [{"type": "plain_text", "name": k, "text": v} for k, v in GOOD.items()]',
    'AG, PP, NF = (503, "not_enabled"), (503, "paypage_not_ready"), (404, "not_found")',
    'def run(ver, ag, pp, tries=12):',
    '  ver, ag, pp, log, sleeps = list(ver), list(ag), list(pp), [], []',
    '  def read(u): st, b = ver.pop(0) if len(ver) > 1 else ver[0]; log.append("v" if b == B else "o"); return st, {"build": b}',
    '  def post(u, body):',
    '    q = ag if u.endswith("/agreement") else pp',
    '    st, err = q.pop(0) if len(q) > 1 else q[0]',
    '    log.append(("a" if u.endswith("/agreement") else "p") + str(st)); return st, {"error": err}',
    '  try: dl.check_prospects("https://x", B, lambda: {"bindings": binds}, read, post, tries=tries, sleep=sleeps.append); r = "PASSED"',
    '  except SystemExit as e: r = str(e)',
    '  return [r, log, len(sleeps)]',
    'print(json.dumps({',
    // The 0bedc50 release: new, old, new, new, new; then the old Worker's 404 between the 503s.
    '  "mixed": run([(200, B), (200, OLD), (200, B), (200, B), (200, B)], [AG, NF, AG, AG, AG], [NF, PP, NF, PP, PP, PP]),',
    // Two in a row then the old one: the count starts again.
    '  "twoThenOld": run([(200, B), (200, B), (200, OLD), (200, B), (200, B), (200, B)], [AG], [PP]),',
    // Never settles: the old Worker answers 404 every time.
    '  "neverAg": run([(200, B)], [NF], [PP]),',
    // A 2xx at any point stops at once, even after two good answers.
    '  "open": run([(200, B)], [AG, AG, (200, None)], [PP]),',
    // Anything else (e.g. 403 verify) stops at once.
    '  "other": run([(200, B)], [AG, (403, "verify")], [PP]),',
    // The version never holds 3 in a row within the tries: stops, no probe sent.
    '  "flaky": run([(200, B), (200, B), (200, OLD)] * 4, [AG], [PP]),',
    '}))',
  ].join('\n'));
  assert.equal(o.mixed[0], 'PASSED');
  assert.deepEqual(o.mixed[1], ['v', 'o', 'v', 'v', 'v', 'a503', 'a404', 'a503', 'a503', 'a503', 'p404', 'p503', 'p404', 'p503', 'p503', 'p503']);
  assert.equal(o.twoThenOld[0], 'PASSED');
  assert.deepEqual(o.twoThenOld[1].slice(0, 6), ['v', 'v', 'o', 'v', 'v', 'v']);
  assert.match(o.neverAg[0], /POST https:\/\/x\/api\/join\/agreement did not answer 503 'not_enabled' 3 times in a row within 12 tries \(last 404 'not_found'\)\. Stop sign-ups now/);
  assert.equal(o.neverAg[1].filter((x) => x === 'a404').length, 12);
  assert.equal(o.neverAg[1].some((x) => x.startsWith('p')), false, 'the Pay Page probe never runs after a failed agreement probe');
  assert.match(o.open[0], /POST https:\/\/x\/api\/join\/agreement answered 200 None, not 503 'not_enabled': a card path may be open/);
  assert.deepEqual(o.open[1].slice(-3), ['a503', 'a503', 'a200'], 'stopped on the 2xx, no more tries');
  assert.match(o.other[0], /answered 403 'verify', not 503 'not_enabled'/);
  assert.match(o.flaky[0], /api\/join\/version answered 200 with build c{40}, not b{40} 3 times in a row within 12 reads\./);
  assert.equal(o.flaky[1].some((x) => x.startsWith('a') || x.startsWith('p')), false);
  // 10 s between tries (sleep is called once less than the reads and posts).
  assert.equal(o.mixed[2], o.mixed[1].length - 3);
  const src = readFileSync(new URL('../deploy/deploy-live.py', import.meta.url), 'utf8');
  assert.match(src, /^STREAK = 3 /m);
});

test('deploy-live --joining-paused refusals: with --joining-on, for stage and cutover, a build that is not joining-on', { skip: noPy }, () => {
  const o = runPy([
    'def rel(*flags):',
    '  sys.argv = ["deploy-live.py", "release", "--jamal-said-go", *flags]',
    '  try: dl.release(); return "PASSED"',
    '  except SystemExit as e: return str(e)',
    'print(json.dumps({"both": rel("--joining-on", "--joining-paused"), "bothRev": rel("--joining-paused", "--joining-on"),',
    '  "stamp": dl.joining_problems({"joinOnline": False, "termsVersion": "a" * 64}, {"termsVersion": "a" * 64}, [], {})}))',
  ].join('\n'));
  for (const k of ['both', 'bothRev']) assert.equal(o[k], 'Refused: only one of --joining-on, --joining-paused and --joining-prospects. Nothing was uploaded.', k);
  assert.match(o.stamp.join(' '), /the build stamp does not say joining on/);
  // prepare refuses it outside release, or without the joining checks, before anything is read or written.
  for (const [s, j] of [['stage', true], ['cutover', true], ['release', false]]) {
    const p = PREPARE({ step: s, joining: j, paused: true });
    assert.equal(p.ok, false, s);
    assert.match(p.msg, /--joining-paused is for release only, on its own \(not with --joining-on\)/, s);
    assert.deepEqual(p.writes, [], s);
  }
  // The command line refuses stage and cutover with the flag before any step runs.
  for (const step of ['stage', 'cutover']) {
    const r = spawnSync('python3', [join(ROOT, 'deploy', 'deploy-live.py'), step, '--joining-paused', '--jamal-said-go'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.notEqual(r.status, 0, step);
    assert.match(r.stderr, /--joining-paused is for release only: stage and cutover go with joining off\. Nothing changed\./, step);
  }
});

test('deploy-live --joining-paused read-back: JOIN_ENABLED \'\', /api/join/plans 404, /api/join/version the build; anything else stops', { skip: noPy }, () => {
  const o = runPy([
    'B = "b" * 40',
    'def run(join, plans=404, ver=(200, None)):',
    '  binds = [] if join is None else [join]',
    '  answers = {"plans": (plans, {}), "version": (ver[0], {"build": B if ver[1] is None else ver[1]})}',
    '  read = lambda u: answers["plans" if "/plans" in u else "version"]',
    '  naps.clear()',
    '  try: dl.check_paused("https://x", B, lambda: {"bindings": binds}, read, sleep=naps.append); return "PASSED"',
    '  except SystemExit as e: return str(e)',
    'naps = []',
    'pt = lambda t: {"type": "plain_text", "name": "JOIN_ENABLED", "text": t}',
    'out = {"ok": run(pt("")), "okNaps": len(naps), "open": run(pt("true")), "missing": run(None), "secret": run({"type": "secret_text", "name": "JOIN_ENABLED"}),',
    '  "plans200": run(pt(""), plans=200), "plans503": run(pt(""), plans=503), "verOld": run(pt(""), ver=(200, "c" * 40)), "verOldNaps": len(naps), "ver404": run(pt(""), ver=(404, ""))}',
    // The new Worker spreading: the version answers the old build twice, then this one: passes after two waits.
    'seq = [(200, {"build": "c" * 40}), (200, {"build": "c" * 40}), (200, {"build": B})]',
    'naps.clear()',
    'try: dl.check_paused("https://x", B, lambda: {"bindings": [pt("")]}, lambda u: (404, {}) if "/plans" in u else seq.pop(0), sleep=naps.append); out["spread"] = "PASSED"',
    'except SystemExit as e: out["spread"] = str(e)',
    'out["spreadNaps"] = naps[:]',
    'print(json.dumps(out))',
  ].join('\n'));
  assert.equal(o.okNaps, 0, 'no wait when the version already answers the build');
  assert.equal(o.spread, 'PASSED');
  assert.deepEqual(o.spreadNaps, [10, 10]);
  assert.equal(o.verOldNaps, 11, 'twelve reads in all, then it stops');
  assert.equal(o.ok, 'PASSED');
  for (const k of ['open', 'missing', 'secret']) assert.match(o[k], /the Worker's JOIN_ENABLED reads back as .*, not '': sign-ups may be open\. Stop them now \(a person decides\): env -u CLOUDFLARE_API_TOKEN python3 deploy\/join-switch\.py live off/, k);
  for (const k of ['plans200', 'plans503']) assert.match(o[k], /api\/join\/plans\?club=9554 answered \d+, not 404/, k);
  assert.match(o.verOld, /api\/join\/version answered 200 with build c{40}, not b{40}/);
  assert.match(o.ver404, /api\/join\/version answered 404 with build none/);
});

test('deploy-live --joining-paused: join-switch.py live restore still reopens: the saved value goes back on JOIN_ENABLED only', { skip: noPy }, () => {
  const o = runPy([
    `spec2 = importlib.util.spec_from_file_location('js', ${JSON.stringify(join(ROOT, 'deploy', 'join-switch.py'))})`,
    'js = importlib.util.module_from_spec(spec2); spec2.loader.exec_module(js)',
    `vals, _ = dl.joining_env(${JSON.stringify(JOIN_ENV_OK)})`,
    `leads, _, _n = dl.lead_env(${JSON.stringify(LEAD_OK)})`,
    'sw, _ = dl.switch_env({})',
    'on = dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=vals, leads=leads, switches=sw)',
    'pz = dl.bindings("a" * 40, "ns1", "ns2", "d1", joining=vals, leads=leads, switches=sw, paused=True)',
    'secret = {"type": "secret_text", "name": "ABC_APP_KEY"}',
    'plan = js.planned(pz + [secret], "true")',
    'print(json.dumps({"name": js.NAME, "same": plan == on + [{"name": "ABC_APP_KEY", "type": "inherit"}]}))',
  ].join('\n'));
  assert.equal(o.name, 'JOIN_ENABLED');
  assert.equal(o.same, true, 'restore of the saved "true" onto a paused release gives exactly the --joining-on bindings');
});

test('deploy-live prepare: the account\'s cron triggers are counted before any upload; too many refuses with nothing uploaded', { skip: noPy }, () => {
  const five = ['0 1 * * *', '0 2 * * *', '0 3 * * *', '0 4 * * *', '0 5 * * *'];
  const fits = PREPARE({ crons: { other: five.slice(0, 4) } });
  assert.equal(fits.ok, true, fits.msg);
  assert.deepEqual(fits.writes, []);
  const full = PREPARE({ crons: { other: five } });
  assert.equal(full.ok, false);
  assert.match(full.msg, /the account holds 5 cron triggers on other Workers \(other 5\) and this release needs 1 \(0 9 \* \* 1\); the account allows 5\. Nothing was uploaded\./);
  assert.deepEqual(full.writes, []);
  // This Worker's own schedules are replaced, so they don't count against it.
  const o = runPy([
    'w2 = dl.crons(True)',
    'print(json.dumps({',
    '  "own": dl.cron_capacity_problem({dl.SCRIPT: 2, "hype-athletics-preview": 2, "x": 1}, w2),',
    '  "tonight": dl.cron_capacity_problem({dl.SCRIPT: 0, "hype-athletics-preview": 3, "x": 1}, w2),',
    '  "off": dl.cron_capacity_problem({"hype-athletics-preview": 3, "x": 1}, dl.crons(False)),',
    '  "limit": dl.ACCOUNT_CRON_LIMIT}))',
  ].join('\n'));
  assert.equal(o.own, '');
  assert.match(o.tonight, /holds 4 cron triggers on other Workers \(hype-athletics-preview 3, x 1\) and this release needs 2 \(0 9 \* \* 1, \*\/15 \* \* \* \*\)/);
  assert.equal(o.off, '');
  assert.equal(o.limit, 5);
  const prep = SRC.slice(SRC.indexOf('def prepare('), SRC.indexOf('def crons('));
  assert.ok(prep.indexOf('cron_capacity_problem(account_cron_counts(cfg), crons(joining))') < prep.lastIndexOf("Nothing was uploaded."));
});

test('deploy-live upload: a failed schedules step does not skip the rest; release and stage report every failed or skipped step', { skip: noPy }, () => {
  const o = runPy([
    'calls = []',
    'def api(method, url, *a):',
    '  calls.append((method, url.split("/workers/scripts/")[-1]))',
    '  if url.endswith("/schedules"): raise SystemExit("PUT schedules failed: [{\\"code\\": 10072}]")',
    '  return {}',
    'dl.dp.api = api; dl.dp.upload_files = lambda *a, **k: 0; dl.dp.worker_source = lambda *a, **k: ""',
    'dl.dp.put_worker = lambda *a, **k: calls.append(("PUT", "worker"))',
    'cfg = {"api": "https://api/acc", "staging": "staging.hypeathletics.org", "releases": "/tmp/none"}',
    'failed = dl.upload(cfg, {"binds": [], "build": "b", "joining": True, "site_ns": "site1"})',
    'ran = []',
    'def ok(n): return lambda: ran.append(n)',
    'def bad(): raise SystemExit("new Worker answered the old build")',
    'try: dl.run_checks([("check_new_worker", bad), ("check_terms_version", ok("terms"))], failed); r1 = "PASSED"',
    'except SystemExit as e: r1 = str(e)',
    'try: dl.run_checks([("check_new_worker", ok("w")), ("check_terms_version", ok("t"))], failed); dl.finish(failed, "Live."); r2 = "PASSED"',
    'except SystemExit as e: r2 = str(e)',
    'try: dl.finish([], "Live."); r3 = "PASSED"',
    'except SystemExit as e: r3 = str(e)',
    'print(json.dumps({"calls": calls, "failed": failed, "r1": r1, "r2": r2, "r3": r3, "ran": ran}))',
  ].join('\n'));
  // The schedules PUT failed, and the subdomain POST still ran after it.
  assert.deepEqual(o.calls, [['PUT', 'worker'], ['PUT', 'hype-athletics-live/schedules'], ['POST', 'hype-athletics-live/subdomain']]);
  assert.equal(o.failed.length, 1);
  assert.match(o.failed[0], /^schedules: PUT schedules failed/);
  assert.match(o.r1, /^check_new_worker failed: new Worker answered the old build Skipped because of it: check_terms_version\. Also failed during the upload: schedules: PUT schedules failed/);
  assert.match(o.r2, /^Live\. But these steps failed and were NOT done: schedules: PUT schedules failed.*Every check ran and passed\./);
  assert.equal(o.r3, 'PASSED');
  assert.deepEqual(o.ran, ['w', 't']);
  // Joining on and the schedules step failed: said FIRST, with the exact command to turn sign-ups off; never run.
  const k = runPy([
    'f = ["schedules: PUT schedules failed"]',
    'def get(fn):',
    '  try: fn(); return "PASSED"',
    '  except SystemExit as e: return str(e)',
    'def bad(): raise SystemExit("no answer")',
    'print(json.dumps({',
    '  "finishOn": get(lambda: dl.finish(f, "Live.", joining=True)),',
    '  "finishOff": get(lambda: dl.finish(f, "Live.", joining=False)),',
    '  "finishOther": get(lambda: dl.finish(["workers.dev address off: x"], "Live.", joining=True)),',
    '  "checkOn": get(lambda: dl.run_checks([("check_new_worker", bad)], f, joining=True))}))',
  ].join('\n'));
  const KILL = 'Sign-ups are ON without the 15-minute follow-up. To turn sign-ups off (a person decides): env -u CLOUDFLARE_API_TOKEN python3 deploy/join-switch.py live off\n';
  assert.ok(k.finishOn.startsWith(KILL + 'Live. But these steps failed'), k.finishOn);
  assert.ok(k.checkOn.startsWith(KILL + 'check_new_worker failed: no answer'), k.checkOn);
  for (const s of [k.finishOff, k.finishOther]) assert.equal(s.includes('Sign-ups are ON'), false, s);
  assert.equal(/subprocess|join-switch\.py['"]\]/.test(SRC.slice(SRC.indexOf('def no_followup_warning('), SRC.indexOf('def run_checks('))), false, 'never runs the kill');
  // --joining-paused passes joining=joining (sign-ups off, no "ON without the follow-up" warning); --joining-prospects
  // has sign-ups ON (front desk passes), so it passes True and a failed schedules step warns (CTO, 2026-12-27).
  assert.match(SRC, /failed, joining=joining or prospects\)   # paused: sign-ups are off, so no "ON without the follow-up" warning\n\s+# prospects: [^\n]*\n\s+finish\(failed, f'Live: [^\n]*\n\s+joining=joining or prospects\)/);
  // The account's counts are printed before the room check, to compare with a read by hand.
  assert.match(SRC, /counts = account_cron_counts\(cfg\)\n[^\n]*\n\s+print\('Cron triggers in the account now: '/);
  // release and stage go through run_checks and finish, never straight to the checks.
  const rel = SRC.slice(SRC.indexOf('def release():'), SRC.indexOf('def release_rollback_steps('));
  // Paused: check_paused is FIRST (CTO, 2026-12-27); every mode then runs check_new_worker, check_lead_from, and
  // (joining on or paused) check_terms_version, in that order.
  // Prospects (2026-12-27): check_prospects first likewise (only one mode runs at a time).
  assert.match(rel, /failed = upload\(cfg, ctx\)\n\s+read_settings = lambda: dp\.api\('GET', f'\{cfg\["api"\]\}\/workers\/scripts\/\{SCRIPT\}\/settings'\)\n\s+# [^\n]*\n\s+# [^\n]*\n\s+run_checks\(\(\[\('check_paused', lambda: check_paused\(f'https:\/\/\{DOMAIN\}', ctx\['build'\], read_settings\)\)\] if paused else \[\]\)\n\s+\+ \(\[\('check_prospects', lambda: check_prospects\(f'https:\/\/\{DOMAIN\}', ctx\['build'\], read_settings\)\)\] if prospects else \[\]\)\n\s+\+ \[\('check_new_worker', lambda: dp\.check_new_worker\(f'https:\/\/\{DOMAIN\}', ctx\['build'\]\)\),\n\s+\('check_lead_from', lambda: check_lead_from\(ctx\['binds'\], read_settings\)\)\]\n\s+\+ \(\[\('check_terms_version', lambda: check_terms_version\(f'https:\/\/\{DOMAIN\}', ctx\['stamp'\]\['termsVersion'\]\)\)\]\n\s+if joining or paused or prospects else \[\]\),\n\s+failed, joining=joining or prospects\)   # paused: /);
  assert.equal((rel.match(/'check_paused'/g) || []).length, 1);
  assert.equal((rel.match(/'check_prospects'/g) || []).length, 1);
  assert.match(rel, /\('check_terms_version', lambda: check_terms_version\(/);
  assert.match(rel, /finish\(failed, f'Live: /);
  const stg = SRC.slice(SRC.indexOf('def stage():'), SRC.indexOf('def release():'));
  assert.match(stg, /run_checks\(\[\('staging hostname', staging_host\),\n\s+\('check_new_worker', /);
  assert.match(stg, /finish\(failed, f'Staged\./);
});

test('deploy-live prepare: a clean stage passes with no write; secrets are read only once the Worker exists', { skip: noPy }, () => {
  const a = PREPARE({});
  assert.equal(a.ok, true, a.msg);
  assert.deepEqual(a.writes, []);
  assert.equal(a.secretsRead, false);
  assert.deepEqual(a.kv, ['site1', 'dp1']);
  const b = PREPARE({ workerExists: true });
  assert.equal(b.ok, true, b.msg);
  assert.equal(b.secretsRead, true);
});

test('deploy-live prepare, lead forms: partly set refuses before any write; all set are bound; a lead name as a secret is refused', { skip: noPy }, () => {
  const none = PREPARE({});
  assert.equal(none.ok, true, none.msg);
  assert.deepEqual(Object.keys(none.binds).filter((n) => n.startsWith('LEAD_')), []);
  const part = PREPARE({ env: { HYPE_LIVE_LEAD_TO_TOUR: 'desk@hypeathletics.org' } });
  assert.equal(part.ok, false);
  assert.match(part.msg, /lead-form settings are partly set.*Nothing was uploaded\./);
  assert.deepEqual(part.writes, []);
  assert.equal(part.secretsRead, false);   // refused before any Cloudflare read past the build checks
  const all = PREPARE({ env: LEAD_OK });
  assert.equal(all.ok, true, all.msg);
  assert.equal(all.binds.LEAD_FROM, LEAD_OK.HYPE_LIVE_LEAD_FROM);
  assert.equal(all.binds.LEAD_TO_RENTAL_WAYNE, LEAD_OK.HYPE_LIVE_LEAD_TO_RENTAL_WAYNE);
  assert.equal(all.binds.JOIN_ENABLED, '');
  const sec = PREPARE({ env: LEAD_OK, workerExists: true, secrets: ['LEAD_RESEND_API_KEY', 'LEAD_FROM'] });
  assert.equal(sec.ok, false);
  assert.match(sec.msg, /secret named LEAD_FROM: it is bound as a plain value/);
  assert.deepEqual(sec.writes, []);
});

test('deploy-live point 1: stage refuses once hypeathletics.org is attached; release needs the go and a live site', { skip: noPy }, () => {
  const s = PREPARE({ live: true });
  assert.equal(s.ok, false);
  assert.match(s.msg, /the site is live, so a stage would replace it\. Use the test site for review, then: release --jamal-said-go/);
  assert.deepEqual(s.writes, []);
  const r = PREPARE({ step: 'release' });
  assert.match(r.msg, /is not attached to hype-athletics-live yet: stage, then cutover/);
  assert.equal(PREPARE({ step: 'release', live: true }).ok, true);
  // release, cutover and rollback stop before anything without the go words on the command line.
  const o = runPy([
    'out = {}',
    'for step in ["release", "cutover", "rollback"]:',
    '  sys.argv = ["deploy-live.py", step]',
    '  try: getattr(dl, step)(); out[step] = "PASSED"',
    '  except SystemExit as e: out[step] = str(e)',
    'print(json.dumps(out))',
  ].join('\n'));
  for (const step of ['release', 'cutover', 'rollback']) assert.match(o[step], new RegExp(`^${step} changes the live site: run it only with Jamal's go`));
  const rel = SRC.slice(SRC.indexOf('def release():'), SRC.indexOf('def rollback_steps('));
  for (const step of ["need_go('release')", "prepare(cfg, 'release', restored=restored, joining=joining or paused or prospects, paused=paused, prospects=prospects)", "keep_release(cfg, ctx, 'release')", 'upload(cfg, ctx)', "dp.check_new_worker(f'https://{DOMAIN}'"]) {
    assert.ok(rel.includes(step), step);
  }
});

test('deploy-live point 2 in prepare: another commit\'s dist/, other source, or a file changed after the build, is refused', { skip: noPy }, () => {
  const a = PREPARE({ stampCommit: 'b'.repeat(40) });
  assert.match(a.msg, /dist\/ was built from b{40}/);
  const b = PREPARE({ touch: true });
  assert.match(b.msg, /1 files in dist\/ differ from the build/);
  const c = PREPARE({ gitHash: 'x'.repeat(64) });
  assert.match(c.msg, /sourceHash differs/);
  for (const x of [a, b, c]) assert.deepEqual(x.writes, []);
});

test('deploy-live review 2 point 7: a release, too, refuses a build more than 48 hours old (a stage does not)', { skip: noPy }, () => {
  const r = PREPARE({ step: 'release', live: true, ageHours: 49 });
  assert.match(r.msg, /built 49 hours ago \(limit 48\)/);
  assert.deepEqual(r.writes, []);
  assert.equal(PREPARE({ step: 'release', live: true, ageHours: 47 }).ok, true);
  assert.equal(PREPARE({ ageHours: 49 }).ok, true);   // stage: cutover itself refuses a stale stage
});

test('deploy-live review 2 point 7: a restored release passes prepare(release) with the age waived, only when dist/ is exactly the kept one', { skip: noPy }, () => {
  const a = PREPARE({ step: 'release', live: true, ageHours: 100, viaRestore: true, restored: true });
  assert.equal(a.ok, true, a.msg);
  assert.deepEqual(a.writes, []);
  assert.equal(PREPARE({ step: 'release', live: true, ageHours: 100, kept: 'same', restored: true }).ok, true);
  const b = PREPARE({ step: 'release', live: true, ageHours: 100, kept: 'differs', restored: true });
  assert.match(b.msg, /--restored: dist\/ is not the kept release a{40}/);
  const c = PREPARE({ step: 'release', live: true, ageHours: 100, restored: true });
  assert.match(c.msg, /--restored: dist\/ is not the kept release/);
  const d = PREPARE({ step: 'release', live: true, ageHours: 100, kept: 'same' });   // kept, but not asked as a restore
  assert.match(d.msg, /built 100 hours ago/);
  for (const x of [b, c, d]) assert.deepEqual(x.writes, []);
  // restore is local: it never calls Cloudflare.
  const rs = SRC.slice(SRC.indexOf('def restore():'), SRC.indexOf('# ------', SRC.indexOf('def restore():')));
  for (const no of ['dp.api(', 'attach(', 'upload(', 'put_worker']) assert.equal(rs.includes(no), false, `restore calls ${no}`);
});

// cutover end to end against a stateful fake Cloudflare: --plan, then the go. Every change is a numbered step; the
// fake fails the step S.failAt (0-based) so each one can be shown to stop with the state and the rollback.
const ZONE = [
  '; exported by the fake',
  'hypeathletics.org.\t3600\tIN\tSOA\tns1.cloudflare.com. dns.cloudflare.com. 2 10000 2400 604800 3600',
  'hypeathletics.org.\t1\tIN\tA\t1.2.3.4',
  'hypeathletics.org.\t1\tIN\tMX\t10 mail.example.net.',
  'www.hypeathletics.org.\t1\tIN\tCNAME\thypeathletics.org.',
].join('\n');
const CUTOVER = (scenario) => runPy([
  `S = json.loads(${JSON.stringify(JSON.stringify({ zone: ZONE, ...scenario }))})`,
  `W = ${JSON.stringify('a'.repeat(40))}`,
  'import contextlib, io',
  'd = tempfile.mkdtemp(); dist = os.path.join(d, "dist"); os.makedirs(dist); rel = os.path.join(d, "rel")',
  'open(os.path.join(dist, "index.html"), "w").write("<html>home</html>")',
  'dl.DIST = dist; files = dl.file_record(); os.makedirs(os.path.join(rel, W))',
  'now = datetime.datetime.now(datetime.timezone.utc)',
  'json.dump({"build": W, "builtAt": (now - datetime.timedelta(hours=1)).isoformat(), "files": files}, open(os.path.join(rel, W, "record.json"), "w"))',
  'dl.dp.build_id = lambda: W',
  'cfg = dl.settings({"CLOUDFLARE_API_TOKEN": "t", "HYPE_CF_ACCOUNT": "acc", "HYPE_CF_ZONE": "zone", "HYPE_LIVE_STAGING_HOST": "staging.hypeathletics.org", "HYPE_LIVE_RELEASES": rel})',
  'for k, v in {"CLOUDFLARE_API_TOKEN": "t", "HYPE_CF_ACCOUNT": "acc", "HYPE_CF_ZONE": "zone", "HYPE_LIVE_STAGING_HOST": "staging.hypeathletics.org", "HYPE_LIVE_RELEASES": rel}.items(): os.environ[k] = v',
  'recs = [{"id": "r1", "type": "A", "name": "hypeathletics.org", "content": "1.2.3.4", "ttl": 1, "proxied": True},',
  '        {"id": "r2", "type": "MX", "name": "hypeathletics.org", "content": "mail.example.net", "priority": 10, "ttl": 1},',
  '        {"id": "r3", "type": "CNAME", "name": "www.hypeathletics.org", "content": "hypeathletics.org", "ttl": 1, "proxied": True}]',
  'doms = [{"id": "dom-s", "hostname": "staging.hypeathletics.org", "service": dl.SCRIPT}]',
  'steps, writes, fail = [], [], {"at": None}',
  'def step(name):',
  '  if fail["at"] is not None and fail["at"] == len(steps): raise SystemExit("fake failure: " + name)',
  '  steps.append(name)',
  'def api(method, url, *args):',
  '  if method != "GET": writes.append(method + " " + url)',
  '  if url.endswith("/workers/scripts"): return [{"id": "other"}]',
  '  if "dns_records?name.exact=" in url:',
  '    name = url.split("name.exact=")[1].split("&")[0]; return [dict(r) for r in recs if r["name"] == name]',
  '  if method == "DELETE" and "/dns_records/" in url:',
  '    rid = url.rsplit("/", 1)[1]; step("DELETE " + rid); recs[:] = [r for r in recs if r["id"] != rid]; return {}',
  '  if method == "POST" and url.endswith("/dns_records"):',
  '    body = json.loads(args[-1]); step("POST " + body["type"] + " " + body["name"])',
  '    if body["type"] in S.get("rbFail", []): raise SystemExit("fake re-create failure")',
  '    recs.append({**body, "id": "n" + str(len(recs))}); return {}',
  '  if "workers/domains?hostname=" in url:',
  '    h = url.split("hostname=")[1]; return [x for x in doms if x["hostname"] == h]',
  '  if method == "PUT" and url.endswith("/workers/domains"):',
  '    h = json.loads(args[-1])["hostname"]; step("PUT " + h); doms.append({"id": "dom-" + h, "hostname": h, "service": dl.SCRIPT}); return {}',
  '  if method == "DELETE" and "/workers/domains/" in url:',
  '    did = url.rsplit("/", 1)[1]; step("DELETE " + did)',
  '    if S.get("rbDetachFail") and did != "dom-s": raise SystemExit("fake detach failure")',
  '    doms[:] = [x for x in doms if x["id"] != did]; return {}',
  '  raise AssertionError("unexpected " + method + " " + url)',
  'dl.dp.api = api',
  '# The Workers domain detach goes through api_delete (an empty 2xx is success); here it reaches the same fake.',
  'dl.api_delete = lambda url, text=None: api("DELETE", url)',
  'dl.dp.api_text = lambda method, url, *a: S["zone"]',
  'def wait(base, want, **k):',
  '  if "staging" not in base: step("wait " + base)',
  'dl.dp.check_new_worker = wait',
  'def robots(url): step("robots"); return S.get("robots", "")',
  'dl.robots_header = robots',
  'out = {}',
  'def run(name, argv):',
  '  sys.argv = ["deploy-live.py"] + argv; buf = io.StringIO()',
  '  try:',
  '    with contextlib.redirect_stdout(buf): getattr(dl, name)()',
  '    out[name] = {"ok": True, "text": buf.getvalue()}',
  '  except SystemExit as e:',
  '    out[name] = {"ok": False, "msg": str(e), "text": buf.getvalue()}',
  'if not S.get("noPlan"):',
  '  run("cutover", ["cutover", "--plan"]); out["plan"] = out.pop("cutover"); out["planWrites"] = list(writes)',
  'if S.get("changeAfterPlan"):   # someone changed the apex record (and so the zone) after Jamal saw the plan',
  '  for r in recs:',
  '    if r["id"] == "r1": r["content"] = "5.6.7.8"',
  '  S["zone"] = S["zone"].replace("1.2.3.4", "5.6.7.8")',
  'fail["at"] = S.get("failAt")',
  'run("cutover", ["cutover", "--jamal-said-go"])',
  'out["steps"] = list(steps); out["writes"] = list(writes)',
  'p = os.path.join(rel, W, "cutover-plan.json"); out["planFile"] = json.load(open(p)) if os.path.exists(p) else None',
  'out["saved"] = os.path.exists(os.path.join(rel, W, "dns-before-cutover.json"))',
  'if S.get("rollback"):',
  '  fail["at"] = None; steps.clear(); run("rollback", ["rollback", "--jamal-said-go"]); out["rbSteps"] = list(steps)',
  '  out["recs"] = sorted(r["type"] + " " + r["name"] + " " + r["content"] for r in recs)',
  'print(json.dumps(out))',
].join('\n'));

const CUT_STEPS = ['DELETE r1', 'DELETE r3', 'PUT hypeathletics.org', 'PUT www.hypeathletics.org', 'wait https://hypeathletics.org', 'robots', 'DELETE dom-s'];

test('cutover --plan is read-only, names each record to delete and each hostname, and saves the plan', { skip: noPy }, () => {
  const o = CUTOVER({ failAt: 0 });   // the go run is stopped at its first change; this test is about the plan
  assert.equal(o.plan.ok, true, o.plan.msg);
  assert.deepEqual(o.planWrites, []);
  assert.match(o.plan.text, /delete DNS record A hypeathletics\.org -> 1\.2\.3\.4\n  delete DNS record CNAME www\.hypeathletics\.org -> hypeathletics\.org\n/);
  assert.match(o.plan.text, /attach https:\/\/hypeathletics\.org\/ to hype-athletics-live\n  attach https:\/\/www\.hypeathletics\.org\/ to hype-athletics-live\n  detach https:\/\/staging\.hypeathletics\.org\/ \(staging\)/);
  assert.doesNotMatch(o.plan.text, /MX/);
  assert.match(o.plan.text, /Nothing changed\./);
  assert.deepEqual(o.planFile.delete.map((r) => r.id), ['r1', 'r3']);
  assert.deepEqual(o.planFile.attach, ['hypeathletics.org', 'www.hypeathletics.org']);
  assert.deepEqual(o.planFile.detach, ['staging.hypeathletics.org']);
});

test('cutover --jamal-said-go refuses without the saved plan, or when the live records differ from it; nothing changes', { skip: noPy }, () => {
  const a = CUTOVER({ noPlan: true });
  assert.match(a.cutover.msg, /No saved plan for a{40}: run cutover --plan and show it to Jamal first\. Nothing changed\./);
  const b = CUTOVER({ changeAfterPlan: true });
  assert.match(b.cutover.msg, /differ from the plan Jamal approved:\nAPPROVED\n[\s\S]*1\.2\.3\.4[\s\S]*NOW\n[\s\S]*5\.6\.7\.8/);
  for (const x of [a, b]) { assert.deepEqual(x.steps, []); assert.deepEqual(x.writes, []); assert.equal(x.saved, false); }
});

test('cutover: the zone export must be a BIND file holding every record to delete (checked in the plan and the go)', { skip: noPy }, () => {
  const cases = {
    apiReply: '{"success": false, "errors": [{"code": 10000, "message": "Authentication error"}]}',
    noSoa: ZONE.split('\n').filter((l) => !l.includes('SOA')).join('\n'),
    noWww: ZONE.split('\n').filter((l) => !l.startsWith('www.')).join('\n'),
  };
  const want = { apiReply: /an API reply, not a BIND file/, noSoa: /no SOA line/, noWww: /lacks CNAME www\.hypeathletics\.org hypeathletics\.org/ };
  for (const [k, zone] of Object.entries(cases)) {
    const o = CUTOVER({ zone });
    assert.match(o.plan.msg, want[k], k);
    assert.match(o.cutover.msg, want[k], k);
    assert.deepEqual(o.writes, [], k);
    assert.equal(o.planFile, null, k);
  }
  assert.match(SRC, /zone_problems\(open\(os\.path\.join\(folder, 'zone-before-cutover\.txt'\)\)\.read\(\), plan\['delete'\]\)/, 'the saved zone is read back');
});

test('cutover safety net: a failure at each change in turn stops with what was done, the state and the rollback', { skip: noPy }, () => {
  const ok = CUTOVER({});
  assert.equal(ok.cutover.ok, true, ok.cutover.msg);
  assert.deepEqual(ok.steps, CUT_STEPS);
  assert.match(ok.cutover.text, /Live: https:\/\/hypeathletics\.org\/[\s\S]*rollback --jamal-said-go/);
  for (let k = 0; k < CUT_STEPS.length; k++) {
    const o = CUTOVER({ failAt: k });
    const m = o.cutover.msg || '';
    assert.equal(o.cutover.ok, false, `step ${k}`);
    assert.deepEqual(o.steps, CUT_STEPS.slice(0, k), `step ${k}`);
    assert.match(m, /^CUTOVER STOPPED at: /, `step ${k}`);
    assert.match(m, k === 0 ? /Done before the failure: nothing\n/ : /Done before the failure: \S/, `step ${k}`);
    assert.match(m, /STATE: check https:\/\/hypeathletics\.org\/ by hand; the old records are saved in \S+dns-before-cutover\.json/, `step ${k}`);
    assert.match(m, /Rollback \(Jamal's go\): python3 deploy\/deploy-live\.py rollback --jamal-said-go/, `step ${k}`);
    assert.equal(o.saved, true, `step ${k}`);
  }
  const r = CUTOVER({ robots: 'noindex' });
  assert.match(r.cutover.msg, /CUTOVER STOPPED at: check https:\/\/hypeathletics\.org\/ has no x-robots-tag[\s\S]*Rollback/);
});

test('rollback re-creates every saved record, keeps going past failures, and prints the final state', { skip: noPy }, () => {
  const ok = CUTOVER({ rollback: true });
  assert.equal(ok.rollback.ok, true, ok.rollback.msg);
  assert.deepEqual(ok.rbSteps, ['DELETE dom-hypeathletics.org', 'DELETE dom-www.hypeathletics.org', 'POST A hypeathletics.org', 'POST CNAME www.hypeathletics.org']);
  assert.deepEqual(ok.recs, ['A hypeathletics.org 1.2.3.4', 'CNAME www.hypeathletics.org hypeathletics.org', 'MX hypeathletics.org mail.example.net']);
  assert.match(ok.rollback.text, /Apex and www records now: [\s\S]*Rollback complete\./);
  const bad = CUTOVER({ rollback: true, rbFail: ['A'], rbDetachFail: true });
  assert.equal(bad.rollback.ok, false);
  // Both detaches and both re-creates were tried, though the first of each failed.
  assert.deepEqual(bad.rbSteps, ['DELETE dom-hypeathletics.org', 'DELETE dom-www.hypeathletics.org', 'POST A hypeathletics.org', 'POST CNAME www.hypeathletics.org']);
  assert.match(bad.rollback.msg, /^ROLLBACK INCOMPLETE\.\n  Failed: detach hypeathletics\.org \(fake detach failure\); detach www\.hypeathletics\.org \(fake detach failure\); re-create A hypeathletics\.org -> 1\.2\.3\.4 \(fake re-create failure\)\n  Still missing: A hypeathletics\.org -> 1\.2\.3\.4\n/);
  assert.match(bad.rollback.text, /Apex and www records now: .*CNAME www\.hypeathletics\.org hypeathletics\.org/);
});

test('deploy-live nit: a D1 schema refusal comes before any KV namespace is made', { skip: noPy }, () => {
  const a = PREPARE({ dropColumn: true, noNs: true });
  assert.match(a.msg, /join_attempts lacks opt_out/);
  assert.deepEqual(a.writes, []);   // no POST to make a namespace
  const b = PREPARE({ noNs: true });
  assert.equal(b.ok, true, b.msg);
  assert.equal(b.writes.filter(([m, u]) => m === 'POST' && u.endsWith('/storage/kv/namespaces')).length, 2);
});

test('deploy-live point 3: a failed secrets read stops the deploy; a sandbox secret is refused', { skip: noPy }, () => {
  const a = PREPARE({ workerExists: true, secretsFail: true });
  assert.equal(a.ok, false);
  assert.match(a.msg, /GET secrets failed/);
  assert.deepEqual(a.writes, []);
  const b = PREPARE({ workerExists: true, secrets: ['LEAD_RESEND_API_KEY', 'JOIN_SANDBOX_KEY'] });
  assert.match(b.msg, /secret named JOIN_SANDBOX_KEY/);
  assert.doesNotMatch(SRC, /except SystemExit:\s*\n\s*return \[\]/, 'worker secrets must never fail open');
});

test('deploy-live points 5 and 9 in prepare: a D1 column missing, or a staging host with records, is refused', { skip: noPy }, () => {
  const a = PREPARE({ dropColumn: true });
  assert.match(a.msg, /join_attempts lacks opt_out/);
  const b = PREPARE({ stagingRecords: [{ type: 'CNAME', name: 'staging.hypeathletics.org', content: 'autodiscover.outlook.com' }] });
  assert.match(b.msg, /staging\.hypeathletics\.org already has DNS records \(CNAME staging\.hypeathletics\.org\)/);
  for (const x of [a, b]) assert.deepEqual(x.writes, []);
});

test('deploy-live: the order of steps, and what it never does', () => {
  const stage = SRC.slice(SRC.indexOf('def stage():'), SRC.indexOf('def release():'));
  const prep = SRC.slice(SRC.indexOf('def prepare('), SRC.indexOf('def keep_release('));
  const plan = SRC.slice(SRC.indexOf('def cutover_plan('), SRC.indexOf('def plan_text('));
  const cut = SRC.slice(SRC.indexOf('def cutover():'), SRC.indexOf('def rollback():'));
  // prepare: stamp and refusals, the live build tests, then the account; the database before any namespace.
  let from = -1;
  for (const step of ['stamp_problems(stamp, build, files, source_hash(build))', "dp.check_build('live')", 'attached_here(domains(cfg, DOMAIN), DOMAIN)', 'staging_problems(', 'worker_secret_names(cfg)', 'actual = d1_schema(cfg, db)', 'schema_problems(expected_schema(), actual)', 'namespace_id(cfg, SITE_NS_TITLE)']) {
    const i = prep.indexOf(step); assert.ok(i > from, `prepare: ${step} out of order or missing`); from = i;
  }
  for (const no of ['upload(', 'upload_files', 'put_worker', 'attach(', "'DELETE'", "'PUT'"]) assert.equal(prep.includes(no), false, `prepare calls ${no}`);
  // stage: prepare, keep the release, upload, then the staging hostname only.
  from = -1;
  for (const step of ["prepare(cfg, 'stage')", "keep_release(cfg, ctx, 'stage')", 'upload(cfg, ctx)', "attach(cfg, cfg['staging'])", 'dp.check_new_worker(']) {
    const i = stage.indexOf(step); assert.ok(i > from, `stage: ${step} out of order or missing`); from = i;
  }
  assert.equal(/attach\(cfg, (DOMAIN|WWW)\)/.test(stage), false, 'stage never attaches the real domain');
  assert.match(SRC, /worker_source\(False, noindex_host=cfg\['staging'\], canonical_host=DOMAIN\)/);
  assert.match(SRC, /json\.dumps\(crons\(ctx\.get\('joining'\)\)\)/);
  assert.match(SRC, /return \[\{'cron': PURGE_CRON\}\] \+ \(\[\{'cron': RECON_CRON\}\] if joining else \[\]\)/);
  assert.match(SRC, /^PURGE_CRON = '0 9 \* \* 1'/m);
  assert.match(SRC, /'\{"enabled": false\}'/);
  // The cutover plan (read-only): the same files, fresh, staging answering, then the records and a checked zone.
  from = -1;
  for (const step of ['same_release(', 'age_problem(', 'worker_secret_names(cfg)', 'dp.check_new_worker(', 'web_records(before)', "dns_records/export'", 'zone_problems(zone, to_delete)']) {
    const i = plan.indexOf(step); assert.ok(i > from, `cutover_plan: ${step} out of order or missing`); from = i;
  }
  for (const no of ["'DELETE'", "'PUT'", "'POST'", 'attach(', 'detach(', 'put_worker', 'upload', 'check_build', 'npm']) assert.equal(plan.includes(no), false, `cutover_plan does ${no}`);
  // cutover: --plan returns before the go check; the go, the approved plan, saved DNS read back, then the changes.
  from = -1;
  for (const step of ["if '--plan' in sys.argv:", 'return', "need_go('cutover')", 'cutover_plan(cfg, build)', 'if approved != plan:', "'dns-before-cutover.json'", 'try:', "dp.api('DELETE', f'{cfg[\"zapi\"]}/dns_records/", 'attach(cfg, h)', 'tries=60, wait=10', 'detach(cfg, h)', 'except (SystemExit, Exception) as e:']) {
    // Searched from the previous step on: cutover_plan(cfg, build) is also called in the --plan branch, before the go.
    const i = cut.indexOf(step, from + 1); assert.ok(i > from, `cutover: ${step} out of order or missing`); from = i;
  }
  for (const no of ['put_worker', 'upload', 'check_build', 'npm']) assert.equal(cut.includes(no), false, `cutover calls ${no}`);
  // The live deploy never reads the old Pages files, and serves no _headers file.
  assert.equal(/functions\/|'functions'|_headers'\)/.test(SRC.replace(/^#.*$/gm, '').replace(/"""[\s\S]*?"""/, '')), false);
  const prev = readFileSync(join(ROOT, 'deploy', 'deploy-preview.py'), 'utf8');
  assert.match(prev, /if key not in \('_redirects', '_headers'\):/);
  assert.equal(/functions\//.test(prev.replace(/^\s*#.*$/gm, '')), false);
  // Never the plan refresh on production (Jamal's yes needed). The 15-minute follow-up only with release --joining-on
  // (technical reviewer, 2026-12-19): one definition, used only by crons(joining), and upload passes ctx['joining'],
  // which prepare sets from the joining flag that only release reads (stage and cutover refuse --joining-on).
  const code = SRC.replace(/"""[\s\S]*?"""/g, '').replace(/#.*$/gm, '');
  assert.equal(/PLANS_REFRESH/.test(code), false);
  assert.deepEqual(code.match(/\*\/15/g), ['*/15']);
  assert.match(code, /^RECON_CRON = '\*\/15 \* \* \* \*'$/m);
  assert.deepEqual(code.match(/RECON_CRON/g).length, 2);   // the definition and crons() only
  assert.match(code, /def crons\(joining\):\n\s+return \[\{'cron': PURGE_CRON\}\] \+ \(\[\{'cron': RECON_CRON\}\] if joining else \[\]\)/);
  assert.deepEqual(code.match(/crons\(/g).length, 3);   // defined once, called in prepare (the account's room) and upload
  assert.match(code, /json\.dumps\(crons\(ctx\.get\('joining'\)\)\)/);
  assert.equal(/joining\s*=\s*True/.test(code), false);   // never switched on in code
  const rel2 = code.slice(code.indexOf('def release():'), code.indexOf('def release_rollback_steps('));
  assert.match(rel2, /joining = '--joining-on' in sys\.argv/);
  for (const fn of ['def stage():', 'def cutover():']) {
    const at = code.indexOf(fn); const body = code.slice(at, code.indexOf('\ndef ', at + 1));
    assert.equal(/joining-on|joining=True|joining=joining/.test(body), false, fn);
  }
  assert.match(stage, /prepare\(cfg, 'stage'\)/);
  // The token never goes on curl's command line (reviewer, not blocking): one curl path, through a header file.
  assert.equal(/'-H', f'authorization/.test(prev), false);
  assert.equal((prev.match(/\['curl', /g) || []).length, 1);
});

// The real Worker code in production mode.
async function loadWorker({ preview, noindex = '', canonical = '', pages = {} }) {
  let src = readFileSync(join(ROOT, 'deploy', 'worker.js'), 'utf8');
  src = src.split('\n').filter((l) => !/^import .* from '\.\/[\w.-]+';/.test(l)).join('\n');
  src = src.replace('__REDIRECTS__', '{}').replace('__PREVIEW__', String(preview))
    .replace('__NOINDEX_HOST__', JSON.stringify(noindex)).replace('__CANONICAL_HOST__', JSON.stringify(canonical));
  const stubs = [
    'const handleDayPass = () => null, handleLead = () => null;',
    'const handleJoin = async () => { globalThis.__joined += 1; return new Response("{}", { status: 200 }); };',
    'const namesSandbox = (r) => globalThis.__namesSandbox(r);',
    'const reconcileStale = async () => null, refreshPlanLists = async () => null, purgeOldContacts = async () => null;',
    'const serveEvents = () => null, runEvents = async () => null; const PLANS_REFRESH_CRON = "x", EVENTS_CRON = "y";',
    `const SITE_TEXT = ${JSON.stringify({ 'index.html': '<h1>home</h1>', '404.html': 'not here', ...pages })}; const ASSETS = {};`,
    `import { DATED_FILE, detroitDay, visibleOn, fold, foldSitemap, foldLines, changeDays } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'dated.mjs')).href)};`,
  ].join('\n');
  return (await import(`data:text/javascript;base64,${Buffer.from(`${stubs}\n${src}`).toString('base64')}`)).default;
}

test('production Worker: www forwards to hypeathletics.org; staging answers noindex, the domain does not; sandbox refused', async () => {
  globalThis.__namesSandbox = namesSandbox; globalThis.__joined = 0;
  const w = await loadWorker({ preview: false, noindex: 'staging.hypeathletics.org', canonical: 'hypeathletics.org' });
  const env = { SITE: { get: async () => null } };
  const go = (u, init) => w.fetch(new Request(u, init), env, { waitUntil() {} });
  const www = await go('https://www.hypeathletics.org/membership/?a=1');
  assert.equal(www.status, 301);
  assert.equal(www.headers.get('location'), 'https://hypeathletics.org/membership/?a=1');
  assert.equal((await go('https://staging.hypeathletics.org/')).headers.get('x-robots-tag'), 'noindex, nofollow');
  const apex = await go('https://hypeathletics.org/');
  assert.equal(apex.status, 200);
  assert.equal(apex.headers.get('x-robots-tag'), null);
  for (const [u, init] of [['https://hypeathletics.org/api/join/plans?club=9003'], ['https://hypeathletics.org/api/join/plans?club=abc-sandbox'],
    ['https://hypeathletics.org/api/join/agreement', { method: 'POST', body: JSON.stringify({ club: '9003' }), headers: { 'content-type': 'application/json' } }]]) {
    const r = await go(u, init);
    assert.equal(r.status, 400, u);
    assert.deepEqual(await r.json(), { error: 'club' });
    assert.equal(r.headers.get('x-abc-calls'), '0');
  }
  assert.equal(globalThis.__joined, 0, 'handleJoin ran for the sandbox club');
  assert.equal((await go('https://hypeathletics.org/api/join/plans?club=9554')).status, 200);
  assert.equal(globalThis.__joined, 1);
  const t = await loadWorker({ preview: true });
  globalThis.__joined = 0;
  const tg = (u) => t.fetch(new Request(u), env, { waitUntil() {} });
  assert.equal((await tg('https://hypeathletics.xrev.co/')).headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal((await tg('https://hypeathletics.xrev.co/api/join/plans?club=9003')).status, 200);
  assert.equal(globalThis.__joined, 1);
});

// Point 4: every rule in public/_headers (the Pages file production no longer uses) is set by the production Worker,
// page by page, on the staging host and the real domain; and every page gets the Worker's security headers.
function headerRules(text) {
  const rules = []; let cur = null;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { cur = { path: line.trim(), headers: {} }; rules.push(cur); continue; }
    const i = line.indexOf(':');
    cur.headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return rules;
}

test('production Worker point 4: every public/_headers rule, page by page, plus the security headers on every page', async () => {
  const rules = headerRules(readFileSync(join(ROOT, 'public', '_headers'), 'utf8'));
  assert.ok(rules.length >= 1);
  const pages = {};
  for (const r of rules) {
    assert.match(r.path, /^\/[\w/-]*\/$/, `rule path ${r.path}: this test reads exact page paths only`);
    pages[`${r.path.slice(1)}index.html`] = '<h1>page</h1>';
  }
  pages['membership/index.html'] = '<h1>membership</h1>';
  const w = await loadWorker({ preview: false, noindex: 'staging.hypeathletics.org', canonical: 'hypeathletics.org', pages });
  const env = { SITE: { get: async () => null } };
  for (const host of ['hypeathletics.org', 'staging.hypeathletics.org']) {
    for (const r of rules) {
      const res = await w.fetch(new Request(`https://${host}${r.path}`), env, { waitUntil() {} });
      assert.equal(res.status, 200, `${host}${r.path}`);
      for (const [k, v] of Object.entries(r.headers)) assert.equal(res.headers.get(k), v, `${host}${r.path} ${k}`);
    }
    for (const p of ['/', '/membership/']) {
      const res = await w.fetch(new Request(`https://${host}${p}`), env, { waitUntil() {} });
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(res.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
    }
  }
});

// Point 6: with online joining off (production's JOIN_ENABLED is ''), no /api/join request ever calls ABC, even with
// ABC keys and a database bound. So production needs no ABC_DAILY_CAP and there is nothing to warm.
test('production point 6: with JOIN_ENABLED empty, /api/join never calls ABC (no fetch at all), whatever is asked', async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('no network in this test'); };
  try {
    const env = { JOIN_ENABLED: '', ABC_APP_ID: 'id', ABC_APP_KEY: 'key', JOIN_EVENT_SALT: 's', JOIN_DB: {}, JOIN_BUILD_ID: 'a'.repeat(40) };
    for (const action of ['plans', 'prices', 'paypage', 'agreement', 'prospect']) {
      for (const method of ['GET', 'POST']) {
        const init = method === 'POST' ? { method, body: JSON.stringify({ club: '9554' }), headers: { 'content-type': 'application/json' } } : { method };
        const r = await handleJoin(new Request(`https://hypeathletics.org/api/join/${action}?club=9554`, init), env, action, { waitUntil() {} });
        assert.equal(r.status, 404, `${method} ${action}`);
        assert.equal(r.headers.get('x-abc-calls'), '0', `${method} ${action}`);
      }
    }
    const v = await handleJoin(new Request('https://hypeathletics.org/api/join/version'), env, 'version', { waitUntil() {} });
    assert.equal(v.status, 200);
    assert.equal(v.headers.get('x-abc-calls'), '0');
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(calls, 0);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.equal(/warm_plans\.py https:\/\/hypeathletics\.org/.test(readme), false, 'README still says to warm the real site');
});
