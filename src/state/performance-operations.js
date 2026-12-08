import { createId } from '../utils/helpers.js';
import { createDefaultPerformance } from './workspace-model.js';

function ensurePerformance(state) {
  if (!state.workspace.performance || typeof state.workspace.performance !== 'object') {
    state.workspace.performance = createDefaultPerformance();
  }
  const perf = state.workspace.performance;
  if (!Array.isArray(perf.setlists) || perf.setlists.length === 0) {
    state.workspace.performance = { ...createDefaultPerformance(), enabled: Boolean(perf.enabled) };
  }
  const activeExists = state.workspace.performance.setlists.some(s => s.id === state.workspace.performance.activeSetlistId);
  if (!activeExists) state.workspace.performance.activeSetlistId = state.workspace.performance.setlists[0].id;
  return state.workspace.performance;
}

export function getPerformance(state) {
  return ensurePerformance(state);
}

export function isPerformanceEnabled(state) {
  return Boolean(ensurePerformance(state).enabled);
}

export function setPerformanceEnabled(state, enabled) {
  const perf = ensurePerformance(state);
  perf.enabled = Boolean(enabled);
  state.persist();
  return perf.enabled;
}

export function getActiveSetlist(state) {
  const perf = ensurePerformance(state);
  return perf.setlists.find(s => s.id === perf.activeSetlistId) || perf.setlists[0];
}

export function addPatternToActiveSetlist(state, patternId) {
  const pattern = state.getPattern(patternId);
  if (!pattern) return null;
  const setlist = getActiveSetlist(state);
  const item = { id: createId('sli'), patternId: pattern.id };
  setlist.items.push(item);
  state.persist();
  return item;
}

export function removeSetlistItem(state, itemId) {
  const setlist = getActiveSetlist(state);
  const before = setlist.items.length;
  setlist.items = setlist.items.filter(item => item.id !== itemId);
  if (setlist.items.length === before) return false;
  state.persist();
  return true;
}

export function moveSetlistItem(state, itemId, direction) {
  const setlist = getActiveSetlist(state);
  const index = setlist.items.findIndex(item => item.id === itemId);
  if (index < 0) return false;
  const target = direction < 0 ? index - 1 : index + 1;
  if (target < 0 || target >= setlist.items.length) return false;
  const [item] = setlist.items.splice(index, 1);
  setlist.items.splice(target, 0, item);
  state.persist();
  return true;
}

/** Remove references to a deleted pattern from all setlists. */
export function removePatternFromSetlists(state, patternId) {
  const perf = ensurePerformance(state);
  let changed = false;
  for (const setlist of perf.setlists) {
    const before = setlist.items.length;
    setlist.items = (setlist.items || []).filter(item => item && item.patternId !== patternId);
    if (setlist.items.length !== before) changed = true;
  }
  return changed;
}

function getSetlistPatternIds(state) {
  const setlist = getActiveSetlist(state);
  return setlist.items
    .map(item => item.patternId)
    .filter(id => state.getPattern(id));
}

/**
 * Resolve next/prev target pattern in the active setlist relative to the
 * current active pattern. If the active pattern appears multiple times, uses
 * the first match; wraps around.
 */
export function stepSetlistPattern(state, direction) {
  const ids = getSetlistPatternIds(state);
  if (ids.length === 0) return null;
  const activeId = state.workspace.activePatternId;
  let index = ids.indexOf(activeId);
  if (index < 0) {
    // not in setlist: next => first, prev => last
    index = direction > 0 ? -1 : 0;
  }
  const nextIndex = (index + (direction > 0 ? 1 : -1) + ids.length) % ids.length;
  return ids[nextIndex] || null;
}

export function getSetlistEntries(state) {
  const setlist = getActiveSetlist(state);
  return setlist.items.map(item => {
    const pattern = state.getPattern(item.patternId);
    return {
      id: item.id,
      patternId: item.patternId,
      name: pattern ? pattern.name : '(missing pattern)',
      bpm: pattern ? pattern.bpm : null,
      missing: !pattern,
    };
  });
}
