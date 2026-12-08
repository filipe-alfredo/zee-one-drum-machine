import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createRandomSeed,
  generatePatternGrid,
  getKnownInstrumentTrackKeys,
  normalizeGeneratorSeed,
} from '../src/sequencer/pattern-generator.js';
import { ALL_INSTRUMENT_IDS } from '../src/kits/instruments.js';

function countHits(grid, key) {
  const row = Array.isArray(grid[key]) ? grid[key] : [];
  return row.reduce((sum, active) => sum + (active ? 1 : 0), 0);
}

function totalHits(grid, keys) {
  return keys.reduce((sum, key) => sum + countHits(grid, key), 0);
}

test('normalizeGeneratorSeed strips invalid chars, lowercases and limits length', () => {
  assert.equal(normalizeGeneratorSeed('  AbC-12_34!!xyZ  '), 'abc1234xyz');
  assert.equal(normalizeGeneratorSeed(''), '');
  assert.equal(normalizeGeneratorSeed('***'), '');
  assert.equal(normalizeGeneratorSeed('abcdefghijklmnopqrstuv'), 'abcdefghijkl');
});

test('createRandomSeed returns a 6-char base36 seed', () => {
  const seed = createRandomSeed(() => 0.5);
  assert.match(seed, /^[a-z0-9]{6}$/);
});

test('generatePatternGrid is deterministic for same inputs', () => {
  const keys = ['kick', 'snare', 'close_hat', 'open_hat'];
  const a = generatePatternGrid({
    style: 'rock_pop',
    density: 'medium',
    seed: 'abc123',
    timeSignature: '4/4',
    trackPatternKeys: keys,
  });
  const b = generatePatternGrid({
    style: 'rock_pop',
    density: 'medium',
    seed: 'abc123',
    timeSignature: '4/4',
    trackPatternKeys: keys,
  });
  assert.deepEqual(a.grid, b.grid);
  assert.equal(a.seed, 'abc123');
  assert.equal(a.totalSteps, 16);
});

test('generatePatternGrid normalizes seed and randomizes empty seed', () => {
  const generated = generatePatternGrid({
    style: 'hip_hop',
    density: 'low',
    seed: '  --  ',
    timeSignature: '4/4',
    trackPatternKeys: ['kick', 'snare', 'close_hat'],
  });
  assert.match(generated.seed, /^[a-z0-9]{6}$/);
});

test('unknown sample keys stay empty and known instrument ids can be filled', () => {
  const keys = ['kick', 'snare', 'close_hat', 'sample_custom_1'];
  const result = generatePatternGrid({
    style: 'rock_pop',
    density: 'high',
    seed: 'seed01',
    timeSignature: '4/4',
    trackPatternKeys: keys,
  });

  assert.deepEqual(Object.keys(result.grid).sort(), keys.slice().sort());
  assert.deepEqual(result.grid.sample_custom_1, new Array(16).fill(false));
  assert.ok(totalHits(result.grid, ['kick', 'snare', 'close_hat']) > 0);
});

test('generatePatternGrid supports odd time signatures (5/4 = 20 steps)', () => {
  const keys = ['kick', 'snare', 'close_hat', 'open_hat'];
  const result = generatePatternGrid({
    style: 'electronic',
    density: 'medium',
    seed: 'odd5',
    timeSignature: '5/4',
    trackPatternKeys: keys,
  });

  assert.equal(result.totalSteps, 20);
  for (const key of keys) {
    assert.equal(result.grid[key].length, 20);
  }
  assert.ok(totalHits(result.grid, keys) > 0);
});

test('density affects generated hit count', () => {
  const keys = ['kick', 'snare', 'close_hat', 'open_hat', 'tom_mid', 'crash', 'shaker'];
  const low = generatePatternGrid({
    style: 'hip_hop',
    density: 'low',
    seed: 'dens1',
    timeSignature: '4/4',
    trackPatternKeys: keys,
  });
  const high = generatePatternGrid({
    style: 'hip_hop',
    density: 'high',
    seed: 'dens1',
    timeSignature: '4/4',
    trackPatternKeys: keys,
  });

  assert.ok(totalHits(high.grid, keys) > totalHits(low.grid, keys));
});

test('getKnownInstrumentTrackKeys filters unknown/sample keys', () => {
  assert.deepEqual(
    getKnownInstrumentTrackKeys(['kick', 'sample_x', 'snare', 'kick', '', null]),
    ['kick', 'snare'],
  );
  assert.equal(getKnownInstrumentTrackKeys([]).length, 0);
  assert.ok(ALL_INSTRUMENT_IDS.includes('kick'));
});

test('does not generate on all variants of the same role', () => {
  const keys = ['kick', 'kick_dry', 'kick_boom', 'snare', 'snare_brush', 'close_hat', 'open_hat'];
  const result = generatePatternGrid({
    style: 'rock_pop',
    density: 'high',
    seed: 'roles',
    timeSignature: '4/4',
    trackPatternKeys: keys,
  });

  const kickVariantsWithHits = ['kick', 'kick_dry', 'kick_boom'].filter(key => countHits(result.grid, key) > 0);
  const snareVariantsWithHits = ['snare', 'snare_brush'].filter(key => countHits(result.grid, key) > 0);
  assert.ok(kickVariantsWithHits.length <= 1);
  assert.ok(snareVariantsWithHits.length <= 1);
});
