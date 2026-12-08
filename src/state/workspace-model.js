import {
  ALL_INSTRUMENT_IDS,
  INSTRUMENTS,
  INSTRUMENT_BY_ID,
} from '../kits/instruments.js';
import { mimeTypeForFileName, sanitizeRelativePath } from '../kits/sample-data.js';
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
  normalizeHumanize,
  normalizeSwing,
  resizeGrid,
} from '../sequencer/pattern.js';
import { clampBpm, clampVolume, createId } from '../utils/helpers.js';

export const KITS_VERSION = 3;
export const DEFAULT_TRACK_VOLUME = 1;
export const DEFAULT_GLOBAL_VOLUME = 0.85;
export const MAX_TRACK_LAYERS = 3;
export const MAX_TRACK_SOURCES = 4;
export const DEFAULT_LAYER_GAIN = 100;

export function createDefaultKits() {
  return {
    version: KITS_VERSION,
    samples: [],
    synthTracks: ALL_INSTRUMENT_IDS.slice(),
    active: {},
    trackOrder: ALL_INSTRUMENT_IDS.slice(),
    trackLayers: {},
  };
}

function cloneTrackLayers(trackLayers) {
  const source = trackLayers && typeof trackLayers === 'object' && !Array.isArray(trackLayers)
    ? trackLayers
    : {};
  const out = {};
  for (const [trackId, layers] of Object.entries(source)) {
    if (!Array.isArray(layers)) continue;
    out[trackId] = layers.map(layer => ({ ...layer }));
  }
  return out;
}

/** Plain-data copy of the kit and its mixer maps, safe to keep for Undo. */
export function cloneKitsState(workspace) {
  const kits = workspace.kits || createDefaultKits();
  return {
    kits: {
      version: kits.version,
      samples: (Array.isArray(kits.samples) ? kits.samples : []).map(sample => ({ ...sample })),
      synthTracks: Array.isArray(kits.synthTracks) ? kits.synthTracks.slice() : [],
      active: { ...(kits.active || {}) },
      trackOrder: Array.isArray(kits.trackOrder) ? kits.trackOrder.slice() : [],
      trackLayers: cloneTrackLayers(kits.trackLayers),
    },
    visibleTracks: { ...(workspace.visibleTracks || {}) },
    trackVolumes: { ...(workspace.trackVolumes || {}) },
    muted: { ...(workspace.muted || {}) },
    solo: { ...(workspace.solo || {}) },
  };
}

export function uniqueLabels(samples) {
  const used = new Map();
  return samples.map(sample => {
    const base = String(sample.label || sample.fileName || 'Sample').slice(0, 160) || 'Sample';
    const key = base.toLocaleLowerCase();
    const count = used.get(key) || 0;
    used.set(key, count + 1);
    if (count === 0) return { ...sample, label: base };
    const suffix = ` (${count + 1})`;
    return { ...sample, label: `${base.slice(0, 160 - suffix.length)}${suffix}` };
  });
}

export function normalizeSample(raw, seenIds, fallbackId = '') {
  if (!raw || typeof raw !== 'object' || typeof raw.data !== 'string' || !raw.data.startsWith('data:')) {
    return null;
  }

  let id = typeof raw.id === 'string' && raw.id ? raw.id : fallbackId || createId('smp');
  if (seenIds.has(id)) id = createId('smp');
  seenIds.add(id);

  const fileName = typeof raw.fileName === 'string' ? raw.fileName.slice(0, 160) : '';
  const sample = {
    id,
    instrumentId: INSTRUMENT_BY_ID.has(raw.instrumentId) ? raw.instrumentId : '',
    label: typeof raw.label === 'string' ? raw.label.slice(0, 160) : fileName || 'Sample',
    fileName,
    path: sanitizeRelativePath(raw.path, `samples/${id}.wav`),
    kitId: typeof raw.kitId === 'string' ? raw.kitId.slice(0, 80) : 'imported',
    kitName: typeof raw.kitName === 'string' ? raw.kitName.slice(0, 120) : 'Imported Kit',
    mimeType: typeof raw.mimeType === 'string' && raw.mimeType.startsWith('audio/')
      ? raw.mimeType
      : mimeTypeForFileName(fileName),
    data: raw.data,
  };
  if (raw.isLayerAsset === true) sample.isLayerAsset = true;
  return sample;
}

function clampLayerGain(value) {
  const numeric = Math.round(Number(value));
  if (!Number.isFinite(numeric)) return DEFAULT_LAYER_GAIN;
  return Math.max(0, Math.min(100, numeric));
}

export function normalizeTrackLayer(raw, seenLayerIds, sampleIds) {
  if (!raw || typeof raw !== 'object') return null;
  const sampleId = typeof raw.sampleId === 'string' ? raw.sampleId : '';
  if (!sampleId || !sampleIds.has(sampleId)) return null;
  let id = typeof raw.id === 'string' && raw.id ? raw.id : createId('lyr');
  if (seenLayerIds.has(id)) id = createId('lyr');
  seenLayerIds.add(id);
  return {
    id,
    sampleId,
    gain: clampLayerGain(raw.gain),
    muted: Boolean(raw.muted),
  };
}

export function normalizeTrackLayers(rawTrackLayers, validTrackIds, sampleIds) {
  const source = rawTrackLayers && typeof rawTrackLayers === 'object' && !Array.isArray(rawTrackLayers)
    ? rawTrackLayers
    : {};
  const seenLayerIds = new Set();
  const out = {};
  for (const [rawTrackId, rawLayers] of Object.entries(source)) {
    const trackId = String(rawTrackId);
    if (!validTrackIds.has(trackId) || !Array.isArray(rawLayers)) continue;
    const layers = [];
    for (const rawLayer of rawLayers) {
      if (layers.length >= MAX_TRACK_LAYERS) break;
      const normalized = normalizeTrackLayer(rawLayer, seenLayerIds, sampleIds);
      if (normalized) layers.push(normalized);
    }
    if (layers.length > 0) out[trackId] = layers;
  }
  return out;
}

export function normalizeKits(raw) {
  const kits = createDefaultKits();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return kits;

  const seenIds = new Set();
  const samples = [];
  for (const sample of Array.isArray(raw.samples) ? raw.samples : []) {
    const normalized = normalizeSample(sample, seenIds);
    if (normalized) samples.push(normalized);
  }
  const baseSamples = samples.filter(sample => sample.isLayerAsset !== true);
  const layerAssets = samples.filter(sample => sample.isLayerAsset === true);

  const baseIds = new Set(baseSamples.map(sample => sample.id));
  const sampleInstruments = new Set(baseSamples.map(sample => sample.instrumentId).filter(Boolean));
  const rawVersion = Number(raw.version) || 1;
  // rawVersion >= 2 introduced explicit synthTracks/trackOrder. v3 adds trackLayers.
  if (rawVersion >= 2 && Array.isArray(raw.synthTracks)) {
    kits.synthTracks = [...new Set(
      raw.synthTracks
        .map(id => String(id))
        .filter(id => INSTRUMENT_BY_ID.has(id) && !sampleInstruments.has(id)),
    )];
  } else {
    // Legacy workspaces did not have dynamic tracks: keep one row per fixed
    // instrument that is not already represented by an imported sample.
    kits.synthTracks = ALL_INSTRUMENT_IDS.filter(id => !sampleInstruments.has(id));
  }

  const validTrackIds = new Set([...baseIds, ...kits.synthTracks]);
  const validSampleIds = new Set(samples.map(sample => sample.id));
  kits.trackLayers = normalizeTrackLayers(raw.trackLayers, validTrackIds, validSampleIds);

  // Keep base samples plus only layer assets that are still referenced.
  const referencedLayerSampleIds = new Set();
  for (const layers of Object.values(kits.trackLayers)) {
    for (const layer of layers) referencedLayerSampleIds.add(layer.sampleId);
  }
  const keptLayerAssets = layerAssets.filter(sample => referencedLayerSampleIds.has(sample.id));
  kits.samples = uniqueLabels([...baseSamples, ...keptLayerAssets]);

  const validOrderIds = new Set([...baseIds, ...kits.synthTracks]);
  const seenOrderIds = new Set();
  kits.trackOrder = [];
  for (const rawId of Array.isArray(raw.trackOrder) ? raw.trackOrder : []) {
    const id = String(rawId);
    if (validOrderIds.has(id) && !seenOrderIds.has(id)) {
      kits.trackOrder.push(id);
      seenOrderIds.add(id);
    }
  }
  for (const sample of baseSamples) {
    if (!seenOrderIds.has(sample.id)) {
      kits.trackOrder.push(sample.id);
      seenOrderIds.add(sample.id);
    }
  }
  for (const id of kits.synthTracks) {
    if (!seenOrderIds.has(id)) {
      kits.trackOrder.push(id);
      seenOrderIds.add(id);
    }
  }
  return kits;
}

/**
 * Track descriptors derive from the saved kit. A sample is its own track; a
 * label that resolves to a legacy instrument claims that instrument's pattern
 * row, so factory patterns can play on imported samples. Duplicate labels get
 * unique names and their own rows.
 */
export function tracksFromKits(kits) {
  const tracks = [];
  const claimed = new Set();

  for (const sample of kits && Array.isArray(kits.samples) ? kits.samples : []) {
    if (sample && sample.isLayerAsset === true) continue;
    const legacyInstrumentId = sample.instrumentId && INSTRUMENT_BY_ID.has(sample.instrumentId)
      ? sample.instrumentId
      : '';
    const claimsPattern = legacyInstrumentId && !claimed.has(legacyInstrumentId);
    if (claimsPattern) claimed.add(legacyInstrumentId);
    tracks.push({
      id: sample.id,
      name: sample.label || sample.fileName || 'Sample',
      kind: 'sample',
      sampleId: sample.id,
      legacyInstrumentId,
      patternKey: claimsPattern ? legacyInstrumentId : sample.id,
    });
  }

  for (const instrumentId of kits && Array.isArray(kits.synthTracks) ? kits.synthTracks : []) {
    if (!INSTRUMENT_BY_ID.has(instrumentId) || claimed.has(instrumentId)) continue;
    tracks.push({
      id: instrumentId,
      name: INSTRUMENT_BY_ID.get(instrumentId).name,
      kind: 'synth',
      sampleId: null,
      legacyInstrumentId: instrumentId,
      patternKey: instrumentId,
    });
  }

  // Pattern keys are assigned above in canonical order (samples first), so
  // reordering rows never changes which factory hits a row plays.
  const order = kits && Array.isArray(kits.trackOrder) ? kits.trackOrder : [];
  if (order.length === 0) return tracks;
  const positions = new Map(order.map((id, index) => [id, index]));
  return tracks.slice().sort((a, b) => {
    const left = positions.has(a.id) ? positions.get(a.id) : Number.MAX_SAFE_INTEGER;
    const right = positions.has(b.id) ? positions.get(b.id) : Number.MAX_SAFE_INTEGER;
    return left - right;
  });
}

export function createDefaultPerformance() {
  return {
    enabled: false,
    activeSetlistId: 'setlist_default',
    setlists: [
      {
        id: 'setlist_default',
        name: 'Setlist 1',
        items: [],
      },
    ],
  };
}

export function normalizePerformance(raw, patterns) {
  const fallback = createDefaultPerformance();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const validPatternIds = new Set((Array.isArray(patterns) ? patterns : []).map(p => p.id));
  const seenSetlistIds = new Set();
  const setlists = [];
  const rawSetlists = Array.isArray(raw.setlists) ? raw.setlists : [];
  for (const rawSetlist of rawSetlists) {
    if (!rawSetlist || typeof rawSetlist !== 'object' || Array.isArray(rawSetlist)) continue;
    let id = typeof rawSetlist.id === 'string' && rawSetlist.id ? rawSetlist.id : createId('setl');
    while (seenSetlistIds.has(id)) id = createId('setl');
    seenSetlistIds.add(id);
    const name = typeof rawSetlist.name === 'string' && rawSetlist.name.trim()
      ? rawSetlist.name.slice(0, 120)
      : `Setlist ${setlists.length + 1}`;
    const seenItemIds = new Set();
    const items = [];
    for (const rawItem of Array.isArray(rawSetlist.items) ? rawSetlist.items : []) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
      const patternId = typeof rawItem.patternId === 'string' ? rawItem.patternId : '';
      if (!patternId || !validPatternIds.has(patternId)) continue;
      let itemId = typeof rawItem.id === 'string' && rawItem.id ? rawItem.id : createId('sli');
      while (seenItemIds.has(itemId)) itemId = createId('sli');
      seenItemIds.add(itemId);
      items.push({ id: itemId, patternId });
    }
    setlists.push({ id, name, items });
  }
  if (setlists.length === 0) return { ...fallback, enabled: Boolean(raw.enabled) };
  const activeSetlistId = setlists.some(s => s.id === raw.activeSetlistId)
    ? raw.activeSetlistId
    : setlists[0].id;
  return {
    enabled: Boolean(raw.enabled),
    activeSetlistId,
    setlists,
  };
}

export function createDefaultWorkspace() {
  const groups = [
    { id: 'grp_default', name: 'Default', collapsed: false, hidden: false, isFactory: true },
    { id: 'grp_my_riffs', name: 'My Riffs & Ideas', collapsed: false, hidden: false, isFactory: false },
  ];

  const patterns = FACTORY_PATTERNS.map(factoryPattern => {
    const timeSignature = factoryPattern.timeSignature || '4/4';
    const totalSteps = getStepCountForSig(timeSignature);
    return {
      id: factoryPattern.id,
      groupId: 'grp_default',
      name: factoryPattern.name,
      bpm: factoryPattern.bpm,
      timeSignature,
      swing: 0,
      humanize: 0,
      grid: buildGridFromHits(factoryPattern.hits, totalSteps),
    };
  });

  const workspace = {
    version: 1,
    app: 'ZeeOne Drum Machine',
    activePatternId: 'pat_rock_1',
    showHiddenGroups: false,
    globalVolume: DEFAULT_GLOBAL_VOLUME,
    visibleTracks: {},
    trackVolumes: {},
    muted: {},
    solo: {},
    groups,
    patterns,
    kits: createDefaultKits(),
    arrangement: createDefaultArrangement(),
    performance: createDefaultPerformance(),
  };

  for (const track of tracksFromKits(workspace.kits)) {
    workspace.visibleTracks[track.id] = true;
    workspace.trackVolumes[track.id] = DEFAULT_TRACK_VOLUME;
    workspace.muted[track.id] = false;
    workspace.solo[track.id] = false;
  }

  return workspace;
}

/**
 * Validate and complete a workspace loaded from a JSON file.
 * Returns null when the input cannot be used safely.
 */
export function normalizeWorkspace(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!Array.isArray(data.groups) || !Array.isArray(data.patterns) || data.patterns.length === 0) {
    return null;
  }

  const fallback = createDefaultWorkspace();
  const usedGroupIds = new Set();
  let groups = [];

  for (const rawGroup of data.groups) {
    if (!rawGroup || typeof rawGroup !== 'object') continue;
    let id = String(rawGroup.id || createId('grp'));
    while (usedGroupIds.has(id)) id = createId('grp');
    usedGroupIds.add(id);
    groups.push({
      id,
      name: String(rawGroup.name || 'Group'),
      collapsed: Boolean(rawGroup.collapsed),
      hidden: Boolean(rawGroup.hidden),
      isFactory: Boolean(rawGroup.isFactory),
    });
  }

  if (groups.length === 0) {
    groups = fallback.groups;
    usedGroupIds.clear();
    for (const group of groups) usedGroupIds.add(group.id);
  }

  const validGroupIds = new Set(groups.map(group => group.id));
  const defaultGroupId = groups[0].id;
  const usedPatternIds = new Set();
  const patterns = [];

  for (const rawPattern of data.patterns) {
    if (!rawPattern || typeof rawPattern !== 'object') continue;

    let id = String(rawPattern.id || createId('pat'));
    while (usedPatternIds.has(id)) id = createId('pat');
    usedPatternIds.add(id);

    const timeSignature = isValidTimeSignature(rawPattern.timeSignature)
      ? rawPattern.timeSignature
      : '4/4';
    const totalSteps = getStepCountForSig(timeSignature);

    patterns.push({
      id,
      groupId: validGroupIds.has(rawPattern.groupId) ? rawPattern.groupId : defaultGroupId,
      name: String(rawPattern.name || 'Pattern'),
      bpm: clampBpm(rawPattern.bpm),
      timeSignature,
      swing: normalizeSwing(rawPattern.swing),
      humanize: normalizeHumanize(rawPattern.humanize),
      grid: normalizeGrid(rawPattern.grid, totalSteps),
    });
  }

  if (patterns.length === 0) return null;

  const activePatternId = patterns.some(pattern => pattern.id === data.activePatternId)
    ? data.activePatternId
    : patterns[0].id;

  const kits = normalizeKits(data.kits);
  const visibleTracks = {};
  const trackVolumes = {};
  const muted = {};
  const solo = {};

  const readMixerValue = (mapName, track) => {
    const source = data[mapName];
    if (!source || typeof source !== 'object') return undefined;
    if (source[track.id] !== undefined) return source[track.id];
    const fallbackKey = track.legacyInstrumentId || track.patternKey;
    return source[fallbackKey];
  };

  for (const track of tracksFromKits(kits)) {
    const visible = readMixerValue('visibleTracks', track);
    visibleTracks[track.id] = visible === undefined ? true : Boolean(visible);
    trackVolumes[track.id] = clampVolume(readMixerValue('trackVolumes', track), DEFAULT_TRACK_VOLUME);
    muted[track.id] = Boolean(readMixerValue('muted', track));
    solo[track.id] = Boolean(readMixerValue('solo', track));
  }

  return {
    version: 1,
    app: 'ZeeOne Drum Machine',
    activePatternId,
    showHiddenGroups: Boolean(data.showHiddenGroups),
    globalVolume: clampVolume(data.globalVolume, DEFAULT_GLOBAL_VOLUME),
    visibleTracks,
    trackVolumes,
    muted,
    solo,
    groups,
    patterns,
    kits,
    arrangement: normalizeArrangement(data.arrangement, patterns),
    performance: normalizePerformance(data.performance, patterns),
  };
}
