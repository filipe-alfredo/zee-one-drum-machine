import { ALL_INSTRUMENT_IDS } from '../kits/instruments.js';
import { buildEmptyGrid, getBeatGroupSize, getStepCountForSig, isValidTimeSignature } from './pattern.js';

export const GENERATOR_STYLES = Object.freeze([
  { id: 'rock_pop', label: 'Rock / Pop' },
  { id: 'hip_hop', label: 'Hip-Hop' },
  { id: 'electronic', label: 'Electronic' },
  { id: 'latin', label: 'Latin' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'metal', label: 'Metal' },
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

// Stable preference for the (at most two) primary percussion tracks exposed
// to consumers that must not mix variants of the same role (e.g. the AI
// assistant context): clap/shaker/tambourine first, then the remaining
// percussive voices in a fixed order.
export const PRIMARY_PERC_PREFERENCE = Object.freeze([
  'clap', 'shaker', 'tambourine', 'cowbell', 'maracas',
  'bongo_low', 'bongo_high', 'wood_low', 'wood_hi',
]);

const ROLE_BY_INSTRUMENT = new Map();
for (const role of ROLE_ORDER) {
  for (const id of ROLE_DEFS[role].candidates) ROLE_BY_INSTRUMENT.set(id, role);
}

/** Role key (`kick`, `snare`, `hat_closed`, …) for a known instrument id, else null. */
export function getInstrumentRole(instrumentId) {
  return ROLE_BY_INSTRUMENT.get(instrumentId) || null;
}

function trackInfoFor(trackInfo, id) {
  if (trackInfo === null || trackInfo === undefined) return undefined;
  if (typeof trackInfo === 'function') return trackInfo(id);
  if (trackInfo instanceof Map) return trackInfo.get(id);
  if (trackInfo instanceof Set) return trackInfo.has(id);
  if (typeof trackInfo === 'object') return trackInfo[id];
  return undefined;
}

// Audibility follows the product mixer (see sequencer/mixer.js), extended
// with the volume-0 rule for AI context selection: hidden tracks are silent,
// solo takes precedence over mute, and a 0 volume channel cannot sound.
// Missing info (or a missing field) uses the mixer defaults: visible, not
// muted/soloed, full volume. A boolean info entry means "audible as-is".
function isPrimaryAudible(info, anySolo) {
  if (info === false) return false;
  if (info === true || info === null || info === undefined) {
    // No per-track info: still subject to an active solo elsewhere, which
    // the caller expresses via options.anySolo.
    return !anySolo || (info && typeof info === 'object' && info.solo === true);
  }
  if (typeof info !== 'object') return Boolean(info) && !anySolo;
  if (info.visible === false) return false;
  const volume = typeof info.volume === 'number' && Number.isFinite(info.volume) ? info.volume : 1;
  if (volume <= 0) return false;
  if (anySolo) return info.solo === true;
  return info.muted !== true;
}

/**
 * Select at most one primary instrument per role from `candidateIds`:
 * exactly one audible/visible variant per role (in ROLE_DEFS preference
 * order) and at most two primary percussion tracks (PRIMARY_PERC_PREFERENCE
 * order). `trackInfo` may be omitted (every candidate audible), a map/Map
 * id → `{ muted, solo, visible, volume }` (or boolean), a Set of audible
 * ids, or a function id → info. When any candidate is soloed, only soloed
 * tracks are audible. Roles with no audible candidate are omitted; unknown
 * ids never appear. Returns [] when nothing audible remains — callers that
 * need a non-empty list decide on their own fallback.
 */
export function selectPrimaryTracks(candidateIds, trackInfo = null, { anySolo, maxPerc = 2 } = {}) {
  const available = [];
  const seen = new Set();
  for (const id of Array.isArray(candidateIds) ? candidateIds : []) {
    if (typeof id !== 'string' || !id || seen.has(id) || !KNOWN_INSTRUMENT_IDS.has(id)) continue;
    seen.add(id);
    available.push(id);
  }
  const soloActive = anySolo !== undefined
    ? Boolean(anySolo)
    : available.some(id => {
        const info = trackInfoFor(trackInfo, id);
        return Boolean(info && typeof info === 'object' && info.solo === true);
      });
  const audible = new Set(available.filter(id => isPrimaryAudible(trackInfoFor(trackInfo, id), soloActive)));

  const selected = [];
  for (const role of ROLE_ORDER) {
    if (role === 'perc') {
      const ordered = PRIMARY_PERC_PREFERENCE.filter(id => audible.has(id));
      for (const id of ROLE_DEFS.perc.candidates) {
        if (audible.has(id) && !ordered.includes(id)) ordered.push(id);
      }
      selected.push(...ordered.slice(0, Math.max(0, Math.floor(maxPerc) || 0)));
    } else {
      const primary = ROLE_DEFS[role].candidates.find(id => audible.has(id));
      if (primary) selected.push(primary);
    }
  }
  return selected;
}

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

// Nuclear (kick/snare/hat) templates per style. One kick template — and,
// where the style supports it, one snare and one hat-density variant — is
// drawn per generation from the seeded RNG (see resolveStyleTemplates), so
// the core pulse genuinely varies with the seed instead of being a fixed
// recipe per style. Styles without a pool keep their original recipe.
const NUCLEAR_STYLE_TEMPLATES = Object.freeze({
  rock_pop: Object.freeze({
    kick: Object.freeze(['rock_basic', 'rock_pocket', 'rock_driving']),
  }),
  hip_hop: Object.freeze({
    kick: Object.freeze(['hiphop_syncopated_a', 'hiphop_syncopated_b', 'hiphop_sparse']),
    snare: Object.freeze(['trap_center', 'trap_center_last', 'trap_half']),
    hat: Object.freeze(['hats_sixteenths', 'hats_eighths_plus', 'hats_sparse']),
  }),
  metal: Object.freeze({
    kick: Object.freeze(['double_eighths', 'gallop', 'blast_lite', 'double_sixteenths']),
    snare: Object.freeze(['backbeat', 'backbeat_blast', 'driving_blast']),
    hat: Object.freeze(['hats_sixteenths', 'hats_eighths_driving', 'hats_sparse']),
  }),
});

function resolveStyleTemplates(random, styleId) {
  const pool = NUCLEAR_STYLE_TEMPLATES[styleId];
  if (!pool) return null;
  return Object.freeze({
    kick: pickOne(random, pool.kick),
    snare: pool.snare ? pickOne(random, pool.snare) : null,
    hat: pool.hat ? pickOne(random, pool.hat) : null,
  });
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
  templates = null,
}) {
  const backbeat = isBackbeat(beatIndex, beatsPerBar);
  const downbeat = isDownbeat(beatIndex, stepInBeat);
  const lastBeat = beatIndex === beatsPerBar - 1;
  const lastBar = barIndex === totalBars - 1;
  const fillWindow = lastBeat && lastBar && totalBars > 1;
  const density = densityId;
  // Nuclear templates resolved once per generation (seeded RNG); null keeps
  // each style's original core recipe.
  const kickVariant = templates ? templates.kick : null;
  const snareVariant = templates ? templates.snare : null;
  const hatVariant = templates ? templates.hat : null;
  const centerBeat = beatsPerBar === 4 ? 2 : Math.floor(beatsPerBar / 2);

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
    if (kickVariant === 'rock_pocket') {
      if (stepInBeat === 0 && beatIndex === 0) plan.kick = true;
      if (stepInBeat === 2 && beatIndex === 0) plan.kick = true;
      if (stepInBeat === 0 && beatsPerBar === 4 && beatIndex === 2) plan.kick = true;
    } else if (kickVariant === 'rock_driving') {
      if (stepInBeat === 0 && (beatIndex === 0 || (beatsPerBar === 4 && beatIndex === 2))) plan.kick = true;
      if (stepInBeat === 2 && (beatIndex === 2 || lastBeat)) plan.kick = true;
    } else {
      // rock_basic (and the no-template fallback): the original core.
      if (stepInBeat === 0 && (beatIndex === 0 || (beatsPerBar === 4 && beatIndex === 2))) plan.kick = true;
    }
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
    // Kick core is the per-generation template (deterministic positions);
    // the former per-step kick probabilities are gone so the templates stay
    // genuinely distinct instead of blurring into one recipe.
    if (kickVariant === 'hiphop_syncopated_b') {
      if (stepInBeat === 0 && beatIndex === 0) plan.kick = true;
      if (stepInBeat === 2 && beatIndex === 1) plan.kick = true;
      if (stepInBeat === 0 && beatIndex === centerBeat) plan.kick = true;
    } else if (kickVariant === 'hiphop_sparse') {
      if (stepInBeat === 0 && beatIndex === 0) plan.kick = true;
      if (stepInBeat === 3 && beatIndex === centerBeat) plan.kick = true;
    } else {
      // hiphop_syncopated_a (and the no-template fallback).
      if (stepInBeat === 0 && beatIndex === 0) plan.kick = true;
      if (stepInBeat === 2 && beatIndex === centerBeat) plan.kick = true;
      if (stepInBeat === 3 && lastBeat) plan.kick = true;
    }
    if (snareVariant === 'trap_center_last') {
      if (stepInBeat === 0 && beatIndex === centerBeat) plan.snare = true;
      if (stepInBeat === 0 && lastBeat) plan.snare = true;
    } else if (snareVariant === 'trap_half') {
      if (stepInBeat === 0 && lastBeat) plan.snare = true;
    } else {
      // trap_center (and the no-template fallback): the original placement.
      if (stepInBeat === 0 && (beatsPerBar === 4 ? beatIndex === 2 : backbeat && beatIndex === Math.floor(beatsPerBar / 2))) plan.snare = true;
    }
    if (density === 'low') {
      if (hatOnEighth) plan.hat_closed = true;
    } else {
      let evenProb = 0.95;
      let oddProb = 0.55;
      if (hatVariant === 'hats_eighths_plus') { evenProb = 0.98; oddProb = 0.25; }
      else if (hatVariant === 'hats_sparse') { evenProb = 0.85; oddProb = 0.12; }
      if (hatOnSixteenth) plan.hat_closed = shouldPlace(random, stepInBeat % 2 === 0 ? evenProb : oddProb, density);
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
  } else if (styleId === 'metal') {
    // Thrash kick/snare core is the per-generation template: double-eighths,
    // gallop and blast-lite stay distinct pulses instead of saturating into
    // "kick almost everywhere" via stacked per-step probabilities. Every
    // template keeps >=8 kick hits per 4/4 bar (blast-lite/gallop peak at
    // the existing 75% kick cap) and crash on the opening downbeat below.
    if (kickVariant === 'gallop') {
      if (stepInBeat === 0 || stepInBeat === 2) plan.kick = true;
      if (stepInBeat === 3 && shouldPlace(random, density === 'low' ? 0.45 : 0.95, density)) plan.kick = true; // gallop tail
    } else if (kickVariant === 'blast_lite') {
      if (stepInBeat === 0 || stepInBeat === 2) plan.kick = true;
      if (stepInBeat === 1 && beatIndex % 2 === 0 && shouldPlace(random, density === 'low' ? 0.45 : 0.95, density)) plan.kick = true;
      if (stepInBeat === 3 && beatIndex % 2 === 0 && shouldPlace(random, 0.25, density)) plan.kick = true;
    } else if (kickVariant === 'double_sixteenths') {
      if (stepInBeat === 0 || stepInBeat === 1) plan.kick = true;
      if (stepInBeat === 2 && lastBeat) plan.kick = true;
    } else {
      // double_eighths (and the no-template fallback): the eighth pulse only.
      if (stepInBeat === 0 || stepInBeat === 2) plan.kick = true;
    }
    if (stepInBeat === 0 && backbeat) plan.snare = true;
    if (snareVariant === 'driving_blast' && stepInBeat === 0 && beatIndex === 0) plan.snare = true;
    if (snareVariant === 'backbeat_blast' || snareVariant === 'driving_blast') {
      if (stepInBeat === 2 && beatIndex % 2 === 0 && shouldPlace(random, 0.4, density)) plan.snare = true; // blast-ish accents
      if (lastBeat && stepInBeat === 3 && shouldPlace(random, 0.5, density)) plan.snare = true; // fill pickup
    }
    if (density === 'low') {
      if (hatOnEighth) plan.hat_closed = true;
    } else {
      let evenProb = 0.95;
      let oddProb = 0.8;
      if (hatVariant === 'hats_eighths_driving') { evenProb = 0.98; oddProb = 0.35; }
      else if (hatVariant === 'hats_sparse') { evenProb = 0.85; oddProb = 0.5; }
      plan.hat_closed = shouldPlace(random, stepInBeat % 2 === 0 ? evenProb : oddProb, density);
      if (stepInBeat === 0) plan.hat_closed = true;
    }
    if (stepInBeat === 2 && lastBeat && shouldPlace(random, 0.25, density)) { plan.hat_open = true; plan.hat_closed = false; }
    if (fillWindow && stepInBeat > 0 && shouldPlace(random, 0.35, density)) plan.tom = true;
    if (downbeat && barIndex === 0) plan.crash = true;
    if (density === 'high' && stepInBeat === 3 && shouldPlace(random, 0.15, density)) plan.perc = true;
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

// Deterministic intent overrides (per 16-step bar, repeated per bar and
// truncated to the actual step count). Applied over the style recipe on the
// already-selected primary track of each role, so only allowed tracks change.
const INTENT_KICK_PATTERNS = Object.freeze({
  four_floor: Object.freeze([0, 4, 8, 12]),
  double_eighths: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]),
  gallop: Object.freeze([0, 3, 6, 10, 11, 14]),
  sparse: Object.freeze([0, 15]),
  syncopated: Object.freeze([0, 6, 10]),
  blast: Object.freeze([0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14]),
});
const INTENT_HAT_PATTERNS = Object.freeze({
  eighths: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]),
  sixteenths: Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]),
  offbeat: Object.freeze([2, 6, 10, 14]),
  sparse: Object.freeze([0, 8]),
});
const INTENT_SNARE_PATTERNS = Object.freeze({
  backbeat: Object.freeze([4, 12]),
  half_time: Object.freeze([8]),
  blast: Object.freeze([0, 3, 4, 7, 8, 11, 12, 15]),
});

function intentCapForRole(role, totalSteps) {
  if (role === 'kick') return Math.floor(0.75 * totalSteps);
  if (role === 'snare' || role === 'tom') return Math.floor(0.5 * totalSteps);
  if (role === 'crash') return Math.max(1, Math.floor(0.25 * totalSteps));
  if (role === 'hat_closed' || role === 'hat_open') return totalSteps;
  if (role === 'ride') return Math.floor(0.75 * totalSteps);
  return totalSteps;
}

function applyIntentOverrides(grid, targets, intent, totalSteps, beatGroup) {
  if (!intent || typeof intent !== 'object') return;
  const barSteps = 16;
  const toSteps = (offsets) => {
    const steps = [];
    for (let step = 0; step < totalSteps; step += 1) {
      if (offsets.includes(step % barSteps)) steps.push(step);
    }
    return steps;
  };
  const touched = new Map(); // trackKey -> role
  const rowFor = (key, role) => {
    if (!key || !Array.isArray(grid[key])) return null;
    touched.set(key, role);
    return grid[key];
  };
  const setSteps = (key, role, steps) => {
    const row = rowFor(key, role);
    if (!row) return;
    row.fill(false);
    for (const step of steps) if (step >= 0 && step < totalSteps) row[step] = true;
  };
  const addSteps = (key, role, steps) => {
    const row = rowFor(key, role);
    if (!row) return;
    for (const step of steps) if (step >= 0 && step < totalSteps) row[step] = true;
  };
  const clearRow = (key, role) => {
    const row = rowFor(key, role);
    if (row) row.fill(false);
  };
  const lastBeatStart = Math.max(0, totalSteps - beatGroup);
  const lastBeatSteps = [];
  for (let step = lastBeatStart; step < totalSteps; step += 1) lastBeatSteps.push(step);
  const offbeatSteps = toSteps(INTENT_HAT_PATTERNS.offbeat);

  const kickPattern = INTENT_KICK_PATTERNS[intent.kickStyle];
  if (kickPattern) setSteps(targets.kick, 'kick', toSteps(kickPattern));

  const hatPattern = INTENT_HAT_PATTERNS[intent.hatStyle];
  if (hatPattern) {
    const steps = toSteps(hatPattern);
    setSteps(targets.hat_closed, 'hat_closed', steps);
    // An open hat never coexists with a closed hat on the same step.
    if (targets.hat_open && Array.isArray(grid[targets.hat_open]) && targets.hat_open !== targets.hat_closed) {
      touched.set(targets.hat_open, 'hat_open');
      for (const step of steps) grid[targets.hat_open][step] = false;
    }
  }

  if (intent.snareStyle === 'none') {
    clearRow(targets.snare, 'snare');
  } else {
    const snarePattern = INTENT_SNARE_PATTERNS[intent.snareStyle];
    if (snarePattern) setSteps(targets.snare, 'snare', toSteps(snarePattern));
  }

  const accents = Array.isArray(intent.accents) ? intent.accents : [];
  if (accents.includes('crash_downbeat')) addSteps(targets.crash, 'crash', [0]);
  if (accents.includes('open_hat_offbeat')) {
    addSteps(targets.hat_open, 'hat_open', offbeatSteps);
    if (targets.hat_open && targets.hat_closed && Array.isArray(grid[targets.hat_closed]) && targets.hat_open !== targets.hat_closed) {
      touched.set(targets.hat_closed, 'hat_closed');
      for (const step of offbeatSteps) grid[targets.hat_closed][step] = false;
    }
  }
  if (accents.includes('tom_fill_last_beat')) addSteps(targets.tom, 'tom', lastBeatSteps);

  if (intent.fill === 'last_beat_pickup') {
    addSteps(targets.kick, 'kick', [totalSteps - 1]);
  } else if (intent.fill === 'tom_fill') {
    addSteps(targets.tom, 'tom', lastBeatSteps);
  } else if (intent.fill === 'blast') {
    addSteps(targets.kick, 'kick', lastBeatSteps);
    addSteps(targets.snare, 'snare', lastBeatSteps);
  }

  // Existing musical per-role caps stay hard limits over the overrides.
  for (const [key, role] of touched) {
    const cap = intentCapForRole(role, totalSteps);
    const row = grid[key];
    let count = row.reduce((sum, hit) => sum + (hit ? 1 : 0), 0);
    for (let step = totalSteps - 1; step >= 0 && count > cap; step -= 1) {
      if (row[step]) { row[step] = false; count -= 1; }
    }
  }
}

export function generatePatternGrid({
  style = DEFAULT_GENERATOR_STYLE,
  density = DEFAULT_GENERATOR_DENSITY,
  seed = '',
  timeSignature = '4/4',
  trackPatternKeys = [],
  intent = null,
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

  // PRNG consumed in stable order: target selection, perc targets, then the
  // nuclear templates (one draw per generation), then steps.
  const random = createPrng(`${resolvedStyle}|${resolvedDensity}|${resolvedSeed}|${signature}`);
  const targets = resolveTargets(random, allKeys);
  const percTargets = pickPercTargets(random, new Set(targets.percAvailable), resolvedDensity);
  const templates = resolveStyleTemplates(random, resolvedStyle);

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
      templates,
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

  // Intent overrides replace the primary-role rows above, deterministically
  // and within the musical caps; other roles keep the style recipe (and its
  // seed-dependent variation).
  applyIntentOverrides(grid, targets, intent, totalSteps, beatGroup);

  // Guarantee at least a minimal pulse when there are known targets but nothing landed (rare).
  const hasAnyHit = Object.keys(grid).some(key => Array.isArray(grid[key]) && grid[key].some(Boolean));
  if (!hasAnyHit && targets.kick) {
    pushHit(grid, targets.kick, 0);
    if (targets.snare && beatsPerBar >= 2 && intent?.snareStyle !== 'none') {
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
