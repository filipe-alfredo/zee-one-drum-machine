import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const resizeHandles = readFileSync(new URL('../src/ui/resize-handles.js', import.meta.url), 'utf8');
const loopPanel = readFileSync(new URL('../src/ui/loop-panel.js', import.meta.url), 'utf8');
const loopCss = readFileSync(new URL('../styles/loop.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/app/drum-machine-app.js', import.meta.url), 'utf8');

test('loop label resize: module exports installLoopLabelResize and wires refit/cleanup', () => {
  assert.match(resizeHandles, /export function installLoopLabelResize\(/);
  assert.match(resizeHandles, /return \{\s*refit,\s*cleanup\(\) \{/);
  assert.match(resizeHandles, /const onWindowResize = \(\) => \{/);
  assert.match(resizeHandles, /window\.addEventListener\('resize', onWindowResize\)/);
  assert.match(resizeHandles, /window\.removeEventListener\('resize', onWindowResize\)/);
});

test('loop label resize: auto-fit measures all row names with overhead + scrollWidth and clamps', () => {
  assert.match(resizeHandles, /mode = 'auto'/);
  assert.match(resizeHandles, /gridEl\.querySelectorAll\('\.loop-row-name'\)/);
  assert.match(resizeHandles, /const overhead = label\.getBoundingClientRect\(\)\.width - name\.getBoundingClientRect\(\)\.width/);
  assert.match(resizeHandles, /Math\.ceil\(overhead \+ name\.scrollWidth \+ 8\)/);
  assert.match(resizeHandles, /if \(mode === 'auto'\) \{\s*current = measureNeeded\(\);/s);
});

test('loop label resize: clamp uses mobile/desktop min-max-default spec', () => {
  // Mobile: min 120, default 120, max min(220, floor(window.innerWidth - 32 - 28 - 96))
  // (index is a separate 28px sticky column; details column scrolls on mobile)
  assert.match(resizeHandles, /const minWidth = \(\) => \(isMobile\(\) \? 120 : 180\)/);
  assert.match(resizeHandles, /const defaultWidth = \(\) => \(isMobile\(\) \? 120 : 236\)/);
  assert.match(resizeHandles, /if \(isMobile\(\)\) return Math\.min\(220, Math\.floor\(vw - 32 - 28 - 96\)\)/);
  // Desktop: min 180, default 236, max max(min, min(420, vw - 420))
  assert.match(resizeHandles, /return Math\.max\(minWidth\(\), Math\.min\(420, vw - 420\)\)/);
});

test('loop label resize: manual drag/touch/keyboard behavior and fit-auto reset', () => {
  assert.match(resizeHandles, /classList\.add\('resizing-loop-label'\)/);
  assert.match(resizeHandles, /classList\.remove\('resizing-loop-label'\)/);
  // Touch hold-to-resize, quick drag scrolls viewport, tap fits.
  assert.match(resizeHandles, /setTimeout\([\s\S]*?280\)/);
  assert.match(resizeHandles, /active\.viewport\.scrollLeft -= dx/);
  assert.match(resizeHandles, /if \(event\.type === 'pointerup' && !moved\) fitAuto\(\)/);
  // Mouse drag/manual mode and fit.
  assert.match(resizeHandles, /applyWidth\(active\.size \+ delta, \{ manual: true \}\)/);
  assert.match(resizeHandles, /const fitAuto = \(\) => \{\s*mode = 'auto';\s*refit\(\);\s*\}/);
  // Keyboard.
  assert.match(resizeHandles, /\['ArrowLeft', 'ArrowRight', 'Home', 'Enter'\]/);
  assert.match(resizeHandles, /const step = event\.shiftKey \? 40 : 10/);
});

test('loop label resize: handle markup is rendered in head and each row label', () => {
  assert.match(loopPanel, /onTimelineRendered/);
  assert.match(loopPanel, /buildLabelResizer\(\)/);
  assert.match(loopPanel, /className: 'loop-label-resizer'/);
  assert.match(loopPanel, /'aria-label': 'Resize pattern name column'/);
  assert.match(loopPanel, /role: 'separator'/);
  // Handle inserted after name in row label.
  assert.match(loopPanel, /loop-row-name'[\s\S]*?buildLabelResizer\(\)[\s\S]*?loop-row-signature'/);
  // Handle present in head label and onTimelineRendered called after render.
  assert.match(loopPanel, /loop-head-label-text'[\s\S]*?buildLabelResizer\(\)/);
  assert.match(loopPanel, /this\.grid\.replaceChildren\(timeline\);\s*this\.onTimelineRendered\(\);\s*return;/);
  assert.match(loopPanel, /this\.applyPlayhead\(\);\s*this\.onTimelineRendered\(\);/);
});

test('loop label resize: index is a separate sticky column; details label keeps name/controls', () => {
  // Row: index-col is its own first column, details label keeps name+resizer+signature+bpm+remove.
  assert.match(loopPanel, /className: 'loop-row-index-col'/);
  assert.match(loopPanel, /loop-row-index-col'[\s\S]*?loop-row-index'[\s\S]*?rowElement\.appendChild\(indexCol\)/);
  assert.match(loopPanel, /className: 'loop-row-label'[\s\S]*?loop-row-name'/);
  // Name remains inside details label (auto-fit/resizer depends on closest('.loop-row-label')).
  assert.match(loopPanel, /label\.appendChild\(createElement\('span', \{ className: 'loop-row-name'/);
  // Head: index column + details label.
  assert.match(loopPanel, /className: 'loop-head-index', text: '#'/);
  assert.match(loopPanel, /className: 'loop-head-label'/);
});

test('loop label resize: app wires install + refit callback', () => {
  assert.match(app, /import \{ installResizeHandles, installTrackNameResize, installLoopLabelResize \} from '\.\.\/ui\/resize-handles\.js'/);
  assert.match(app, /this\.loopLabelResize = installLoopLabelResize\(\)/);
  assert.match(app, /onTimelineRendered: \(\) => this\.loopLabelResize\?\.refit\(\)/);
});

test('loop label resize: CSS exposes handle and resizing state', () => {
  assert.match(loopCss, /\.loop-label-resizer \{/);
  assert.match(loopCss, /\.loop-label-resizer::before \{/);
  assert.match(loopCss, /\.loop-label-resizer:hover::before,\s*\.loop-label-resizer:focus-visible::before,\s*body\.resizing-loop-label \.loop-label-resizer::before \{/);
  assert.match(loopCss, /body\.resizing-loop-label,\s*body\.resizing-loop-label \* \{/);
  assert.match(loopCss, /cursor: col-resize !important;/);
  assert.match(loopCss, /user-select: none !important;/);
});
