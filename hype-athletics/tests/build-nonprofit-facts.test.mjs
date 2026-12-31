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
  assert.match(main, /Your gift is tax-deductible to the extent the law allows\./);
  assert.match(main, /class="nw" href="tel:\+13134360043"|href="tel:\+13134360043" class="nw"/);
});

test('the FAQ says HYPE is a nonprofit, and makes no claim there about where fees go', { skip }, () => {
  const main = page('faq').split('<main')[1].split('</main>')[0];
  const a = main.split('Is HYPE Athletics a nonprofit?')[1].split('</details>')[0];
  assert.ok(a.includes(LEGAL) && a.includes(EIN) && a.includes('501(c)(3)'));
  assert.doesNotMatch(a, /fees go back/);
});

test('501(c)(3) never breaks across lines', { skip }, () => {
  for (const p of ['', 'about-us', 'donate', 'faq']) {
    const body = page(p).replace(/<script[\s\S]*?<\/script>/g, '');
    assert.equal(body.split('501(c)(3)').length, body.split(/class="nw"[^>]*>501\(c\)\(3\)/).length, `/${p}`);
  }
});
