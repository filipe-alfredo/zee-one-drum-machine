import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AppState,
  createDefaultKits,
  createDefaultWorkspace,
  normalizeWorkspace,
} from '../src/state/app-state.js';
import { INSTRUMENTS } from '../src/kits/instruments.js';
import {
  createDefaultArrangement,
  getArrangementBeats,
  getBlockAtBeat,
} from '../src/sequencer/arrangement.js';

test('default workspace matches the shipped application', () => {
  const workspace = createDefaultWorkspace();
  assert.equal(workspace.patterns.length, 24);
  assert.equal(workspace.groups.length, 2);
  assert.equal(workspace.activePatternId, 'pat_rock_1');
  assert.equal(Object.keys(workspace.visibleTracks).length, INSTRUMENTS.length);
  assert.equal(workspace.patterns[0].name, 'Reggae Rockers');
  assert.equal(workspace.patterns.find(pattern => pattern.id === 'pat_rock_1').bpm, 100);
  assert.deepEqual(workspace.kits, createDefaultKits());
  for (const pattern of workspace.patterns) {
    assert.equal(pattern.swing, 0);
    assert.equal(pattern.humanize, 0);
  }
});

test('BPM is clamped to the existing 40–240 range', () => {
  const state = new AppState();
  assert.equal(state.setBpm(10), 40);
  assert.equal(state.setBpm(999), 240);
  assert.equal(state.setBpm('not a number'), 100);
  assert.equal(state.activePattern.bpm, 100);
});

test('changing time signature resizes the active grid', () => {
  const state = new AppState();
  state.selectPattern('pat_rock_1');
  const result = state.setTimeSignature('3/4');
  assert.deepEqual(result, { timeSignature: '3/4', totalSteps: 12 });
  assert.equal(state.totalSteps, 12);
  assert.equal(state.activePattern.grid.kick.length, 12);
  assert.equal(state.activePattern.grid.kick[8], true);
});

test('fixed time signatures resize the grid and invalid values fall back to 4/4', () => {
  const state = new AppState();
  state.selectPattern('pat_rock_1');
  assert.deepEqual(state.setTimeSignature('6/4'), { timeSignature: '6/4', totalSteps: 24 });
  assert.equal(state.activePattern.grid.kick.length, 24);
  assert.equal(state.activePattern.grid.kick[8], true);

  assert.deepEqual(state.setTimeSignature('2/4'), { timeSignature: '2/4', totalSteps: 8 });
  assert.equal(state.totalSteps, 8);
  assert.equal(state.activePattern.grid.kick.length, 8);

  assert.deepEqual(state.setTimeSignature('12/4'), { timeSignature: '12/4', totalSteps: 48 });
  assert.equal(state.totalSteps, 48);
  assert.equal(state.activePattern.grid.kick.length, 48);

  assert.deepEqual(state.setTimeSignature('7/8'), { timeSignature: '4/4', totalSteps: 16 });
  assert.equal(state.activePattern.timeSignature, '4/4');
  assert.equal(state.activePattern.grid.kick.length, 16);
});

test('pattern CRUD keeps the active pattern valid', () => {
  const state = new AppState();
  const group = state.addGroup('Ideas');
  const created = state.addPattern({ name: 'New Beat', groupId: group.id, bpm: 128 });
  assert.equal(created.bpm, 128);
  assert.equal(state.getGroup(group.id).collapsed, false);

  state.updatePattern(created.id, { name: 'Renamed', groupId: 'grp_default' });
  assert.equal(state.getPattern(created.id).name, 'Renamed');
  assert.equal(state.getPattern(created.id).groupId, 'grp_default');

  const copy = state.duplicatePattern(created.id);
  assert.equal(copy.name, 'Renamed (Copy)');
  assert.notEqual(copy.id, created.id);
  copy.grid.kick[0] = !copy.grid.kick[0];
  assert.notDeepEqual(copy.grid.kick, state.getPattern(created.id).grid.kick);

  state.selectPattern(created.id);
  assert.equal(state.deletePattern(created.id).id, created.id);
  assert.notEqual(state.workspace.activePatternId, created.id);

  const last = state.workspace.patterns[0];
  state.workspace.patterns = [last];
  assert.equal(state.deletePattern(last.id), null);
});

test('restoring the active factory pattern leaves the kit and grid list untouched', () => {
  const state = new AppState();
  const factoryPattern = createDefaultWorkspace().patterns.find(item => item.id === 'pat_rock_1');
  state.clearPattern('pat_rock_1');
  state.setBpm(177);
  state.setTimeSignature('3/4');

  const kitsBefore = JSON.parse(JSON.stringify(state.workspace.kits));
  const visibilityBefore = { ...state.workspace.visibleTracks };
  const orderBefore = [...state.workspace.kits.trackOrder];
  const result = state.restoreActiveFactoryPattern();

  assert.equal(result.restored, 1);
  assert.equal(state.activePattern.bpm, factoryPattern.bpm);
  assert.equal(state.activePattern.timeSignature, factoryPattern.timeSignature);
  assert.deepEqual(state.activePattern.grid.kick, factoryPattern.grid.kick);
  assert.deepEqual(state.activePattern.grid.snare, factoryPattern.grid.snare);
  assert.deepEqual(state.workspace.kits, kitsBefore);
  assert.deepEqual(state.workspace.visibleTracks, visibilityBefore);
  assert.deepEqual(state.workspace.kits.trackOrder, orderBefore);
  assert.equal(state.workspace.activePatternId, 'pat_rock_1');

  assert.equal(state.restorePatternState(result.snapshot), true);
  assert.equal(state.activePattern.bpm, 177);
  assert.equal(state.activePattern.timeSignature, '3/4');
  assert.equal(state.activePattern.grid.kick.length, 12);
  assert.equal(state.activePattern.grid.kick.some(Boolean), false);
});

test('factory restore is ignored for custom patterns', () => {
  const state = new AppState();
  const group = state.addGroup('Ideas');
  const custom = state.addPattern({ name: 'Mine', groupId: group.id, bpm: 128 });
  state.selectPattern(custom.id);
  const gridBefore = JSON.parse(JSON.stringify(custom.grid));

  assert.equal(state.isFactoryPattern(custom.id), false);
  assert.deepEqual(state.restoreActiveFactoryPattern(), { restored: 0, snapshot: null });
  assert.equal(state.activePattern.id, custom.id);
  assert.equal(state.activePattern.bpm, 128);
  assert.deepEqual(state.activePattern.grid, gridBefore);
});

test('factory restore keeps imported kit rows without adding synth tracks', () => {
  const state = new AppState();
  state.replaceKitSamples([{
    id: 'smp_mystery',
    instrumentId: '',
    label: 'mystery',
    data: 'data:audio/wav;base64,AAAA',
  }]);
  const kitsBefore = JSON.parse(JSON.stringify(state.workspace.kits));
  const visibilityBefore = { ...state.workspace.visibleTracks };

  assert.equal(state.restoreActiveFactoryPattern().restored, 1);
  assert.equal(state.tracks.length, 1);
  assert.deepEqual(state.workspace.kits, kitsBefore);
  assert.deepEqual(state.workspace.visibleTracks, visibilityBefore);
  assert.equal(state.activePattern.grid.kick[0], true);
  assert.ok(Array.isArray(state.activePattern.grid.smp_mystery));
  assert.equal(state.activePattern.grid.smp_mystery.some(Boolean), false);
});

test('visibility presets, mutes, solos, and volumes update independently', () => {
  const state = new AppState();
  state.applyVisibilityPreset(['kick', 'snare']);
  assert.equal(state.workspace.visibleTracks.kick, true);
  assert.equal(state.workspace.visibleTracks.snare, true);
  assert.equal(state.workspace.visibleTracks.close_hat, false);
  assert.equal(state.visibleInstruments.length, 2);

  const previous = { ...state.workspace.visibleTracks };
  state.applyVisibilityPreset([]);
  assert.equal(state.visibleInstruments.length, 0);
  state.replaceVisibility(previous);
  assert.equal(state.visibleInstruments.length, 2);

  assert.equal(state.toggleMute('kick'), true);
  assert.equal(state.toggleSolo('snare'), true);
  assert.equal(state.setTrackVolume('kick', 0.5), 0.5);
  assert.equal(state.setStep('snare', 4, true), true);
  assert.equal(state.activePattern.grid.snare[4], true);
});

test('invalid workspaces are rejected and valid ones normalized', () => {
  assert.equal(normalizeWorkspace(null), null);
  assert.equal(normalizeWorkspace({ groups: [], patterns: [] }), null);

  const normalized = normalizeWorkspace({
    groups: [{ id: 'g1', name: 'Custom' }],
    patterns: [{
      id: 'p1',
      groupId: 'missing',
      name: 'One',
      bpm: 9999,
      timeSignature: '9/9',
      grid: { kick: [true] },
    }],
    activePatternId: 'missing',
    trackVolumes: { kick: 999 },
  });
  assert.ok(normalized);
  assert.equal(normalized.groups[0].id, 'g1');
  assert.equal(normalized.patterns[0].groupId, 'g1');
  assert.equal(normalized.patterns[0].bpm, 240);
  assert.equal(normalized.patterns[0].timeSignature, '4/4');
  assert.equal(normalized.patterns[0].grid.kick.length, 16);
  assert.equal(normalized.patterns[0].swing, 0);
  assert.equal(normalized.patterns[0].humanize, 0);
  assert.equal(normalized.activePatternId, 'p1');
  assert.equal(normalized.trackVolumes.kick, 1);
});

test('workspace normalization keeps valid samples and drops invalid kit data', () => {
  const data = createDefaultWorkspace();
  data.kits = {
    version: 1,
    samples: [
      {
        id: 'smp_1',
        instrumentId: 'snare',
        label: 'snare 1',
        fileName: 'snare 1.wav',
        path: '../../unsafe/snare.wav',
        kitId: 'demo-kit',
        kitName: 'Demo Kit',
        mimeType: 'audio/wav',
        data: 'data:audio/wav;base64,AAAA',
      },
      { id: 'smp_2', instrumentId: 'not_a_track', data: 'not-a-data-url' },
      { data: 'data:audio/mpeg;base64,AAAA' },
    ],
    active: { snare: 'smp_1', kick: 'smp_missing', not_a_track: 'smp_1' },
  };

  const normalized = normalizeWorkspace(data);
  assert.equal(normalized.kits.samples.length, 2);
  assert.equal(normalized.kits.samples[0].path, 'unsafe/snare.wav');
  assert.equal(normalized.kits.samples[0].instrumentId, 'snare');
  assert.equal(normalized.kits.samples[1].instrumentId, '');
  assert.equal(normalized.kits.samples[1].mimeType, 'application/octet-stream');
  assert.deepEqual(normalized.kits.active, {});
  // Legacy workspaces keep a synth row for instruments without samples.
  assert.equal(normalized.kits.synthTracks.includes('snare'), false);
  assert.equal(normalized.kits.synthTracks.includes('kick'), true);

  assert.deepEqual(normalizeWorkspace({ ...createDefaultWorkspace(), kits: 'broken' }).kits, createDefaultKits());
});

test('import replaces the kit, clears the active pattern, and suffixes duplicate names', () => {
  const state = new AppState();
  state.setStep('kick', 0, true);
  assert.equal(state.activePattern.grid.kick[0], true);

  const base = {
    data: 'data:audio/wav;base64,AAAA',
    mimeType: 'audio/wav',
    fileName: 'snare.wav',
    path: 'kits/demo-kit/snare.wav',
    kitId: 'demo-kit',
    kitName: 'Demo Kit',
  };

  const result = state.replaceKitSamples([
    { ...base, id: 'smp_one', instrumentId: 'snare', label: 'snare 1' },
    { ...base, id: 'smp_two', instrumentId: 'snare', label: 'snare 1' },
  ]);

  assert.equal(result.samples.length, 2);
  assert.deepEqual(result.samples.map(sample => sample.label), ['snare 1', 'snare 1 (2)']);
  assert.equal(state.workspace.kits.samples.length, 2);
  assert.equal(state.workspace.kits.synthTracks.length, 0);
  assert.deepEqual(state.tracks.map(track => track.patternKey), ['snare', 'smp_two']);
  assert.equal(state.tracks[0].name, 'snare 1');
  assert.equal(state.tracks[1].name, 'snare 1 (2)');

  assert.equal(state.activePattern.grid.kick, undefined);
  assert.equal(state.activePattern.grid.snare[0], false);
  assert.equal(state.activePattern.grid.smp_two.every(value => value === false), true);

  assert.equal(state.setTrackSample('smp_two', {
    ...base,
    fileName: 'replacement.wav',
    data: 'data:audio/mpeg;base64,BBBB',
  }), true);
  assert.equal(state.workspace.kits.samples.find(sample => sample.id === 'smp_two').fileName, 'replacement.wav');

  state.clearKitSamples();
  assert.deepEqual(state.workspace.kits, createDefaultKits());
  assert.equal(state.tracks.length, INSTRUMENTS.length);
});

test('kit snapshots restore samples, synth rows and mixer maps for Undo', () => {
  const state = new AppState();
  const data = 'data:audio/wav;base64,AAAA';
  state.replaceKitSamples([
    { id: 'smp_kick', instrumentId: 'kick', label: 'kick 1', data },
    { id: 'smp_snare', instrumentId: 'snare', label: 'snare 1', data },
  ]);
  state.setTrackVolume('smp_kick', 0.4);
  state.setTrackVisible('smp_snare', false);
  const snapshot = state.captureKitsState();

  assert.equal(state.removeTrackSample('smp_kick'), true);
  assert.equal(state.removeTrackSample('smp_snare'), true);
  assert.deepEqual(state.trackIds.sort(), ['kick', 'snare']);
  assert.deepEqual(state.workspace.kits.samples, []);

  assert.equal(state.restoreKitsState(snapshot), true);
  assert.deepEqual(state.trackIds, ['smp_kick', 'smp_snare']);
  assert.equal(state.getTrackVolume('smp_kick'), 0.4);
  assert.equal(state.workspace.visibleTracks.smp_snare, false);
  assert.equal(state.workspace.kits.samples[0].data, data);

  state.clearKitSamples();
  state.restoreKitsState(snapshot);
  assert.equal(state.tracks.length, 2);
});

test('selecting a factory pattern restores only the missing synth tracks', () => {
  const state = new AppState();
  state.replaceKitSamples([{
    id: 'smp_snare',
    instrumentId: 'snare',
    label: 'snare 1',
    data: 'data:audio/wav;base64,AAAA',
    mimeType: 'audio/wav',
  }]);
  assert.equal(state.tracks.length, 1);

  state.selectPattern('pat_rock_2');
  const names = state.tracks.map(track => track.name);
  assert.deepEqual(names, ['snare 1', 'Kick', 'Close Hat']);
  assert.deepEqual(state.workspace.kits.synthTracks, ['kick', 'close_hat']);
  assert.equal(state.workspace.visibleTracks.kick, true);
  assert.equal(state.activePattern.grid.kick[0], true);
  assert.equal(state.activePattern.grid.snare[4], true);
});

test('master and per-track volumes are stored, clamped, and normalized', () => {
  const state = new AppState();
  assert.equal(state.getGlobalVolume(), 0.85);
  assert.equal(state.getTrackVolume('kick'), 1);
  assert.equal(state.setGlobalVolume('0.5'), 0.5);
  assert.equal(state.setTrackVolume('kick', 0.25), 0.25);
  assert.equal(state.setTrackVolume('snare', 12), 1);
  assert.equal(state.setTrackVolume('missing', 0.5), null);

  const data = createDefaultWorkspace();
  data.globalVolume = -4;
  data.trackVolumes = { kick: 0.4, snare: 'not-a-number' };
  data.visibleTracks = { kick: false };
  const normalized = normalizeWorkspace(data);
  assert.equal(normalized.globalVolume, 0);
  assert.equal(normalized.trackVolumes.kick, 0.4);
  assert.equal(normalized.trackVolumes.snare, 1);
  assert.equal(normalized.visibleTracks.kick, false);
});

test('importing a kit resets track volumes but keeps the master volume', () => {
  const state = new AppState();
  state.setTrackVolume('kick', 0.2);
  state.setGlobalVolume(0.6);

  state.replaceKitSamples([{
    id: 'smp_one',
    instrumentId: 'kick',
    label: 'kick sample',
    data: 'data:audio/wav;base64,AAAA',
  }]);

  assert.equal(state.getTrackVolume('smp_one'), 1);
  assert.equal(state.getGlobalVolume(), 0.6);
});

test('selecting a pattern reports hidden tracks without changing visibility', () => {
  const state = new AppState();
  state.applyVisibilityPreset(['snare']);
  const pattern = state.getPattern('pat_rock_1');

  const hidden = state.getHiddenTracksForPattern(pattern);
  assert.ok(hidden.some(track => track.id === 'kick'));
  assert.equal(hidden.some(track => track.id === 'snare'), false);

  state.selectPattern('pat_rock_1');
  assert.equal(state.workspace.visibleTracks.kick, false);
  assert.equal(state.setTracksVisible(hidden.map(track => track.id), true), true);
  assert.equal(state.workspace.visibleTracks.kick, true);
  assert.equal(state.getHiddenTracksForPattern(pattern).length, 0);
});

test('persist notifies the file controller without touching browser storage', () => {
  let notifications = 0;
  const state = new AppState({ onPersist: () => { notifications += 1; } });
  state.setBpm(175);
  state.toggleMute('snare');
  assert.equal(notifications, 2);
  assert.equal(state.persist(), true);
  assert.equal(notifications, 3);
  assert.equal(state.activePattern.bpm, 175);
});

test('a new AppState always starts from the factory workspace', () => {
  const first = new AppState();
  first.setBpm(175);
  first.setStep('kick', 15, true);

  const second = new AppState();
  assert.equal(second.activePattern.bpm, 100);
  assert.equal(second.activePattern.grid.kick[15], false);
});

test('the loop grid is exported with the workspace and survives normalization', () => {
  const state = new AppState();
  assert.deepEqual(state.arrangement, createDefaultArrangement());

  state.setLoopEnabled(true);
  const rows = state.addLoopRows(['pat_rock_1', 'pat_mathcore']);
  assert.equal(rows.length, 2);
  assert.equal(state.setLoopRowBpm(rows[0].id, 150), 150);
  const painted = state.toggleLoopBlock(rows[0].id, 3);
  assert.ok(painted);
  assert.equal(getArrangementBeats(state.arrangement), 7);

  const saved = JSON.parse(JSON.stringify(state.getExportData()));
  assert.equal(saved.arrangement.enabled, true);
  assert.equal(Object.prototype.hasOwnProperty.call(saved.arrangement, 'bpm'), false);
  assert.deepEqual(saved.arrangement.rows.map(row => [
    row.patternId, row.bpm, row.blocks.length,
  ]), [['pat_rock_1', 150, 1], ['pat_mathcore', 158, 0]]);

  const normalized = normalizeWorkspace(saved);
  assert.deepEqual(normalized.arrangement, saved.arrangement);
});

test('loop row and cell CRUD notifies persistence and unlinks deleted patterns', () => {
  let notifications = 0;
  const state = new AppState({ onPersist: () => { notifications += 1; } });

  const first = state.addLoopRow('pat_rock_1');
  assert.ok(first);
  assert.equal(notifications, 1);
  assert.equal(state.addLoopRow('missing'), null);
  assert.equal(state.addLoopRows(['missing', 'pat_rock_2']).length, 1);
  assert.equal(notifications, 2);

  const painted = state.toggleLoopBlock(first.id, 1);
  assert.ok(painted);
  assert.equal(getBlockAtBeat(first, 1).id, painted.block.id);
  assert.equal(notifications, 3);
  assert.equal(state.toggleLoopBlock(first.id, 2).action, 'removed');
  assert.equal(notifications, 4);

  assert.equal(state.clearLoopBlocks(), false);
  assert.ok(state.toggleLoopBlock(first.id, 8));
  assert.equal(state.clearLoopBlocks(), true);
  assert.equal(state.arrangement.rows.length, 2);

  assert.equal(state.deletePattern('pat_rock_1').id, 'pat_rock_1');
  assert.equal(state.arrangement.rows.some(row => row.id === first.id), false);

  assert.equal(state.removeLoopRow(state.arrangement.rows[0].id), true);
  assert.equal(state.addLoopRow('pat_ska_1').patternId, 'pat_ska_1');
  assert.equal(state.clearLoopRows(), true);
  assert.equal(state.arrangement.rows.length, 0);
  assert.ok(notifications > 5);
});

test('grid rows can be reordered and the order travels in the workspace', () => {
  const state = new AppState();
  const ids = state.trackIds.slice();
  const snapshot = state.captureKitsState();
  const expected = ids.slice(1, 3).concat([ids[0]], ids.slice(3));

  assert.equal(state.moveTrack(ids[0], ids[2], true), true);
  assert.deepEqual(state.trackIds, expected);
  assert.deepEqual(state.workspace.kits.trackOrder, expected);

  const normalized = normalizeWorkspace(state.getExportData());
  assert.deepEqual(normalized.kits.trackOrder, expected);
  assert.deepEqual(
    normalized.patterns[0].grid.kick,
    state.workspace.patterns[0].grid.kick,
  );

  assert.equal(state.restoreKitsState(snapshot), true);
  assert.deepEqual(state.trackIds, ids);
  assert.equal(state.moveTrack('missing', ids[1]), false);
  assert.equal(state.moveTrack(ids[0], ids[0]), false);
});

test('row order keeps samples and synths interleaved and drops unknown ids', () => {
  const state = new AppState();
  state.replaceKitSamples([{
    id: 'smp_kick',
    instrumentId: 'kick',
    label: 'kick 1',
    data: 'data:audio/wav;base64,AAAA',
  }]);
  state.selectPattern('pat_rock_2');

  assert.equal(state.moveTrack('close_hat', 'smp_kick', true), true);
  assert.deepEqual(state.trackIds.slice(0, 3), ['smp_kick', 'close_hat', 'snare']);

  state.workspace.kits.trackOrder.push('unknown_track');
  const normalized = normalizeWorkspace(state.getExportData());
  assert.equal(normalized.kits.trackOrder.includes('unknown_track'), false);
  assert.deepEqual(normalized.kits.trackOrder.slice(0, 3), ['smp_kick', 'close_hat', 'snare']);
});

test('legacy workspaces without row order keep the samples-first layout', () => {
  const legacy = createDefaultWorkspace();
  delete legacy.kits.trackOrder;
  legacy.kits.version = 1;
  legacy.kits.samples = [{
    id: 'smp_snare',
    instrumentId: 'snare',
    label: 'snare 1',
    fileName: 'snare.wav',
    path: 'samples/snare.wav',
    kitId: 'imported',
    kitName: 'Imported Kit',
    mimeType: 'audio/wav',
    data: 'data:audio/wav;base64,AAAA',
  }];

  const normalized = normalizeWorkspace(legacy);
  assert.equal(normalized.kits.trackOrder[0], 'smp_snare');
  assert.equal(normalized.kits.trackOrder.includes('snare'), false);
});

test('default kits include empty trackLayers (v3 compat)', () => {
  const kits = createDefaultKits();
  assert.equal(kits.version, 3);
  assert.deepEqual(kits.trackLayers, {});
});

test('normalizeWorkspace defaults missing trackLayers and keeps old workspaces valid', () => {
  const data = createDefaultWorkspace();
  delete data.kits.trackLayers;
  data.kits.version = 2;
  const normalized = normalizeWorkspace(data);
  assert.ok(normalized);
  assert.deepEqual(normalized.kits.trackLayers, {});
  assert.equal(normalized.kits.version, 3);
});

test('track layers normalize: drops invalid refs, clamps gain, caps at 3', () => {
  const data = createDefaultWorkspace();
  data.kits.samples.push({
    id: 'smp_base',
    instrumentId: 'snare',
    label: 'snare',
    fileName: 'snare.wav',
    path: 'samples/snare.wav',
    kitId: 'k1',
    kitName: 'K1',
    mimeType: 'audio/wav',
    data: 'data:audio/wav;base64,AAAA',
  });
  data.kits.trackOrder = ['smp_base', ...data.kits.trackOrder.filter(id => id !== 'snare')];
  data.kits.synthTracks = data.kits.synthTracks.filter(id => id !== 'snare');
  data.kits.samples.push({
    id: 'lyr_s1',
    instrumentId: '',
    label: 'layer1',
    fileName: 'l1.wav',
    path: 'samples/l1.wav',
    kitId: 'k1',
    kitName: 'K1',
    mimeType: 'audio/wav',
    data: 'data:audio/wav;base64,BBBB',
    isLayerAsset: true,
  });
  data.kits.samples.push({
    id: 'lyr_s2',
    instrumentId: '',
    label: 'layer2',
    fileName: 'l2.wav',
    path: 'samples/l2.wav',
    kitId: 'k1',
    kitName: 'K1',
    mimeType: 'audio/wav',
    data: 'data:audio/wav;base64,CCCC',
    isLayerAsset: true,
  });
  data.kits.trackLayers = {
    smp_base: [
      { id: 'lyr_1', sampleId: 'lyr_s1', gain: 120, muted: false },
      { id: 'lyr_2', sampleId: 'lyr_s2', gain: -5, muted: 1 },
      { id: 'lyr_3', sampleId: 'missing', gain: 50, muted: false },
      { id: 'lyr_4', sampleId: 'lyr_s1', gain: 50, muted: false },
      { id: 'lyr_5', sampleId: 'lyr_s1', gain: 50, muted: false },
    ],
    unknown_track: [{ id: 'x', sampleId: 'lyr_s1', gain: 50, muted: false }],
  };

  const normalized = normalizeWorkspace(data);
  assert.ok(normalized);
  const layers = normalized.kits.trackLayers.smp_base;
  assert.equal(Array.isArray(layers), true);
  assert.equal(layers.length, 3); // missing dropped, capped to 3
  assert.deepEqual(layers.map(l => l.sampleId), ['lyr_s1', 'lyr_s2', 'lyr_s1']);
  assert.equal(layers[0].gain, 100);
  assert.equal(layers[1].gain, 0);
  assert.equal(layers[1].muted, true);
  assert.equal(normalized.kits.trackLayers.unknown_track, undefined);
  // layer assets kept only when referenced
  assert.ok(normalized.kits.samples.some(s => s.id === 'lyr_s1' && s.isLayerAsset === true));
  assert.ok(normalized.kits.samples.some(s => s.id === 'lyr_s2' && s.isLayerAsset === true));
  // no ghost tracks created from layer assets
  assert.equal(normalized.kits.trackOrder.includes('lyr_s1'), false);
});

test('add/remove/mute/gain track layers and enforce cap', () => {
  const state = new AppState();
  state.selectPattern('pat_rock_1');
  const trackId = 'kick';

  const l1 = state.addTrackLayer(trackId, { id: 's1', data: 'data:audio/wav;base64,AAAA', label: 'L1', fileName: 'l1.wav' });
  const l2 = state.addTrackLayer(trackId, { id: 's2', data: 'data:audio/wav;base64,BBBB', label: 'L2', fileName: 'l2.wav' });
  const l3 = state.addTrackLayer(trackId, { id: 's3', data: 'data:audio/wav;base64,CCCC', label: 'L3', fileName: 'l3.wav' });
  const l4 = state.addTrackLayer(trackId, { id: 's4', data: 'data:audio/wav;base64,DDDD', label: 'L4', fileName: 'l4.wav' });

  assert.equal(l1.ok, true);
  assert.equal(l2.ok, true);
  assert.equal(l3.ok, true);
  assert.equal(l4.ok, false);
  assert.equal(l4.reason, 'limit');
  assert.equal(state.getTrackLayers(trackId).length, 3);
  assert.equal(state.getTrackSourceCount(trackId), 4);

  const layerId = state.getTrackLayers(trackId)[0].id;
  assert.equal(state.setTrackLayerGain(trackId, layerId, 42), 42);
  assert.equal(state.setTrackLayerGain(trackId, layerId, 999), 100);
  assert.equal(state.setTrackLayerGain(trackId, layerId, -1), 0);
  assert.equal(state.toggleTrackLayerMute(trackId, layerId), true);
  assert.equal(state.toggleTrackLayerMute(trackId, layerId), false);

  assert.equal(state.removeTrackLayer(trackId, layerId), true);
  assert.equal(state.getTrackLayers(trackId).length, 2);
  // orphan layer asset removed
  assert.equal(state.workspace.kits.samples.some(s => s.id === 's1'), false);
  // still present referenced ones
  assert.equal(state.workspace.kits.samples.some(s => s.id === 's2'), true);
});

test('replaceKitSamples clears trackLayers and layer assets', () => {
  const state = new AppState();
  state.addTrackLayer('kick', { id: 's1', data: 'data:audio/wav;base64,AAAA', label: 'L1', fileName: 'l1.wav' });
  assert.equal(state.getTrackLayers('kick').length, 1);

  state.replaceKitSamples([{ id: 'base1', data: 'data:audio/wav;base64,ZZZZ', label: 'Base', fileName: 'base.wav' }]);
  assert.deepEqual(state.workspace.kits.trackLayers, {});
  assert.equal(state.workspace.kits.samples.length, 1);
  assert.equal(state.workspace.kits.samples[0].id, 'base1');
});

test('clearKitSamples resets trackLayers', () => {
  const state = new AppState();
  state.addTrackLayer('kick', { id: 's1', data: 'data:audio/wav;base64,AAAA', label: 'L1', fileName: 'l1.wav' });
  state.clearKitSamples();
  assert.deepEqual(state.workspace.kits.trackLayers, {});
  assert.deepEqual(state.workspace.kits, createDefaultKits());
});

test('setTrackSample preserves layers and removeTrackSample base rules', () => {
  const state = new AppState();
  state.addTrackLayer('kick', { id: 's1', data: 'data:audio/wav;base64,AAAA', label: 'L1', fileName: 'l1.wav' });
  assert.equal(state.getTrackLayers('kick').length, 1);

  // assign base sample on synth track: becomes sample base, keeps layers
  const assigned = state.setTrackSample('kick', { data: 'data:audio/wav;base64,BBBB', fileName: 'kick.wav', label: 'Kick' });
  assert.equal(assigned, true);
  assert.equal(state.getTrack('kick').kind, 'sample');
  assert.equal(state.getTrackLayers('kick').length, 1);

  // remove base on synth-backed sample track: restores synth, keeps layers
  const removed = state.removeTrackSample('kick');
  assert.equal(removed, true);
  assert.equal(state.getTrack('kick').kind, 'synth');
  assert.equal(state.getTrackLayers('kick').length, 1);

  // no-synth sample track: removal blocked (replace base only)
  state.replaceKitSamples([{ id: 'only', instrumentId: '', data: 'data:audio/wav;base64,CCCC', label: 'Only', fileName: 'only.wav' }]);
  state.addTrackLayer('only', { id: 's2', data: 'data:audio/wav;base64,DDDD', label: 'L2', fileName: 'l2.wav' });
  const blocked = state.removeTrackSample('only');
  assert.equal(blocked, false);
  assert.equal(state.getTrack('only').kind, 'sample');
  assert.equal(state.getTrackLayers('only').length, 1);
});

test('removeTrackSample moves layers when sample track id differs from restored synth id', () => {
  const state = new AppState();
  state.replaceKitSamples([{ id: 'smp_sn', instrumentId: 'snare', data: 'data:audio/wav;base64,AAAA', label: 'Snare', fileName: 'snare.wav' }]);
  assert.equal(state.getTrack('smp_sn').legacyInstrumentId, 'snare');

  const added = state.addTrackLayer('smp_sn', { id: 'lyr1', data: 'data:audio/wav;base64,BBBB', label: 'L1', fileName: 'l1.wav' });
  assert.equal(added.ok, true);
  assert.equal(state.getTrackLayers('smp_sn').length, 1);

  const removed = state.removeTrackSample('smp_sn');
  assert.equal(removed, true);
  assert.equal(state.getTrack('snare').kind, 'synth');
  assert.equal(state.getTrackLayers('snare').length, 1);
  assert.equal(state.getTrackLayers('smp_sn').length, 0);
  assert.ok(state.workspace.kits.samples.some(s => s.id === 'lyr1'));
});

test('workspace normalizes and round-trips per-pattern groove fields', () => {
  const data = createDefaultWorkspace();
  data.patterns[0].swing = 58.2;
  data.patterns[0].humanize = 200;
  delete data.patterns[1].swing;
  data.patterns[1].humanize = -4;

  const normalized = normalizeWorkspace(data);
  assert.equal(normalized.patterns[0].swing, 58);
  assert.equal(normalized.patterns[0].humanize, 100);
  assert.equal(normalized.patterns[1].swing, 0);
  assert.equal(normalized.patterns[1].humanize, 0);

  const roundTrip = normalizeWorkspace(JSON.parse(JSON.stringify(normalized)));
  assert.equal(roundTrip.patterns[0].swing, 58);
  assert.equal(roundTrip.patterns[0].humanize, 100);
});

test('new patterns inherit groove and capture/restore/factory-reset keep groove semantics', () => {
  const state = new AppState();
  state.selectPattern('pat_rock_1');
  state.setSwing(54);
  state.setHumanize(15);

  const created = state.addPattern({ name: 'Inherited', groupId: state.workspace.groups[0].id, bpm: 120, timeSignature: '4/4' });
  assert.equal(created.swing, 54);
  assert.equal(created.humanize, 15);

  const copy = state.duplicatePattern('pat_rock_1');
  assert.equal(copy.swing, 54);
  assert.equal(copy.humanize, 15);

  const snapshot = state.capturePatternState('pat_rock_1');
  assert.equal(snapshot.swing, 54);
  assert.equal(snapshot.humanize, 15);
  state.setSwing(0);
  state.setHumanize(0);
  assert.equal(state.restorePatternState(snapshot), true);
  assert.equal(state.activePattern.swing, 54);
  assert.equal(state.activePattern.humanize, 15);

  const result = state.restoreActiveFactoryPattern();
  assert.equal(result.restored, 1);
  assert.equal(state.activePattern.swing, 0);
  assert.equal(state.activePattern.humanize, 0);
  assert.equal(state.restorePatternState(result.snapshot), true);
  assert.equal(state.activePattern.swing, 54);
  assert.equal(state.activePattern.humanize, 15);
});
