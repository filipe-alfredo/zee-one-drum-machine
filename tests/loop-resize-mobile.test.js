import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const mainCss = readFileSync(new URL('../styles/main.css', import.meta.url), 'utf8');
const loopCss = readFileSync(new URL('../styles/loop.css', import.meta.url), 'utf8');
const resizeHandles = readFileSync(new URL('../src/ui/resize-handles.js', import.meta.url), 'utf8');

// The mobile stacked-layout block in main.css (M7 comment precedes it).
const m7Index = mainCss.indexOf('M7 mobile: stacked layout');
const mobileStart = mainCss.indexOf('@media (max-width: 640px)', m7Index);
const mobileEnd = mainCss.indexOf('/* ================= TRACK LAYERS (N2) ================= */', mobileStart);
assert.ok(m7Index !== -1 && mobileStart !== -1 && mobileEnd > mobileStart, 'mobile block in main.css not found');
const mainMobile = mainCss.slice(mobileStart, mobileEnd);

// loop.css has a single <=640px block, running to end of file.
const loopMobileStart = loopCss.indexOf('@media (max-width: 640px)');
assert.ok(loopMobileStart !== -1, '<=640px block in loop.css not found');
const loopMobile = loopCss.slice(loopMobileStart);
const loopBase = loopCss.slice(0, loopMobileStart);

test('mobile: horizontal loop splitter is a visible 28px touch handle, vertical stays hidden', () => {
  assert.match(mainMobile, /\.layout-splitter--vertical \{[^}]*display: none;/);
  assert.match(
    mainMobile,
    /\.layout-splitter--horizontal \{[^}]*display: block;[^}]*flex: 0 0 28px;[^}]*height: 28px;[^}]*touch-action: none;[^}]*position: relative;/,
  );
  // The old combined rule hiding both splitters must be gone.
  assert.equal(mainMobile.includes('.layout-splitter--vertical,'), false);
  assert.doesNotMatch(mainMobile, /\.layout-splitter--horizontal \{[^}]*display: none;/);
});

test('mobile: splitter hit area reaches ~44px while the visible grip stays a thin central line', () => {
  assert.match(mainMobile, /\.layout-splitter--horizontal::before \{[^}]*top: -8px;[^}]*height: 44px;/);
  assert.match(mainMobile, /\.layout-splitter--horizontal::after \{[^}]*height: 3px;/);
  assert.match(mainMobile, /\.layout-splitter--horizontal:hover::after/);
});

test('mobile: loop panel height comes from the consumer fallback, not a :root clamp', () => {
  assert.match(
    loopMobile,
    /\.loop-panel \{[^}]*flex: 0 0 var\(--loop-height, clamp\(150px, 24dvh, 220px\)\);/,
  );
  // No clamp redefinition of --loop-height on :root in the mobile block:
  // `initial` neutralizes the inherited 176px so the fallback can engage,
  // and the inline value on <body> (nearer ancestor) wins over both.
  assert.doesNotMatch(loopMobile, /--loop-height:\s*clamp\(/);
  assert.match(loopMobile, /--loop-height:\s*initial;/);
  // Handler floor: the old main.css min-height of 180px must not block a
  // downward drag on mobile.
  assert.match(loopMobile, /\.loop-panel \{[^}]*min-height: 120px;/);
  // Mobile loop tokens: index is a separate sticky column, details scroll.
  assert.match(loopMobile, /--loop-index-width: 28px;/);
  assert.match(loopMobile, /--loop-cell-size: 20px;/);
  // 120px details column (index separated): name + resizer + BPM + remove fit.
  assert.match(loopMobile, /--loop-label-width: 120px;/);
  assert.doesNotMatch(loopMobile, /--loop-cell-size: 24px;/);
  assert.doesNotMatch(loopMobile, /--loop-label-width: 150px;/);
});

test('mobile: loop pattern rows use a uniform 44px height (matching kit rows)', () => {
  assert.match(loopMobile, /\.loop-row \{[^}]*height: 44px;[^}]*min-height: 44px;/);
});

test('mobile: loop row label frees width for the pattern name', () => {
  assert.match(loopMobile, /\.loop-row-signature \{[^}]*display: none;/);
  // No overflow:hidden on the label: it would clip the loop-label-resizer ::before.
  // The name truncates via its own overflow:hidden; fixed controls use flex-shrink:0.
  assert.match(loopMobile, /\.loop-row-label \{[^}]*gap: 4px;[^}]*padding: 0 4px;/);
  assert.doesNotMatch(loopMobile, /\.loop-row-label \{[^}]*overflow: hidden;/);
  assert.match(loopMobile, /\.loop-row \.loop-row-bpm \{[^}]*width: 38px;[^}]*height: 28px;[^}]*min-height: 28px;/);
  assert.match(loopMobile, /\.loop-row \.loop-row-remove \{[^}]*width: 28px;[^}]*height: 28px;[^}]*min-height: 28px;/);
});

test('mobile: only the numeric index column is sticky; details scroll with the timeline', () => {
  assert.match(
    loopMobile,
    /\.loop-row-index-col,\s*\.loop-head-index \{[^}]*position: sticky;[^}]*left: 0;[^}]*z-index: 6;[^}]*box-shadow: 8px 0 8px -6px rgba\(0, 0, 0, 0\.55\);/,
  );
  assert.match(
    loopMobile,
    /\.loop-row-label,\s*\.loop-head-label \{[^}]*position: static;[^}]*left: auto;[^}]*z-index: auto;[^}]*box-shadow: none;/,
  );
});

test('loop: base guards defeat the coarse-pointer 44px floor and contain horizontal scroll', () => {
  // main.css (pointer:coarse, <=900px) sets button/input min-height/min-width
  // floors; class-level min-*:0 on loop controls/cells wins over the element
  // selector, keeping 20px/28px heights on touch tablets and phones.
  assert.match(loopBase, /\.loop-cell \{[^}]*min-width: 0;[^}]*min-height: 0;/);
  assert.match(loopBase, /\.loop-row-remove \{[^}]*flex-shrink: 0;[^}]*min-width: 0;[^}]*min-height: 0;/);
  assert.match(loopBase, /\.loop-row-bpm \{[^}]*flex-shrink: 0;[^}]*min-height: 0;/);
  assert.match(loopBase, /\.loop-row-index \{[^}]*flex-shrink: 0;/);
  // Containment: the min-width timeline scrolls inside the viewport only.
  assert.match(loopBase, /\.loop-panel \{[^}]*min-width: 0;[^}]*max-width: 100%;/);
  assert.match(loopBase, /\.loop-grid-viewport \{[^}]*min-width: 0;[^}]*max-width: 100%;/);
  // Desktop/base: index column is sticky at left edge; details label is sticky
  // at the index offset (rightmost sticky edge carries the shadow).
  for (const selector of ['loop-row-index-col', 'loop-head-index']) {
    assert.match(
      loopBase,
      new RegExp(`\\.${selector} \\{[^}]*position: sticky;[^}]*left: 0;[^}]*z-index: 6;`),
      `${selector} sticky guard missing`,
    );
  }
  for (const selector of ['loop-row-label', 'loop-head-label']) {
    assert.match(
      loopBase,
      new RegExp(`\\.${selector} \\{[^}]*position: sticky;[^}]*left: var\\(--loop-index-width\\);[^}]*z-index: 5;[^}]*box-shadow: 8px 0 8px -6px rgba\\(0, 0, 0, 0\\.55\\);`),
      `${selector} sticky/shadow guard missing`,
    );
  }
});

test('loop: 3-column grid (index + details + cells) and timeline width include index column', () => {
  assert.match(loopBase, /--loop-index-width: 28px;/);
  assert.match(
    loopBase,
    /\.loop-timeline-head,\s*\.loop-row \{[^}]*grid-template-columns: var\(--loop-index-width\) var\(--loop-label-width\) calc\(var\(--loop-cols\) \* var\(--loop-cell-size\)\);/,
  );
  assert.match(
    loopBase,
    /\.loop-timeline \{[^}]*width: calc\(var\(--loop-index-width\) \+ var\(--loop-label-width\) \+ var\(--loop-cols\) \* var\(--loop-cell-size\)\);/,
  );
});

test('desktop loop tokens are unchanged', () => {
  assert.match(loopBase, /--loop-index-width: 28px;/);
  assert.match(loopBase, /--loop-label-width: 236px;/);
  assert.match(loopBase, /--loop-cell-size: 22px;/);
});

test('desktop loop height default is unchanged', () => {
  assert.match(loopCss, /:root \{\s*--loop-height: 176px;/);
  assert.match(loopCss, /\.loop-panel \{\s*flex: 0 0 var\(--loop-height\);/);
});

test('handler writes --loop-height inline on body and its low-screen clamp still allows growth past 220px', () => {
  assert.match(resizeHandles, /document\.body\.style\.setProperty\('--loop-height',/);
  assert.match(resizeHandles, /Math\.max\(150, Math\.min\(440, window\.innerHeight - 280\)\)/);
  // Portrait phones 320-414px wide are typically >=568px tall, so the
  // ceiling (innerHeight - 280) is >=288px: above the 220px cap of the
  // mobile fallback clamp, i.e. the clamp does not prevent growing.
  const ceiling = height => Math.max(150, Math.min(440, height - 280));
  assert.ok(ceiling(568) > 220);
  assert.ok(ceiling(667) > 220);
  assert.ok(ceiling(844) > 220);
});
