import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMidiFileForLoop,
  buildMidiFileForPattern,
  getMidiNoteForTrack,
  MIDI_DEFAULT_VELOCITY,
  MIDI_DRUM_CHANNEL,
  MIDI_PPQ,
  renderMidiExport,
} from '../src/audio/midi-export.js';

function readAscii(bytes, offset, length) {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

function readU16(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32(bytes, offset) {
  return ((bytes[offset] << 24) >>> 0) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
}

function parseVarLen(bytes, offset) {
  let value = 0;
  let index = offset;
  for (let count = 0; count < 4; count += 1) {
    const byte = bytes[index];
    index += 1;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, next: index };
  }
  throw new Error('Invalid variable-length quantity');
}

function parseTrackEvents(bytes) {
  // Assumes single-track SMF produced by this module.
  assert.equal(readAscii(bytes, 0, 4), 'MThd');
  const trackOffset = 8 + readU32(bytes, 4);
  assert.equal(readAscii(bytes, trackOffset, 4), 'MTrk');
  const trackLength = readU32(bytes, trackOffset + 4);
  let index = trackOffset + 8;
  const end = index + trackLength;
  let tick = 0;
  const events = [];
  let runningStatus = null;
  while (index < end) {
    const delta = parseVarLen(bytes, index);
    tick += delta.value;
    index = delta.next;
    let status = bytes[index];
    if (status < 0x80) {
      if (runningStatus == null) throw new Error('Running status without prior status');
      status = runningStatus;
    } else {
      index += 1;
      if (status >= 0x80 && status < 0xf0) runningStatus = status;
      else runningStatus = null;
    }

    if (status === 0xff) {
      const type = bytes[index]; index += 1;
      const len = parseVarLen(bytes, index); index = len.next;
      const data = Array.from(bytes.slice(index, index + len.value));
      index += len.value;
      events.push({ tick, type: 'meta', metaType: type, data });
    } else if (status === 0xf0 || status === 0xf7) {
      const len = parseVarLen(bytes, index); index = len.next + len.value;
      events.push({ tick, type: 'sysex' });
    } else {
      const hi = status & 0xf0;
      const channel = status & 0x0f;
      const dataLen = (hi === 0xc0 || hi === 0xd0) ? 1 : 2;
      const data = Array.from(bytes.slice(index, index + dataLen));
      index += dataLen;
      if (hi === 0x90) {
        events.push({ tick, type: data[1] === 0 ? 'noteOff' : 'noteOn', channel, note: data[0], velocity: data[1] });
      } else if (hi === 0x80) {
        events.push({ tick, type: 'noteOff', channel, note: data[0], velocity: data[1] });
      } else {
        events.push({ tick, type: 'other', channel, status: hi });
      }
    }
  }
  return events;
}

function makePattern() {
  const row = (hits) => {
    const out = new Array(16).fill(false);
    for (const hit of hits) out[hit] = true;
    return out;
  };
  return {
    id: 'pat_rock_1',
    name: 'Rock 1',
    bpm: 120,
    timeSignature: '4/4',
    grid: {
      kick: row([0, 8]),
      snare: row([4, 12]),
      close_hat: row([0, 4, 8, 12]),
    },
  };
}

const TRACKS = [
  { id: 'kick', name: 'Kick', kind: 'synth', sampleId: null, legacyInstrumentId: 'kick', patternKey: 'kick' },
  { id: 'snare', name: 'Snare', kind: 'synth', sampleId: null, legacyInstrumentId: 'snare', patternKey: 'snare' },
  { id: 'close_hat', name: 'Close Hat', kind: 'synth', sampleId: null, legacyInstrumentId: 'close_hat', patternKey: 'close_hat' },
];

test('MIDI track mapping is deterministic for known and unknown tracks', () => {
  assert.equal(getMidiNoteForTrack({ legacyInstrumentId: 'kick', patternKey: 'kick', id: 'kick' }), 36);
  assert.equal(getMidiNoteForTrack({ legacyInstrumentId: 'snare', patternKey: 'snare', id: 'snare' }), 38);
  assert.equal(getMidiNoteForTrack({ legacyInstrumentId: 'close_hat', patternKey: 'close_hat', id: 'close_hat' }), 42);
  const custom = { legacyInstrumentId: '', patternKey: 'sample_abc', id: 'sample_abc', name: 'My Sample' };
  assert.equal(getMidiNoteForTrack(custom), getMidiNoteForTrack({ ...custom }));
  const note = getMidiNoteForTrack(custom);
  assert.ok(note >= 35 && note <= 81);
});

test('pattern MIDI export produces a valid SMF header and note events', async () => {
  const workspace = { visibleTracks: { kick: true, snare: true, close_hat: false }, muted: {}, solo: {}, globalVolume: 0.85 };
  const bytes = buildMidiFileForPattern({ pattern: makePattern(), workspace, tracks: TRACKS });

  assert.equal(readAscii(bytes, 0, 4), 'MThd');
  assert.equal(readU32(bytes, 4), 6);
  assert.equal(readU16(bytes, 8), 0);
  assert.equal(readU16(bytes, 10), 1);
  assert.equal(readU16(bytes, 12), MIDI_PPQ);
  assert.equal(readAscii(bytes, 14, 4), 'MTrk');

  const events = parseTrackEvents(bytes);
  const tempo = events.find(event => event.type === 'meta' && event.metaType === 0x51);
  assert.ok(tempo, 'tempo meta event present');
  // 120 BPM => 500000 microseconds per quarter note
  assert.deepEqual(tempo.data, [0x07, 0xa1, 0x20]);

  const noteOns = events.filter(event => event.type === 'noteOn');
  const noteOffs = events.filter(event => event.type === 'noteOff');
  // kick (2) + snare (2) = 4; close_hat is hidden
  assert.equal(noteOns.length, 4);
  assert.equal(noteOffs.length, 4);
  for (const event of noteOns) {
    assert.equal(event.channel, MIDI_DRUM_CHANNEL);
    assert.equal(event.velocity, MIDI_DEFAULT_VELOCITY);
  }
  assert.deepEqual(noteOns.map(event => event.note).sort((a, b) => a - b), [36, 36, 38, 38]);

  // Kick at steps 0 and 8, 16th notes at 120 BPM => ticks 0 and 960
  const kickOns = noteOns.filter(event => event.note === 36).map(event => event.tick);
  assert.deepEqual(kickOns, [0, 960]);

  const blob = renderMidiExport({ kind: 'pattern', pattern: makePattern(), workspace, tracks: TRACKS });
  assert.equal(blob.type, 'audio/midi');
  const blobBytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual(Array.from(blobBytes), Array.from(bytes));
});

test('loop MIDI export produces a valid SMF and respects hidden tracks', async () => {
  const patternA = {
    id: 'p1', name: 'A', bpm: 100, timeSignature: '4/4',
    grid: { kick: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, false, false] },
  };
  const patternB = {
    id: 'p2', name: 'B', bpm: 100, timeSignature: '4/4',
    grid: { snare: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, false, false] },
  };
  const arrangement = {
    enabled: true,
    timelineBeats: 32,
    rows: [
      { id: 'r1', patternId: 'p1', bpm: 120, blocks: [{ id: 'b1', start: 0, beats: 4 }] },
      { id: 'r2', patternId: 'p2', bpm: 120, blocks: [{ id: 'b2', start: 0, beats: 4 }] },
    ],
  };
  const workspace = { visibleTracks: { kick: true, snare: true }, muted: {}, solo: {}, globalVolume: 0.85 };
  const tracks = [
    { id: 'kick', name: 'Kick', kind: 'synth', sampleId: null, legacyInstrumentId: 'kick', patternKey: 'kick' },
    { id: 'snare', name: 'Snare', kind: 'synth', sampleId: null, legacyInstrumentId: 'snare', patternKey: 'snare' },
  ];

  const bytes = buildMidiFileForLoop({ arrangement, patterns: [patternA, patternB], workspace, tracks });
  assert.equal(readAscii(bytes, 0, 4), 'MThd');
  assert.equal(readU16(bytes, 8), 0);
  assert.equal(readU16(bytes, 10), 1);
  assert.equal(readU16(bytes, 12), MIDI_PPQ);

  const events = parseTrackEvents(bytes);
  const noteOns = events.filter(event => event.type === 'noteOn');
  // 4 kicks + 2 snares
  assert.equal(noteOns.length, 6);
  assert.ok(noteOns.some(event => event.note === 36));
  assert.ok(noteOns.some(event => event.note === 38));

  // 120 BPM row, reference 120 BPM => 1 beat = 480 ticks, step = 120 ticks.
  // kick hits at steps 0,4,8,12 => ticks 0,480,960,1440
  const kickTicks = noteOns.filter(event => event.note === 36).map(event => event.tick);
  assert.deepEqual(kickTicks, [0, 480, 960, 1440]);

  const hiddenWs = { visibleTracks: { kick: true, snare: false }, muted: {}, solo: {} };
  const bytesHidden = buildMidiFileForLoop({ arrangement, patterns: [patternA, patternB], workspace: hiddenWs, tracks });
  const hiddenOns = parseTrackEvents(bytesHidden).filter(event => event.type === 'noteOn');
  assert.deepEqual(hiddenOns.map(e => e.note), [36, 36, 36, 36]);
});

test('loop MIDI export preserves mixed per-row BPM absolute timing', async () => {
  const pattern = {
    id: 'p1', name: 'A', bpm: 100, timeSignature: '4/4',
    grid: { kick: [true, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false] },
  };
  const arrangement = {
    enabled: true,
    timelineBeats: 32,
    rows: [
      { id: 'r1', patternId: 'p1', bpm: 120, blocks: [{ id: 'b1', start: 4, beats: 4 }] },
      { id: 'r2', patternId: 'p1', bpm: 60, blocks: [{ id: 'b2', start: 4, beats: 4 }] },
    ],
  };
  const workspace = { visibleTracks: { kick: true }, muted: {}, solo: {} };
  const tracks = [{ id: 'kick', name: 'Kick', kind: 'synth', sampleId: null, legacyInstrumentId: 'kick', patternKey: 'kick' }];
  const bytes = buildMidiFileForLoop({ arrangement, patterns: [pattern], workspace, tracks });
  const noteOns = parseTrackEvents(bytes).filter(event => event.type === 'noteOn');
  // Row 1 (120 BPM): beat 4 starts at 2.0s => 1920 ticks (ref 120 BPM, 960 ticks/sec)
  // Row 2 (60 BPM): beat 4 starts at 4.0s => 3840 ticks
  assert.deepEqual(noteOns.map(e => e.tick).sort((a, b) => a - b), [1920, 3840]);
});

test('MIDI export remains one note per hit per track when track layers exist', () => {
  const workspace = {
    visibleTracks: { kick: true },
    muted: {},
    solo: {},
    globalVolume: 0.85,
    kits: {
      trackLayers: {
        kick: [
          { id: 'l1', sampleId: 's1', gain: 100, muted: false },
          { id: 'l2', sampleId: 's2', gain: 50, muted: false },
        ],
      },
    },
  };
  const tracks = [{ id: 'kick', name: 'Kick', kind: 'synth', sampleId: null, legacyInstrumentId: 'kick', patternKey: 'kick' }];
  const pattern = {
    id: 'p1', name: 'P', bpm: 120, timeSignature: '4/4',
    grid: { kick: [true, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false] },
  };

  const bytes = buildMidiFileForPattern({ pattern, workspace, tracks });
  const events = parseTrackEvents(bytes);
  const noteOns = events.filter(event => event.type === 'noteOn');
  const noteOffs = events.filter(event => event.type === 'noteOff');
  assert.equal(noteOns.length, 1);
  assert.equal(noteOffs.length, 1);
  assert.deepEqual(noteOns.map(e => e.note), [36]);
});

test('pattern MIDI export applies swing timing and deterministic humanize velocity', () => {
  const pattern = {
    id: 'pat_groove',
    name: 'Groove',
    bpm: 120,
    timeSignature: '4/4',
    swing: 50,
    humanize: 20,
    grid: {
      kick: [false, false, true, false, false, false, false, false, false, false, false, false, false, false, false, false],
    },
  };
  const workspace = { visibleTracks: { kick: true }, muted: {}, solo: {}, globalVolume: 0.85 };
  const tracks = [{ id: 'kick', name: 'Kick', kind: 'synth', sampleId: null, legacyInstrumentId: 'kick', patternKey: 'kick' }];

  const events = parseTrackEvents(buildMidiFileForPattern({ pattern, workspace, tracks }));
  const noteOns = events.filter(event => event.type === 'noteOn');
  assert.equal(noteOns.length, 1);
  // step 2 is swung: 0.25s + (0.5*0.125s) = 0.3125s => 300 ticks at 120 BPM / PPQ 480
  assert.equal(noteOns[0].tick, 300);
  assert.ok(noteOns[0].velocity >= 94 && noteOns[0].velocity <= 106);
  assert.notEqual(noteOns[0].velocity, 0);

  // deterministic: same input => same output
  const events2 = parseTrackEvents(buildMidiFileForPattern({ pattern, workspace, tracks }));
  const noteOns2 = events2.filter(event => event.type === 'noteOn');
  assert.equal(noteOns2[0].tick, 300);
  assert.equal(noteOns2[0].velocity, noteOns[0].velocity);

  // humanize 0 keeps velocity 100
  const straight = { ...pattern, swing: 0, humanize: 0 };
  const straightOns = parseTrackEvents(buildMidiFileForPattern({ pattern: straight, workspace, tracks }))
    .filter(event => event.type === 'noteOn');
  assert.equal(straightOns[0].tick, 240);
  assert.equal(straightOns[0].velocity, 100);
});

test('loop MIDI export applies swing and humanize using row/block occurrence', () => {
  const pattern = {
    id: 'p1', name: 'A', bpm: 100, timeSignature: '4/4', swing: 50, humanize: 20,
    grid: { kick: [false, false, true, false, false, false, false, false, false, false, false, false, false, false, false, false] },
  };
  const arrangement = {
    enabled: true,
    timelineBeats: 32,
    rows: [
      { id: 'r1', patternId: 'p1', bpm: 120, blocks: [{ id: 'b1', start: 0, beats: 4 }] },
    ],
  };
  const workspace = { visibleTracks: { kick: true }, muted: {}, solo: {} };
  const tracks = [{ id: 'kick', name: 'Kick', kind: 'synth', sampleId: null, legacyInstrumentId: 'kick', patternKey: 'kick' }];
  const ons = parseTrackEvents(buildMidiFileForLoop({ arrangement, patterns: [pattern], workspace, tracks }))
    .filter(event => event.type === 'noteOn');
  assert.equal(ons.length, 1);
  // 120 BPM row: step 2 nominal 0.25s, swing 50% of 0.125s => +0.0625s = 0.3125s. Ref 120 BPM => 300 ticks.
  assert.equal(ons[0].tick, 300);
  assert.ok(ons[0].velocity >= 94 && ons[0].velocity <= 106);
});
