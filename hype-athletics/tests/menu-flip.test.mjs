// Header dropdown placement (src/lib/menu-flip.mjs, src/components/Header.astro).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shouldFlip, placeMenu, MARGIN } from '../src/lib/menu-flip.mjs';

const menu = (left, width) => {
  const cls = new Set();
  return {
    cls, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) },
    // Laid out from its button's left edge unless flipped (the test only measures the unflipped box, as the code does).
    getBoundingClientRect: () => ({ left, right: left + width, width }),
  };
};

test('the About dropdown measured by the Chief of Staff (x 720 to 1238 on 1180) flips; on 1440 (860 to 1378) it does not', () => {
  assert.equal(shouldFlip({ right: 1238 }, 1180), true);
  assert.equal(shouldFlip({ right: 1378 }, 1440), false);
});

test('the margin: a dropdown ending within 16 px of the edge flips; one ending 16 px or more inside does not', () => {
  assert.equal(MARGIN, 16);
  assert.equal(shouldFlip({ right: 1164 }, 1180), false);
  assert.equal(shouldFlip({ right: 1165 }, 1180), true);
});

test('placeMenu measures unflipped each time: flips when it would overflow, unflips when the screen is wider again', () => {
  const m = menu(720, 518);
  assert.equal(placeMenu(m, 1180), true);
  assert.ok(m.cls.has('flip'));
  assert.equal(placeMenu(m, 1440), false);
  assert.ok(!m.cls.has('flip'));
});

test('the header uses it for every dropdown but the wide (centred) ones, and the flip anchors at the button\'s right edge', () => {
  const src = readFileSync(new URL('../src/components/Header.astro', import.meta.url), 'utf8');
  assert.match(src, /import \{ placeMenu \} from '\.\.\/lib\/menu-flip\.mjs'/);
  assert.match(src, /if \(!li\.classList\.contains\('wide'\)\) placeMenu\(m, document\.documentElement\.clientWidth\)/);
  assert.match(src, /\.menu\.flip \{ left: auto; right: -16px; \}/);
});
