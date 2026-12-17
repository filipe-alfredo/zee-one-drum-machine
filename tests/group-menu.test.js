import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const panelJs = readFileSync(new URL('../src/ui/patterns-panel.js', import.meta.url), 'utf8');
const menuJs = readFileSync(new URL('../src/ui/group-menu.js', import.meta.url), 'utf8');
const controlsCss = readFileSync(new URL('../styles/controls.css', import.meta.url), 'utf8');

test('group actions render a "more" trigger and labeled menu items with data-gact preserved', () => {
  assert.match(panelJs, /className: 'group-more-btn'/);
  assert.match(panelJs, /'aria-haspopup': 'menu'/);
  assert.match(panelJs, /'aria-expanded': 'false'/);
  assert.match(panelJs, /className: 'group-actions-menu'/);
  assert.match(panelJs, /role: 'menu'/);

  for (const action of ['add', 'rename', 'hide', 'delete']) {
    assert.match(panelJs, new RegExp(`action:\\s*'${action}'`));
  }
  assert.match(panelJs, /className: 'group-menu-item'/);
  assert.match(panelJs, /group-menu-icon/);
  assert.match(panelJs, /group-menu-label/);
  assert.match(panelJs, /Add pattern/);
  assert.match(panelJs, /Rename group/);
  assert.match(panelJs, /Show group/);
  assert.match(panelJs, /Hide group/);
  assert.match(panelJs, /Delete group/);
});

test('group menu controller toggles, closes on outside/escape/scroll/resize, and restores focus on Escape', () => {
  assert.match(menuJs, /export class GroupMenuController/);
  assert.match(menuJs, /toggle\(button, menu\)/);
  assert.match(menuJs, /aria-expanded/);
  assert.match(menuJs, /position:\s*fixed|style\.left/);
  assert.match(menuJs, /getBoundingClientRect/);
  assert.match(menuJs, /Escape/);
  assert.match(menuJs, /focus\(\)/);
  assert.match(menuJs, /scroll/);
  assert.match(menuJs, /resize/);
  assert.match(menuJs, /closest\('\.group-more-btn'\)/);
  assert.match(menuJs, /closest\('\.group-actions-menu'\)/);
});

test('patterns panel guards header collapse and closes menu on action', () => {
  assert.match(panelJs, /closest\('\.group-more-btn'\) \|\| event\.target\.closest\('\.group-actions-menu'\)/);
  assert.match(panelJs, /this\.groupMenu\.close\(\)/);
  assert.match(panelJs, /new GroupMenuController\(\{ container: this\.container \}\)/);
});

test('desktop keeps inline group actions; mobile swaps to overflow menu', () => {
  assert.match(controlsCss, /\.group-more-btn\s*\{[^}]*display:\s*none;/);
  assert.match(controlsCss, /\.group-actions-menu\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*center;[^}]*gap:\s*3px;/);
  assert.match(controlsCss, /\.group-menu-label\s*\{[^}]*display:\s*none;/);
  assert.match(controlsCss, /\.group-menu-item\s*\{[^}]*width:\s*20px;[^}]*height:\s*20px;/);

  assert.match(controlsCss, /@media \(max-width: 640px\) \{[\s\S]*\.group-more-btn\s*\{[^}]*display:\s*inline-flex;[^}]*width:\s*44px;[^}]*height:\s*44px;/);
  assert.match(controlsCss, /@media \(max-width: 640px\) \{[\s\S]*\.group-actions-menu\s*\{[^}]*display:\s*none;[^}]*position:\s*fixed;[^}]*z-index:\s*1200;/);
  assert.match(controlsCss, /@media \(max-width: 640px\) \{[\s\S]*\.group-actions-menu\.open\s*\{[^}]*display:\s*flex;/);
  assert.match(controlsCss, /@media \(max-width: 640px\) \{[\s\S]*\.group-actions-menu \.group-menu-item\s*\{[^}]*width:\s*100%;[^}]*min-height:\s*44px;/);
});
