import assert from 'node:assert/strict';
import test from 'node:test';

import { DrumMachineApp } from '../src/app/drum-machine-app.js';

// getAiAssistantContext() only reads this.state, so exercise it on a bare
// prototype instance with a fake state — no DOM, no browser, no Ollama.
function makeApp({ grid = {}, mixer = {}, volumes = {} } = {}) {
  const trackDefs = [
    ['trk_kick', 'kick', 'sample'],
    ['kick_dry', 'kick_dry', 'synth'],
    ['kick_boom', 'kick_boom', 'synth'],
    ['snare', 'snare', 'synth'],
    ['snare_brush', 'snare_brush', 'synth'],
    ['snare_stick', 'snare_stick', 'synth'],
    ['close_hat', 'close_hat', 'synth'],
    ['open_hat', 'open_hat', 'synth'],
    ['tom_mid', 'tom_mid', 'synth'],
    ['tom_low', 'tom_low', 'synth'],
    ['tom_high', 'tom_high', 'synth'],
    ['clap', 'clap', 'synth'],
    ['shaker', 'shaker', 'synth'],
    ['tambourine', 'tambourine', 'synth'],
    ['cowbell', 'cowbell', 'synth'],
  ];
  const app = Object.create(DrumMachineApp.prototype);
  app.state = {
    activePattern: { bpm: 120, swing: 0, humanize: 0, timeSignature: '4/4', grid },
    trackPatternKeys: trackDefs.map(([, patternKey]) => patternKey),
    tracks: trackDefs.map(([id, patternKey, kind]) => ({ id, patternKey, kind })),
    workspace: {
      muted: mixer.muted || {},
      solo: mixer.solo || {},
      visibleTracks: mixer.visibleTracks || {},
    },
    getTrackVolume(trackId) {
      return Object.prototype.hasOwnProperty.call(volumes, trackId) ? volumes[trackId] : 1;
    },
  };
  return app;
}

test('AI context exposes one primary audible/visible variant per role', () => {
  const app = makeApp({
    grid: {
      kick: [true, false, false, false],
      kick_boom: [false, false, true, false],
      tom_low: [false, false, false, true],
    },
    mixer: {
      muted: { trk_kick: true },
      visibleTracks: { snare: false },
    },
    volumes: { kick_dry: 0, snare_brush: 0, tom_mid: 0 },
  });

  const ctx = app.getAiAssistantContext();
  assert.deepEqual(ctx.allowedTracks, [
    'kick_boom', 'snare_stick', 'close_hat', 'open_hat', 'tom_low', 'clap', 'shaker',
  ]);
  assert.deepEqual(Object.keys(ctx.trackInfo), ctx.allowedTracks);
  // Variation summary only carries hits for the selected primaries.
  assert.deepEqual(ctx.currentTracks, { kick_boom: [2], tom_low: [3] });
  // The muted kick variant is gone entirely, track included.
  assert.equal('kick' in ctx.trackInfo, false);
  assert.equal(ctx.trackInfo.kick_boom.volume, 1);
});

test('AI context restricts to soloed primaries when a solo is active', () => {
  const app = makeApp({ mixer: { solo: { snare_stick: true } } });
  const ctx = app.getAiAssistantContext();
  assert.deepEqual(ctx.allowedTracks, ['snare_stick']);
  assert.deepEqual(Object.keys(ctx.trackInfo), ['snare_stick']);
});

test('AI context omits a role with no audible variant', () => {
  const app = makeApp({
    mixer: { muted: { trk_kick: true, kick_dry: true, kick_boom: true } },
  });
  const ctx = app.getAiAssistantContext();
  assert.equal(ctx.allowedTracks.some(id => id.startsWith('kick')), false);
  assert.ok(ctx.allowedTracks.includes('snare'));
  assert.ok(ctx.allowedTracks.includes('close_hat'));
});

test('AI context falls back to the full known list only when nothing is audible', () => {
  const app = makeApp({
    mixer: {
      muted: {
        trk_kick: true, kick_dry: true, kick_boom: true, snare: true,
        snare_brush: true, snare_stick: true, close_hat: true, open_hat: true,
        tom_mid: true, tom_low: true, tom_high: true, clap: true,
        shaker: true, tambourine: true, cowbell: true,
      },
    },
  });
  const ctx = app.getAiAssistantContext();
  assert.deepEqual(ctx.allowedTracks, [
    'kick', 'kick_dry', 'kick_boom', 'snare', 'snare_brush', 'snare_stick',
    'close_hat', 'open_hat', 'tom_mid', 'tom_low', 'tom_high',
    'clap', 'shaker', 'tambourine', 'cowbell',
  ]);
});
