import assert from 'node:assert/strict';
import test from 'node:test';
import { clampTapTempoBpm, createTapTempoTracker } from '../src/sequencer/tap-tempo.js';

test('clampTapTempoBpm clamps to 40-240 and rounds', () => {
  assert.equal(clampTapTempoBpm(39.2), 40);
  assert.equal(clampTapTempoBpm(240.8), 240);
  assert.equal(clampTapTempoBpm(120.4), 120);
  assert.equal(clampTapTempoBpm('not-a-number'), 40);
});

test('tap tempo returns null until at least 2 taps', () => {
  const tracker = createTapTempoTracker({ now: () => 0 });
  assert.equal(tracker.tap(1000), null);
  assert.equal(tracker.getTapCount(), 1);
});

test('tap tempo computes BPM from recent intervals', () => {
  const tracker = createTapTempoTracker();
  assert.equal(tracker.tap(0), null);
  assert.equal(tracker.tap(500), 120); // 500ms interval => 120 BPM
  assert.equal(tracker.tap(1000), 120);
});

test('tap tempo averages only the last 4 intervals', () => {
  const tracker = createTapTempoTracker();
  // 5 taps => 4 intervals: 500,500,500,250 ms avg 437.5 => 137 BPM
  tracker.tap(0);
  tracker.tap(500);
  tracker.tap(1000);
  tracker.tap(1500);
  const bpm = tracker.tap(1750);
  assert.equal(bpm, 137);
});

test('tap tempo resets after inactivity window', () => {
  const tracker = createTapTempoTracker({ resetMs: 2000 });
  tracker.tap(0);
  tracker.tap(500); // 120 bpm
  // gap > 2000ms => reset
  assert.equal(tracker.tap(3001), null);
  assert.equal(tracker.getTapCount(), 1);
  assert.equal(tracker.tap(3501), 120);
});

test('tap tempo clamps computed BPM into range', () => {
  const tracker = createTapTempoTracker();
  tracker.tap(0);
  assert.equal(tracker.tap(100), 240); // 600 BPM clamped to 240

  const slow = createTapTempoTracker();
  slow.tap(0);
  assert.equal(slow.tap(2000), 40); // 30 BPM clamped to 40 (2000ms is within reset window)
});
