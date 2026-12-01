import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyClearPattern,
  applyVisibilityReset,
  captureClearPattern,
  captureKitSnapshot,
  captureVisibilityReset,
  undoClearPattern,
  undoKitSnapshot,
  undoVisibilityReset,
} from '../src/app/undoable-actions.js';

test('visibility reset capture/apply/undo round-trips workspace visibility', () => {
  const state = {
    workspace: { visibleTracks: { kick: true, snare: false } },
    applied: null,
    applyVisibilityPreset(ids) { this.applied = ids; this.workspace.visibleTracks = { kick: false, snare: false }; },
    replaceVisibility(map) { this.workspace.visibleTracks = { ...map }; },
  };

  const snapshot = captureVisibilityReset(state);
  applyVisibilityReset(state);
  assert.deepEqual(state.applied, []);
  assert.deepEqual(state.workspace.visibleTracks, { kick: false, snare: false });

  undoVisibilityReset(state, snapshot);
  assert.deepEqual(state.workspace.visibleTracks, { kick: true, snare: false });
});

test('clear pattern capture/apply/undo round-trips grid', () => {
  const pattern = { id: 'p1', grid: { kick: [true, false, false, false] } };
  const calls = [];
  const state = {
    clearPattern(id) { calls.push(['clear', id]); pattern.grid.kick = [false, false, false, false]; },
    replacePatternGrid(id, grid) { calls.push(['replace', id]); pattern.grid = grid; },
  };

  const snapshot = captureClearPattern(pattern);
  applyClearPattern(state, snapshot);
  assert.deepEqual(calls[0], ['clear', 'p1']);
  assert.deepEqual(pattern.grid.kick, [false, false, false, false]);

  undoClearPattern(state, snapshot);
  assert.deepEqual(calls[1][0], 'replace');
  assert.deepEqual(pattern.grid.kick, [true, false, false, false]);
});

test('kit snapshot capture/undo restores state and runtime samples', () => {
  const state = {
    captureKitsState() { return { kits: { samples: [{ id: 's1' }] } }; },
    restored: null,
    restoreKitsState(snapshot) { this.restored = snapshot; },
  };
  const kitManager = {
    samples: [{ id: 's1', buffer: { duration: 1 } }],
    getAllSamples() { return this.samples; },
    replaced: null,
    replaceSamples(samples) { this.replaced = samples; },
  };

  const snapshot = captureKitSnapshot(state, kitManager);
  assert.deepEqual(snapshot.kitsState, { kits: { samples: [{ id: 's1' }] } });
  assert.equal(snapshot.runtimeSamples.length, 1);
  assert.notEqual(snapshot.runtimeSamples[0], kitManager.samples[0]);

  undoKitSnapshot(state, kitManager, snapshot);
  assert.deepEqual(state.restored, snapshot.kitsState);
  assert.equal(kitManager.replaced, snapshot.runtimeSamples);
});
