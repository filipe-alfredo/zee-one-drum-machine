import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GENERATOR_STYLES,
  createRandomSeed,
  generatePatternGrid,
  getInstrumentRole,
  getKnownInstrumentTrackKeys,
  normalizeGeneratorSeed,
  selectPrimaryTracks,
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

test('metal style is listed and generates a dense thrash grid deterministically', () => {
  assert.ok(GENERATOR_STYLES.some(style => style.id === 'metal'));
  const keys = ['kick', 'snare', 'close_hat', 'open_hat', 'crash'];
  const generated = generatePatternGrid({
    style: 'metal', density: 'high', seed: 'thrash1', timeSignature: '4/4', trackPatternKeys: keys,
  });
  assert.equal(generated.style, 'metal');
  assert.ok(totalHits(generated.grid, keys) >= 16, `total ${totalHits(generated.grid, keys)}`);
  assert.ok(countHits(generated.grid, 'kick') >= 6, `kick ${countHits(generated.grid, 'kick')}`);
  assert.ok(countHits(generated.grid, 'close_hat') > 0);
  assert.equal(generated.grid.crash[0], true);
  const again = generatePatternGrid({
    style: 'metal', density: 'high', seed: 'thrash1', timeSignature: '4/4', trackPatternKeys: keys,
  });
  assert.deepEqual(again.grid, generated.grid);
});

test('nuclear kick templates vary by seed in hip_hop, metal and rock_pop (same seed stays deterministic)', () => {
  const keys = ['kick', 'snare', 'close_hat', 'open_hat', 'crash'];
  const seeds = ['seed-a1', 'seed-b2', 'seed-c3', 'seed-d4', 'seed-e5', 'seed-f6'];
  const kickSetsByStyle = {};
  for (const style of ['hip_hop', 'metal', 'rock_pop']) {
    const kickSets = new Set();
    for (const seed of seeds) {
      const generated = generatePatternGrid({
        style, density: 'medium', seed, timeSignature: '4/4', trackPatternKeys: keys,
      });
      kickSets.add(JSON.stringify(hitSteps(generated.grid, 'kick')));
      // Same injected seed always reproduces the same grid.
      const again = generatePatternGrid({
        style, density: 'medium', seed, timeSignature: '4/4', trackPatternKeys: keys,
      });
      assert.deepEqual(again.grid, generated.grid, `${style} seed ${seed}`);
    }
    kickSetsByStyle[style] = kickSets;
  }
  // hip_hop draws one of three deterministic kick cores per seed.
  const hipCores = new Set(['[0,6,8]', '[0,10,15]', '[0,11]']);
  for (const kickSet of kickSetsByStyle.hip_hop) assert.ok(hipCores.has(kickSet), `hip_hop kick ${kickSet}`);
  assert.ok(kickSetsByStyle.hip_hop.size >= 3, `hip_hop kick templates ${[...kickSetsByStyle.hip_hop]}`);
  // Metal templates stay distinct pulses within the 75% kick cap.
  assert.ok(kickSetsByStyle.metal.size >= 3, `metal kick templates ${[...kickSetsByStyle.metal]}`);
  for (const kickSet of kickSetsByStyle.metal) {
    const hits = JSON.parse(kickSet);
    assert.ok(hits.length >= 8 && hits.length <= 12, `metal kick count ${hits.length} (${kickSet})`);
  }
  assert.ok(kickSetsByStyle.rock_pop.size >= 2, `rock_pop kick templates ${[...kickSetsByStyle.rock_pop]}`);

  // Hip-hop snare placement also follows the drawn template, not one recipe.
  const snareSets = new Set(seeds.map(seed => JSON.stringify(hitSteps(
    generatePatternGrid({ style: 'hip_hop', density: 'medium', seed, timeSignature: '4/4', trackPatternKeys: keys }).grid,
    'snare',
  ))));
  for (const snareSet of snareSets) assert.ok(['[8]', '[8,12]', '[12]'].includes(snareSet), `hip_hop snare ${snareSet}`);
  assert.ok(snareSets.size >= 2, `hip_hop snare variants ${[...snareSets]}`);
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

test('getInstrumentRole maps variants to their role and unknown ids to null', () => {
  assert.equal(getInstrumentRole('kick'), 'kick');
  assert.equal(getInstrumentRole('kick_boom'), 'kick');
  assert.equal(getInstrumentRole('rimshot'), 'snare');
  assert.equal(getInstrumentRole('snare_brush'), 'snare');
  assert.equal(getInstrumentRole('close_hat'), 'hat_closed');
  assert.equal(getInstrumentRole('open_hat'), 'hat_open');
  assert.equal(getInstrumentRole('tom_high'), 'tom');
  assert.equal(getInstrumentRole('crash'), 'crash');
  assert.equal(getInstrumentRole('clap'), 'perc');
  assert.equal(getInstrumentRole('sample_x'), null);
});

test('selectPrimaryTracks exposes one variant per role (perc <= 2) in role order', () => {
  // Deliberately unordered input: output must follow role preference order.
  const shuffled = [
    'tom_low', 'kick_boom', 'shaker', 'snare_stick', 'open_hat', 'kick',
    'tambourine', 'tom_mid', 'crash', 'snare', 'close_hat', 'kick_dry',
    'clap', 'ride', 'tom_high', 'cowbell', 'rimshot', 'snare_brush',
  ];
  assert.deepEqual(selectPrimaryTracks(shuffled), [
    'kick', 'snare', 'close_hat', 'open_hat', 'tom_mid', 'crash', 'ride', 'clap', 'shaker',
  ]);
  // Without the preferred variant present, the next candidate becomes primary.
  assert.deepEqual(selectPrimaryTracks(['kick_boom', 'snare_brush']), ['kick_boom', 'snare_brush']);
});

test('selectPrimaryTracks skips muted, invisible and volume-0 variants', () => {
  const info = {
    kick: { muted: true },
    kick_dry: { volume: 0 },
    snare: { visible: false },
    snare_brush: { volume: 0 },
    tom_mid: { muted: true },
    clap: { muted: true },
    shaker: { volume: 0 },
  };
  const selected = selectPrimaryTracks(
    ['kick', 'kick_dry', 'kick_boom', 'snare', 'snare_brush', 'snare_stick', 'rimshot',
      'tom_mid', 'tom_low', 'tom_high', 'clap', 'shaker', 'tambourine', 'cowbell'],
    info,
  );
  assert.deepEqual(selected, ['kick_boom', 'snare_stick', 'tom_low', 'tambourine', 'cowbell']);
});

test('selectPrimaryTracks restricts to soloed tracks when a solo is active', () => {
  const info = {
    kick: {},
    snare_stick: { solo: true },
    close_hat: {},
  };
  assert.deepEqual(
    selectPrimaryTracks(['kick', 'snare', 'snare_stick', 'close_hat'], info),
    ['snare_stick'],
  );
  // Solo takes precedence over mute (mixer rule), but not over volume 0/hidden.
  assert.deepEqual(
    selectPrimaryTracks(['kick', 'kick_dry'], { kick: { solo: true, muted: true }, kick_dry: {} }),
    ['kick'],
  );
  assert.deepEqual(
    selectPrimaryTracks(['kick', 'kick_dry'], { kick: { solo: true, volume: 0 }, kick_dry: {} }),
    [],
  );
});

test('selectPrimaryTracks omits inaudible roles and returns [] when nothing is audible', () => {
  const info = {
    kick: { muted: true },
    kick_dry: { visible: false },
    kick_boom: { volume: 0 },
    snare: {},
  };
  assert.deepEqual(selectPrimaryTracks(['kick', 'kick_dry', 'kick_boom', 'snare'], info), ['snare']);
  assert.deepEqual(selectPrimaryTracks(['kick'], { kick: { muted: true } }), []);
  assert.deepEqual(selectPrimaryTracks(['sample_x', 'kick'], null), ['kick']);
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

// --- Intent overrides -------------------------------------------------------

function hitSteps(grid, key) {
  return (grid[key] || []).flatMap((hit, index) => (hit ? [index] : []));
}

function intentGrid(intent, { style = 'rock_pop', seed = 'intent1', timeSignature = '4/4', keys } = {}) {
  return generatePatternGrid({
    style,
    density: 'medium',
    seed,
    timeSignature,
    trackPatternKeys: keys || ['kick', 'snare', 'close_hat', 'open_hat', 'tom_mid', 'crash'],
    intent: {
      kickStyle: 'four_floor', hatStyle: 'eighths', snareStyle: 'backbeat',
      accents: [], fill: 'none', energy: 3,
      ...intent,
    },
  }).grid;
}

test('intent kickStyle deterministically replaces the kick row (gallop vs sparse vs four_floor)', () => {
  assert.deepEqual(hitSteps(intentGrid({ kickStyle: 'gallop' }), 'kick'), [0, 3, 6, 10, 11, 14]);
  assert.deepEqual(hitSteps(intentGrid({ kickStyle: 'sparse' }), 'kick'), [0, 15]);
  assert.deepEqual(hitSteps(intentGrid({ kickStyle: 'four_floor' }), 'kick'), [0, 4, 8, 12]);
  assert.deepEqual(hitSteps(intentGrid({ kickStyle: 'syncopated' }), 'kick'), [0, 6, 10]);
  assert.deepEqual(hitSteps(intentGrid({ kickStyle: 'double_eighths' }), 'kick'), [0, 2, 4, 6, 8, 10, 12, 14]);
  const blast = hitSteps(intentGrid({ kickStyle: 'blast' }), 'kick');
  assert.ok(blast.length > 6 && blast.length <= 12, `blast kick ${blast}`); // dense, kick cap 75%
  // Unknown styles are ignored and keep the style recipe.
  const unknown = intentGrid({ kickStyle: 'banana' });
  assert.notDeepEqual(hitSteps(unknown, 'kick'), [0, 3, 6, 10, 11, 14]);
});

test('intent kick patterns repeat per 16-step bar and truncate to the step count', () => {
  const grid = intentGrid({ kickStyle: 'gallop' }, { timeSignature: '5/4' });
  assert.equal(grid.kick.length, 20);
  assert.deepEqual(hitSteps(grid, 'kick'), [0, 3, 6, 10, 11, 14, 16, 19]);
});

test('intent hatStyle deterministically replaces the closed-hat row', () => {
  assert.deepEqual(hitSteps(intentGrid({ hatStyle: 'eighths' }), 'close_hat'), [0, 2, 4, 6, 8, 10, 12, 14]);
  assert.deepEqual(hitSteps(intentGrid({ hatStyle: 'offbeat' }), 'close_hat'), [2, 6, 10, 14]);
  assert.deepEqual(hitSteps(intentGrid({ hatStyle: 'sparse' }), 'close_hat'), [0, 8]);
  const sixteenths = intentGrid({ hatStyle: 'sixteenths' });
  assert.deepEqual(hitSteps(sixteenths, 'close_hat'), Array.from({ length: 16 }, (_, i) => i));
  // Open hat never coexists with the closed hat on the same step.
  assert.deepEqual(hitSteps(sixteenths, 'open_hat'), []);
});

test('intent snareStyle replaces/clears the snare row within the snare cap', () => {
  assert.deepEqual(hitSteps(intentGrid({ snareStyle: 'backbeat' }), 'snare'), [4, 12]);
  assert.deepEqual(hitSteps(intentGrid({ snareStyle: 'half_time' }), 'snare'), [8]);
  assert.deepEqual(hitSteps(intentGrid({ snareStyle: 'none' }), 'snare'), []);
  const blast = hitSteps(intentGrid({ snareStyle: 'blast' }), 'snare');
  assert.ok(blast.includes(4) && blast.includes(12), `blast snare ${blast}`);
  assert.ok(blast.length > 2 && blast.length <= 8, `blast snare ${blast}`); // snare cap 50%
});

test('intent accents and fill act on the last beat / downbeat / offbeats', () => {
  const crash = intentGrid({ accents: ['crash_downbeat'] });
  assert.equal(crash.crash[0], true);

  const openHat = intentGrid({ hatStyle: 'eighths', accents: ['open_hat_offbeat'] });
  assert.deepEqual(hitSteps(openHat, 'open_hat').filter(step => step % 4 === 2), [2, 6, 10, 14]);
  for (const step of [2, 6, 10, 14]) assert.equal(openHat.close_hat[step], false);

  const tomAccent = intentGrid({ accents: ['tom_fill_last_beat'] });
  assert.deepEqual([12, 13, 14, 15].map(step => tomAccent.tom_mid[step]), [true, true, true, true]);

  const tomFill = intentGrid({ fill: 'tom_fill' });
  assert.deepEqual([12, 13, 14, 15].map(step => tomFill.tom_mid[step]), [true, true, true, true]);

  const pickup = intentGrid({ kickStyle: 'sparse', fill: 'last_beat_pickup' });
  assert.equal(pickup.kick[15], true);

  const blastFill = intentGrid({ kickStyle: 'sparse', snareStyle: 'backbeat', fill: 'blast' });
  assert.deepEqual([12, 13, 14, 15].map(step => blastFill.kick[step]), [true, true, true, true]);
  assert.deepEqual([12, 13, 14, 15].map(step => blastFill.snare[step]), [true, true, true, true]);
});

test('intent overrides only touch allowed primary tracks and stay deterministic', () => {
  const keys = ['kick', 'snare', 'close_hat'];
  const grid = intentGrid(
    { accents: ['crash_downbeat', 'tom_fill_last_beat', 'open_hat_offbeat'], fill: 'tom_fill' },
    { keys },
  );
  assert.deepEqual(Object.keys(grid).sort(), keys.slice().sort());
  assert.deepEqual(
    intentGrid({ kickStyle: 'gallop' }),
    intentGrid({ kickStyle: 'gallop' }),
  );
});
