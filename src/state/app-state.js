import {
  ALL_INSTRUMENT_IDS,
  INSTRUMENT_BY_ID,
} from '../kits/instruments.js';
import {
  addArrangementRow,
  clearArrangementBlocks,
  clearArrangementRows,
  createDefaultArrangement,
  normalizeArrangement,
  removeArrangementRow,
  removePatternFromArrangement,
  setArrangementRowBpm,
  toggleArrangementBlock,
} from '../sequencer/arrangement.js';
import { FACTORY_PATTERNS } from '../sequencer/factory-patterns.js';
import {
  buildEmptyGrid,
  buildGridFromHits,
  cloneGrid,
  getStepCountForSig,
  isValidTimeSignature,
  normalizeGrid,
  resizeGrid,
} from '../sequencer/pattern.js';
import {
  DEFAULT_GLOBAL_VOLUME,
  DEFAULT_TRACK_VOLUME,
  createDefaultKits,
  createDefaultWorkspace,
  normalizeWorkspace,
  tracksFromKits,
} from './workspace-model.js';
import {
  addTrackLayer,
  captureKitsState,
  clearKitSamples,
  getTrackLayerEntries,
  getTrackSourceCount,
  removeTrackLayer,
  removeTrackSample,
  replaceKitSamples,
  restoreKitsState,
  setTrackLayerGain,
  setTrackSample,
  toggleTrackLayerMute,
} from './kit-operations.js';
import * as patternOps from './pattern-operations.js';
import * as groupMixerOps from './group-mixer-operations.js';
import * as arrangementOps from './arrangement-operations.js';
import * as trackMapOps from './track-map-operations.js';
import * as performanceOps from './performance-operations.js';

export {
  createDefaultKits,
  createDefaultWorkspace,
  normalizeWorkspace,
  tracksFromKits,
} from './workspace-model.js';

export class AppState {
  constructor({ onPersist } = {}) {
    this.workspace = createDefaultWorkspace();
    this.onPersist = onPersist;
  }

  get activePattern() {
    let pattern = this.workspace.patterns.find(item => item.id === this.workspace.activePatternId);
    if (!pattern && this.workspace.patterns.length > 0) {
      pattern = this.workspace.patterns[0];
      this.workspace.activePatternId = pattern.id;
    }
    return pattern || null;
  }

  get totalSteps() {
    const pattern = this.activePattern;
    return getStepCountForSig(pattern ? pattern.timeSignature : '4/4');
  }

  get arrangement() {
    if (!this.workspace.arrangement) this.workspace.arrangement = createDefaultArrangement();
    return this.workspace.arrangement;
  }

  get performance() {
    return performanceOps.getPerformance(this);
  }

  get tracks() {
    return tracksFromKits(this.workspace.kits);
  }

  get trackIds() {
    return this.tracks.map(track => track.id);
  }

  get trackPatternKeys() {
    return [...new Set(this.tracks.map(track => track.patternKey))];
  }

  get visibleTracks() {
    const visibility = this.workspace.visibleTracks;
    return this.tracks.filter(track => visibility[track.id]);
  }

  // Kept as an alias for existing callers; entries are track descriptors.
  get visibleInstruments() {
    return this.visibleTracks;
  }

  getTrack(trackId) {
    return this.tracks.find(track => track.id === trackId) || null;
  }

  getGroup(groupId) {
    return this.workspace.groups.find(group => group.id === groupId) || null;
  }

  getPattern(patternId) {
    return this.workspace.patterns.find(pattern => pattern.id === patternId) || null;
  }

  isFactoryPattern(patternId) {
    return FACTORY_PATTERNS.some(pattern => pattern.id === patternId);
  }

  /**
   * Notify the workspace-file controller after a mutation. Persistence is
   * file-based: nothing is written here, and nothing is restored on startup.
   */
  persist() {
    if (typeof this.onPersist === 'function') this.onPersist();
    return true;
  }

  importWorkspace(data) {
    const normalized = normalizeWorkspace(data);
    if (!normalized) return false;
    this.workspace = normalized;
    this.persist();
    return true;
  }

  resetWorkspace() {
    this.workspace = createDefaultWorkspace();
    this.persist();
  }

  initTrackMaps(trackId) {
    return trackMapOps.initTrackMaps(this, trackId);
  }

  /**
   * Keep the saved row order in sync with the kit. Unknown ids are dropped and
   * newly added tracks are appended so every row has exactly one position.
   */
  ensureTrackOrder() {
    return trackMapOps.ensureTrackOrder(this);
  }

  /** Move one grid row before or after another; the order is saved with the kit. */
  moveTrack(trackId, targetId, insertAfter = false) {
    return trackMapOps.moveTrack(this, trackId, targetId, insertAfter);
  }

  ensureMixerMaps() {
    return trackMapOps.ensureMixerMaps(this);
  }

  resetMixerMaps() {
    return trackMapOps.resetMixerMaps(this);
  }

  ensurePatternRows(pattern) {
    return patternOps.ensurePatternRows(this, pattern);
  }

  /**
   * Rebuild the kit from imported ZIP files: one sample per grid row, no synth
   * rows, and no steps in the currently active pattern.
   */
  replaceKitSamples(samples) {
    return replaceKitSamples(this, samples);
  }

  // Compatibility alias; the new import flow always replaces the whole kit.
  addKitSamples(samples) {
    return this.replaceKitSamples(samples);
  }

  /** Replace the sample on one existing track (manual Assign File). */
  setTrackSample(trackId, metadata) {
    return setTrackSample(this, trackId, metadata);
  }

  /** Remove one sample and restore its built-in synth track when possible. */
  removeTrackSample(trackId) {
    return removeTrackSample(this, trackId);
  }

  clearKitSamples() {
    clearKitSamples(this);
  }

  getTrackLayers(trackId) {
    return getTrackLayerEntries(this, trackId);
  }

  getTrackSourceCount(trackId) {
    return getTrackSourceCount(this, trackId);
  }

  addTrackLayer(trackId, metadata) {
    return addTrackLayer(this, trackId, metadata);
  }

  removeTrackLayer(trackId, layerId) {
    return removeTrackLayer(this, trackId, layerId);
  }

  setTrackLayerGain(trackId, layerId, gain) {
    return setTrackLayerGain(this, trackId, layerId, gain);
  }

  toggleTrackLayerMute(trackId, layerId) {
    return toggleTrackLayerMute(this, trackId, layerId);
  }

  /** Snapshot used by removable-sample actions so Undo can restore everything. */
  captureKitsState() {
    return captureKitsState(this);
  }

  restoreKitsState(snapshot) {
    return restoreKitsState(this, snapshot);
  }

  /**
   * Factory patterns are stored by legacy instrument id. When one is selected
   * after importing a different kit, restore a synth row for every instrument
   * with notes that no imported sample covers. Visibility is never changed
   * here: hidden tracks stay hidden until the user decides otherwise.
   */
  syncPatternTracks(pattern) {
    return patternOps.syncPatternTracks(this, pattern);
  }

  /** Runtime tracks that are hidden but have notes in the given pattern. */
  getHiddenTracksForPattern(pattern) {
    return patternOps.getHiddenTracksForPattern(this, pattern);
  }

  setTracksVisible(trackIds, visible = true) {
    return patternOps.setTracksVisible(this, trackIds, visible);
  }

  ensureTracksForPattern(patternId = null) {
    return patternOps.ensureTracksForPattern(this, patternId);
  }

  selectPattern(patternId) {
    return patternOps.selectPattern(this, patternId);
  }

  setBpm(value) {
    return patternOps.setBpm(this, value);
  }

  setSwing(value) {
    return patternOps.setSwing(this, value);
  }

  setHumanize(value) {
    return patternOps.setHumanize(this, value);
  }

  setTimeSignature(value) {
    return patternOps.setTimeSignature(this, value);
  }

  setGlobalVolume(value) {
    return groupMixerOps.setGlobalVolume(this, value);
  }

  setTrackVolume(trackId, value) {
    return groupMixerOps.setTrackVolume(this, trackId, value);
  }

  getGlobalVolume() {
    return groupMixerOps.getGlobalVolume(this);
  }

  getTrackVolume(trackId) {
    return groupMixerOps.getTrackVolume(this, trackId);
  }

  toggleMute(trackId) {
    return groupMixerOps.toggleMute(this, trackId);
  }

  toggleSolo(trackId) {
    return groupMixerOps.toggleSolo(this, trackId);
  }

  setTrackVisible(trackId, visible) {
    return groupMixerOps.setTrackVisible(this, trackId, visible);
  }

  applyVisibilityPreset(requestedIds) {
    return groupMixerOps.applyVisibilityPreset(this, requestedIds);
  }

  replaceVisibility(visibilityMap) {
    return groupMixerOps.replaceVisibility(this, visibilityMap);
  }

  setShowHiddenGroups(value) {
    return groupMixerOps.setShowHiddenGroups(this, value);
  }

  toggleGroupCollapsed(groupId) {
    return groupMixerOps.toggleGroupCollapsed(this, groupId);
  }

  toggleGroupHidden(groupId) {
    return groupMixerOps.toggleGroupHidden(this, groupId);
  }

  addGroup(name) {
    return groupMixerOps.addGroup(this, name);
  }

  renameGroup(groupId, name) {
    return groupMixerOps.renameGroup(this, groupId, name);
  }

  deleteGroup(groupId) {
    return groupMixerOps.deleteGroup(this, groupId);
  }

  addPattern({ name, groupId, bpm, timeSignature, grid, swing, humanize }) {
    return patternOps.addPattern(this, { name, groupId, bpm, timeSignature, grid, swing, humanize });
  }

  makeUniquePatternName(baseName) {
    return patternOps.makeUniquePatternName(this, baseName);
  }

  removeGeneratedPattern({ patternId, previousActivePatternId }) {
    return patternOps.removeGeneratedPattern(this, { patternId, previousActivePatternId });
  }

  updatePattern(patternId, { name, groupId }) {
    return patternOps.updatePattern(this, patternId, { name, groupId });
  }

  duplicatePattern(patternId) {
    return patternOps.duplicatePattern(this, patternId);
  }

  deletePattern(patternId) {
    return patternOps.deletePattern(this, patternId);
  }

  clearPattern(patternId) {
    return patternOps.clearPattern(this, patternId);
  }

  replacePatternGrid(patternId, grid) {
    return patternOps.replacePatternGrid(this, patternId, grid);
  }

  /** Replace name/grid of one pattern in one persist (AI candidate apply). */
  applyPatternReplacement(patternId, replacement) {
    return patternOps.applyPatternReplacement(this, patternId, replacement);
  }

  /** Snapshot of one pattern, used to undo a factory restore. */
  capturePatternState(patternId = null) {
    return patternOps.capturePatternState(this, patternId);
  }

  restorePatternState(snapshot) {
    return patternOps.restorePatternState(this, snapshot);
  }

  /**
   * Restore only the active factory pattern's steps, BPM and signature. Kit
   * tracks, row order, visibility, groups and custom patterns are untouched.
   */
  restoreActiveFactoryPattern() {
    return patternOps.restoreActiveFactoryPattern(this);
  }

  setStep(rowKey, stepIndex, active) {
    return patternOps.setStep(this, rowKey, stepIndex, active);
  }

  // ---- Bottom-of-screen loop arrangement ---------------------------------

  setLoopEnabled(enabled) {
    return arrangementOps.setLoopEnabled(this, enabled);
  }

  addLoopRow(patternId, bpm) {
    return arrangementOps.addLoopRow(this, patternId, bpm);
  }

  addLoopRows(patternIds) {
    return arrangementOps.addLoopRows(this, patternIds);
  }

  removeLoopRow(rowId) {
    return arrangementOps.removeLoopRow(this, rowId);
  }

  setLoopRowBpm(rowId, value) {
    return arrangementOps.setLoopRowBpm(this, rowId, value);
  }

  toggleLoopBlock(rowId, beat) {
    return arrangementOps.toggleLoopBlock(this, rowId, beat);
  }

  clearLoopBlocks() {
    return arrangementOps.clearLoopBlocks(this);
  }

  clearLoopRows() {
    return arrangementOps.clearLoopRows(this);
  }

  getExportData() {
    return this.workspace;
  }

  // Performance / setlist
  isPerformanceEnabled() { return performanceOps.isPerformanceEnabled(this); }
  setPerformanceEnabled(enabled) { return performanceOps.setPerformanceEnabled(this, enabled); }
  getActiveSetlist() { return performanceOps.getActiveSetlist(this); }
  getSetlistEntries() { return performanceOps.getSetlistEntries(this); }
  addPatternToActiveSetlist(patternId) { return performanceOps.addPatternToActiveSetlist(this, patternId); }
  removeSetlistItem(itemId) { return performanceOps.removeSetlistItem(this, itemId); }
  moveSetlistItem(itemId, direction) { return performanceOps.moveSetlistItem(this, itemId, direction); }
  stepSetlistPattern(direction) { return performanceOps.stepSetlistPattern(this, direction); }
  removePatternFromSetlists(patternId) { return performanceOps.removePatternFromSetlists(this, patternId); }
}
