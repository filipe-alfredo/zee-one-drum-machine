import { ALL_INSTRUMENT_IDS } from '../kits/instruments.js';
import { buildEmptyGrid, getBeatGroupSize, getStepCountForSig, isValidTimeSignature } from './pattern.js';

export const GENERATOR_STYLES = Object.freeze([
  { id: 'rock_pop', label: 'Rock / Pop' },
  { id: 'hip_hop', label: 'Hip-Hop' },
  { id: 'electronic', label: 'Electronic' },
  { id: 'latin', label: 'Latin' },
  { id: 'minimal', label: 'Minimal' },
]);

export const GENERATOR_DENSITIES = Object.freeze([
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
]);

const STYLE_BY_ID = new Map(GENERATOR_STYLES.map(style => [style.id, style]));
const DENSITY_BY_ID = new Map(GENERATOR_DENSITIES.map(density => [density.id, density]));
const KNOWN_INSTRUMENT_IDS = new Set(ALL_INSTRUMENT_IDS);
const SEED_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const DEFAULT_SEED_LENGTH = 6;

export const DEFAULT_GENERATOR_STYLE = 'rock_pop';
export const DEFAULT_GENERATOR_DENSITY = 'medium';

export function isGeneratorStyle(value) {
  return STYLE_BY_ID.has(String(value || ''));
}

export function isGeneratorDensity(value) {
  return DENSITY_BY_ID.has(String(value || ''));
}

export function getGeneratorStyleLabel(styleId) {
  return (STYLE_BY_ID.get(styleId) || STYLE_BY_ID.get(DEFAULT_GENERATOR_STYLE)).label;
}

export function normalizeGeneratorSeed(value) {
  const raw = String(value || '').toLowerCase();
  let normalized = '';
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (SEED_ALPHABET.includes(char)) normalized += char;
  }
  return normalized.slice(0, 12);
}

function randomSeedChar(random) {
  return SEED_ALPHABET[Math.floor(random() * SEED_ALPHABET.length)];
}

export function createRandomSeed(random = Math.random) {
  let seed = '';
  for (let index = 0; index < DEFAULT_SEED_LENGTH; index += 1) {
    seed += randomSeedChar(random);
  }
  return seed;
}

export function resolveGeneratorSeed(value, random = Math.random) {
  const normalized = normalizeGeneratorSeed(value);
  return normalized || createRandomSeed(random);
}

// FNV-1a 32-bit hash, then mulberry32 PRNG for deterministic sequences.
function fnv1a32(input) {
  let hash = 0x811c9dc5;
  const text = String(input);
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createPrng(seedText) {
  let state = fnv1a32(seedText) >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function chance(random, probability) {
  if (probability <= 0) return false;
  if (probability >= 1) return true;
  return random() < probability;
}

function pickOne(random, items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return items[Math.floor(random() * items.length)];
}

function clamp01(value) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

const ROLE_DEFS = Object.freeze({
  kick: Object.freeze({ candidates: ['kick', 'kick_dry', 'kick_boom'] }),
  snare: Object.freeze({ candidates: ['snare', 'snare_brush', 'snare_stick', 'rimshot'] }),
  hat_closed: Object.freeze({ candidates: ['close_hat'] }),
  hat_open: Object.freeze({ candidates: ['open_hat'] }),
  tom: Object.freeze({ candidates: ['tom_mid', 'tom_low', 'tom_high'] }),
  crash: Object.freeze({ candidates: ['crash'] }),
  ride: Object.freeze({ candidates: ['ride'] }),
  perc: Object.freeze({
    candidates: [
      'clap', 'cowbell', 'wood_low', 'wood_hi',
      'maracas', 'tambourine', 'shaker', 'bongo_low', 'bongo_high',
    ],
  }),
});

const ROLE_ORDER = ['kick', 'snare', 'hat_closed', 'hat_open', 'tom', 'crash', 'ride', 'perc'];

function pickPrimary(random, available, preferredOrder) {
  for (const id of preferredOrder) {
    if (available.has(id)) return id;
  }
  const present = preferredOrder.filter(id => available.has(id));
  return pickOne(random, present);
}

function pickPercTargets(random, available, densityId) {
  const present = ROLE_DEFS.perc.candidates.filter(id => available.has(id));
  if (present.length === 0) return [];
  const maxCount = densityId === 'high' ? 2 : 1;
  const shuffled = present.slice();
  // Deterministic shuffle (Fisher-Yates) using PRNG.
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    const temp = shuffled[index];
    shuffled[index] = shuffled[swapIndex];
    shuffled[swapIndex] = temp;
  }
  // Prefer rhythm-friendly perc in low/medium by stable bias: keep shaker/tambourine/clap early when present.
  shuffled.sort((a, b) => {
    const weight = id => (['shaker', 'tambourine', 'clap', 'cowbell', 'maracas', 'bongo_high', 'bongo_low', 'wood_hi', 'wood_low'].indexOf(id));
    return weight(a) - weight(b);
  });
  // But shuffle already consumed randomness; to keep deterministic but biased, do a simple selection:
  // pick first after a deterministic rotation.
  const rotation = Math.floor(random() * shuffled.length);
  const rotated = shuffled.slice(rotation).concat(shuffled.slice(0, rotation));
  return rotated.slice(0, Math.min(maxCount, rotated.length));
}

function resolveTargets(random, trackPatternKeys) {
  const available = new Set(
    (Array.isArray(trackPatternKeys) ? trackPatternKeys : [])
      .filter(key => typeof key === 'string' && KNOWN_INSTRUMENT_IDS.has(key)),
  );

  return {
    kick: pickPrimary(random, available, ROLE_DEFS.kick.candidates),
    snare: pickPrimary(random, available, ROLE_DEFS.snare.candidates),
    hat_closed: pickPrimary(random, available, ROLE_DEFS.hat_closed.candidates),
    hat_open: pickPrimary(random, available, ROLE_DEFS.hat_open.candidates),
    tom: pickPrimary(random, available, ROLE_DEFS.tom.candidates),
    crash: pickPrimary(random, available, ROLE_DEFS.crash.candidates),
    ride: pickPrimary(random, available, ROLE_DEFS.ride.candidates),
    percAvailable: ROLE_DEFS.perc.candidates.filter(id => available.has(id)),
    available,
  };
}

function densityFactor(densityId) {
  if (densityId === 'low') return 0.65;
  if (densityId === 'high') return 1.35;
  return 1;
}

function beatStrength(beatIndex, beatsPerBar) {
  if (beatsPerBar <= 1) return 1;
  if (beatIndex === 0) return 1;
  if (beatIndex === beatsPerBar - 1) return 0.75;
  if (beatsPerBar === 4) return beatIndex === 2 ? 0.9 : 0.6; // backbeat-ish middle
  // Generic: downbeats stronger, middle weaker.
  const midpoint = (beatsPerBar - 1) / 2;
  const dist = Math.abs(beatIndex - midpoint) / midpoint;
  return 0.55 + (dist * 0.2);
}

function isBackbeat(beatIndex, beatsPerBar) {
  if (beatsPerBar === 4) return beatIndex === 1 || beatIndex === 3;
  if (beatsPerBar === 3) return beatIndex === 1;
  if (beatsPerBar === 2) return beatIndex === 1;
  // For odd meters, treat beats near middle/end as backbeat accents.
  return beatIndex === Math.floor(beatsPerBar / 2) || beatIndex === beatsPerBar - 1;
}

function isDownbeat(beatIndex, stepInBeat) {
  return stepInBeat === 0 && beatIndex === 0;
}

function pushHit(grid, key, stepIndex) {
  if (!key || !grid[key] || stepIndex < 0 || stepIndex >= grid[key].length) return;
  grid[key][stepIndex] = true;
}

function shouldPlace(random, baseProbability, densityId) {
  return chance(random, clamp01(baseProbability * densityFactor(densityId)));
}

function getStepPlan({
  styleId,
  densityId,
  random,
  stepIndex,
  stepInBeat,
  beatIndex,
  beatsPerBar,
  barIndex,
  totalBars,
}) {
  const strong = beatStrength(beatIndex, beatsPerBar);
  const backbeat = isBackbeat(beatIndex, beatsPerBar);
  const downbeat = isDownbeat(beatIndex, stepInBeat);
  const lastBeat = beatIndex === beatsPerBar - 1;
  const lastBar = barIndex === totalBars - 1;
  const fillWindow = lastBeat && lastBar && totalBars > 1;
  const density = densityId;

  const plan = {
    kick: false,
    snare: false,
    hat_closed: false,
    hat_open: false,
    tom: false,
    crash: false,
    ride: false,
    perc: false,
  };

  // Base hats: most styles use closed hats on 8ths or 16ths.
  const hatOnEighth = stepInBeat === 0 || stepInBeat === 2;
  const hatOnSixteenth = true;

  if (styleId === 'rock_pop') {
    if (stepInBeat === 0 && (beatIndex === 0 || (beatsPerBar === 4 && beatIndex === 2))) plan.kick = true;
    if (stepInBeat === 0 && backbeat) plan.snare = true;
    if (density !== 'low' && stepInBeat === 2 && beatIndex === 0 && shouldPlace(random, 0.25, density)) plan.kick = true;
    if (density === 'high' && stepInBeat === 3 && lastBeat && shouldPlace(random, 0.35, density)) plan.kick = true;
    if (hatOnEighth) plan.hat_closed = true;
    if (density === 'high' && stepInBeat === 1 && shouldPlace(random, 0.25, density)) plan.hat_closed = true;
    if (density === 'high' && stepInBeat === 3 && shouldPlace(random, 0.2, density)) plan.hat_closed = true;
    if (stepInBeat === 2 && (beatIndex === 1 || (beatsPerBar > 3 && beatIndex === beatsPerBar - 1)) && shouldPlace(random, 0.35, density)) {
      plan.hat_open = true;
      plan.hat_closed = false;
    }
    if (fillWindow && stepInBeat > 0 && shouldPlace(random, 0.25, density)) plan.tom = true;
    if (downbeat && barIndex === 0) plan.crash = true;
  } else if (styleId === 'hip_hop') {
    if (stepInBeat === 0 && beatIndex === 0) plan.kick = true;
    if (stepInBeat === 0 && (beatsPerBar === 4 ? beatIndex === 2 : backbeat && beatIndex === Math.floor(beatsPerBar / 2))) plan.snare = true;
    if (stepInBeat === 2 && shouldPlace(random, 0.2 + (strong * 0.2), density)) plan.kick = true;
    if (stepInBeat === 3 && lastBeat && shouldPlace(random, 0.25, density)) plan.kick = true;
    if (density === 'low') {
      if (hatOnEighth) plan.hat_closed = true;
    } else {
      if (hatOnSixteenth) plan.hat_closed = shouldPlace(random, stepInBeat % 2 === 0 ? 0.95 : 0.55, density);
      if (stepInBeat === 0) plan.hat_closed = true;
    }
    if (stepInBeat === 2 && lastBeat && shouldPlace(random, 0.25, density)) { plan.hat_open = true; plan.hat_closed = false; }
    if (downbeat && barIndex === 0 && shouldPlace(random, 0.5, density)) plan.crash = true;
    if (density === 'high' && stepInBeat === 3 && shouldPlace(random, 0.15, density)) plan.perc = true;
  } else if (styleId === 'electronic') {
    if (stepInBeat === 0) plan.kick = true; // four-on-the-floor per beat
    if (stepInBeat === 0 && backbeat) plan.snare = true;
    if (density === 'high' && stepInBeat === 2 && shouldPlace(random, 0.2, density)) plan.kick = true;
    if (hatOnEighth && stepInBeat === 2) plan.hat_closed = true;
    if (stepInBeat === 0 && shouldPlace(random, density === 'low' ? 0.15 : 0.35, density)) plan.hat_closed = true;
    if (density === 'high' && (stepInBeat === 1 || stepInBeat === 3) && shouldPlace(random, 0.35, density)) plan.hat_closed = true;
    if (stepInBeat === 2 && (beatIndex % 2 === 1) && shouldPlace(random, 0.45, density)) { plan.hat_open = true; plan.hat_closed = false; }
    if (downbeat && barIndex === 0) plan.crash = true;
    if (density !== 'low' && stepInBeat === 2 && shouldPlace(random, 0.2, density)) plan.perc = true;
  } else if (styleId === 'latin') {
    // Clave-ish feel: kick/tom accents + perc, lighter snare.
    if (stepInBeat === 0 && (beatIndex === 0 || beatIndex === Math.floor(beatsPerBar / 2))) plan.kick = true;
    if (stepInBeat === 3 && shouldPlace(random, 0.25, density)) plan.kick = true;
    if (stepInBeat === 0 && backbeat && shouldPlace(random, 0.7, density)) plan.snare = true;
    if (hatOnSixteenth && shouldPlace(random, stepInBeat % 2 === 0 ? 0.75 : 0.35, density)) plan.hat_closed = true;
    if (stepInBeat === 0) plan.hat_closed = true;
    if (stepInBeat === 2 && beatIndex === beatsPerBar - 1 && shouldPlace(random, 0.3, density)) { plan.hat_open = true; plan.hat_closed = false; }
    if (stepInBeat === 0 && shouldPlace(random, 0.2, density)) plan.tom = true;
    if (stepInBeat === 2 && shouldPlace(random, 0.35, density)) plan.perc = true;
    if (stepInBeat === 0 && beatIndex !== 0 && shouldPlace(random, 0.2, density)) plan.perc = true;
    if (downbeat && barIndex === 0 && shouldPlace(random, 0.35, density)) plan.crash = true;
  } else if (styleId === 'minimal') {
    if (stepInBeat === 0 && beatIndex === 0) plan.kick = true;
    if (stepInBeat === 0 && beatsPerBar === 4 && beatIndex === 2 && density !== 'low') plan.kick = true;
    if (stepInBeat === 0 && backbeat && density !== 'low') plan.snare = true;
    if (stepInBeat === 0 && backbeat && density === 'low' && beatIndex === (beatsPerBar === 4 ? 2 : Math.floor(beatsPerBar / 2))) plan.snare = true;
    if (hatOnEighth && shouldPlace(random, density === 'high' ? 0.85 : 0.65, density)) plan.hat_closed = true;
    if (stepInBeat === 2 && lastBeat && density === 'high' && shouldPlace(random, 0.2, density)) { plan.hat_open = true; plan.hat_closed = false; }
    if (downbeat && barIndex === 0 && density === 'high' && shouldPlace(random, 0.25, density)) plan.ride = true;
  } else {
    // Fallback to rock_pop basics.
    if (stepInBeat === 0 && (beatIndex === 0 || backbeat)) plan.kick = beatIndex === 0 || (beatsPerBar === 4 && beatIndex === 2);
    if (stepInBeat === 0 && backbeat) plan.snare = true;
    if (hatOnEighth) plan.hat_closed = true;
  }

  // Small deterministic fill variation for multi-bar patterns on last bar.
  if (fillWindow && styleId !== 'minimal') {
    if (stepInBeat === 3 && shouldPlace(random, 0.2, density)) plan.snare = plan.snare || shouldPlace(random, 0.5, density);
  }

  // Ensure open hat doesn't coexist with closed on same step.
  if (plan.hat_open) plan.hat_closed = false;
  // Avoid piling kick+tom on same step too often.
  if (plan.kick && plan.tom && !shouldPlace(random, 0.25, density)) plan.tom = false;

  return plan;
}

export function getKnownInstrumentTrackKeys(trackPatternKeys) {
  const seen = new Set();
  const keys = [];
  for (const key of Array.isArray(trackPatternKeys) ? trackPatternKeys : []) {
    if (typeof key !== 'string' || !key || seen.has(key)) continue;
    seen.add(key);
    if (KNOWN_INSTRUMENT_IDS.has(key)) keys.push(key);
  }
  return keys;
}

export function generatePatternGrid({
  style = DEFAULT_GENERATOR_STYLE,
  density = DEFAULT_GENERATOR_DENSITY,
  seed = '',
  timeSignature = '4/4',
  trackPatternKeys = [],
} = {}) {
  const resolvedStyle = isGeneratorStyle(style) ? style : DEFAULT_GENERATOR_STYLE;
  const resolvedDensity = isGeneratorDensity(density) ? density : DEFAULT_GENERATOR_DENSITY;
  const resolvedSeed = resolveGeneratorSeed(seed);
  const signature = isValidTimeSignature(timeSignature) ? timeSignature : '4/4';
  const totalSteps = getStepCountForSig(signature);
  const beatGroup = getBeatGroupSize(); // 4
  const beatsPerBar = Math.max(1, Math.round(totalSteps / beatGroup));

  const allKeys = Array.isArray(trackPatternKeys) ? trackPatternKeys : [];
  const grid = buildEmptyGrid(totalSteps, allKeys);

  // PRNG consumed in stable order: target selection first, then steps.
  const random = createPrng(`${resolvedStyle}|${resolvedDensity}|${resolvedSeed}|${signature}`);
  const targets = resolveTargets(random, allKeys);
  const percTargets = pickPercTargets(random, new Set(targets.percAvailable), resolvedDensity);

  // For multi-bar (multiples of 16), treat each 16-step block as a "bar" for variation.
  const stepsPerBar = 16;
  const totalBars = totalSteps % stepsPerBar === 0 ? (totalSteps / stepsPerBar) : 1;

  for (let stepIndex = 0; stepIndex < totalSteps; stepIndex += 1) {
    const beatIndex = Math.floor(stepIndex / beatGroup);
    const stepInBeat = stepIndex % beatGroup;
    const barIndex = totalSteps % stepsPerBar === 0 ? Math.floor(stepIndex / stepsPerBar) : 0;
    const beatInBar = totalSteps % stepsPerBar === 0 ? (beatIndex % (stepsPerBar / beatGroup)) : beatIndex;
    const beatsForPlan = totalSteps % stepsPerBar === 0 ? (stepsPerBar / beatGroup) : beatsPerBar;

    const plan = getStepPlan({
      styleId: resolvedStyle,
      densityId: resolvedDensity,
      random,
      stepIndex,
      stepInBeat,
      beatIndex: beatInBar,
      beatsPerBar: beatsForPlan,
      barIndex,
      totalBars,
    });

    if (plan.kick) pushHit(grid, targets.kick, stepIndex);
    if (plan.snare) pushHit(grid, targets.snare, stepIndex);
    if (plan.hat_closed) pushHit(grid, targets.hat_closed, stepIndex);
    if (plan.hat_open) pushHit(grid, targets.hat_open, stepIndex);
    if (plan.tom) pushHit(grid, targets.tom, stepIndex);
    if (plan.crash) pushHit(grid, targets.crash, stepIndex);
    if (plan.ride) pushHit(grid, targets.ride, stepIndex);
    if (plan.perc && percTargets.length > 0) {
      // Place on primary perc; occasionally alternate to second for high density.
      const percKey = (percTargets.length > 1 && densityFactor(resolvedDensity) > 1 && shouldPlace(random, 0.25, resolvedDensity))
        ? percTargets[1]
        : percTargets[0];
      pushHit(grid, percKey, stepIndex);
    }
  }

  // Guarantee at least a minimal pulse when there are known targets but nothing landed (rare).
  const hasAnyHit = Object.keys(grid).some(key => Array.isArray(grid[key]) && grid[key].some(Boolean));
  if (!hasAnyHit && targets.kick) {
    pushHit(grid, targets.kick, 0);
    if (targets.snare && beatsPerBar >= 2) {
      const backbeatStep = Math.min(totalSteps - 1, beatGroup * Math.floor(beatsPerBar / 2));
      pushHit(grid, targets.snare, backbeatStep);
    }
  }

  return {
    grid,
    seed: resolvedSeed,
    style: resolvedStyle,
    density: resolvedDensity,
    timeSignature: signature,
    totalSteps,
  };
}
