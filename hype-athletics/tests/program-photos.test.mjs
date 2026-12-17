// Home "Next at HYPE" photo table and rules (src/lib/program-photos.mjs): counsel's rules, 2026-12-17.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PHOTOS, HELD, TEAM_PROGRAMS, allowed, candidates, bigCandidates, assign, ageGroup, photoByKey } from '../src/lib/program-photos.mjs';

// The two lists in src/data/share-photos.ts, read as data (comments stripped): SHARE_APPROVED's keys, and the
// on-site list (those plus ON_SITE_ONLY).
const shareSrc = () => readFileSync(new URL('../src/data/share-photos.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
const shareKeys = () => {
  const src = shareSrc();
  const body = src.slice(src.indexOf('SHARE_APPROVED'), src.indexOf('};', src.indexOf('SHARE_APPROVED')));
  return new Set([...body.matchAll(/'?([a-z0-9-]+)'?\s*:\s*(?:'|RELEASED)/g)].map((m) => m[1]));
};
const onSiteOnly = () => {
  const m = shareSrc().match(/ON_SITE_ONLY = \[([^\]]*)\]/);
  return m ? [...m[1].matchAll(/'([a-z0-9-]+)'/g)].map((x) => x[1]) : [];
};
const approvedKeys = () => new Set([...shareKeys(), ...onSiteOnly()]);
const prog = (o) => ({ slug: 'x', sport: 'basketball', location: 'dearborn-heights', range: [8, 13], ...o });

test('a program\'s own photo goes only beside the programs it names, and first for them', () => {
  const dd = { slug: 'daddy-daughter-dance-2027', sport: 'family-events', location: 'dearborn-heights', range: null };
  assert.equal(candidates(dd)[0], 'daddy-daughter-dance');
  assert.ok(!candidates({ ...dd, slug: 'some-other-family-event' }).includes('daddy-daughter-dance'));
  assert.ok(!candidates({ ...dd, sport: 'basketball', slug: 'little-shooters' }).includes('daddy-daughter-dance'));
});

test('table: every row is well formed, on the approved list, not held, and has real alt text', () => {
  const ok = approvedKeys();
  const keys = new Set();
  for (const p of PHOTOS) {
    assert.ok(!keys.has(p.key), `duplicate row ${p.key}`); keys.add(p.key);
    assert.ok(['people', 'facility', 'program'].includes(p.kind), p.key);
    if (p.kind === 'people') assert.ok(['youth', 'adult'].includes(p.ages), `${p.key}: people photo needs an age group`);
    else assert.equal(p.ages, null, `${p.key}: facility or program photo has no age group`);
    if (p.kind !== 'people') assert.equal(p.team, null, p.key);
    if (p.kind === 'program') assert.ok(Array.isArray(p.programs) && p.programs.length > 0, `${p.key}: a program photo names its programs`);
    assert.ok(ok.has(p.key), `${p.key} is not on the on-site list`);
    assert.ok(!HELD.includes(p.key), `${p.key} is held`);
    assert.ok(p.alt.length >= 15 && !/program|camp|league|class|session/i.test(p.alt), `${p.key}: alt "${p.alt}"`);
  }
});

test('on-site only: the photos counsel ruled on are never in a share image, and are on the on-site list', () => {
  const only = ['volleyball', 'martial-arts', 'boxing', 'football', 'basketball-camp', 'gymnastics', 'pickleball', 'team-huddle'];
  assert.deepEqual(onSiteOnly().sort(), [...only].sort());
  const share = shareKeys();
  assert.ok(share.size > 15, 'could not read SHARE_APPROVED');
  // sharePhoto() picks only from SHARE_APPROVED (else the fixed fallback), so off that list means no share image.
  for (const k of [...only, 'wayne-exterior', 'safe']) assert.ok(!share.has(k), `${k} is on SHARE_APPROVED: it would reach share images`);
});

test('the after-school tutoring stock photo can never be a share picture or a home photo (counsel 2026-12-17)', () => {
  const share = shareKeys();
  assert.ok(share.size > 15, 'could not read SHARE_APPROVED');
  // sharePhoto() uses a page's own photo only when it is on SHARE_APPROVED; off it, the page gets the fallback.
  assert.ok(!share.has('after-school-tutoring'), 'after-school-tutoring is on SHARE_APPROVED');
  assert.ok(!onSiteOnly().includes('after-school-tutoring'), 'after-school-tutoring is on ON_SITE_ONLY');
  assert.ok(!PHOTOS.some((p) => p.key === 'after-school-tutoring'), 'after-school-tutoring is in the home photo table');
  for (const sport of ['basketball', 'family-events', 'martial-arts']) for (const range of [[8, 13], [18, 99], null])
    assert.ok(!candidates(prog({ sport, range }), approvedKeys()).includes('after-school-tutoring'));
});

test('pickleball (it shows padel) is never placed; wayne-exterior (the Dearborn Heights building) never either', () => {
  const ok = approvedKeys();
  for (const sport of ['pickleball', 'basketball', 'family-events']) for (const location of ['dearborn-heights', 'wayne'])
    for (const range of [[8, 13], [18, 99], null]) {
      const c = candidates(prog({ sport, location, range }), ok);
      assert.ok(!c.includes('pickleball') && !c.includes('wayne-exterior'), `${sport} ${location}: ${c}`);
    }
});

test('basketball-camp: rows only, beside youth basketball; the big card gets HYPE\'s own court photos', () => {
  const ok = approvedKeys();
  const p = prog({ sport: 'basketball', range: [8, 13] });
  assert.equal(candidates(p, ok)[0], 'basketball-camp');
  assert.ok(!bigCandidates(p, ok).includes('basketball-camp'));
  assert.equal(bigCandidates(p, ok)[0], 'dh-courts');
  assert.ok(!candidates(prog({ sport: 'basketball', range: [18, 99] }), ok).includes('basketball-camp'), 'beside an adult program');
  assert.ok(!candidates(prog({ sport: 'basketball-training', range: [8, 13] }), ok).includes('basketball-camp'), 'other sport');
  // Big card first, then rows: the big card never shows it, the first row does.
  const got = assign([bigCandidates(p, ok), candidates(p, ok), candidates(p, ok)]);
  assert.deepEqual(got, ['dh-courts', 'basketball-camp', 'dh-new-courts']);
});

test('gymnastics: youth gymnastics only; team-huddle: a named-team photo, so unplaced today', () => {
  const ok = approvedKeys();
  assert.equal(candidates(prog({ sport: 'gymnastics', location: 'wayne', range: [5, 12] }), ok)[0], 'gymnastics');
  assert.ok(!candidates(prog({ sport: 'gymnastics', location: 'wayne', range: [18, 99] }), ok).includes('gymnastics'));
  assert.equal(photoByKey['team-huddle'].team, 'HYPE Elite');
  assert.ok(!candidates(prog({ sport: 'basketball', range: [8, 13] }), ok).includes('team-huddle'));
});

test('held photos are never placed', () => {
  const ok = approvedKeys();
  for (const sport of ['volleyball', 'martial-arts', 'boxing', 'football', 'pickleball', 'gymnastics', 'basketball', 'adult-leagues']) {
    for (const range of [[8, 13], [18, 99], null]) {
      const c = candidates(prog({ sport, range }), ok);
      assert.ok(c.every((k) => !HELD.includes(k)), `${sport}: ${c}`);
      assert.ok(candidates(prog({ sport, range })).every((k) => !HELD.includes(k)));
    }
  }
});

test('on-site sport photos follow the age rule: a youth photo never beside an adult program, and the reverse', () => {
  const ok = approvedKeys();
  assert.equal(candidates(prog({ sport: 'volleyball', range: [10, 17] }), ok)[0], 'volleyball');
  assert.ok(!candidates(prog({ sport: 'volleyball', range: [18, 99] }), ok).includes('volleyball'));
  assert.ok(!candidates(prog({ sport: 'football', range: [8, 13] }), ok).includes('football'), 'adult football photo beside a youth program');
  assert.equal(candidates(prog({ sport: 'football', range: [18, 99] }), ok)[0], 'football');
});

test('age group: youth only beside programs entirely under 18, adult only beside programs entirely 18 and over', () => {
  assert.equal(ageGroup([8, 13]), 'youth');
  assert.equal(ageGroup([18, 99]), 'adult');
  assert.equal(ageGroup([14, 99]), null);
  assert.equal(ageGroup(null), null);
  const adultPic = photoByKey['dh-training'];
  assert.equal(adultPic.ages, 'adult');
  assert.ok(allowed(adultPic, prog({ sport: 'speed-strength', range: [18, 99] })));
  assert.ok(!allowed(adultPic, prog({ sport: 'speed-strength', range: [10, 17] })), 'adult photo beside a youth program');
  assert.ok(!allowed(adultPic, prog({ sport: 'speed-strength', range: null })), 'people photo beside unknown ages');
  assert.ok(!allowed(adultPic, prog({ sport: 'speed-strength', range: [12, 99] })), 'people photo beside mixed ages');
});

test('sport and gym: a people photo only beside its sport; a gym photo only beside programs at that gym', () => {
  assert.ok(!allowed(photoByKey['dh-training'], prog({ sport: 'basketball', range: [18, 99] })));
  assert.ok(!allowed(photoByKey['wayne-courts'], prog({ location: 'dearborn-heights' })));
  assert.ok(allowed(photoByKey['wayne-courts'], prog({ location: 'wayne' })));
  assert.ok(!allowed(photoByKey['dh-turf'], prog({ sport: 'basketball' })));
});

test('named team: a team photo only beside that team\'s own programs (none named yet, so never)', () => {
  const teamRows = PHOTOS.filter((p) => p.team);
  assert.ok(teamRows.length >= 1);
  for (const p of teamRows) {
    assert.deepEqual(TEAM_PROGRAMS[p.team], [], 'update this test when counsel names the programs');
    assert.ok(!allowed(p, prog({ slug: 'wayne-elite-basketball-camp', sport: 'basketball', range: [8, 13] })), `${p.key} beside a program not named as the team's`);
  }
});

test('candidates: people for the sport first, then facility for the sport, then the gym; facility always available', () => {
  const ok = approvedKeys();
  assert.deepEqual(candidates(prog({ sport: 'speed-strength', range: [18, 99] }), ok).slice(0, 3), ['dh-training', 'dh-gym', 'dh-weight-room']);
  assert.deepEqual(candidates(prog({ sport: 'soccer', range: [5, 12] }), ok).slice(0, 3), ['dh-turf', 'dh-soccer-field', 'dh-courts']);
  for (const location of ['dearborn-heights', 'wayne', 'belle-isle']) assert.ok(candidates(prog({ location }), ok).length >= 1, location);
  // The approved filter drops a key not on the list.
  assert.ok(!candidates(prog({}), new Set(['dh-new-courts'])).includes('dh-courts'));
});

test('assign: no photo repeats among shown items while an unused allowed one remains; then a repeat; none gives null', () => {
  const ok = approvedKeys();
  const three = [1, 2, 3].map(() => candidates(prog({}), ok));
  const got = assign(three);
  assert.equal(new Set(got).size, 3, got.join(' '));
  assert.deepEqual(assign([['a'], ['a', 'b'], ['a']]), ['a', 'b', 'a']);
  assert.deepEqual(assign([[], ['a']]), [null, 'a']);
});
