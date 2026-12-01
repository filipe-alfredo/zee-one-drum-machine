import { buildEmptyGrid, getStepCountForSig } from '../sequencer/pattern.js';
import {
  KITS_VERSION,
  cloneKitsState,
  createDefaultKits,
  normalizeSample,
  uniqueLabels,
} from './workspace-model.js';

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
  const samples = state.workspace.kits.samples.slice();
  const index = samples.findIndex(item => item.id === trackId);
  if (index >= 0) samples[index] = sample;
  else samples.push(sample);
  state.workspace.kits.samples = samples;
  state.workspace.kits.synthTracks = state.workspace.kits.synthTracks.filter(id => id !== trackId);
  state.ensureMixerMaps();
  state.ensurePatternRows(state.activePattern);
  state.persist();
  return true;
}

export function removeTrackSample(state, trackId) {
  const track = state.getTrack(trackId);
  if (!track || track.kind !== 'sample') return false;

  state.workspace.kits.samples = state.workspace.kits.samples.filter(sample => sample.id !== trackId);
  const restoredSynth = track.legacyInstrumentId
    && !state.workspace.kits.synthTracks.includes(track.legacyInstrumentId)
    ? track.legacyInstrumentId
    : null;
  if (restoredSynth) state.workspace.kits.synthTracks.push(restoredSynth);
  state.workspace.kits.trackOrder = (state.workspace.kits.trackOrder || [])
    .map(id => (id === trackId ? restoredSynth : id))
    .filter(Boolean);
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
