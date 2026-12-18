// Header dropdowns (src/components/Header.astro): a dropdown hangs from its button's left edge, so near the right end
// of the bar it can run off the screen (Chief of Staff, 2026-12-18: About, 518 px wide, spanned x 720 to 1238 on a
// 1180 px screen). When it would end closer than `margin` to the screen's right edge, it opens toward the left instead
// (class "flip": anchored at its button's right edge). Wide dropdowns (3+ groups) are centred under the bar and never
// flip. Plain JS so the header script and tests/menu-flip.test.mjs run the same code.
export const MARGIN = 16;

// rect: the dropdown's bounding box laid out in its normal (left-anchored) place. viewport: the page's visible width.
export function shouldFlip(rect, viewport, margin = MARGIN) {
  return rect.right > viewport - margin;
}

// menu: the dropdown element (classList, getBoundingClientRect). Measured unflipped every time it opens, so a window
// resized wider unflips it.
export function placeMenu(menu, viewport, margin = MARGIN) {
  menu.classList.remove('flip');
  const flip = shouldFlip(menu.getBoundingClientRect(), viewport, margin);
  if (flip) menu.classList.add('flip');
  return flip;
}
