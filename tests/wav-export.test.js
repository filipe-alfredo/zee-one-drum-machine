import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWavBlob } from '../src/audio/audio-utils.js';
import { buildLoopWavFileName, buildWavFileName, trimAudioBuffer } from '../src/audio/wav-export.js';

function readString(view, offset, length) {
  let value = '';
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(view.getUint8(offset + index));
  }
  return value;
}

test('WAV file names are derived from the pattern name and BPM', () => {
  assert.equal(buildWavFileName({ name: 'Rock 1', bpm: 100 }), 'zeeone_rock_1_100bpm.wav');
  assert.equal(buildWavFileName({ name: 'My Pattern!', bpm: 82 }), 'zeeone_my_pattern__82bpm.wav');
});

test('loop WAV names report rows and painted beats without a global BPM', () => {
  const arrangement = {
    enabled: true,
    timelineBeats: 32,
    rows: [
      { id: 'r1', patternId: 'p1', bpm: 90, blocks: [{ id: 'b1', start: 0, beats: 4 }] },
      { id: 'r2', patternId: 'p2', bpm: 160, blocks: [{ id: 'b2', start: 8, beats: 5 }] },
    ],
  };
  assert.equal(buildLoopWavFileName(arrangement), 'zeeone_loop_2rows_13beats.wav');
  assert.equal(buildLoopWavFileName(createEmptyArrangement()), 'zeeone_loop_0rows_1beats.wav');
});

function createEmptyArrangement() {
  return { enabled: false, timelineBeats: 32, rows: [] };
}

test('encoded audio has a valid 16-bit stereo WAV header', async () => {
  const audioBuffer = {
    numberOfChannels: 2,
    sampleRate: 44100,
    length: 4,
    getChannelData(channel) {
      return channel === 0 ? [0, 1, -1, 0.5] : [0, -1, 1, 0];
    },
  };

  const blob = encodeWavBlob(audioBuffer);
  assert.equal(blob.type, 'audio/wav');
  assert.equal(blob.size, 44 + 4 * 2 * 2);

  const view = new DataView(await blob.arrayBuffer());
  assert.equal(readString(view, 0, 4), 'RIFF');
  assert.equal(view.getUint32(4, true), 36 + 16);
  assert.equal(readString(view, 8, 4), 'WAVE');
  assert.equal(readString(view, 12, 4), 'fmt ');
  assert.equal(view.getUint32(16, true), 16);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint32(28, true), 44100 * 2 * 2);
  assert.equal(view.getUint16(32, true), 4);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(readString(view, 36, 4), 'data');
  assert.equal(view.getUint32(40, true), 16);

  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(46, true), 0);
  assert.equal(view.getInt16(48, true), 32767);
  assert.equal(view.getInt16(50, true), -32768);
  assert.equal(view.getInt16(52, true), -32768);
});

test('trimAudioBuffer exposes the cropped range to every encoder', () => {
  const audioBuffer = {
    numberOfChannels: 2,
    sampleRate: 44100,
    length: 4,
    getChannelData(channel) {
      return channel === 0 ? [0, 1, -1, 0.5] : [0, -1, 1, 0];
    },
  };

  assert.equal(trimAudioBuffer(audioBuffer, 4), audioBuffer);
  const trimmed = trimAudioBuffer(audioBuffer, 2);
  assert.equal(trimmed.numberOfChannels, 2);
  assert.equal(trimmed.sampleRate, 44100);
  assert.equal(trimmed.length, 2);
  assert.deepEqual(Array.from(trimmed.getChannelData(0)), [0, 1]);
  assert.deepEqual(Array.from(trimmed.getChannelData(1)), [0, -1]);
});

test('WAV encoder can stop at a cropped frame count', async () => {
  const audioBuffer = {
    numberOfChannels: 2,
    sampleRate: 44100,
    length: 4,
    getChannelData(channel) {
      return channel === 0 ? [0, 1, -1, 0.5] : [0, -1, 1, 0];
    },
  };

  const blob = encodeWavBlob(audioBuffer, 2);
  assert.equal(blob.size, 44 + 2 * 2 * 2);
  const view = new DataView(await blob.arrayBuffer());
  assert.equal(view.getUint32(40, true), 8);
  assert.equal(view.getInt16(48, true), 32767);
  assert.equal(view.getInt16(50, true), -32768);
});

test('renderPatternToAudioBuffer mixes base and unmuted layers with layer gain', async () => {
  const created = [];
  class FakeGain {
    constructor() { this.gain = { value: 1 }; this.connections = []; }
    connect(target) { this.connections.push(target); }
  }
  class FakeBufferSource {
    constructor() { this.buffer = null; this.connections = []; this.startedAt = null; }
    connect(target) { this.connections.push(target); }
    start(time) { this.startedAt = time; }
  }
  class FakeOfflineAudioContext {
    constructor(channels, length, sampleRate) {
      this.numberOfChannels = channels;
      this.length = length;
      this.sampleRate = sampleRate;
      this.destination = { kind: 'destination' };
      this.sources = [];
      this.gains = [];
      created.push(this);
    }
    createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
    createBufferSource() { const s = new FakeBufferSource(); this.sources.push(s); return s; }
    createBuffer(channels, length, sampleRate) {
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData() { return new Float32Array(length); },
      };
    }
    async startRendering() {
      return {
        numberOfChannels: 2,
        length: this.length,
        sampleRate: this.sampleRate,
        getChannelData() { return new Float32Array(this.length); },
      };
    }
  }

  const prev = globalThis.window;
  globalThis.window = { OfflineAudioContext: FakeOfflineAudioContext };
  try {
    const { renderPatternToAudioBuffer } = await import('../src/audio/wav-export.js');
    const pattern = {
      id: 'p1', name: 'P', bpm: 120, timeSignature: '4/4',
      grid: { kick: [true, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false] },
    };
    const workspace = {
      globalVolume: 1,
      visibleTracks: { kick: true },
      muted: { kick: false },
      solo: {},
      trackVolumes: { kick: 0.8 },
    };
    const tracks = [{ id: 'kick', name: 'Kick', kind: 'sample', sampleId: 'kick', legacyInstrumentId: '', patternKey: 'kick' }];
    const baseBuffer = { duration: 0.1 };
    const layerBuffer = { duration: 0.2 };
    const mutedBuffer = { duration: 0.2 };
    const customBuffers = new Map([
      ['kick', baseBuffer],
      ['layer1', layerBuffer],
      ['layerMuted', mutedBuffer],
    ]);
    const trackLayers = {
      kick: [
        { id: 'l1', sampleId: 'layer1', gain: 50, muted: false },
        { id: 'l2', sampleId: 'layerMuted', gain: 100, muted: true },
      ],
    };

    await renderPatternToAudioBuffer({ pattern, workspace, customBuffers, tracks, trackLayers });
    const ctx = created[created.length - 1];
    // 1 master + 1 base track gain + 1 layer gain = 3 gain nodes
    assert.equal(ctx.gains.length, 3);
    assert.equal(ctx.gains[0].gain.value, 1); // master
    assert.equal(ctx.gains[1].gain.value, 0.8); // base track gain
    assert.equal(ctx.gains[2].gain.value, 0.4); // layer gain (0.8 * 0.5)
    // 2 sources (base + unmuted layer), muted layer skipped
    assert.equal(ctx.sources.length, 2);
    assert.equal(ctx.sources[0].buffer, baseBuffer);
    assert.equal(ctx.sources[1].buffer, layerBuffer);
  } finally {
    if (prev === undefined) delete globalThis.window;
    else globalThis.window = prev;
  }
});

test('renderPatternToAudioBuffer applies swing offset and humanize gain deterministically', async () => {
  const created = [];
  class FakeGain {
    constructor() { this.gain = { value: 1 }; this.connections = []; }
    connect(target) { this.connections.push(target); }
  }
  class FakeBufferSource {
    constructor() { this.buffer = null; this.connections = []; this.startedAt = null; }
    connect(target) { this.connections.push(target); }
    start(time) { this.startedAt = time; }
  }
  class FakeOfflineAudioContext {
    constructor(channels, length, sampleRate) {
      this.numberOfChannels = channels;
      this.length = length;
      this.sampleRate = sampleRate;
      this.currentTime = 0;
      this.destination = { kind: 'destination' };
      this.sources = [];
      this.gains = [];
      created.push(this);
    }
    createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
    createBufferSource() { const s = new FakeBufferSource(); this.sources.push(s); return s; }
    createBuffer(channels, length, sampleRate) {
      return { numberOfChannels: channels, length, sampleRate, getChannelData() { return new Float32Array(length); } };
    }
    async startRendering() {
      return { numberOfChannels: 2, length: this.length, sampleRate: this.sampleRate, getChannelData() { return new Float32Array(this.length); } };
    }
  }

  const prev = globalThis.window;
  globalThis.window = { OfflineAudioContext: FakeOfflineAudioContext };
  try {
    const { renderPatternToAudioBuffer } = await import('../src/audio/wav-export.js?groove');
    const pattern = {
      id: 'p1', name: 'P', bpm: 120, timeSignature: '4/4', swing: 50, humanize: 20,
      grid: { kick: [false, false, true, false, false, false, false, false, false, false, false, false, false, false, false, false] },
    };
    const workspace = { globalVolume: 1, visibleTracks: { kick: true }, muted: { kick: false }, solo: {}, trackVolumes: { kick: 1 } };
    const tracks = [{ id: 'kick', name: 'Kick', kind: 'sample', sampleId: 'kick', legacyInstrumentId: '', patternKey: 'kick' }];
    const customBuffers = new Map([['kick', { duration: 0.1 }]]);

    await renderPatternToAudioBuffer({ pattern, workspace, customBuffers, tracks, trackLayers: {} });
    const ctx = created[created.length - 1];
    assert.equal(ctx.sources.length, 1);
    // step 2 nominal 0.25s + swing 50% of 0.125s (0.0625) = 0.3125s
    assert.ok(Math.abs(ctx.sources[0].startedAt - 0.3125) < 1e-9);
    // humanize 20% => gain in [0.96, 1.04] for track gain 1.0
    const trackGain = ctx.gains[1].gain.value;
    assert.ok(trackGain >= 0.96 && trackGain <= 1.04);
    assert.notEqual(trackGain, 1);
  } finally {
    if (prev === undefined) delete globalThis.window;
    else globalThis.window = prev;
  }
});
