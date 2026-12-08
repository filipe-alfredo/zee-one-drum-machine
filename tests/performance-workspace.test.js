import assert from 'node:assert/strict';
import test from 'node:test';
import { AppState } from '../src/state/app-state.js';
import { createDefaultWorkspace, normalizeWorkspace } from '../src/state/workspace-model.js';

test('default workspace includes disabled performance with one empty setlist', () => {
  const ws = createDefaultWorkspace();
  assert.equal(ws.performance.enabled, false);
  assert.equal(Array.isArray(ws.performance.setlists), true);
  assert.equal(ws.performance.setlists.length, 1);
  assert.deepEqual(ws.performance.setlists[0].items, []);
  assert.equal(ws.performance.activeSetlistId, ws.performance.setlists[0].id);
});

test('normalizeWorkspace defaults missing performance for backward compat', () => {
  const ws = createDefaultWorkspace();
  delete ws.performance;
  const normalized = normalizeWorkspace(ws);
  assert.ok(normalized.performance);
  assert.equal(normalized.performance.enabled, false);
  assert.equal(normalized.performance.setlists.length, 1);
});

test('normalizePerformance drops invalid pattern refs and keeps valid ones', () => {
  const ws = createDefaultWorkspace();
  const patternId = ws.patterns[0].id;
  ws.performance = {
    enabled: true,
    activeSetlistId: 'sl1',
    setlists: [
      {
        id: 'sl1',
        name: 'Live',
        items: [
          { id: 'i1', patternId },
          { id: 'i2', patternId: 'missing' },
          { bad: true },
        ],
      },
    ],
  };
  const normalized = normalizeWorkspace(ws);
  assert.equal(normalized.performance.enabled, true);
  assert.equal(normalized.performance.setlists[0].name, 'Live');
  assert.deepEqual(normalized.performance.setlists[0].items, [{ id: 'i1', patternId }]);
});

test('deleting a pattern removes it from setlists', () => {
  const state = new AppState();
  const a = state.workspace.patterns[0];
  const b = state.workspace.patterns[1];
  state.addPatternToActiveSetlist(a.id);
  state.addPatternToActiveSetlist(b.id);
  state.addPatternToActiveSetlist(a.id);

  const deleted = state.deletePattern(a.id);
  assert.ok(deleted);

  const ids = state.getSetlistEntries().map(item => item.patternId);
  assert.deepEqual(ids, [b.id]);
});

test('setlist next/prev steps through pattern refs and wraps', () => {
  const state = new AppState();
  const [p1, p2, p3] = state.workspace.patterns;
  state.addPatternToActiveSetlist(p1.id);
  state.addPatternToActiveSetlist(p2.id);
  state.addPatternToActiveSetlist(p3.id);
  state.selectPattern(p1.id);

  assert.equal(state.stepSetlistPattern(1), p2.id);
  state.selectPattern(p2.id);
  assert.equal(state.stepSetlistPattern(1), p3.id);
  state.selectPattern(p3.id);
  assert.equal(state.stepSetlistPattern(1), p1.id);
  assert.equal(state.stepSetlistPattern(-1), p2.id);
});
