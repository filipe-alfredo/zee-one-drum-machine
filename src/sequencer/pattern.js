import { ALL_INSTRUMENT_IDS } from '../kits/instruments.js';

/**
 * Fixed time signatures offered by the UI. All presets use quarter-note
 * beats, so the 16th-note grid always has four steps per beat.
 */
export const TIME_SIGNATURE_PRESETS = ['2/4', '3/4', '4/4', '5/4', '6/4', '8/4', '12/4'];

const MAX_TOTAL_STEPS = 128;
const DEFAULT_STEP_COUNT = 16;

export const DEFAULT_SWING = 0;
export const DEFAULT_HUMANIZE = 0;
export const MAX_SWING = 60;
export const MAX_HUMANIZE = 100;
export const MAX_SWING_OFFSET_RATIO = 0.6; // defensive cap: always < one 16th-note step

export const GROOVE_PRESETS = Object.freeze([
  { id: 'straight', name: 'Straight', swing: 0, humanize: 0 },
  { id: 'light-swing', name: 'Light Swing', swing: 54, humanize: 0 },
  { id: 'medium-swing', name: 'Medium Swing', swing: 58, humanize: 0 },
  { id: 'hard-swing', name: 'Hard Swing', swing: 60, humanize: 0 },
  { id: 'humanized', name: 'Humanized', swing: 0, humanize: 20 },
  { id: 'swing-humanize', name: 'Swing + Humanize', swing: 54, humanize: 15 },
]);

/** Short fallback message; the selector only exposes valid presets. */
export function getTimeSignatureError(value) {
  return `Invalid time signature "${String(value ?? '').trim()}". Choose ${TIME_SIGNATURE_PRESETS.join(', ')}.`;
}

export function isValidTimeSignature(value) {
  return TIME_SIGNATURE_PRESETS.includes(value);
}

export function getStepCountForSig(timeSignature) {
  if (!isValidTimeSignature(timeSignature)) return DEFAULT_STEP_COUNT;
  const steps = Number.parseInt(timeSignature, 10) * 4;
  return steps > 0 && steps <= MAX_TOTAL_STEPS ? steps : DEFAULT_STEP_COUNT;
}

export function getBeatGroupSize() {
  return 4;
}

export function getStepDurationSec(bpm) {
  return (60 / bpm) / 4;
}

function clampInteger(value, min, max, fallback) {
  const numeric = Math.round(Number(value));
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, numeric));
}

export function normalizeSwing(value) {
  return clampInteger(value, 0, MAX_SWING, DEFAULT_SWING);
}

export function normalizeHumanize(value) {
  return clampInteger(value, 0, MAX_HUMANIZE, DEFAULT_HUMANIZE);
}

export function isSwungStep(stepIndex) {
  return ((Number(stepIndex) || 0) % 4) === 2;
}

/** Delay applied to off-beat 8th steps (16th grid indices 2,6,10,14...). */
export function getSwingOffsetSec(swing, stepDurationSec) {
  const amount = normalizeSwing(swing);
  const stepDur = Math.max(0, Number(stepDurationSec) || 0);
  if (amount <= 0 || stepDur <= 0) return 0;
  const ratio = Math.min(MAX_SWING_OFFSET_RATIO, amount / 100);
  return ratio * stepDur;
}

export function getSwingOffsetForStep(stepIndex, swing, stepDurationSec) {
  if (!isSwungStep(stepIndex)) return 0;
  return getSwingOffsetSec(swing, stepDurationSec);
}

function hashString32(input) {
  // FNV-1a 32-bit for stable, deterministic humanize variation.
  let hash = 0x811c9dc5;
  const text = String(input);
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic signed value in [-1, 1] for a single logical hit.
 * Base and layers share the same key (no sampleId) so a layered hit stays cohesive.
 */
export function getHumanizeSigned({ patternId, trackKey, stepIndex, occurrenceKey, role = 'hit' }) {
  const seed = [
    'groove-v1',
    patternId || '',
    trackKey || '',
    Number(stepIndex) || 0,
    occurrenceKey || '',
    role || 'hit',
  ].join('|');
  const hash = hashString32(seed);
  // Map to [-1, 1] with 0.0001-ish resolution.
  return ((hash % 20001) - 10000) / 10000;
}

export function getHumanizedVelocity(humanize, signed) {
  const amount = normalizeHumanize(humanize);
  if (amount <= 0) return 100;
  const delta = Math.round((Number(signed) || 0) * (amount / 100) * 30);
  return Math.max(1, Math.min(127, 100 + delta));
}

export function getHumanizedGainMultiplier(humanize, signed) {
  const amount = normalizeHumanize(humanize);
  if (amount <= 0) return 1;
  const factor = 1 + ((Number(signed) || 0) * (amount / 100) * 0.2);
  return Math.max(0.75, Math.min(1.25, factor));
}

export function getGroovePresetId(swing, humanize) {
  const s = normalizeSwing(swing);
  const h = normalizeHumanize(humanize);
  const match = GROOVE_PRESETS.find(preset => preset.swing === s && preset.humanize === h);
  return match ? match.id : 'custom';
}

export function getPatternGroove(pattern) {
  return {
    swing: normalizeSwing(pattern && pattern.swing),
    humanize: normalizeHumanize(pattern && pattern.humanize),
  };
}

/**
 * Row keys are track ids. Factory patterns and legacy workspaces use the
 * fixed instrument ids; imported kits use sample ids. Unknown rows are kept
 * when a grid is normalized so a saved kit always survives a reload.
 */
function uniqueRowKeys(rowKeys) {
  const keys = [];
  const seen = new Set();
  for (const key of Array.isArray(rowKeys) ? rowKeys : []) {
    if (typeof key !== 'string' || !key || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

function rowKeysFromGrids(grids) {
  const keys = ALL_INSTRUMENT_IDS.slice();
  for (const grid of grids) {
    if (grid && typeof grid === 'object' && !Array.isArray(grid)) keys.push(...Object.keys(grid));
  }
  return keys;
}

export function buildGridFromHits(hitsByRow, totalSteps, rowKeys = ALL_INSTRUMENT_IDS) {
  const grid = {};
  for (const rowKey of uniqueRowKeys(rowKeys)) {
    const row = new Array(totalSteps).fill(false);
    const hitList = hitsByRow && Array.isArray(hitsByRow[rowKey]) ? hitsByRow[rowKey] : [];
    for (const index of hitList) {
      if (index >= 0 && index < totalSteps) row[index] = true;
    }
    grid[rowKey] = row;
  }
  return grid;
}

export function buildEmptyGrid(totalSteps, rowKeys = ALL_INSTRUMENT_IDS) {
  return buildGridFromHits({}, totalSteps, rowKeys);
}

/**
 * Convert a persisted boolean grid into a complete grid, truncating or padding
 * rows to the requested step count. When no explicit row list is supplied the
 * stored rows plus the 23 legacy instruments are preserved.
 */
export function normalizeGrid(grid, totalSteps, rowKeys = null) {
  const keys = uniqueRowKeys(rowKeys || rowKeysFromGrids([grid]));
  const normalized = {};
  for (const rowKey of keys) {
    const sourceRow = grid && Array.isArray(grid[rowKey]) ? grid[rowKey] : [];
    const row = new Array(totalSteps).fill(false);
    const length = Math.min(totalSteps, sourceRow.length);
    for (let index = 0; index < length; index += 1) {
      row[index] = Boolean(sourceRow[index]);
    }
    normalized[rowKey] = row;
  }
  return normalized;
}

export function resizeGrid(grid, oldStepCount, newStepCount, rowKeys = null) {
  const keys = uniqueRowKeys(rowKeys || rowKeysFromGrids([grid]));
  const resized = {};
  for (const rowKey of keys) {
    const previous = grid && Array.isArray(grid[rowKey]) ? grid[rowKey] : [];
    const next = new Array(newStepCount).fill(false);
    const length = Math.min(oldStepCount, newStepCount);
    for (let index = 0; index < length; index += 1) {
      next[index] = Boolean(previous[index]);
    }
    resized[rowKey] = next;
  }
  return resized;
}

export function cloneGrid(grid, rowKeys = null) {
  const keys = uniqueRowKeys(rowKeys || rowKeysFromGrids([grid]));
  const cloned = {};
  for (const rowKey of keys) {
    cloned[rowKey] = [...(grid && Array.isArray(grid[rowKey]) ? grid[rowKey] : [])];
  }
  return cloned;
}
