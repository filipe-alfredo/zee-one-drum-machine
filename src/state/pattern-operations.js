import { ALL_INSTRUMENT_IDS } from '../kits/instruments.js';
import { removePatternFromArrangement } from '../sequencer/arrangement.js';
import { FACTORY_PATTERNS } from '../sequencer/factory-patterns.js';
import {
  buildEmptyGrid,
  buildGridFromHits,
  cloneGrid,
  getStepCountForSig,
  isValidTimeSignature,
  normalizeGrid,
  normalizeHumanize,
  normalizeSwing,
  resizeGrid,
} from '../sequencer/pattern.js';
import { clampBpm, createId } from '../utils/helpers.js';

export function ensurePatternRows(state, pattern) {
  if (!pattern) return false;
  const totalSteps = getStepCountForSig(pattern.timeSignature);
  let changed = false;
  for (const rowKey of state.trackPatternKeys) {
    if (!Array.isArray(pattern.grid[rowKey])) {
      pattern.grid[rowKey] = new Array(totalSteps).fill(false);
      changed = true;
    }
  }
  return changed;
}

export function syncPatternTracks(state, pattern) {
  if (!pattern) return false;
  let changed = ensurePatternRows(state, pattern);

  for (const instrumentId of ALL_INSTRUMENT_IDS) {
    const row = pattern.grid[instrumentId];
    if (!Array.isArray(row) || !row.some(Boolean)) continue;

    const coveringTrack = state.tracks.find(track => track.patternKey === instrumentId);
    if (coveringTrack) continue;

    if (!state.workspace.kits.synthTracks.includes(instrumentId)) {
      state.workspace.kits.synthTracks.push(instrumentId);
      state.initTrackMaps(instrumentId);
      changed = true;
    }
  }

  if (changed) {
    state.ensureTrackOrder();
    ensurePatternRows(state, pattern);
  }
  return changed;
}

export function getHiddenTracksForPattern(state, pattern) {
  if (!pattern) return [];
  return state.tracks.filter(track => {
    if (state.workspace.visibleTracks[track.id] !== false) return false;
    const row = pattern.grid[track.patternKey];
    return Array.isArray(row) && row.some(Boolean);
  });
}

export function setTracksVisible(state, trackIds, visible = true) {
  const validIds = new Set(state.trackIds);
  let changed = false;
  for (const trackId of Array.isArray(trackIds) ? trackIds : []) {
    if (!validIds.has(trackId)) continue;
    const nextValue = Boolean(visible);
    if (state.workspace.visibleTracks[trackId] === nextValue) continue;
    state.workspace.visibleTracks[trackId] = nextValue;
    changed = true;
  }
  if (changed) state.persist();
  return changed;
}

export function ensureTracksForPattern(state, patternId = null) {
  const pattern = patternId ? state.getPattern(patternId) : state.activePattern;
  if (!pattern) return false;
  const changed = syncPatternTracks(state, pattern);
  if (changed) state.persist();
  return changed;
}

export function selectPattern(state, patternId) {
  const pattern = state.getPattern(patternId);
  if (!pattern) return null;
  state.workspace.activePatternId = patternId;
  syncPatternTracks(state, pattern);
  state.persist();
  return pattern;
}

export function setBpm(state, value) {
  const bpm = clampBpm(value);
  const pattern = state.activePattern;
  if (pattern) pattern.bpm = bpm;
  state.persist();
  return bpm;
}

export function setSwing(state, value) {
  const pattern = state.activePattern;
  if (!pattern) return 0;
  pattern.swing = normalizeSwing(value);
  state.persist();
  return pattern.swing;
}

export function setHumanize(state, value) {
  const pattern = state.activePattern;
  if (!pattern) return 0;
  pattern.humanize = normalizeHumanize(value);
  state.persist();
  return pattern.humanize;
}

export function setTimeSignature(state, value) {
  const pattern = state.activePattern;
  if (!pattern) return null;

  const timeSignature = isValidTimeSignature(value) ? value : '4/4';
  const oldStepCount = getStepCountForSig(pattern.timeSignature);
  const newStepCount = getStepCountForSig(timeSignature);

  pattern.timeSignature = timeSignature;
  pattern.grid = resizeGrid(pattern.grid, oldStepCount, newStepCount);
  ensurePatternRows(state, pattern);
  state.persist();

  return { timeSignature, totalSteps: newStepCount };
}

export function makeUniquePatternName(state, baseName) {
  const base = String(baseName || 'Generated Pattern').trim() || 'Generated Pattern';
  const existing = new Set(
    (state.workspace.patterns || []).map(pattern => String(pattern.name || '').toLocaleLowerCase()),
  );
  if (!existing.has(base.toLocaleLowerCase())) return base;
  let suffix = 2;
  let candidate = `${base} (${suffix})`;
  while (existing.has(candidate.toLocaleLowerCase())) {
    suffix += 1;
    candidate = `${base} (${suffix})`;
  }
  return candidate;
}

export function addPattern(state, { name, groupId, bpm, timeSignature, grid, swing, humanize }) {
  const group = state.getGroup(groupId) || state.workspace.groups[0];
  const signature = isValidTimeSignature(timeSignature) ? timeSignature : '4/4';
  const totalSteps = getStepCountForSig(signature);
  const source = state.activePattern;
  const pattern = {
    id: createId('pat'),
    groupId: group.id,
    name,
    bpm: clampBpm(bpm),
    timeSignature: signature,
    swing: normalizeSwing(swing !== undefined ? swing : (source ? source.swing : 0)),
    humanize: normalizeHumanize(humanize !== undefined ? humanize : (source ? source.humanize : 0)),
    grid: grid
      ? normalizeGrid(grid, totalSteps, [...state.trackPatternKeys, ...Object.keys(grid)])
      : buildEmptyGrid(totalSteps, state.trackPatternKeys),
  };

  state.workspace.patterns.push(pattern);
  group.collapsed = false;
  group.hidden = false;
  state.persist();
  return pattern;
}

export function removeGeneratedPattern(state, { patternId, previousActivePatternId }) {
  const pattern = state.getPattern(patternId);
  if (!pattern) return null;
  if (state.workspace.patterns.length <= 1) return null;

  state.workspace.patterns = state.workspace.patterns.filter(item => item.id !== patternId);
  removePatternFromArrangement(state.arrangement, patternId);
  if (typeof state.removePatternFromSetlists === 'function') state.removePatternFromSetlists(patternId);

  const fallbackActiveId = state.workspace.patterns.some(item => item.id === previousActivePatternId)
    ? previousActivePatternId
    : state.workspace.patterns[0].id;
  state.workspace.activePatternId = fallbackActiveId;
  syncPatternTracks(state, state.activePattern);
  state.persist();
  return pattern;
}

export function updatePattern(state, patternId, { name, groupId }) {
  const pattern = state.getPattern(patternId);
  if (!pattern) return null;
  if (name !== undefined) pattern.name = name;
  if (groupId !== undefined && state.getGroup(groupId)) pattern.groupId = groupId;
  state.persist();
  return pattern;
}

export function duplicatePattern(state, patternId) {
  const source = state.getPattern(patternId);
  if (!source) return null;

  const copy = {
    id: createId('pat'),
    groupId: source.groupId,
    name: `${source.name} (Copy)`,
    bpm: source.bpm,
    timeSignature: source.timeSignature,
    swing: normalizeSwing(source.swing),
    humanize: normalizeHumanize(source.humanize),
    grid: cloneGrid(source.grid),
  };
  state.workspace.patterns.push(copy);
  state.persist();
  return copy;
}

export function deletePattern(state, patternId) {
  if (state.workspace.patterns.length <= 1) return null;
  const pattern = state.getPattern(patternId);
  if (!pattern) return null;

  state.workspace.patterns = state.workspace.patterns.filter(item => item.id !== patternId);
  removePatternFromArrangement(state.arrangement, patternId);
  if (typeof state.removePatternFromSetlists === 'function') state.removePatternFromSetlists(patternId);
  if (state.workspace.activePatternId === patternId) {
    state.workspace.activePatternId = state.workspace.patterns[0].id;
    syncPatternTracks(state, state.activePattern);
  }
  state.persist();
  return pattern;
}

export function clearPattern(state, patternId) {
  const pattern = state.getPattern(patternId);
  if (!pattern) return null;
  pattern.grid = buildEmptyGrid(getStepCountForSig(pattern.timeSignature), state.trackPatternKeys);
  state.persist();
  return pattern;
}

export function replacePatternGrid(state, patternId, grid) {
  const pattern = state.getPattern(patternId);
  if (!pattern) return null;
  pattern.grid = normalizeGrid(grid, getStepCountForSig(pattern.timeSignature), [
    ...state.trackPatternKeys,
    ...Object.keys(grid || {}),
  ]);
  state.persist();
  return pattern;
}

export function capturePatternState(state, patternId = null) {
  const pattern = patternId ? state.getPattern(patternId) : state.activePattern;
  if (!pattern) return null;
  return {
    id: pattern.id,
    name: pattern.name,
    bpm: pattern.bpm,
    timeSignature: pattern.timeSignature,
    swing: normalizeSwing(pattern.swing),
    humanize: normalizeHumanize(pattern.humanize),
    grid: cloneGrid(pattern.grid, [
      ...state.trackPatternKeys,
      ...Object.keys(pattern.grid || {}),
    ]),
  };
}

export function restorePatternState(state, snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const pattern = state.getPattern(snapshot.id);
  if (!pattern) return false;

  const timeSignature = isValidTimeSignature(snapshot.timeSignature)
    ? snapshot.timeSignature
    : '4/4';
  if (typeof snapshot.name === 'string') pattern.name = snapshot.name;
  pattern.timeSignature = timeSignature;
  pattern.bpm = clampBpm(snapshot.bpm);
  pattern.swing = normalizeSwing(snapshot.swing);
  pattern.humanize = normalizeHumanize(snapshot.humanize);
  pattern.grid = normalizeGrid(snapshot.grid, getStepCountForSig(timeSignature), [
    ...state.trackPatternKeys,
    ...Object.keys(snapshot.grid || {}),
  ]);
  state.persist();
  return true;
}

/**
 * Replace one pattern's name/grid in a single persist. Optional
 * bpm/swing/humanize (AI candidate proposal) are applied only when present;
 * otherwise the inherited values stay untouched. timeSignature is never
 * changed here. Undo restores the pre-apply snapshot via restorePatternState.
 */
export function applyPatternReplacement(state, patternId, { name, grid, bpm, swing, humanize } = {}) {
  const pattern = state.getPattern(patternId);
  if (!pattern) return null;
  if (typeof name === 'string' && name) pattern.name = name;
  if (bpm !== undefined) pattern.bpm = clampBpm(bpm);
  if (swing !== undefined) pattern.swing = normalizeSwing(swing);
  if (humanize !== undefined) pattern.humanize = normalizeHumanize(humanize);
  pattern.grid = normalizeGrid(grid, getStepCountForSig(pattern.timeSignature), [
    ...state.trackPatternKeys,
    ...Object.keys(grid || {}),
    ...Object.keys(pattern.grid || {}),
  ]);
  state.persist();
  return pattern;
}

export function restoreActiveFactoryPattern(state) {
  const pattern = state.activePattern;
  const factory = pattern
    ? FACTORY_PATTERNS.find(item => item.id === pattern.id)
    : null;
  if (!factory) return { restored: 0, snapshot: null };

  const snapshot = capturePatternState(state, pattern.id);
  const timeSignature = isValidTimeSignature(factory.timeSignature)
    ? factory.timeSignature
    : '4/4';
  const totalSteps = getStepCountForSig(timeSignature);
  pattern.timeSignature = timeSignature;
  pattern.bpm = clampBpm(factory.bpm);
  pattern.swing = 0;
  pattern.humanize = 0;
  pattern.grid = normalizeGrid(
    buildGridFromHits(factory.hits, totalSteps),
    totalSteps,
    [
      ...state.trackPatternKeys,
      ...ALL_INSTRUMENT_IDS,
      ...Object.keys(pattern.grid || {}),
    ],
  );
  state.persist();
  return { restored: 1, snapshot };
}

export function setStep(state, rowKey, stepIndex, active) {
  const pattern = state.activePattern;
  if (!pattern || !Array.isArray(pattern.grid[rowKey])) return false;
  pattern.grid[rowKey][stepIndex] = Boolean(active);
  state.persist();
  return true;
}
