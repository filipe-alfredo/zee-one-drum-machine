import { buildEmptyGrid, getStepCountForSig } from '../sequencer/pattern.js';
import { createId } from '../utils/helpers.js';
import {
  DEFAULT_LAYER_GAIN,
  KITS_VERSION,
  MAX_TRACK_LAYERS,
  cloneKitsState,
  createDefaultKits,
  normalizeSample,
  uniqueLabels,
} from './workspace-model.js';

function ensureTrackLayersMap(state) {
  const kits = state.workspace.kits;
  if (!kits.trackLayers || typeof kits.trackLayers !== 'object' || Array.isArray(kits.trackLayers)) {
    kits.trackLayers = {};
  }
  return kits.trackLayers;
}

function getLayers(state, trackId) {
  const map = ensureTrackLayersMap(state);
  return Array.isArray(map[trackId]) ? map[trackId] : [];
}

function setLayers(state, trackId, layers) {
  const map = ensureTrackLayersMap(state);
  if (Array.isArray(layers) && layers.length > 0) map[trackId] = layers.slice(0, MAX_TRACK_LAYERS);
  else delete map[trackId];
}

function pruneOrphanLayerAssets(state) {
  const kits = state.workspace.kits;
  const referenced = new Set();
  for (const layers of Object.values(kits.trackLayers || {})) {
    if (!Array.isArray(layers)) continue;
    for (const layer of layers) {
      if (layer && typeof layer.sampleId === 'string') referenced.add(layer.sampleId);
    }
  }
  kits.samples = (Array.isArray(kits.samples) ? kits.samples : []).filter(sample => {
    if (!sample || sample.isLayerAsset !== true) return true;
    return referenced.has(sample.id);
  });
}

function baseSampleCountForTrack(state, trackId) {
  const track = state.getTrack(trackId);
  if (!track) return 0;
  return track.kind === 'sample' ? 1 : 1; // synth base counts as one source
}

export function getTrackLayerEntries(state, trackId) {
  return getLayers(state, trackId).map(layer => ({ ...layer }));
}

export function getTrackSourceCount(state, trackId) {
  const track = state.getTrack(trackId);
  if (!track) return 0;
  const baseCount = (track.kind === 'synth' || track.kind === 'sample') ? 1 : 0;
  return baseCount + getLayers(state, trackId).length;
}

export function replaceKitSamples(state, samples) {
  const seenIds = new Set();
  const rawSamples = Array.isArray(samples) ? samples : [];
  const normalized = [];
  for (const sample of rawSamples) {
    const result = normalizeSample(sample, seenIds);
    if (result) normalized.push(result);
  }

  state.workspace.kits = {
    version: KITS_VERSION,
    samples: uniqueLabels(normalized),
    synthTracks: [],
    active: {},
    trackOrder: [],
    trackLayers: {},
  };
  state.resetMixerMaps();

  const pattern = state.activePattern;
  if (pattern) {
    pattern.grid = buildEmptyGrid(getStepCountForSig(pattern.timeSignature), state.trackPatternKeys);
  }
  state.persist();
  return { samples: state.workspace.kits.samples.slice(), tracks: state.tracks };
}

export function setTrackSample(state, trackId, metadata) {
  const track = state.getTrack(trackId);
  if (!track || !metadata || typeof metadata.data !== 'string' || !metadata.data.startsWith('data:')) {
    return false;
  }

  const sample = normalizeSample(
    { ...metadata, id: trackId, instrumentId: track.legacyInstrumentId, label: track.name },
    new Set(),
    trackId,
  );
  // Preserve layer assets and other base samples.
  const samples = (Array.isArray(state.workspace.kits.samples) ? state.workspace.kits.samples : []).slice();
  const index = samples.findIndex(item => item.id === trackId);
  if (index >= 0) samples[index] = sample;
  else samples.push(sample);
  state.workspace.kits.samples = samples;
  state.workspace.kits.synthTracks = (Array.isArray(state.workspace.kits.synthTracks) ? state.workspace.kits.synthTracks : [])
    .filter(id => id !== trackId);
  state.ensureMixerMaps();
  state.ensurePatternRows(state.activePattern);
  state.persist();
  return true;
}

export function removeTrackSample(state, trackId) {
  const track = state.getTrack(trackId);
  if (!track || track.kind !== 'sample') return false;

  // No-synth track: base sample is the track identity. Block removal (Replace base only).
  if (!track.legacyInstrumentId) return false;

  state.workspace.kits.samples = (Array.isArray(state.workspace.kits.samples) ? state.workspace.kits.samples : [])
    .filter(sample => sample.id !== trackId);
  const restoredSynth = track.legacyInstrumentId;
  if (!state.workspace.kits.synthTracks.includes(restoredSynth)) {
    state.workspace.kits.synthTracks.push(restoredSynth);
  }
  state.workspace.kits.trackOrder = (Array.isArray(state.workspace.kits.trackOrder) ? state.workspace.kits.trackOrder : [])
    .map(id => (id === trackId ? restoredSynth : id))
    .filter(Boolean);

  // Track identity changes (sample id -> synth id): move layers and mixer state.
  if (restoredSynth !== trackId) {
    const layers = ensureTrackLayersMap(state);
    if (Array.isArray(layers[trackId]) && !Array.isArray(layers[restoredSynth])) {
      layers[restoredSynth] = layers[trackId];
    }
    delete layers[trackId];

    for (const mapName of ['visibleTracks', 'trackVolumes', 'muted', 'solo']) {
      const map = state.workspace[mapName] || {};
      if (map[trackId] !== undefined && map[restoredSynth] === undefined) {
        map[restoredSynth] = map[trackId];
      }
      delete map[trackId];
    }
  }

  state.ensureMixerMaps();
  state.ensurePatternRows(state.activePattern);
  state.persist();
  return true;
}

export function clearKitSamples(state) {
  state.workspace.kits = createDefaultKits();
  state.resetMixerMaps();
  state.ensurePatternRows(state.activePattern);
  state.persist();
}

export function addTrackLayer(state, trackId, metadata) {
  const track = state.getTrack(trackId);
  if (!track) return { ok: false, reason: 'track_not_found' };
  const layers = getLayers(state, trackId);
  if (layers.length >= MAX_TRACK_LAYERS) return { ok: false, reason: 'limit' };
  if (!metadata || typeof metadata.data !== 'string' || !metadata.data.startsWith('data:')) {
    return { ok: false, reason: 'invalid_sample' };
  }

  const sampleId = typeof metadata.id === 'string' && metadata.id ? metadata.id : createId('smp');
  const existingIds = new Set((Array.isArray(state.workspace.kits.samples) ? state.workspace.kits.samples : []).map(s => s.id));
  // Trust explicit fresh id; if it collides (unlikely), generate a new one and keep it consistent.
  const finalId = existingIds.has(sampleId) ? createId('smp') : sampleId;
  const sample = normalizeSample({ ...metadata, id: finalId, isLayerAsset: true }, new Set(), finalId);
  if (!sample) return { ok: false, reason: 'invalid_sample' };
  sample.isLayerAsset = true;

  const nextLayers = layers.concat([{
    id: createId('lyr'),
    sampleId: sample.id,
    gain: DEFAULT_LAYER_GAIN,
    muted: false,
  }]);
  state.workspace.kits.samples = (Array.isArray(state.workspace.kits.samples) ? state.workspace.kits.samples : [])
    .concat([sample]);
  setLayers(state, trackId, nextLayers);
  state.persist();
  return { ok: true, layer: { ...nextLayers[nextLayers.length - 1] }, sample: { ...sample } };
}

export function removeTrackLayer(state, trackId, layerId) {
  const layers = getLayers(state, trackId);
  const next = layers.filter(layer => layer.id !== layerId);
  if (next.length === layers.length) return false;
  setLayers(state, trackId, next);
  pruneOrphanLayerAssets(state);
  state.persist();
  return true;
}

export function setTrackLayerGain(state, trackId, layerId, gain) {
  const layers = getLayers(state, trackId);
  const numeric = Math.round(Number(gain));
  const nextGain = Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : DEFAULT_LAYER_GAIN;
  let changed = false;
  const next = layers.map(layer => {
    if (layer.id !== layerId) return layer;
    changed = true;
    return { ...layer, gain: nextGain };
  });
  if (!changed) return null;
  setLayers(state, trackId, next);
  state.persist();
  return nextGain;
}

export function toggleTrackLayerMute(state, trackId, layerId) {
  const layers = getLayers(state, trackId);
  let muted = null;
  const next = layers.map(layer => {
    if (layer.id !== layerId) return layer;
    muted = !Boolean(layer.muted);
    return { ...layer, muted };
  });
  if (muted === null) return null;
  setLayers(state, trackId, next);
  state.persist();
  return muted;
}

export function captureKitsState(state) {
  return cloneKitsState(state.workspace);
}

export function restoreKitsState(state, snapshot) {
  if (!snapshot || !snapshot.kits) return false;
  const restored = cloneKitsState({ ...state.workspace, ...snapshot });
  state.workspace.kits = restored.kits;
  state.workspace.visibleTracks = restored.visibleTracks;
  state.workspace.trackVolumes = restored.trackVolumes;
  state.workspace.muted = restored.muted;
  state.workspace.solo = restored.solo;
  state.ensureMixerMaps();
  state.ensurePatternRows(state.activePattern);
  state.persist();
  return true;
}
