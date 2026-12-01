import {
  addArrangementRow,
  clearArrangementBlocks,
  clearArrangementRows,
  removeArrangementRow,
  removePatternFromArrangement,
  setArrangementRowBpm,
  toggleArrangementBlock,
} from '../sequencer/arrangement.js';

export function setLoopEnabled(state, enabled) {
  state.arrangement.enabled = Boolean(enabled);
  state.persist();
  return state.arrangement.enabled;
}

export function addLoopRow(state, patternId, bpm) {
  const row = addArrangementRow(state.arrangement, patternId, state.workspace.patterns, bpm);
  if (row) state.persist();
  return row;
}

export function addLoopRows(state, patternIds) {
  const added = [];
  for (const patternId of Array.isArray(patternIds) ? patternIds : []) {
    const row = addLoopRow(state, patternId);
    if (row) added.push(row);
  }
  return added;
}

export function removeLoopRow(state, rowId) {
  const removed = removeArrangementRow(state.arrangement, rowId);
  if (removed) state.persist();
  return removed;
}

export function setLoopRowBpm(state, rowId, value) {
  const bpm = setArrangementRowBpm(state.arrangement, rowId, value);
  if (bpm !== null) state.persist();
  return bpm;
}

export function toggleLoopBlock(state, rowId, beat) {
  const result = toggleArrangementBlock(
    state.arrangement,
    rowId,
    beat,
    state.workspace.patterns,
  );
  if (result) state.persist();
  return result;
}

export function clearLoopBlocks(state) {
  const cleared = clearArrangementBlocks(state.arrangement);
  if (cleared) state.persist();
  return cleared;
}

export function clearLoopRows(state) {
  const cleared = clearArrangementRows(state.arrangement);
  if (cleared) state.persist();
  return cleared;
}
