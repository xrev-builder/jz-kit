// The nonprofit facts Google Ad Grants asks for (website policy: mission, address, tax ID), on the built pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.env.HYPE_DIST || 'dist';
const skip = existsSync(join(dist, 'index.html')) ? false : 'no build';
const page = (p) => readFileSync(join(dist, p, 'index.html'), 'utf8');
const LEGAL = 'Hype Athletics Community Inc';
const EIN = '20-5698007';

test('legal name and tax ID stand in the footer of every main page', { skip }, () => {
  for (const p of ['', 'about-us', 'donate', 'contact-us', 'programs', 'membership', 'join', 'faq']) {
    const foot = page(p).split('<footer')[1] || '';
    assert.ok(foot.includes(LEGAL) && foot.includes(EIN) && foot.includes('501(c)(3)'), `/${p}`);
  }
});

test('the mission is on the home, About and Donate pages', { skip }, () => {
  for (const p of ['', 'about-us', 'donate']) {
    const main = page(p).split('<main')[1].split('</main>')[0];
    assert.match(main, /positive development of Wayne County youth/, `/${p}`);
  }
});

test('the donate page says who gets the gift and how it is taxed', { skip }, () => {
  const main = page('donate').split('<main')[1].split('</main>')[0];
  assert.ok(main.includes(LEGAL) && main.includes(EIN));
  assert.match(main, /tax-deductible to the extent the law allows/);
});
