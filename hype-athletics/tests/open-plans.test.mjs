// OPEN_PLANS (technical reviewer, 2026-12-19, ruling B): the explicit per-gym list of plan ids sold online, each with
// counsel's note. A test fails on an entry without a note, and on each plan the ruling leaves out, by id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPEN_PLANS, ALLOWED_PLANS, isOpenPlan, openNote, NEW_YEAR_OFFERS } from '../server/abc.js';

test('OPEN_PLANS: both gyms, frozen, every entry a 32-hex id on the gym\'s ALLOWED_PLANS with a note', () => {
  assert.deepEqual(Object.keys(OPEN_PLANS).sort(), ['9553', '9554']);
  assert.ok(Object.isFrozen(OPEN_PLANS));
  for (const [club, list] of Object.entries(OPEN_PLANS)) {
    assert.ok(Object.isFrozen(list), club);
    assert.ok(Object.keys(list).length > 0, club);
    for (const [id, note] of Object.entries(list)) {
      assert.match(id, /^[0-9a-f]{32}$/, `${club} ${id}`);
      assert.ok(ALLOWED_PLANS[club][id], `${club} ${id} is on ALLOWED_PLANS`);
      assert.equal(typeof note, 'string', `${club} ${id}`);
      assert.ok(note.trim().length > 10, `${club} ${id} has a note`);
      assert.equal(openNote(club, id), note);
    }
  }
  // The legal reviewer's one change (2026-12-19) was the Veteran note; that plan is withdrawn (Jamal, 2026-12-20), so
  // it is off this list too (tests/withdrawn-plans.test.mjs).
  assert.equal(openNote('9554', '47ef7942120d4c12812bfcfdcb4afb63'), '');
  // The sandbox club is never on it, and nothing from another gym counts.
  assert.equal('9003' in OPEN_PLANS, false);
  assert.equal(isOpenPlan('9553', 'd088fd4dbd01421ab41bedb627535d01'), false);
  assert.equal(isOpenPlan('9554', ''), false);
  assert.equal(isOpenPlan('9554', undefined), false);
});

// Left out by the ruling, each by id with its reason.
const LEFT_OUT = {
  '9554': {
    '70175f9996d440ef96e903305cc96e16': 'Individual - One Month (every One Month plan)',
    ea7670c254c646068e9b641c197f3cc0: 'Individual 1 Year PIF (every Pay in full plan)',
    '510e63b5c47d4d31b992ed3bb484a437': 'Senior - Paid In Full',
    '7fefbf1a84f64bcabb6454b939f865d5': 'Senior Couple - Paid In Full',
    '0c15892cb5754468abb81c794eef58d4': 'Couple - Paid In Full',
    '83d30f303d4e48979f7416035c95b87a': 'Family - Paid In Full',
    '52148a47fd584eebb15e7406b05cacd5': 'individual - 12 Month Term (no yearly fee in ABC)',
    '29174b883efe4ceb8a7e1c5a10f37c18': 'Couple - 12 Months Term (no yearly fee in ABC)',
    d8351cb661544f1d828c695b55cc5ab9: 'Couple MTM (no yearly fee in ABC)',
    '5be264942bb1471c8dbb35f548b82790': 'Family - 12 Months Term (no yearly fee in ABC)',
    '29181d62d3da4e20bd8c3ca1b9f12dc6': 'Senior MTM (no yearly fee in ABC)',
    '67b9788f0dc844bc92d2ec3aba3feea4': 'Senior Couple MTM (no yearly fee in ABC)',
  },
  '9553': {
    d678bbe4525c438d84f1841fd2b48f1c: 'Wayne Only Individual - PIF (every Pay in full plan)',
    '94dc5725d95247d091682782050089f1': 'Wayne Only Family - 12 Months Term (until its rule is settled)',
  },
};
for (const [club, ids] of Object.entries(LEFT_OUT)) {
  for (const [id, why] of Object.entries(ids)) {
    test(`OPEN_PLANS leaves out ${club} ${why}`, () => {
      assert.ok(ALLOWED_PLANS[club][id], `${club} ${id} is a real plan id on ALLOWED_PLANS`);
      assert.equal(isOpenPlan(club, id), false);
      assert.equal(id in OPEN_PLANS[club], false);
    });
  }
}

test('OPEN_PLANS: exactly the allowed plans not left out (nothing else, nothing new by itself)', () => {
  for (const club of ['9554', '9553']) {
    const want = Object.keys(ALLOWED_PLANS[club]).filter((id) => !LEFT_OUT[club][id]).sort();
    assert.deepEqual(Object.keys(OPEN_PLANS[club]).sort(), want, club);
  }
  // No New Year plan is on it (none sells online until one is added with counsel's note). The three Dearborn Heights
  // 2027 ids are from research/abc-new-year-2027-plans-with-future-window-read-2026-12-19.json.
  // Wayne's three: research/wayne-new-year-plans-2026-12-28.
  const promoIds = [...NEW_YEAR_OFFERS.flatMap((o) => Object.values(o.planIds)).flatMap((byOffer) => Object.values(byOffer)),
    '86b978b7a52b455ba107e73079407035', 'ef304f42cc0b4625b3b9fa975a800458', 'dd8d6fef40904cbb8459b080a425391d',
    '6352cdaca0284796a90aa8330df2881e', '051ac7060ba9489b86813d991822f8b6', 'd5179f18e153428faddff850616d11bf'];
  for (const id of promoIds) for (const club of ['9554', '9553']) assert.equal(isOpenPlan(club, id), false, `${club} ${id}`);
});
