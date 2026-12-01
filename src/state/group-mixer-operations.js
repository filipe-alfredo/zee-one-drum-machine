import { clampVolume, createId } from '../utils/helpers.js';
import { DEFAULT_GLOBAL_VOLUME, DEFAULT_TRACK_VOLUME } from './workspace-model.js';

export function setGlobalVolume(state, value) {
  const volume = clampVolume(value, DEFAULT_GLOBAL_VOLUME);
  state.workspace.globalVolume = volume;
  state.persist();
  return volume;
}

export function setTrackVolume(state, trackId, value) {
  if (!state.getTrack(trackId)) return null;
  const volume = clampVolume(value, DEFAULT_TRACK_VOLUME);
  state.initTrackMaps(trackId);
  state.workspace.trackVolumes[trackId] = volume;
  state.persist();
  return volume;
}

export function getGlobalVolume(state) {
  return clampVolume(state.workspace.globalVolume, DEFAULT_GLOBAL_VOLUME);
}

export function getTrackVolume(state, trackId) {
  return clampVolume(state.workspace.trackVolumes[trackId], DEFAULT_TRACK_VOLUME);
}

export function toggleMute(state, trackId) {
  state.workspace.muted[trackId] = !state.workspace.muted[trackId];
  state.persist();
  return state.workspace.muted[trackId];
}

export function toggleSolo(state, trackId) {
  state.workspace.solo[trackId] = !state.workspace.solo[trackId];
  state.persist();
  return state.workspace.solo[trackId];
}

export function setTrackVisible(state, trackId, visible) {
  state.workspace.visibleTracks[trackId] = Boolean(visible);
  state.persist();
}

export function applyVisibilityPreset(state, requestedIds) {
  const requested = new Set(Array.isArray(requestedIds) ? requestedIds : []);
  for (const track of state.tracks) {
    state.workspace.visibleTracks[track.id] =
      requested.has(track.id) || requested.has(track.legacyInstrumentId);
  }
  state.persist();
}

export function replaceVisibility(state, visibilityMap) {
  const source = visibilityMap || {};
  for (const track of state.tracks) {
    const fallbackKey = track.legacyInstrumentId || track.patternKey;
    const value = source[track.id] !== undefined ? source[track.id] : source[fallbackKey];
    state.workspace.visibleTracks[track.id] = Boolean(value);
  }
  state.persist();
}

export function setShowHiddenGroups(state, value) {
  state.workspace.showHiddenGroups = Boolean(value);
  state.persist();
}

export function toggleGroupCollapsed(state, groupId) {
  const group = state.getGroup(groupId);
  if (!group) return null;
  group.collapsed = !group.collapsed;
  state.persist();
  return group;
}

export function toggleGroupHidden(state, groupId) {
  const group = state.getGroup(groupId);
  if (!group) return null;
  group.hidden = !group.hidden;
  state.persist();
  return group;
}

export function addGroup(state, name) {
  const group = {
    id: createId('grp'),
    name,
    collapsed: false,
    hidden: false,
    isFactory: false,
  };
  state.workspace.groups.push(group);
  state.persist();
  return group;
}

export function renameGroup(state, groupId, name) {
  const group = state.getGroup(groupId);
  if (!group) return null;
  group.name = name;
  state.persist();
  return group;
}

export function deleteGroup(state, groupId) {
  const group = state.getGroup(groupId);
  if (!group) return null;

  let fallbackGroup = state.workspace.groups.find(item => item.id !== groupId);
  if (!fallbackGroup) {
    fallbackGroup = {
      id: createId('grp'),
      name: 'Default',
      collapsed: false,
      hidden: false,
      isFactory: true,
    };
    state.workspace.groups.push(fallbackGroup);
  }

  for (const pattern of state.workspace.patterns) {
    if (pattern.groupId === groupId) pattern.groupId = fallbackGroup.id;
  }

  state.workspace.groups = state.workspace.groups.filter(item => item.id !== groupId);
  state.persist();
  return { deleted: group, fallback: fallbackGroup };
}
