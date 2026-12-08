import { DEFAULT_TRACK_VOLUME } from './workspace-model.js';

export function initTrackMaps(state, trackId) {
  if (state.workspace.visibleTracks[trackId] === undefined) state.workspace.visibleTracks[trackId] = true;
  if (state.workspace.trackVolumes[trackId] === undefined) {
    state.workspace.trackVolumes[trackId] = DEFAULT_TRACK_VOLUME;
  }
  if (state.workspace.muted[trackId] === undefined) state.workspace.muted[trackId] = false;
  if (state.workspace.solo[trackId] === undefined) state.workspace.solo[trackId] = false;
}

export function ensureTrackOrder(state) {
  const kits = state.workspace.kits;
  const samples = (Array.isArray(kits.samples) ? kits.samples : [])
    .filter(sample => sample && sample.isLayerAsset !== true);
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

export function moveTrack(state, trackId, targetId, insertAfter = false) {
  const order = ensureTrackOrder(state);
  const sourceIndex = order.indexOf(trackId);
  if (sourceIndex < 0 || trackId === targetId || !order.includes(targetId)) return false;

  order.splice(sourceIndex, 1);
  const targetIndex = order.indexOf(targetId);
  if (targetIndex < 0) return false;
  order.splice(targetIndex + (insertAfter ? 1 : 0), 0, trackId);
  state.workspace.kits.trackOrder = order;
  state.persist();
  return true;
}

export function ensureMixerMaps(state) {
  ensureTrackOrder(state);
  const validIds = new Set(state.trackIds);
  const maps = [
    state.workspace.visibleTracks,
    state.workspace.trackVolumes,
    state.workspace.muted,
    state.workspace.solo,
  ];
  for (const map of maps) {
    for (const key of Object.keys(map)) {
      if (!validIds.has(key)) delete map[key];
    }
  }
  for (const trackId of validIds) initTrackMaps(state, trackId);
}

export function resetMixerMaps(state) {
  state.workspace.visibleTracks = {};
  state.workspace.trackVolumes = {};
  state.workspace.muted = {};
  state.workspace.solo = {};
  ensureMixerMaps(state);
}
