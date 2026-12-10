import {
  cloneGrid,
  normalizeHumanize,
  normalizeSwing,
} from '../sequencer/pattern.js';
import { clampBpm } from '../utils/helpers.js';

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

/**
 * Capture the pre-apply snapshot for an AI candidate: grid (cloned), name,
 * swing/humanize and — defensively — bpm/timeSignature. Captured against the
 * target pattern at apply time, so undo restores exactly what apply replaced.
 */
export function captureAiPatternSnapshot(state, candidate) {
  const patternId = candidate && (candidate.patternId || (candidate.pattern && candidate.pattern.id));
  const pattern = !patternId
    ? null
    : (typeof state.getPattern === 'function' ? state.getPattern(patternId) : state.activePattern);
  if (!pattern) return null;
  return {
    id: pattern.id,
    name: pattern.name,
    bpm: clampBpm(pattern.bpm),
    timeSignature: pattern.timeSignature,
    swing: normalizeSwing(pattern.swing),
    humanize: normalizeHumanize(pattern.humanize),
    grid: cloneGrid(pattern.grid, [
      ...(state.trackPatternKeys || []),
      ...Object.keys(pattern.grid || {}),
    ]),
  };
}

/** Apply an AI candidate to its target pattern; returns the undo snapshot. */
export function applyAiPatternCandidate(state, candidate) {
  const snapshot = captureAiPatternSnapshot(state, candidate);
  if (!snapshot || !candidate || !candidate.pattern) return null;
  const replacement = { name: candidate.pattern.name, grid: candidate.pattern.grid };
  // Proposed musical settings (only when present, retrocompatible): applied
  // together with name+grid in the same persist; undo restores the snapshot.
  const proposed = candidate.pattern;
  if (Number.isFinite(Number(proposed.bpm)) && proposed.bpm !== undefined && proposed.bpm !== null) {
    replacement.bpm = clampBpm(proposed.bpm);
  }
  if (Number.isFinite(Number(proposed.swing)) && proposed.swing !== undefined && proposed.swing !== null) {
    replacement.swing = normalizeSwing(proposed.swing);
  }
  if (Number.isFinite(Number(proposed.humanize)) && proposed.humanize !== undefined && proposed.humanize !== null) {
    replacement.humanize = normalizeHumanize(proposed.humanize);
  }
  if (typeof state.applyPatternReplacement === 'function') {
    state.applyPatternReplacement(snapshot.id, replacement);
  } else if (typeof state.replacePatternGrid === 'function') {
    const pattern = state.getPattern(snapshot.id);
    if (pattern) {
      pattern.name = replacement.name;
      if (replacement.bpm !== undefined) pattern.bpm = replacement.bpm;
      if (replacement.swing !== undefined) pattern.swing = replacement.swing;
      if (replacement.humanize !== undefined) pattern.humanize = replacement.humanize;
    }
    state.replacePatternGrid(snapshot.id, replacement.grid);
  } else {
    return null;
  }
  return snapshot;
}

/** Restore the pre-apply snapshot (steps/name/swing/humanize/bpm/signature). */
export function undoAiPatternCandidate(state, snapshot) {
  if (!snapshot || typeof state.restorePatternState !== 'function') return false;
  return state.restorePatternState(snapshot);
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
