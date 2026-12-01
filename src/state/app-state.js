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
import { clampBpm, clampVolume, createId } from '../utils/helpers.js';
import {
  DEFAULT_GLOBAL_VOLUME,
  DEFAULT_TRACK_VOLUME,
  KITS_VERSION,
  cloneKitsState,
  createDefaultKits,
  createDefaultWorkspace,
  normalizeSample,
  normalizeWorkspace,
  tracksFromKits,
  uniqueLabels,
} from './workspace-model.js';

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
    if (this.workspace.visibleTracks[trackId] === undefined) this.workspace.visibleTracks[trackId] = true;
    if (this.workspace.trackVolumes[trackId] === undefined) {
      this.workspace.trackVolumes[trackId] = DEFAULT_TRACK_VOLUME;
    }
    if (this.workspace.muted[trackId] === undefined) this.workspace.muted[trackId] = false;
    if (this.workspace.solo[trackId] === undefined) this.workspace.solo[trackId] = false;
  }

  /**
   * Keep the saved row order in sync with the kit. Unknown ids are dropped and
   * newly added tracks are appended so every row has exactly one position.
   */
  ensureTrackOrder() {
    const kits = this.workspace.kits;
    const samples = Array.isArray(kits.samples) ? kits.samples : [];
    const synths = Array.isArray(kits.synthTracks) ? kits.synthTracks : [];
    const validIds = new Set([...samples.map(sample => sample.id), ...synths]);
    const seen = new Set();
    const order = [];
    for (const rawId of Array.isArray(kits.trackOrder) ? kits.trackOrder : []) {
      const id = String(rawId);
      if (validIds.has(id) && !seen.has(id)) {
        order.push(id);
        seen.add(id);
      }
    }
    for (const sample of samples) {
      if (!seen.has(sample.id)) {
        order.push(sample.id);
        seen.add(sample.id);
      }
    }
    for (const id of synths) {
      if (!seen.has(id)) {
        order.push(id);
        seen.add(id);
      }
    }
    kits.trackOrder = order;
    return order;
  }

  /** Move one grid row before or after another; the order is saved with the kit. */
  moveTrack(trackId, targetId, insertAfter = false) {
    const order = this.ensureTrackOrder();
    const sourceIndex = order.indexOf(trackId);
    if (sourceIndex < 0 || trackId === targetId || !order.includes(targetId)) return false;

    order.splice(sourceIndex, 1);
    const targetIndex = order.indexOf(targetId);
    if (targetIndex < 0) return false;
    order.splice(targetIndex + (insertAfter ? 1 : 0), 0, trackId);
    this.workspace.kits.trackOrder = order;
    this.persist();
    return true;
  }

  ensureMixerMaps() {
    this.ensureTrackOrder();
    const validIds = new Set(this.trackIds);
    const maps = [
      this.workspace.visibleTracks,
      this.workspace.trackVolumes,
      this.workspace.muted,
      this.workspace.solo,
    ];
    for (const map of maps) {
      for (const key of Object.keys(map)) {
        if (!validIds.has(key)) delete map[key];
      }
    }
    for (const trackId of validIds) this.initTrackMaps(trackId);
  }

  resetMixerMaps() {
    this.workspace.visibleTracks = {};
    this.workspace.trackVolumes = {};
    this.workspace.muted = {};
    this.workspace.solo = {};
    this.ensureMixerMaps();
  }

  ensurePatternRows(pattern) {
    if (!pattern) return false;
    const totalSteps = getStepCountForSig(pattern.timeSignature);
    let changed = false;
    for (const rowKey of this.trackPatternKeys) {
      if (!Array.isArray(pattern.grid[rowKey])) {
        pattern.grid[rowKey] = new Array(totalSteps).fill(false);
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Rebuild the kit from imported ZIP files: one sample per grid row, no synth
   * rows, and no steps in the currently active pattern.
   */
  replaceKitSamples(samples) {
    const seenIds = new Set();
    const rawSamples = Array.isArray(samples) ? samples : [];
    const normalized = [];
    for (const sample of rawSamples) {
      const result = normalizeSample(sample, seenIds);
      if (result) normalized.push(result);
    }

    this.workspace.kits = {
      version: KITS_VERSION,
      samples: uniqueLabels(normalized),
      synthTracks: [],
      active: {},
    };
    this.resetMixerMaps();

    const pattern = this.activePattern;
    if (pattern) {
      pattern.grid = buildEmptyGrid(getStepCountForSig(pattern.timeSignature), this.trackPatternKeys);
    }
    this.persist();
    return { samples: this.workspace.kits.samples.slice(), tracks: this.tracks };
  }

  // Compatibility alias; the new import flow always replaces the whole kit.
  addKitSamples(samples) {
    return this.replaceKitSamples(samples);
  }

  /** Replace the sample on one existing track (manual Assign File). */
  setTrackSample(trackId, metadata) {
    const track = this.getTrack(trackId);
    if (!track || !metadata || typeof metadata.data !== 'string' || !metadata.data.startsWith('data:')) {
      return false;
    }

    const sample = normalizeSample(
      { ...metadata, id: trackId, instrumentId: track.legacyInstrumentId, label: track.name },
      new Set(),
      trackId,
    );
    const samples = this.workspace.kits.samples.slice();
    const index = samples.findIndex(item => item.id === trackId);
    if (index >= 0) samples[index] = sample;
    else samples.push(sample);
    this.workspace.kits.samples = samples;
    this.workspace.kits.synthTracks = this.workspace.kits.synthTracks.filter(id => id !== trackId);
    this.ensureMixerMaps();
    this.ensurePatternRows(this.activePattern);
    this.persist();
    return true;
  }

  /** Remove one sample and restore its built-in synth track when possible. */
  removeTrackSample(trackId) {
    const track = this.getTrack(trackId);
    if (!track || track.kind !== 'sample') return false;

    this.workspace.kits.samples = this.workspace.kits.samples.filter(sample => sample.id !== trackId);
    const restoredSynth = track.legacyInstrumentId
      && !this.workspace.kits.synthTracks.includes(track.legacyInstrumentId)
      ? track.legacyInstrumentId
      : null;
    if (restoredSynth) this.workspace.kits.synthTracks.push(restoredSynth);
    this.workspace.kits.trackOrder = (this.workspace.kits.trackOrder || [])
      .map(id => (id === trackId ? restoredSynth : id))
      .filter(Boolean);
    this.ensureMixerMaps();
    this.ensurePatternRows(this.activePattern);
    this.persist();
    return true;
  }

  clearKitSamples() {
    this.workspace.kits = createDefaultKits();
    this.resetMixerMaps();
    this.ensurePatternRows(this.activePattern);
    this.persist();
  }

  /** Snapshot used by removable-sample actions so Undo can restore everything. */
  captureKitsState() {
    return cloneKitsState(this.workspace);
  }

  restoreKitsState(snapshot) {
    if (!snapshot || !snapshot.kits) return false;
    const restored = cloneKitsState({ ...this.workspace, ...snapshot });
    this.workspace.kits = restored.kits;
    this.workspace.visibleTracks = restored.visibleTracks;
    this.workspace.trackVolumes = restored.trackVolumes;
    this.workspace.muted = restored.muted;
    this.workspace.solo = restored.solo;
    this.ensureMixerMaps();
    this.ensurePatternRows(this.activePattern);
    this.persist();
    return true;
  }

  /**
   * Factory patterns are stored by legacy instrument id. When one is selected
   * after importing a different kit, restore a synth row for every instrument
   * with notes that no imported sample covers. Visibility is never changed
   * here: hidden tracks stay hidden until the user decides otherwise.
   */
  syncPatternTracks(pattern) {
    if (!pattern) return false;
    let changed = this.ensurePatternRows(pattern);

    for (const instrumentId of ALL_INSTRUMENT_IDS) {
      const row = pattern.grid[instrumentId];
      if (!Array.isArray(row) || !row.some(Boolean)) continue;

      const coveringTrack = this.tracks.find(track => track.patternKey === instrumentId);
      if (coveringTrack) continue;

      if (!this.workspace.kits.synthTracks.includes(instrumentId)) {
        this.workspace.kits.synthTracks.push(instrumentId);
        this.initTrackMaps(instrumentId);
        changed = true;
      }
    }

    if (changed) {
      this.ensureTrackOrder();
      this.ensurePatternRows(pattern);
    }
    return changed;
  }

  /** Runtime tracks that are hidden but have notes in the given pattern. */
  getHiddenTracksForPattern(pattern) {
    if (!pattern) return [];
    return this.tracks.filter(track => {
      if (this.workspace.visibleTracks[track.id] !== false) return false;
      const row = pattern.grid[track.patternKey];
      return Array.isArray(row) && row.some(Boolean);
    });
  }

  setTracksVisible(trackIds, visible = true) {
    const validIds = new Set(this.trackIds);
    let changed = false;
    for (const trackId of Array.isArray(trackIds) ? trackIds : []) {
      if (!validIds.has(trackId)) continue;
      const nextValue = Boolean(visible);
      if (this.workspace.visibleTracks[trackId] === nextValue) continue;
      this.workspace.visibleTracks[trackId] = nextValue;
      changed = true;
    }
    if (changed) this.persist();
    return changed;
  }

  ensureTracksForPattern(patternId = null) {
    const pattern = patternId ? this.getPattern(patternId) : this.activePattern;
    if (!pattern) return false;
    const changed = this.syncPatternTracks(pattern);
    if (changed) this.persist();
    return changed;
  }

  selectPattern(patternId) {
    const pattern = this.getPattern(patternId);
    if (!pattern) return null;
    this.workspace.activePatternId = patternId;
    this.syncPatternTracks(pattern);
    this.persist();
    return pattern;
  }

  setBpm(value) {
    const bpm = clampBpm(value);
    const pattern = this.activePattern;
    if (pattern) pattern.bpm = bpm;
    this.persist();
    return bpm;
  }

  setTimeSignature(value) {
    const pattern = this.activePattern;
    if (!pattern) return null;

    const timeSignature = isValidTimeSignature(value) ? value : '4/4';
    const oldStepCount = getStepCountForSig(pattern.timeSignature);
    const newStepCount = getStepCountForSig(timeSignature);

    pattern.timeSignature = timeSignature;
    pattern.grid = resizeGrid(pattern.grid, oldStepCount, newStepCount);
    this.ensurePatternRows(pattern);
    this.persist();

    return { timeSignature, totalSteps: newStepCount };
  }

  setGlobalVolume(value) {
    const volume = clampVolume(value, DEFAULT_GLOBAL_VOLUME);
    this.workspace.globalVolume = volume;
    this.persist();
    return volume;
  }

  setTrackVolume(trackId, value) {
    if (!this.getTrack(trackId)) return null;
    const volume = clampVolume(value, DEFAULT_TRACK_VOLUME);
    this.initTrackMaps(trackId);
    this.workspace.trackVolumes[trackId] = volume;
    this.persist();
    return volume;
  }

  getGlobalVolume() {
    return clampVolume(this.workspace.globalVolume, DEFAULT_GLOBAL_VOLUME);
  }

  getTrackVolume(trackId) {
    return clampVolume(this.workspace.trackVolumes[trackId], DEFAULT_TRACK_VOLUME);
  }

  toggleMute(trackId) {
    this.workspace.muted[trackId] = !this.workspace.muted[trackId];
    this.persist();
    return this.workspace.muted[trackId];
  }

  toggleSolo(trackId) {
    this.workspace.solo[trackId] = !this.workspace.solo[trackId];
    this.persist();
    return this.workspace.solo[trackId];
  }

  setTrackVisible(trackId, visible) {
    this.workspace.visibleTracks[trackId] = Boolean(visible);
    this.persist();
  }

  applyVisibilityPreset(requestedIds) {
    const requested = new Set(Array.isArray(requestedIds) ? requestedIds : []);
    for (const track of this.tracks) {
      this.workspace.visibleTracks[track.id] =
        requested.has(track.id) || requested.has(track.legacyInstrumentId);
    }
    this.persist();
  }

  replaceVisibility(visibilityMap) {
    const source = visibilityMap || {};
    for (const track of this.tracks) {
      const fallbackKey = track.legacyInstrumentId || track.patternKey;
      const value = source[track.id] !== undefined ? source[track.id] : source[fallbackKey];
      this.workspace.visibleTracks[track.id] = Boolean(value);
    }
    this.persist();
  }

  setShowHiddenGroups(value) {
    this.workspace.showHiddenGroups = Boolean(value);
    this.persist();
  }

  toggleGroupCollapsed(groupId) {
    const group = this.getGroup(groupId);
    if (!group) return null;
    group.collapsed = !group.collapsed;
    this.persist();
    return group;
  }

  toggleGroupHidden(groupId) {
    const group = this.getGroup(groupId);
    if (!group) return null;
    group.hidden = !group.hidden;
    this.persist();
    return group;
  }

  addGroup(name) {
    const group = {
      id: createId('grp'),
      name,
      collapsed: false,
      hidden: false,
      isFactory: false,
    };
    this.workspace.groups.push(group);
    this.persist();
    return group;
  }

  renameGroup(groupId, name) {
    const group = this.getGroup(groupId);
    if (!group) return null;
    group.name = name;
    this.persist();
    return group;
  }

  deleteGroup(groupId) {
    const group = this.getGroup(groupId);
    if (!group) return null;

    let fallbackGroup = this.workspace.groups.find(item => item.id !== groupId);
    if (!fallbackGroup) {
      fallbackGroup = {
        id: createId('grp'),
        name: 'Default',
        collapsed: false,
        hidden: false,
        isFactory: true,
      };
      this.workspace.groups.push(fallbackGroup);
    }

    for (const pattern of this.workspace.patterns) {
      if (pattern.groupId === groupId) pattern.groupId = fallbackGroup.id;
    }

    this.workspace.groups = this.workspace.groups.filter(item => item.id !== groupId);
    this.persist();
    return { deleted: group, fallback: fallbackGroup };
  }

  addPattern({ name, groupId, bpm, timeSignature, grid }) {
    const group = this.getGroup(groupId) || this.workspace.groups[0];
    const signature = isValidTimeSignature(timeSignature) ? timeSignature : '4/4';
    const totalSteps = getStepCountForSig(signature);
    const pattern = {
      id: createId('pat'),
      groupId: group.id,
      name,
      bpm: clampBpm(bpm),
      timeSignature: signature,
      grid: grid
        ? normalizeGrid(grid, totalSteps, [...this.trackPatternKeys, ...Object.keys(grid)])
        : buildEmptyGrid(totalSteps, this.trackPatternKeys),
    };

    this.workspace.patterns.push(pattern);
    group.collapsed = false;
    group.hidden = false;
    this.persist();
    return pattern;
  }

  updatePattern(patternId, { name, groupId }) {
    const pattern = this.getPattern(patternId);
    if (!pattern) return null;
    if (name !== undefined) pattern.name = name;
    if (groupId !== undefined && this.getGroup(groupId)) pattern.groupId = groupId;
    this.persist();
    return pattern;
  }

  duplicatePattern(patternId) {
    const source = this.getPattern(patternId);
    if (!source) return null;

    const copy = {
      id: createId('pat'),
      groupId: source.groupId,
      name: `${source.name} (Copy)`,
      bpm: source.bpm,
      timeSignature: source.timeSignature,
      grid: cloneGrid(source.grid),
    };
    this.workspace.patterns.push(copy);
    this.persist();
    return copy;
  }

  deletePattern(patternId) {
    if (this.workspace.patterns.length <= 1) return null;
    const pattern = this.getPattern(patternId);
    if (!pattern) return null;

    this.workspace.patterns = this.workspace.patterns.filter(item => item.id !== patternId);
    removePatternFromArrangement(this.arrangement, patternId);
    if (this.workspace.activePatternId === patternId) {
      this.workspace.activePatternId = this.workspace.patterns[0].id;
      this.syncPatternTracks(this.activePattern);
    }
    this.persist();
    return pattern;
  }

  clearPattern(patternId) {
    const pattern = this.getPattern(patternId);
    if (!pattern) return null;
    pattern.grid = buildEmptyGrid(getStepCountForSig(pattern.timeSignature), this.trackPatternKeys);
    this.persist();
    return pattern;
  }

  replacePatternGrid(patternId, grid) {
    const pattern = this.getPattern(patternId);
    if (!pattern) return null;
    pattern.grid = normalizeGrid(grid, getStepCountForSig(pattern.timeSignature), [
      ...this.trackPatternKeys,
      ...Object.keys(grid || {}),
    ]);
    this.persist();
    return pattern;
  }

  /** Snapshot of one pattern, used to undo a factory restore. */
  capturePatternState(patternId = null) {
    const pattern = patternId ? this.getPattern(patternId) : this.activePattern;
    if (!pattern) return null;
    return {
      id: pattern.id,
      bpm: pattern.bpm,
      timeSignature: pattern.timeSignature,
      grid: cloneGrid(pattern.grid, [
        ...this.trackPatternKeys,
        ...Object.keys(pattern.grid || {}),
      ]),
    };
  }

  restorePatternState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return false;
    const pattern = this.getPattern(snapshot.id);
    if (!pattern) return false;

    const timeSignature = isValidTimeSignature(snapshot.timeSignature)
      ? snapshot.timeSignature
      : '4/4';
    pattern.timeSignature = timeSignature;
    pattern.bpm = clampBpm(snapshot.bpm);
    pattern.grid = normalizeGrid(snapshot.grid, getStepCountForSig(timeSignature), [
      ...this.trackPatternKeys,
      ...Object.keys(snapshot.grid || {}),
    ]);
    this.persist();
    return true;
  }

  /**
   * Restore only the active factory pattern's steps, BPM and signature. Kit
   * tracks, row order, visibility, groups and custom patterns are untouched.
   */
  restoreActiveFactoryPattern() {
    const pattern = this.activePattern;
    const factory = pattern
      ? FACTORY_PATTERNS.find(item => item.id === pattern.id)
      : null;
    if (!factory) return { restored: 0, snapshot: null };

    const snapshot = this.capturePatternState(pattern.id);
    const timeSignature = isValidTimeSignature(factory.timeSignature)
      ? factory.timeSignature
      : '4/4';
    const totalSteps = getStepCountForSig(timeSignature);
    pattern.timeSignature = timeSignature;
    pattern.bpm = clampBpm(factory.bpm);
    pattern.grid = normalizeGrid(
      buildGridFromHits(factory.hits, totalSteps),
      totalSteps,
      [
        ...this.trackPatternKeys,
        ...ALL_INSTRUMENT_IDS,
        ...Object.keys(pattern.grid || {}),
      ],
    );
    this.persist();
    return { restored: 1, snapshot };
  }

  setStep(rowKey, stepIndex, active) {
    const pattern = this.activePattern;
    if (!pattern || !Array.isArray(pattern.grid[rowKey])) return false;
    pattern.grid[rowKey][stepIndex] = Boolean(active);
    this.persist();
    return true;
  }

  // ---- Bottom-of-screen loop arrangement ---------------------------------

  setLoopEnabled(enabled) {
    this.arrangement.enabled = Boolean(enabled);
    this.persist();
    return this.arrangement.enabled;
  }

  addLoopRow(patternId, bpm) {
    const row = addArrangementRow(this.arrangement, patternId, this.workspace.patterns, bpm);
    if (row) this.persist();
    return row;
  }

  addLoopRows(patternIds) {
    const added = [];
    for (const patternId of Array.isArray(patternIds) ? patternIds : []) {
      const row = this.addLoopRow(patternId);
      if (row) added.push(row);
    }
    return added;
  }

  removeLoopRow(rowId) {
    const removed = removeArrangementRow(this.arrangement, rowId);
    if (removed) this.persist();
    return removed;
  }

  setLoopRowBpm(rowId, value) {
    const bpm = setArrangementRowBpm(this.arrangement, rowId, value);
    if (bpm !== null) this.persist();
    return bpm;
  }

  toggleLoopBlock(rowId, beat) {
    const result = toggleArrangementBlock(
      this.arrangement,
      rowId,
      beat,
      this.workspace.patterns,
    );
    if (result) this.persist();
    return result;
  }

  clearLoopBlocks() {
    const cleared = clearArrangementBlocks(this.arrangement);
    if (cleared) this.persist();
    return cleared;
  }

  clearLoopRows() {
    const cleared = clearArrangementRows(this.arrangement);
    if (cleared) this.persist();
    return cleared;
  }

  getExportData() {
    return this.workspace;
  }
}
