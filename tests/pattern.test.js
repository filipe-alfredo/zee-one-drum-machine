import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEmptyGrid,
  buildGridFromHits,
  cloneGrid,
  getBeatGroupSize,
  getGroovePresetId,
  getHumanizeSigned,
  getHumanizedGainMultiplier,
  getHumanizedVelocity,
  getSwingOffsetForStep,
  getSwingOffsetSec,
  getTimeSignatureError,
  getStepCountForSig,
  getStepDurationSec,
  isValidTimeSignature,
  normalizeGrid,
  normalizeHumanize,
  normalizeSwing,
  resizeGrid,
  TIME_SIGNATURE_PRESETS,
} from '../src/sequencer/pattern.js';
import { INSTRUMENTS } from '../src/kits/instruments.js';

test('dropdown offers only the fixed quarter-note presets', () => {
  assert.deepEqual(TIME_SIGNATURE_PRESETS, ['2/4', '3/4', '4/4', '5/4', '6/4', '8/4', '12/4']);
});

test('time signatures map to 16th-note grid step counts', () => {
  assert.equal(getStepCountForSig('2/4'), 8);
  assert.equal(getStepCountForSig('3/4'), 12);
  assert.equal(getStepCountForSig('4/4'), 16);
  assert.equal(getStepCountForSig('5/4'), 20);
  assert.equal(getStepCountForSig('6/4'), 24);
  assert.equal(getStepCountForSig('8/4'), 32);
  assert.equal(getStepCountForSig('12/4'), 48);
  assert.equal(getStepCountForSig('7/8'), 16);
  assert.equal(getStepCountForSig('custom'), 16);
  assert.equal(getStepCountForSig(undefined), 16);
});

test('only the fixed presets are valid', () => {
  for (const preset of TIME_SIGNATURE_PRESETS) {
    assert.equal(isValidTimeSignature(preset), true);
  }
  assert.equal(isValidTimeSignature('7/8'), false);
  assert.equal(isValidTimeSignature('9/9'), false);
  assert.equal(isValidTimeSignature('custom'), false);
});

test('invalid time signatures get a short message', () => {
  const message = getTimeSignatureError('9/9');
  assert.equal(message, 'Invalid time signature "9/9". Choose 2/4, 3/4, 4/4, 5/4, 6/4, 8/4, 12/4.');
  assert.equal(message.length < 100, true);
  assert.equal(message.includes('N/D'), false);
});

test('every preset groups four 16th notes per beat', () => {
  for (const preset of TIME_SIGNATURE_PRESETS) {
    assert.equal(getBeatGroupSize(preset), 4);
    assert.equal(getStepDurationSec(120, preset), 0.125);
  }
});

test('grids contain a row for every instrument', () => {
  const grid = buildEmptyGrid(16);
  assert.equal(Object.keys(grid).length, INSTRUMENTS.length);
  for (const instrument of INSTRUMENTS) {
    assert.deepEqual(grid[instrument.id], Array(16).fill(false));
  }
});

test('hits outside the grid are ignored', () => {
  const grid = buildGridFromHits({ kick: [-1, 0, 15, 16] }, 16);
  assert.deepEqual(grid.kick.map((value, index) => (value ? index : null)).filter(index => index !== null), [0, 15]);
});

test('normalizeGrid pads, truncates, and coerces persisted rows', () => {
  const normalized = normalizeGrid({ kick: [1, 0, 'yes'], snare: [true, false] }, 4);
  assert.deepEqual(normalized.kick, [true, false, true, false]);
  assert.deepEqual(normalized.snare, [true, false, false, false]);
  assert.equal(normalized.crash.length, 4);
});

test('resizeGrid keeps overlapping steps and pads new ones', () => {
  const original = buildGridFromHits({ kick: [0, 4, 8, 12] }, 16);
  const shorter = resizeGrid(original, 16, 12);
  assert.deepEqual(shorter.kick, [true, false, false, false, true, false, false, false, true, false, false, false]);

  const longer = resizeGrid(shorter, 12, 16);
  assert.deepEqual(longer.kick, [true, false, false, false, true, false, false, false, true, false, false, false, false, false, false, false]);
});

test('cloneGrid does not share row arrays', () => {
  const original = buildGridFromHits({ kick: [0] }, 16);
  const copy = cloneGrid(original);
  copy.kick[0] = false;
  assert.equal(original.kick[0], true);
});

test('swing normalization clamps to 0-60 and humanize to 0-100', () => {
  assert.equal(normalizeSwing(-1), 0);
  assert.equal(normalizeSwing(0), 0);
  assert.equal(normalizeSwing(54.2), 54);
  assert.equal(normalizeSwing(99), 60);
  assert.equal(normalizeSwing('x'), 0);
  assert.equal(normalizeHumanize(-5), 0);
  assert.equal(normalizeHumanize(20.6), 21);
  assert.equal(normalizeHumanize(999), 100);
  assert.equal(normalizeHumanize(undefined), 0);
});

test('swing offset applies only to off-beat 8th 16th steps (2,6,10,14)', () => {
  const stepDuration = getStepDurationSec(120); // 0.125
  assert.equal(getSwingOffsetSec(0, stepDuration), 0);
  assert.equal(getSwingOffsetForStep(0, 58, stepDuration), 0);
  assert.equal(getSwingOffsetForStep(1, 58, stepDuration), 0);
  assert.equal(getSwingOffsetForStep(3, 58, stepDuration), 0);
  assert.equal(getSwingOffsetForStep(4, 58, stepDuration), 0);
  const expected = 0.58 * stepDuration;
  assert.ok(Math.abs(getSwingOffsetForStep(2, 58, stepDuration) - expected) < 1e-9);
  assert.ok(Math.abs(getSwingOffsetForStep(6, 58, stepDuration) - expected) < 1e-9);
  assert.ok(Math.abs(getSwingOffsetForStep(10, 58, stepDuration) - expected) < 1e-9);
  assert.ok(Math.abs(getSwingOffsetForStep(14, 58, stepDuration) - expected) < 1e-9);
  // defensive cap (< stepDuration)
  assert.ok(getSwingOffsetSec(60, stepDuration) < stepDuration);
});

test('humanize is deterministic and identity at 0%', () => {
  const base = { patternId: 'p1', trackKey: 'kick', stepIndex: 4, occurrenceKey: 'cycle:0' };
  const a = getHumanizeSigned(base);
  const b = getHumanizeSigned({ ...base });
  const c = getHumanizeSigned({ ...base, occurrenceKey: 'cycle:1' });
  assert.equal(a, b);
  assert.ok(a >= -1 && a <= 1);
  assert.notEqual(a, c); // different occurrence should usually differ (deterministic hash)

  assert.equal(getHumanizedVelocity(0, a), 100);
  assert.equal(getHumanizedGainMultiplier(0, a), 1);

  const vel = getHumanizedVelocity(20, 1);
  const gain = getHumanizedGainMultiplier(20, -1);
  assert.equal(vel, 106); // 100 + round(1*0.2*30)=106
  assert.ok(Math.abs(gain - 0.96) < 1e-9); // 1 + (-1*0.2*0.2)=0.96
  assert.ok(getHumanizedVelocity(100, -1) >= 1);
  assert.ok(getHumanizedVelocity(100, 1) <= 127);
  assert.ok(getHumanizedGainMultiplier(100, -1) >= 0.75);
  assert.ok(getHumanizedGainMultiplier(100, 1) <= 1.25);
});

test('groove preset id matches exact values and falls back to custom', () => {
  assert.equal(getGroovePresetId(0, 0), 'straight');
  assert.equal(getGroovePresetId(54, 0), 'light-swing');
  assert.equal(getGroovePresetId(58, 0), 'medium-swing');
  assert.equal(getGroovePresetId(60, 0), 'hard-swing');
  assert.equal(getGroovePresetId(0, 20), 'humanized');
  assert.equal(getGroovePresetId(54, 15), 'swing-humanize');
  assert.equal(getGroovePresetId(54, 16), 'custom');
  assert.equal(getGroovePresetId(10, 0), 'custom');
});
