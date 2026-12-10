import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyAiPatternCandidate,
  applyClearPattern,
  applyFactoryPatternRestore,
  applyVisibilityReset,
  captureAiPatternSnapshot,
  captureClearPattern,
  captureKitSnapshot,
  captureVisibilityReset,
  undoAiPatternCandidate,
  undoClearPattern,
  undoFactoryPatternRestore,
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

test('AI candidate capture/apply/undo round-trips name, grid and groove', () => {
  const pattern = {
    id: 'p1', name: 'Before', bpm: 100, timeSignature: '4/4', swing: 12, humanize: 20,
    grid: { kick: [true, false] },
  };
  const state = {
    trackPatternKeys: ['kick'],
    getPattern(id) { return id === 'p1' ? pattern : null; },
    applyPatternReplacement(id, { name, grid, bpm, swing, humanize }) {
      assert.equal(id, 'p1');
      pattern.name = name;
      pattern.grid = grid;
      if (bpm !== undefined) pattern.bpm = bpm;
      if (swing !== undefined) pattern.swing = swing;
      if (humanize !== undefined) pattern.humanize = humanize;
      return pattern;
    },
    restorePatternState(snapshot) {
      pattern.name = snapshot.name;
      pattern.bpm = snapshot.bpm;
      pattern.timeSignature = snapshot.timeSignature;
      pattern.swing = snapshot.swing;
      pattern.humanize = snapshot.humanize;
      pattern.grid = snapshot.grid;
      return true;
    },
  };
  const candidate = {
    patternId: 'p1',
    pattern: {
      id: 'p1', name: 'IA · thrash', grid: { kick: [false, true] },
      bpm: 180, swing: 5, humanize: 0,
    },
  };

  const snapshot = captureAiPatternSnapshot(state, candidate);
  assert.deepEqual(
    { name: snapshot.name, bpm: snapshot.bpm, swing: snapshot.swing, humanize: snapshot.humanize },
    { name: 'Before', bpm: 100, swing: 12, humanize: 20 },
  );
  assert.notEqual(snapshot.grid.kick, pattern.grid.kick);

  const applied = applyAiPatternCandidate(state, candidate);
  assert.equal(applied.name, 'Before');
  assert.equal(pattern.name, 'IA · thrash');
  assert.deepEqual(pattern.grid.kick, [false, true]);
  // Proposed settings applied together with name+grid.
  assert.equal(pattern.bpm, 180);
  assert.equal(pattern.swing, 5);
  assert.equal(pattern.humanize, 0);

  // Mutating the applied grid must not corrupt the snapshot.
  pattern.grid.kick[0] = true;
  assert.equal(undoAiPatternCandidate(state, applied), true);
  assert.equal(pattern.name, 'Before');
  // Undo restores bpm/swing/humanize as well as name+grid.
  assert.equal(pattern.bpm, 100);
  assert.equal(pattern.swing, 12);
  assert.equal(pattern.humanize, 20);
  assert.deepEqual(pattern.grid.kick, [true, false]);

  assert.equal(captureAiPatternSnapshot(state, null), null);
  assert.equal(applyAiPatternCandidate(state, null), null);
  assert.equal(undoAiPatternCandidate(state, null), false);
});

test('factory pattern restore apply/undo delegates to state', () => {
  const calls = [];
  const snapshot = { id: 'p1' };
  const state = {
    restoreActiveFactoryPattern() { calls.push('apply'); return { restored: 1, snapshot }; },
    restorePatternState(s) { calls.push(['undo', s]); return true; },
  };

  const result = applyFactoryPatternRestore(state);
  assert.deepEqual(result, { restored: 1, snapshot });
  undoFactoryPatternRestore(state, snapshot);
  assert.deepEqual(calls, ['apply', ['undo', snapshot]]);
});
