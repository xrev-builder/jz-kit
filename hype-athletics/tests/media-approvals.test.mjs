// The media ledger (src/data/media-approvals.mjs; CTO's design, 2026-12-18): its files, its rules, and that the build
// step takes its lists from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { MEDIA, NEVER_MD5, checkLedger, isLive, mayShow, notLive } from '../src/data/media-approvals.mjs';
import { PREVIEW_ONLY, PREVIEW_ONLY_MD5 } from '../integrations/preview-only.mjs';

const fileOf = (m) => new URL(m.kind === 'video' ? `../public/video/${m.name}` : `../src/assets/${m.kind === 'logo' ? 'logos' : 'photos'}/${m.name}.jpg`, import.meta.url);
const md5 = (u) => createHash('md5').update(readFileSync(u)).digest('hex');

test('every ledger entry\'s md5 is its file in the repo', () => {
  for (const m of MEDIA) assert.equal(md5(fileOf(m)), m.md5, `${m.name}: the file is not the one counsel saw`);
});

test('a live entry needs counsel\'s ruling in its note; never-use md5s, repeats and unknown values are refused', () => {
  const ok = { kind: 'image', name: 'x', md5: 'a'.repeat(32), what: 'x', status: 'test' };
  assert.doesNotThrow(() => checkLedger([ok]));
  assert.throws(() => checkLedger([{ ...ok, status: 'live' }]), /live without counsel/);
  assert.throws(() => checkLedger([{ ...ok, status: 'live', note: 'fine by Ali' }]), /live without counsel/);
  assert.doesNotThrow(() => checkLedger([{ ...ok, status: 'live', note: 'General Counsel, 2026-12-18: LIVE OK' }]));
  // A ruling over two days (the sauna's, word for word: "General Counsel, 2026-12-17/18: ...").
  assert.doesNotThrow(() => checkLedger([{ ...ok, status: 'live', note: 'General Counsel, 2026-12-17/18: LIVE OK.' }]));
  assert.ok(/General Counsel, 2026-12-17\/18: /.test(MEDIA.find((m) => m.name === 'dh-sauna').note));
  assert.throws(() => checkLedger([{ ...ok, status: 'live', note: 'General Counsel, 2026-12-17/1: LIVE OK' }]), /live without counsel/);
  for (const sum of Object.keys(NEVER_MD5)) assert.throws(() => checkLedger([{ ...ok, md5: sum }]), /never use/);
  assert.throws(() => checkLedger([ok, { ...ok, md5: 'b'.repeat(32) }]), /listed twice/);
  assert.throws(() => checkLedger([ok, { ...ok, name: 'y' }]), /md5 listed twice/);
  assert.throws(() => checkLedger([{ ...ok, status: 'maybe' }]), /status/);
  assert.throws(() => checkLedger([{ ...ok, kind: 'audio' }]), /kind/);
});

test('the build step strips exactly the entries not yet live, plus the /home-b/ address; md5 list is those and the never-use list', () => {
  const held = MEDIA.filter((m) => m.status !== 'live');
  assert.deepEqual(notLive(), held);
  assert.deepEqual(PREVIEW_ONLY.files, held.filter((m) => m.kind === 'video').map((m) => `video/${m.name}`));
  assert.deepEqual(PREVIEW_ONLY.images, held.filter((m) => m.kind !== 'video').map((m) => m.name));
  assert.deepEqual(PREVIEW_ONLY.names, [...held.map((m) => m.name), '/home-b/']);
  assert.deepEqual(Object.keys(PREVIEW_ONLY_MD5).sort(), [...held.map((m) => m.md5), ...Object.keys(NEVER_MD5)].sort());
  for (const m of MEDIA.filter((x) => x.status === 'live')) {
    assert.ok(!PREVIEW_ONLY.names.includes(m.name) && !PREVIEW_ONLY_MD5[m.md5], `${m.name} is live but still stripped`);
  }
});

test('isLive and mayShow: the test site shows every entry, the real site only live ones; an unknown name throws', () => {
  for (const m of MEDIA) {
    assert.equal(isLive(m.name), m.status === 'live');
    assert.equal(mayShow(m.name, true), true);
    assert.equal(mayShow(m.name, false), m.status === 'live');
  }
  assert.throws(() => isLive('not-a-key'), /not in the ledger/);
});
