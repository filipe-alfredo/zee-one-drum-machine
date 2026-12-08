import { cloneGrid } from '../sequencer/pattern.js';

/** Create a generated pattern and return snapshot for toast-undo. */
export function applyGeneratedPatternCreate(state, { name, groupId, bpm, timeSignature, grid, swing, humanize }) {
  const previousActivePatternId = state.workspace.activePatternId;
  const pattern = state.addPattern({ name, groupId, bpm, timeSignature, grid, swing, humanize });
  state.selectPattern(pattern.id);
  return {
    patternId: pattern.id,
    previousActivePatternId,
  };
}

export function undoGeneratedPatternCreate(state, snapshot) {
  if (!snapshot || !snapshot.patternId) return null;
  return state.removeGeneratedPattern({
    patternId: snapshot.patternId,
    previousActivePatternId: snapshot.previousActivePatternId,
  });
}

/** Capture state needed to undo "Hide All Tracks" (visibility preset clear). */
export function captureVisibilityReset(state) {
  return { previousVisibility: { ...state.workspace.visibleTracks } };
}

export function applyVisibilityReset(state) {
  state.applyVisibilityPreset([]);
}

export function undoVisibilityReset(state, snapshot) {
  state.replaceVisibility(snapshot.previousVisibility);
}

/** Capture state needed to undo clearing one pattern's steps. */
export function captureClearPattern(pattern) {
  return { patternId: pattern.id, previousGrid: cloneGrid(pattern.grid) };
}

export function applyClearPattern(state, snapshot) {
  state.clearPattern(snapshot.patternId);
}

export function undoClearPattern(state, snapshot) {
  state.replacePatternGrid(snapshot.patternId, snapshot.previousGrid);
}

/** Restore active factory pattern and return snapshot for undo. */
export function applyFactoryPatternRestore(state) {
  return state.restoreActiveFactoryPattern();
}

export function undoFactoryPatternRestore(state, snapshot) {
  state.restorePatternState(snapshot);
}

/**
 * Capture kit + runtime sample buffers for undoable sample removal/unload.
 * Runtime samples must be restored to KitManager because AudioBuffers are not
 * serialized in workspace state.
 */
export function captureKitSnapshot(state, kitManager) {
  return {
    kitsState: state.captureKitsState(),
    runtimeSamples: kitManager.getAllSamples().map(sample => ({ ...sample })),
  };
}

export function undoKitSnapshot(state, kitManager, snapshot) {
  state.restoreKitsState(snapshot.kitsState);
  kitManager.replaceSamples(Array.isArray(snapshot.runtimeSamples) ? snapshot.runtimeSamples : []);
}
