/**
 * Strict validator for AI-generated drum patterns — Slice 0.
 *
 * Implements the mandatory pipeline of docs/ROADMAP-V2.md §3.6:
 * 16 KB limit → strict JSON parse → single whole-response fence fallback
 * (```json / ``` wrapping the entire reply; extracting JSON from prose is
 * forbidden) → plain-object shape → exact `timeSignature`/`steps` echo →
 * bpm/swing/humanize (clamp + warning, reusing the product helpers; numeric
 * strings are coerced, anything else falls back to the context default
 * instead of rejecting — small models often omit or mistype these fields)
 * → `tracks` container normalization (plain object as-is; a JSON object/array
 * string or an array of entries — objects with id aliases
 * `id|track|trackId|instrument|instrumentId|drum|voice|part|name|label` and
 * step aliases `steps|indices|hits|activeSteps|notes|positions|triggers|
 * active|pattern|grid|stepsOn|on|values`, `"kick:0,4"`-style strings, or
 * single-key `{kick:[…]}` objects, merged by id; entries with no recognizable
 * id/step field are discarded with a warning instead of failing the container;
 * a `pattern`-nested object carrying `tracks`, or top-level instrument keys
 * with no `tracks` field at all, are unwrapped/synthesized; humanized labels
 * (`Kick`, `Closed Hat`, `hihat`, …) map to catalog ids with a warning —
 * small 1B models commonly emit those shapes) → per-track value normalization
 * (integer strings, comma/space/semicolon-separated strings, a single
 * integer, a `{steps|…}` object, an all-boolean grid (indices of `true`), or
 * a step map (`{"0":true,"4":1}`) are coerced with a warning; a track with
 * non-coercible values — mixed bool element, non-integer float, embedded
 * object, non-numeric token — is discarded with a warning instead of
 * rejecting everything, while a numerically coercible index outside
 * `0..steps-1` still rejects the whole response) → unknown tracks discarded
 * with warning, all-unknown/discarded rejected → dedupe + sort → zero hits
 * rejected → dangerous keys rejected. Only containers with no usable entry
 * and no recognizable form (bare `[0,4]`, non-JSON string, `null`, …) keep
 * the `invalid_tracks` rejection.
 *
 * On success returns `{ pattern, warnings }` where `pattern` is plain data
 * `{ bpm, swing, humanize, timeSignature, steps, tracks: { id: [indices] } }`.
 * bpm/swing/humanize are the model's musical PROPOSAL (clamped + warned);
 * timeSignature/steps are the exact inherited echo. The candidate applies
 * the clamped proposal and keeps the inherited signature/steps.
 *
 * On failure throws `PatternValidationError` with a stable snake_case `code`
 * (suitable for the single repair round-trip of §3.7):
 *   response_too_large | response_truncated | invalid_json | dangerous_key |
 *   invalid_shape | time_signature_mismatch | steps_mismatch |
 *   invalid_tracks | index_out_of_range |
 *   no_valid_tracks | no_hits | invalid_context
 * (`invalid_index` is retired by the discard-track normalization above:
 * non-coercible values now discard their track instead of rejecting.)
 * Warnings are stable strings: `clamped:<field>`, `coerced:<field>`,
 * `defaulted:<field>`, `coerced:tracks`, `coerced:pattern`,
 * `coerced_track:<id>`, `discarded_track:<id>`, `discarded_track_entry[:<id>]`,
 * `mapped_track:<raw>-><id>`, `unknown_track:<id>`, `unexpected_field:<name>`.
 *
 * Input: raw model text (strictly a string), or a chat result object
 * `{ text, doneReason }`/`{ text, done_reason }` as returned by
 * `ollama-client.js`. Context: `{ timeSignature, steps, allowedTracks,
 * bpm?, swing?, humanize? }` (allowedTracks defaults to every built-in
 * instrument id; the optional numeric defaults fall back to 120/0/0).
 */
import { ALL_INSTRUMENT_IDS, INSTRUMENT_BY_ID } from '../kits/instruments.js';
import { normalizeHumanize, normalizeSwing } from '../sequencer/pattern.js';
import { clampBpm } from '../utils/helpers.js';

export const MAX_RESPONSE_BYTES = 16 * 1024;

// Closed intent vocabularies (canonical definitions; pattern-response-schema
// re-exports them for the formal intent JSON Schema). Values outside these
// lists fail intent validation with the repairable code `invalid_intent`,
// so the single repair round-trip can correct them.
export const INTENT_GENRES = Object.freeze([
  'metal', 'house', 'techno', 'trap', 'boom_bap', 'rock_pop', 'latin', 'minimal', 'electronic',
]);
export const INTENT_DENSITIES = Object.freeze(['low', 'medium', 'high']);
export const INTENT_KICK_STYLES = Object.freeze([
  'four_floor', 'double_eighths', 'gallop', 'sparse', 'syncopated', 'blast',
]);
export const INTENT_HAT_STYLES = Object.freeze(['eighths', 'sixteenths', 'offbeat', 'sparse']);
export const INTENT_SNARE_STYLES = Object.freeze(['backbeat', 'half_time', 'blast', 'none']);
export const INTENT_ACCENTS = Object.freeze(['crash_downbeat', 'tom_fill_last_beat', 'open_hat_offbeat']);
export const INTENT_FILLS = Object.freeze(['none', 'last_beat_pickup', 'tom_fill', 'blast']);
export const INTENT_ENERGY_MIN = 1;
export const INTENT_ENERGY_MAX = 5;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_FIELDS = new Set(['bpm', 'swing', 'humanize', 'timeSignature', 'steps', 'tracks']);
// A fence pair wrapping the WHOLE (trimmed) response — nothing before/after.
const WHOLE_FENCE = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/i;
// Plain decimal only: no exponent, leading `+`, or bare `.5` — small models
// emit `"164"` / `"10.5"`, those are coerced; anything else defaults.
const NUMERIC_STRING = /^-?\d+(\.\d+)?$/;
// Alternate spellings small models use for a track entry / its step list.
const TRACK_ID_KEYS = [
  'id', 'track', 'trackId', 'instrument', 'instrumentId', 'drum', 'voice', 'part', 'name', 'label',
];
const TRACK_VALUE_KEYS = [
  'steps', 'indices', 'hits', 'activeSteps', 'notes', 'positions', 'triggers',
  'active', 'pattern', 'grid', 'stepsOn', 'on', 'values',
];

// Humanized instrument labels → catalog ids. Exact ids and catalog `name`s
// are registered automatically; the aliases below cover the spellings small
// models commonly invent (`hihat`, `kick drum`, `floor tom`, …). Lookup is
// case-insensitive and separator-insensitive (`close_hat` ≡ `Close Hat` ≡
// `closehat`). Keywords from the catalog are NOT used generically: several
// are substrings (`hi`, `low`, `mid`) that would mis-map.
function normalizeTrackLabel(value) {
  return String(value).trim().toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TRACK_LABEL_LOOKUP = new Map();
function registerTrackLabel(label, targetId) {
  const normalized = normalizeTrackLabel(label);
  if (!normalized || TRACK_LABEL_LOOKUP.has(normalized)) return;
  TRACK_LABEL_LOOKUP.set(normalized, targetId);
  const compact = normalized.replace(/ /g, '');
  if (!TRACK_LABEL_LOOKUP.has(compact)) TRACK_LABEL_LOOKUP.set(compact, targetId);
}
for (const instrument of INSTRUMENT_BY_ID.values()) {
  registerTrackLabel(instrument.id, instrument.id);
  registerTrackLabel(instrument.name, instrument.id);
}
for (const [targetId, aliases] of Object.entries({
  kick: ['kick drum', 'bass drum', 'bassdrum', 'bd'],
  snare: ['snare drum', 'sd'],
  snare_stick: ['snare stick', 'side stick', 'sidestick', 'cross stick'],
  close_hat: ['closed hat', 'hihat', 'hi-hat', 'hi hat', 'closed hihat', 'closed hi-hat', 'closed hi hat', 'hh', 'ch'],
  open_hat: ['open hihat', 'open hi-hat', 'open hi hat', 'oh'],
  tom_low: ['floor tom', 'tom 3', 'tom3'],
  tom_mid: ['tom 2', 'tom2'],
  tom_high: ['tom 1', 'tom1'],
  rimshot: ['rim shot', 'rim'],
  wood_hi: ['clave', 'wood hi', 'woodblock hi', 'woodblock high'],
  wood_low: ['woodblock low'],
  clap: ['cp'],
  cowbell: ['cb'],
  tambourine: ['tamb'],
})) {
  for (const alias of aliases) registerTrackLabel(alias, targetId);
}

// Canonical catalog id for a raw label/id, or null when unrecognized.
function resolveTrackLabel(rawId) {
  if (typeof rawId !== 'string' || !rawId.trim() || DANGEROUS_KEYS.has(rawId)) return null;
  if (INSTRUMENT_BY_ID.has(rawId)) return rawId;
  return TRACK_LABEL_LOOKUP.get(normalizeTrackLabel(rawId)) ?? null;
}

// Map a raw track key to its canonical id (unknown labels pass through so
// the downstream `unknown_track:<id>` handling still applies), warning once
// per distinct `raw->canonical` pair when a humanized alias was mapped.
function canonicalizeTrackId(rawId, warnings, mappedSeen) {
  const canonical = resolveTrackLabel(rawId) ?? rawId;
  if (canonical !== rawId) {
    const warning = `mapped_track:${rawId}->${canonical}`;
    if (!mappedSeen.has(warning)) {
      mappedSeen.add(warning);
      warnings.push(warning);
    }
  }
  return canonical;
}

export class PatternValidationError extends Error {
  constructor(code, message, { receivedChars } = {}) {
    super(message);
    this.name = 'PatternValidationError';
    this.code = code;
    if (Number.isFinite(receivedChars)) this.receivedChars = receivedChars;
  }
}

function fail(code, message, details) {
  throw new PatternValidationError(code, message, details);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function byteLength(text) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return text.length;
}

function assertNoDangerousKeys(value) {
  const stack = [value];
  while (stack.length) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      stack.push(...current);
    } else if (isPlainObject(current)) {
      for (const key of Object.keys(current)) {
        if (DANGEROUS_KEYS.has(key)) fail('dangerous_key', 'The response contains a forbidden key.');
        stack.push(current[key]);
      }
    }
  }
}

function parseStrict(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function parseResponse(text) {
  const trimmed = text.trim();
  const direct = parseStrict(trimmed);
  if (direct.ok) return direct.value;
  // Single fallback: fences wrapping the entire response, parsed once more.
  const fenced = trimmed.match(WHOLE_FENCE);
  if (fenced) {
    const unwrapped = parseStrict(fenced[1].trim());
    if (unwrapped.ok) return unwrapped.value;
  }
  fail('invalid_json', 'The model response is not a single strict JSON object.');
}

// Shared strict-parse entry point (size limit → truncation → strict JSON /
// single whole-response fence) reused by the pattern and intent validators.
// Accepts raw text or a chat result `{ text, doneReason }`.
export function parseStrictJsonResponse(raw, options = {}) {
  let text = raw;
  let doneReason = options.doneReason ?? options.done_reason;
  if (isPlainObject(raw) && typeof raw.text === 'string') {
    text = raw.text;
    doneReason = doneReason ?? raw.doneReason ?? raw.done_reason;
  }
  if (typeof text !== 'string') fail('invalid_json', 'The model response must be text.');
  if (byteLength(text) > MAX_RESPONSE_BYTES) {
    fail('response_too_large', 'The model response exceeds the 16 KB limit.');
  }
  if (doneReason === 'length') {
    fail('response_truncated', 'The model response was truncated (done_reason: length).', { receivedChars: text.length });
  }
  return parseResponse(text);
}
export const parseModelJsonResponse = parseStrictJsonResponse;

// Context numerics are trusted-but-not-assumed: a finite number (or plain
// numeric string) is normalized/clamped; absent/invalid falls back to the
// neutral default (bpm 120, swing/humanize 0) rather than failing.
function contextNumeric(value, normalize, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return normalize(value);
  if (typeof value === 'string' && NUMERIC_STRING.test(value.trim())) return normalize(Number(value.trim()));
  return normalize(fallback);
}

function normalizeContext(context) {
  if (!isPlainObject(context)) fail('invalid_context', 'A validation context is required.');
  const { timeSignature, steps } = context;
  if (typeof timeSignature !== 'string' || !timeSignature) {
    fail('invalid_context', 'Context timeSignature must be a non-empty string.');
  }
  if (!Number.isInteger(steps) || steps < 1 || steps > 128) {
    fail('invalid_context', 'Context steps must be an integer between 1 and 128.');
  }
  const rawAllowed = context.allowedTracks === undefined ? ALL_INSTRUMENT_IDS : context.allowedTracks;
  if (!Array.isArray(rawAllowed) || rawAllowed.length === 0) {
    fail('invalid_context', 'Context allowedTracks must be a non-empty array.');
  }
  const allowed = new Set();
  for (const id of rawAllowed) {
    if (typeof id !== 'string' || !id || DANGEROUS_KEYS.has(id)) {
      fail('invalid_context', 'Context allowedTracks must contain safe non-empty string ids.');
    }
    allowed.add(id);
  }
  return {
    timeSignature,
    steps,
    allowed,
    defaults: {
      bpm: contextNumeric(context.bpm, clampBpm, 120),
      swing: contextNumeric(context.swing, normalizeSwing, 0),
      humanize: contextNumeric(context.humanize, normalizeHumanize, 0),
    },
  };
}

function numericField(parsed, field, normalize, defaultValue) {
  const value = parsed[field];
  if (typeof value === 'number' && Number.isFinite(value)) {
    const normalized = normalize(value);
    // normalize* round and clamp; any difference from the raw value is a clamp.
    return { value: normalized, warnings: normalized !== value ? [`clamped:${field}`] : [] };
  }
  if (typeof value === 'string' && NUMERIC_STRING.test(value.trim())) {
    const numeric = Number(value.trim());
    const normalized = normalize(numeric);
    const warnings = [`coerced:${field}`];
    if (normalized !== numeric) warnings.push(`clamped:${field}`);
    return { value: normalized, warnings };
  }
  // Absent, null, non-numeric string, or any other type: fall back to the
  // (already normalized) context default instead of rejecting the pattern.
  return { value: defaultValue, warnings: [`defaulted:${field}`] };
}

function firstPresent(object, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(object, key)) return { found: true, value: object[key] };
  }
  return { found: false, value: undefined };
}

function isTruthyStepValue(value) {
  if (typeof value === 'string') {
    const lowered = value.trim().toLowerCase();
    if (lowered === 'false' || lowered === '0') return false;
  }
  return Boolean(value);
}

// Flatten one syntactic track value into raw index tokens without validating
// them: an array stays as-is (an ALL-boolean array is a step grid and becomes
// the indices of its `true` cells — mixed number/bool arrays stay as-is so
// the bool element still discards the track), a separated string becomes its
// tokens, a single number becomes `[n]`, a `{steps|…}` object (any expanded
// step alias) recurses into that field, and a step map (`{"0":true,"4":1}`)
// becomes the keys with truthy values. Anything else (bare bool, null, an
// object with no recognised step list) only marks the value invalid so the
// caller discards the track. `state.coerced` records a non-array form.
function flattenTrackValue(value, state) {
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every((cell) => typeof cell === 'boolean')) {
      state.coerced = true;
      const indices = [];
      value.forEach((cell, position) => { if (cell) indices.push(position); });
      return indices;
    }
    return [...value];
  }
  if (typeof value === 'string') {
    state.coerced = true;
    const trimmed = value.trim();
    return trimmed ? trimmed.split(/[\s,;]+/) : [];
  }
  if (typeof value === 'number') {
    state.coerced = true;
    return [value];
  }
  if (isPlainObject(value)) {
    const field = firstPresent(value, TRACK_VALUE_KEYS);
    if (field.found) {
      state.coerced = true;
      return flattenTrackValue(field.value, state);
    }
    const keys = Object.keys(value);
    if (keys.length > 0 && keys.every((key) => /^-?\d+$/.test(key))) {
      state.coerced = true;
      return keys.filter((key) => isTruthyStepValue(value[key])).map((key) => Number(key));
    }
  }
  state.invalid = true;
  return [];
}

// Parse one string entry: `"kick:0,4,8"`, `"kick=0,4,8"`, `"kick [0,4,8]"`.
// Returns `{ id, steps }` with string tokens (coerced downstream like any
// separated string), or null when no id/separator shape is recognizable.
function parseStringTrackEntry(entry) {
  const trimmed = entry.trim();
  let id;
  let rest;
  const bracketed = trimmed.match(/^(.+?)\s*\[([^\]]*)\]\s*$/);
  if (bracketed) {
    [, id, rest] = bracketed;
  } else {
    const separated = trimmed.match(/^([^:=]+?)\s*[:=]\s*([\s\S]*)$/);
    if (!separated) return null;
    [, id, rest] = separated;
    rest = rest.trim();
    if (rest.startsWith('[') && rest.endsWith(']')) rest = rest.slice(1, -1);
  }
  id = id.trim();
  if (!id) return null;
  const tokens = rest.trim() ? rest.trim().split(/[\s,;]+/).filter(Boolean) : [];
  return { id, steps: tokens };
}

function mergeIntoTrackMap(map, trackId, stepsValue) {
  if (!Object.prototype.hasOwnProperty.call(map, trackId)) {
    map[trackId] = stepsValue;
  } else {
    const existing = flattenTrackValue(map[trackId], { coerced: false, invalid: false });
    const incoming = flattenTrackValue(stepsValue, { coerced: false, invalid: false });
    map[trackId] = [...existing, ...incoming];
  }
}

// Plain-object map: keys unchanged unless a humanized label maps to a
// catalog id (`Kick`/`hihat` → …), in which case duplicates merge. The map
// is returned untouched when nothing mapped (preserving prior behavior).
function normalizeObjectTrackMap(rawMap, warnings, mappedSeen) {
  const map = Object.create(null);
  let changed = false;
  for (const key of Object.keys(rawMap)) {
    const trackId = canonicalizeTrackId(key, warnings, mappedSeen);
    if (trackId !== key) changed = true;
    mergeIntoTrackMap(map, trackId, rawMap[key]);
  }
  return changed ? map : rawMap;
}

// Array container: object entries (expanded id/step aliases, or a single
// instrument key), or string entries. An entry with no recognizable id or
// step field is discarded with a warning instead of failing the container;
// only when NO entry is usable does the container reject. An empty array is
// a recognizable (empty) form and falls through to the downstream `no_hits`.
function normalizeArrayTracks(rawTracks, warnings, mappedSeen) {
  const map = Object.create(null);
  let usable = 0;
  const addEntry = (rawId, stepsValue) => {
    usable += 1;
    mergeIntoTrackMap(map, canonicalizeTrackId(rawId, warnings, mappedSeen), stepsValue);
  };
  for (const entry of rawTracks) {
    if (typeof entry === 'string') {
      const parsedEntry = parseStringTrackEntry(entry);
      if (!parsedEntry) {
        warnings.push('discarded_track_entry');
        continue;
      }
      addEntry(parsedEntry.id, parsedEntry.steps);
      continue;
    }
    if (!isPlainObject(entry)) {
      warnings.push('discarded_track_entry');
      continue;
    }
    const idField = firstPresent(entry, TRACK_ID_KEYS);
    const hasId = idField.found && typeof idField.value === 'string' && idField.value.trim();
    if (hasId) {
      const stepsField = firstPresent(entry, TRACK_VALUE_KEYS);
      if (!stepsField.found) {
        warnings.push(`discarded_track_entry:${idField.value}`);
        continue;
      }
      addEntry(idField.value, stepsField.value);
      continue;
    }
    // Single-key object whose one key is a track id/label: `{kick:[0,4]}`.
    const keys = Object.keys(entry);
    if (keys.length === 1 && resolveTrackLabel(keys[0])) {
      addEntry(keys[0], entry[keys[0]]);
      continue;
    }
    warnings.push('discarded_track_entry');
  }
  if (rawTracks.length > 0 && usable === 0) {
    fail('invalid_tracks', 'Field "tracks" must be an object.');
  }
  return map;
}

// Normalize the `tracks` container BEFORE per-track validation, so common
// small-model shapes are accepted instead of failing with `invalid_tracks`:
// a plain object map (humanized keys mapped), a JSON string starting with
// `{` or `[` (parsed defensively, dangerous keys re-checked), or an array
// of entries (duplicate ids merge). Any other container — an array of bare
// numbers with no ids, a non-JSON string, null, … — keeps `invalid_tracks`.
// Built maps use a null prototype so an id such as `__proto__` cannot
// pollute anything (it is later reported unknown).
function normalizeTracksContainer(rawTracks, warnings) {
  const mappedSeen = new Set();
  if (isPlainObject(rawTracks)) return normalizeObjectTrackMap(rawTracks, warnings, mappedSeen);
  if (typeof rawTracks === 'string') {
    const trimmed = rawTracks.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      fail('invalid_tracks', 'Field "tracks" must be an object.');
    }
    const parsedTracks = parseStrict(trimmed);
    if (!parsedTracks.ok || (!isPlainObject(parsedTracks.value) && !Array.isArray(parsedTracks.value))) {
      fail('invalid_tracks', 'Field "tracks" must be an object.');
    }
    assertNoDangerousKeys(parsedTracks.value);
    warnings.push('coerced:tracks');
    return isPlainObject(parsedTracks.value)
      ? normalizeObjectTrackMap(parsedTracks.value, warnings, mappedSeen)
      : normalizeArrayTracks(parsedTracks.value, warnings, mappedSeen);
  }
  if (Array.isArray(rawTracks)) {
    warnings.push('coerced:tracks');
    return normalizeArrayTracks(rawTracks, warnings, mappedSeen);
  }
  fail('invalid_tracks', 'Field "tracks" must be an object.');
}

// Normalize one allowed track's value into sorted unique indices.
// Decision: values that are not numerically coercible to an integer (bool,
// non-integer float, embedded object/array element, non-numeric token)
// discard THIS track with `discarded_track:<id>` rather than rejecting the
// whole pattern (superseding the former `invalid_index` rejection). A value
// that IS numerically coercible but falls outside `0..steps-1` keeps the
// whole-response `index_out_of_range` rejection. Coerced forms (integer
// strings in an array, a separated string, a single number, a `{steps:…}`
// object) report `coerced_track:<id>` once, only when the track survives.
function normalizeTrackIndices(value, trackId, stepsLimit) {
  const state = { coerced: false, invalid: false };
  const rawIndices = flattenTrackValue(value, state);
  if (state.invalid) return { discarded: true, coercedTrack: false, indices: [] };
  let coercedTrack = state.coerced;
  const unique = new Set();
  for (const rawIndex of rawIndices) {
    let index;
    if (typeof rawIndex === 'number') {
      if (!Number.isInteger(rawIndex)) return { discarded: true, coercedTrack: false, indices: [] };
      index = rawIndex;
    } else if (typeof rawIndex === 'string') {
      const trimmed = rawIndex.trim();
      if (!NUMERIC_STRING.test(trimmed)) return { discarded: true, coercedTrack: false, indices: [] };
      const numeric = Number(trimmed);
      if (!Number.isInteger(numeric)) return { discarded: true, coercedTrack: false, indices: [] };
      coercedTrack = true;
      index = numeric;
    } else {
      return { discarded: true, coercedTrack: false, indices: [] };
    }
    if (index < 0 || index >= stepsLimit) {
      fail('index_out_of_range', `Track "${trackId}" contains an index outside 0..${stepsLimit - 1}.`);
    }
    unique.add(index);
  }
  return { discarded: false, coercedTrack, indices: [...unique].sort((a, b) => a - b) };
}

export function validatePatternResponse(raw, context, options = {}) {
  const expected = normalizeContext(context);

  // Accept raw text, or a chat result carrying text + done_reason.
  let text = raw;
  let doneReason = options.doneReason ?? options.done_reason;
  if (isPlainObject(raw) && typeof raw.text === 'string') {
    text = raw.text;
    doneReason = doneReason ?? raw.doneReason ?? raw.done_reason;
  }
  if (typeof text !== 'string') fail('invalid_json', 'The model response must be text.');
  if (byteLength(text) > MAX_RESPONSE_BYTES) {
    fail('response_too_large', 'The model response exceeds the 16 KB limit.');
  }
  if (doneReason === 'length') {
    fail('response_truncated', 'The model response was truncated (done_reason: length).', { receivedChars: text.length });
  }

  const parsed = parseResponse(text);
  if (!isPlainObject(parsed)) fail('invalid_shape', 'The model response must be a JSON object.');
  assertNoDangerousKeys(parsed);

  const warnings = [];

  // Locate the field source before any field is read:
  // - `tracks` absent but a nested `pattern` object carries `tracks`: unwrap
  //   it (nested fields win, top level fills gaps) — the exact-echo checks
  //   below still apply to the unwrapped values, unchanged.
  // - `tracks` absent but top-level keys are instrument ids/labels:
  //   synthesize the track map from those keys alone.
  // - otherwise the top level is the source, exactly as before.
  let fieldSource = parsed;
  let synthesizedTracks = null;
  const consumedTopKeys = new Set();
  if (!Object.prototype.hasOwnProperty.call(parsed, 'tracks')) {
    if (isPlainObject(parsed.pattern) && Object.prototype.hasOwnProperty.call(parsed.pattern, 'tracks')) {
      fieldSource = { ...parsed, ...parsed.pattern };
      consumedTopKeys.add('pattern');
      warnings.push('coerced:pattern');
    } else {
      const synthMap = Object.create(null);
      const mappedSeen = new Set();
      for (const key of Object.keys(parsed)) {
        if (ALLOWED_FIELDS.has(key)) continue;
        const canonical = resolveTrackLabel(key);
        if (!canonical && !expected.allowed.has(key)) continue;
        const trackId = canonicalizeTrackId(key, warnings, mappedSeen);
        consumedTopKeys.add(key);
        mergeIntoTrackMap(synthMap, trackId, parsed[key]);
      }
      if (Object.keys(synthMap).length > 0) {
        synthesizedTracks = synthMap;
        warnings.push('coerced:tracks');
      }
    }
  }
  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_FIELDS.has(key) && !consumedTopKeys.has(key)) warnings.push(`unexpected_field:${key}`);
  }
  if (fieldSource !== parsed) {
    for (const key of Object.keys(parsed.pattern)) {
      if (!ALLOWED_FIELDS.has(key)) warnings.push(`unexpected_field:${key}`);
    }
  }

  // Exact echo of the inherited context — never silently corrected (§3.6.6).
  if (fieldSource.timeSignature !== expected.timeSignature) {
    fail('time_signature_mismatch', 'timeSignature does not match the expected context.');
  }
  if (fieldSource.steps !== expected.steps) {
    fail('steps_mismatch', 'steps does not match the expected context.');
  }

  const bpmField = numericField(fieldSource, 'bpm', clampBpm, expected.defaults.bpm);
  const swingField = numericField(fieldSource, 'swing', normalizeSwing, expected.defaults.swing);
  const humanizeField = numericField(fieldSource, 'humanize', normalizeHumanize, expected.defaults.humanize);
  for (const result of [bpmField, swingField, humanizeField]) {
    warnings.push(...result.warnings);
  }

  const rawTracks = synthesizedTracks ?? normalizeTracksContainer(fieldSource.tracks, warnings);

  const tracks = {};
  let totalHits = 0;
  let sawTrackEntry = false;
  // A track counts as valid when it is allowed and not discarded by value
  // normalization; an allowed empty track is valid-but-silent (`no_hits`),
  // while only unknown/discarded entries leave `no_valid_tracks`.
  let sawValidTrack = false;
  for (const trackId of Object.keys(rawTracks)) {
    sawTrackEntry = true;
    // Dangerous keys were rejected above; unknown ids are discarded.
    if (!expected.allowed.has(trackId)) {
      warnings.push(`unknown_track:${trackId}`);
      continue;
    }
    const normalized = normalizeTrackIndices(rawTracks[trackId], trackId, expected.steps);
    if (normalized.discarded) {
      warnings.push(`discarded_track:${trackId}`);
      continue;
    }
    sawValidTrack = true;
    if (normalized.coercedTrack) warnings.push(`coerced_track:${trackId}`);
    if (normalized.indices.length) {
      tracks[trackId] = normalized.indices;
      totalHits += normalized.indices.length;
    }
  }
  if (!sawValidTrack && sawTrackEntry) {
    fail('no_valid_tracks', 'No track in the response is an allowed instrument.');
  }
  if (totalHits === 0) fail('no_hits', 'The response contains no hits.');

  return {
    pattern: {
      bpm: bpmField.value,
      swing: swingField.value,
      humanize: humanizeField.value,
      timeSignature: expected.timeSignature,
      steps: expected.steps,
      tracks,
    },
    warnings,
  };
}

// --- Intent validation (small-model mode) ---------------------------------
// The model only proposes musical intent ({bpm,swing,humanize,intent:{…}});
// a local generator expands it into a grid later. Enums are closed lists:
// any value outside them (or an energy outside 1–5) is a repairable
// `invalid_intent` error. bpm/swing/humanize reuse the pattern validator's
// clamp/coerce/default semantics with warnings. Missing `accents`/`fill`
// default to []/`none` with a warning; a flat object (intent fields at the
// top level, no `intent` wrapper) is coerced with `coerced:intent`.
function normalizeIntentEnum(value, allowed, field) {
  if (typeof value !== 'string') {
    fail('invalid_intent', `Intent field "${field}" must be one of: ${allowed.join(', ')}.`);
  }
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!allowed.includes(normalized)) {
    fail('invalid_intent', `Intent field "${field}" must be one of: ${allowed.join(', ')}.`);
  }
  return normalized;
}

export function validateIntentResponse(raw, context = {}, options = {}) {
  const parsed = parseStrictJsonResponse(raw, options);
  if (!isPlainObject(parsed)) fail('invalid_intent', 'The intent response must be a JSON object.');
  assertNoDangerousKeys(parsed);

  const warnings = [];
  let source = parsed;
  if (!isPlainObject(parsed.intent)) {
    const flatKeys = ['genre', 'density', 'kickStyle', 'hatStyle', 'snareStyle', 'energy'];
    if (flatKeys.some(key => Object.prototype.hasOwnProperty.call(parsed, key))) {
      source = parsed;
      warnings.push('coerced:intent');
    } else {
      fail('invalid_intent', 'The intent response must contain an "intent" object.');
    }
  }
  const intentSource = isPlainObject(parsed.intent) ? parsed.intent : source;
  const knownFields = new Set([
    'bpm', 'swing', 'humanize', 'timeSignature', 'steps', 'tracks', 'intent',
    'genre', 'density', 'kickStyle', 'hatStyle', 'snareStyle', 'accents', 'fill', 'energy',
  ]);
  for (const key of Object.keys(parsed)) {
    if (!knownFields.has(key)) warnings.push(`unexpected_field:${key}`);
  }

  const intent = {
    genre: normalizeIntentEnum(intentSource.genre, INTENT_GENRES, 'genre'),
    density: normalizeIntentEnum(intentSource.density, INTENT_DENSITIES, 'density'),
    kickStyle: normalizeIntentEnum(intentSource.kickStyle, INTENT_KICK_STYLES, 'kickStyle'),
    hatStyle: normalizeIntentEnum(intentSource.hatStyle, INTENT_HAT_STYLES, 'hatStyle'),
    snareStyle: normalizeIntentEnum(intentSource.snareStyle, INTENT_SNARE_STYLES, 'snareStyle'),
    fill: 'none',
    energy: INTENT_ENERGY_MIN,
  };

  if (Object.prototype.hasOwnProperty.call(intentSource, 'fill') && intentSource.fill !== undefined) {
    intent.fill = normalizeIntentEnum(intentSource.fill, INTENT_FILLS, 'fill');
  } else {
    warnings.push('defaulted:fill');
  }

  if (intentSource.accents === undefined) {
    intent.accents = [];
    warnings.push('defaulted:accents');
  } else {
    if (!Array.isArray(intentSource.accents)) {
      fail('invalid_intent', 'Intent field "accents" must be an array.');
    }
    const seen = new Set();
    intent.accents = [];
    for (const accent of intentSource.accents) {
      const normalized = normalizeIntentEnum(accent, INTENT_ACCENTS, 'accents');
      if (!seen.has(normalized)) {
        seen.add(normalized);
        intent.accents.push(normalized);
      }
    }
  }

  const rawEnergy = intentSource.energy;
  const energyValue = typeof rawEnergy === 'string' && NUMERIC_STRING.test(rawEnergy.trim())
    ? Number(rawEnergy.trim())
    : rawEnergy;
  if (typeof energyValue !== 'number' || !Number.isFinite(energyValue)
    || energyValue < INTENT_ENERGY_MIN || energyValue > INTENT_ENERGY_MAX) {
    fail('invalid_intent', `Intent field "energy" must be an integer between ${INTENT_ENERGY_MIN} and ${INTENT_ENERGY_MAX}.`);
  }
  intent.energy = Math.round(energyValue);
  if (typeof rawEnergy === 'string') warnings.push('coerced:energy');

  const ctx = isPlainObject(context) ? context : {};
  const defaults = {
    bpm: contextNumeric(ctx.bpm, clampBpm, 120),
    swing: contextNumeric(ctx.swing, normalizeSwing, 0),
    humanize: contextNumeric(ctx.humanize, normalizeHumanize, 0),
  };
  const bpmField = numericField(source, 'bpm', clampBpm, defaults.bpm);
  const swingField = numericField(source, 'swing', normalizeSwing, defaults.swing);
  const humanizeField = numericField(source, 'humanize', normalizeHumanize, defaults.humanize);
  for (const result of [bpmField, swingField, humanizeField]) warnings.push(...result.warnings);

  const proposal = {
    bpm: bpmField.value,
    swing: swingField.value,
    humanize: humanizeField.value,
    intent,
  };
  return {
    ...proposal,
    pattern: proposal,
    intent,
    warnings: [...new Set(warnings)],
  };
}
export const validatePatternIntentResponse = validateIntentResponse;

// --- Research → Plan sanitization (planned mode) ---------------------------
// Tolerant, non-fatal sanitizers: bad fields are discarded/defaulted with
// stable warnings; only transport/abort failures (handled by the caller)
// stop the pipeline. Free text is length-capped and URL-bearing strings are
// discarded per field. Dangerous keys reject the whole object.

export const GROOVE_FEELS = Object.freeze([
  'straight', 'swung', 'shuffle', 'syncopated', 'laid_back', 'driving', 'minimal', 'heavy',
]);
export const RESEARCH_MAX_GENRE_INTERPRETATION = 120;
export const RESEARCH_MAX_CHARACTER = 80;
export const PLAN_MAX_RATIONALE = 160;

const URL_TEXT_RE = /(?:https?:\/\/|www\.)/i;
const GROOVE_SYNONYMS = Object.freeze({
  straight_eighths: 'straight', steady: 'straight', even: 'straight', four_floor: 'driving',
  four_on_the_floor: 'driving', pulsing: 'driving', pounding: 'driving', relentless: 'driving',
  swung_eighths: 'swung', bouncy: 'swung', swing: 'swung',
  laidback: 'laid_back', relaxed: 'laid_back', chill: 'laid_back', half_time: 'laid_back',
  groovy: 'syncopated', funky: 'syncopated', offbeat: 'syncopated',
  sparse: 'minimal', stripped: 'minimal', dense: 'heavy', aggressive: 'heavy', intense: 'heavy',
});

function normalizeEnumKey(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function normalizeGrooveFeel(value) {
  const key = normalizeEnumKey(value);
  if (GROOVE_FEELS.includes(key)) return key;
  return GROOVE_SYNONYMS[key] || null;
}

function parsePlannerObject(raw) {
  if (isPlainObject(raw) && typeof raw.text !== 'string') return raw;
  return parseStrictJsonResponse(raw);
}

function coercePlannerNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && NUMERIC_STRING.test(value.trim())) return Number(value.trim());
  return null;
}

function sanitizePlannerText(value, maxLength, field, prefix, warnings) {
  if (typeof value !== 'string') {
    warnings.push(`${prefix}_discarded:${field}`);
    return null;
  }
  if (URL_TEXT_RE.test(value)) {
    warnings.push(`${prefix}_discarded:${field}`);
    return null;
  }
  const clean = value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
  return clean || null;
}

/**
 * Sanitize a research reply into a short brief. Never throws for content
 * problems: invalid JSON/shape/dangerous keys yield `{}` + `research_invalid:<code>`;
 * invalid fields are discarded with `research_discarded:<field>`.
 */
export function sanitizeResearchBrief(raw) {
  const warnings = [];
  let parsed;
  try {
    parsed = parsePlannerObject(raw);
  } catch (error) {
    warnings.push(`research_invalid:${(error && error.code) || 'invalid_json'}`);
    return { brief: {}, warnings };
  }
  try {
    assertNoDangerousKeys(parsed);
  } catch (error) {
    warnings.push(`research_invalid:${(error && error.code) || 'dangerous_key'}`);
    return { brief: {}, warnings };
  }
  if (!isPlainObject(parsed)) {
    warnings.push('research_invalid:invalid_shape');
    return { brief: {}, warnings };
  }
  const brief = {};
  if (parsed.genreInterpretation !== undefined) {
    const text = sanitizePlannerText(parsed.genreInterpretation, RESEARCH_MAX_GENRE_INTERPRETATION, 'genreInterpretation', 'research', warnings);
    if (text) brief.genreInterpretation = text;
  }
  if (parsed.bpmRange !== undefined) {
    let minRaw;
    let maxRaw;
    if (Array.isArray(parsed.bpmRange)) [minRaw, maxRaw] = parsed.bpmRange;
    else if (isPlainObject(parsed.bpmRange)) {
      minRaw = parsed.bpmRange.min ?? parsed.bpmRange.low ?? parsed.bpmRange.from;
      maxRaw = parsed.bpmRange.max ?? parsed.bpmRange.high ?? parsed.bpmRange.to;
    }
    const minNum = coercePlannerNumber(minRaw);
    const maxNum = coercePlannerNumber(maxRaw);
    if (minNum === null || maxNum === null) {
      warnings.push('research_discarded:bpmRange');
    } else {
      let min = Math.round(Math.min(240, Math.max(40, minNum)));
      let max = Math.round(Math.min(240, Math.max(40, maxNum)));
      if (min > max) [min, max] = [max, min];
      brief.bpmRange = { min, max };
    }
  }
  if (parsed.grooveFeel !== undefined) {
    const feel = normalizeGrooveFeel(parsed.grooveFeel);
    if (feel) brief.grooveFeel = feel;
    else warnings.push('research_discarded:grooveFeel');
  }
  if (parsed.density !== undefined) {
    const density = normalizeEnumKey(parsed.density);
    if (INTENT_DENSITIES.includes(density)) brief.density = density;
    else warnings.push('research_discarded:density');
  }
  if (parsed.energy !== undefined) {
    const energy = coercePlannerNumber(parsed.energy);
    if (energy === null) warnings.push('research_discarded:energy');
    else brief.energy = Math.round(Math.min(INTENT_ENERGY_MAX, Math.max(INTENT_ENERGY_MIN, energy)));
  }
  for (const field of ['kickCharacter', 'snareCharacter', 'hatsCharacter']) {
    if (parsed[field] === undefined) continue;
    const text = sanitizePlannerText(parsed[field], RESEARCH_MAX_CHARACTER, field, 'research', warnings);
    if (text) brief[field] = text;
  }
  return { brief, warnings: [...new Set(warnings)] };
}
export const parseResearchBrief = sanitizeResearchBrief;
export const validateResearchBrief = sanitizeResearchBrief;

const PLAN_TARGET_ROLES = Object.freeze([
  'kick', 'snare', 'hat_closed', 'hat_open', 'tom', 'crash', 'ride', 'perc', 'clap',
]);
const PLAN_TARGET_ALIASES = Object.freeze({
  hat: 'hat_closed', hats: 'hat_closed', closed_hat: 'hat_closed', close_hat: 'hat_closed',
  openhat: 'hat_open', open_hat: 'hat_open', toms: 'tom', percussion: 'perc',
});

function plannerClampedNumber(value, min, max) {
  const num = coercePlannerNumber(value);
  if (num === null) return null;
  return Math.round(Math.min(max, Math.max(min, num)));
}

/**
 * Sanitize an execution-plan reply tolerantly. Returns `{ plan, warnings, explicitFields }`:
 * `plan` is null (with `plan_invalid:<code>`) when the reply is unparseable,
 * not an object, carries dangerous keys, or has no usable field. Otherwise
 * every structured field is present (clamped/coerced, neutral defaults +
 * `plan_defaulted:<field>`), `rationale` ≤160 is UI-only, and
 * `explicitFields` lists the fields the model actually supplied validly.
 */
export function sanitizeExecutionPlan(raw, options = {}) {
  const warnings = [];
  let parsed;
  try {
    parsed = parsePlannerObject(raw);
  } catch (error) {
    warnings.push(`plan_invalid:${(error && error.code) || 'invalid_json'}`);
    return { plan: null, warnings, explicitFields: new Set() };
  }
  try {
    assertNoDangerousKeys(parsed);
  } catch (error) {
    warnings.push(`plan_invalid:${(error && error.code) || 'dangerous_key'}`);
    return { plan: null, warnings, explicitFields: new Set() };
  }
  if (!isPlainObject(parsed)) {
    warnings.push('plan_invalid:invalid_shape');
    return { plan: null, warnings, explicitFields: new Set() };
  }
  const explicitFields = new Set();
  const plan = {};
  const numericFieldPlan = (field, min, max, fallback) => {
    const value = parsed[field] !== undefined ? plannerClampedNumber(parsed[field], min, max) : null;
    if (value !== null) { plan[field] = value; explicitFields.add(field); }
    else {
      if (parsed[field] !== undefined) warnings.push(`plan_discarded:${field}`);
      plan[field] = fallback;
      warnings.push(`plan_defaulted:${field}`);
    }
  };
  numericFieldPlan('bpm', 40, 240, 120);
  numericFieldPlan('swing', 0, 60, 0);
  numericFieldPlan('humanize', 0, 100, 0);
  numericFieldPlan('energy', INTENT_ENERGY_MIN, INTENT_ENERGY_MAX, 3);

  const enumFieldPlan = (field, allowed, fallback) => {
    const rawValue = parsed[field];
    const normalized = typeof rawValue === 'string' ? normalizeEnumKey(rawValue) : null;
    if (normalized && allowed.includes(normalized)) { plan[field] = normalized; explicitFields.add(field); }
    else {
      if (rawValue !== undefined) warnings.push(`plan_discarded:${field}`);
      plan[field] = fallback;
      warnings.push(`plan_defaulted:${field}`);
    }
  };
  enumFieldPlan('density', INTENT_DENSITIES, 'medium');
  enumFieldPlan('kickStyle', INTENT_KICK_STYLES, 'sparse');
  enumFieldPlan('hatStyle', INTENT_HAT_STYLES, 'eighths');
  enumFieldPlan('snareStyle', INTENT_SNARE_STYLES, 'backbeat');
  enumFieldPlan('openHatStyle', INTENT_HAT_STYLES, 'sparse');
  enumFieldPlan('fill', INTENT_FILLS, 'none');

  if (parsed.grooveFeel !== undefined && normalizeGrooveFeel(parsed.grooveFeel)) {
    plan.grooveFeel = normalizeGrooveFeel(parsed.grooveFeel);
    explicitFields.add('grooveFeel');
  } else {
    if (parsed.grooveFeel !== undefined) warnings.push('plan_discarded:grooveFeel');
    plan.grooveFeel = 'straight';
    warnings.push('plan_defaulted:grooveFeel');
  }

  if (parsed.accents !== undefined) {
    if (!Array.isArray(parsed.accents)) {
      warnings.push('plan_discarded:accents');
      plan.accents = [];
      warnings.push('plan_defaulted:accents');
    } else {
      const accents = [];
      let discardedAccent = false;
      for (const accent of parsed.accents) {
        const normalized = typeof accent === 'string' ? normalizeEnumKey(accent) : null;
        if (normalized && INTENT_ACCENTS.includes(normalized)) {
          if (!accents.includes(normalized)) accents.push(normalized);
        } else discardedAccent = true;
      }
      if (discardedAccent) warnings.push('plan_discarded:accents');
      plan.accents = accents;
      explicitFields.add('accents');
    }
  } else {
    plan.accents = [];
    warnings.push('plan_defaulted:accents');
  }

  if (parsed.targets !== undefined) {
    plan.targets = {};
    if (!isPlainObject(parsed.targets)) {
      warnings.push('plan_discarded:targets');
      warnings.push('plan_defaulted:targets');
    } else {
      let discardedTarget = false;
      for (const [rawRole, rawTarget] of Object.entries(parsed.targets)) {
        let role = normalizeEnumKey(rawRole);
        if (PLAN_TARGET_ALIASES[role]) role = PLAN_TARGET_ALIASES[role];
        // Track-id-shaped keys (e.g. hat_closed variants) already normalize
        // above; unknown roles are discarded rather than forwarded.
        const valueRaw = isPlainObject(rawTarget)
          ? (rawTarget.target ?? rawTarget.hits ?? rawTarget.count)
          : rawTarget;
        const value = plannerClampedNumber(valueRaw, 0, 128);
        if (!PLAN_TARGET_ROLES.includes(role) || value === null) { discardedTarget = true; continue; }
        plan.targets[role] = value;
      }
      if (discardedTarget) warnings.push('plan_discarded:targets');
      if (Object.keys(plan.targets).length) explicitFields.add('targets');
      else warnings.push('plan_defaulted:targets');
    }
  } else {
    plan.targets = {};
    warnings.push('plan_defaulted:targets');
  }

  if (parsed.rationale !== undefined) {
    const rationale = sanitizePlannerText(parsed.rationale, PLAN_MAX_RATIONALE, 'rationale', 'plan', warnings);
    if (rationale) { plan.rationale = rationale; explicitFields.add('rationale'); }
  }

  void options;
  if (!explicitFields.size) {
    return { plan: null, warnings: [...new Set([...warnings, 'plan_invalid:no_usable_fields'])], explicitFields };
  }
  // Stable field order for UI/approved-plan consumers.
  const ordered = {
    bpm: plan.bpm, swing: plan.swing, humanize: plan.humanize,
    density: plan.density, energy: plan.energy, grooveFeel: plan.grooveFeel,
    kickStyle: plan.kickStyle, snareStyle: plan.snareStyle,
    hatStyle: plan.hatStyle, openHatStyle: plan.openHatStyle,
    accents: plan.accents, fill: plan.fill, targets: plan.targets,
  };
  if (plan.rationale) ordered.rationale = plan.rationale;
  return { plan: ordered, warnings: [...new Set(warnings)], explicitFields };
}
export const parseExecutionPlan = sanitizeExecutionPlan;
export const validateExecutionPlan = sanitizeExecutionPlan;
export const sanitizePatternPlan = sanitizeExecutionPlan;

/** Structured-only copy of a sanitized plan for Compose payloads (never rationale/free text). */
export function buildApprovedPlan(plan) {
  if (!plan || typeof plan !== 'object') return null;
  const approved = {
    bpm: plan.bpm, swing: plan.swing, humanize: plan.humanize,
    density: plan.density, energy: plan.energy, grooveFeel: plan.grooveFeel,
    kickStyle: plan.kickStyle, snareStyle: plan.snareStyle,
    hatStyle: plan.hatStyle, openHatStyle: plan.openHatStyle,
    accents: Array.isArray(plan.accents) ? [...plan.accents] : [],
    fill: plan.fill,
    targets: plan.targets && typeof plan.targets === 'object' ? { ...plan.targets } : {},
  };
  return approved;
}
export const toApprovedPlan = buildApprovedPlan;

// --- Self-audit sanitization (planned mode, capped cycles) ------------------
// The auditor returns its confidence, a short issue list AND a complete
// revised pattern (same shape as a pattern response). The envelope is
// tolerant (confidence coerced/clamped, issues sanitized); the revised
// pattern is enforced by the very same `validatePatternResponse` pipeline.
// Envelope failures throw `PatternValidationError('invalid_audit')`; a
// revised pattern that fails validation is reported via `revisedErrorCode`
// with `revised: null` so the caller keeps the current candidate.

export const AUDIT_CONFIDENCE_THRESHOLD = 80;
export const AUDIT_MAX_ISSUES = 5;
export const AUDIT_MAX_ISSUE_LENGTH = 120;

function sanitizeAuditIssues(value) {
  if (!Array.isArray(value)) return [];
  const issues = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const clean = item.replace(/\s+/g, ' ').trim().slice(0, AUDIT_MAX_ISSUE_LENGTH);
    if (clean) issues.push(clean);
    if (issues.length >= AUDIT_MAX_ISSUES) break;
  }
  return issues;
}

/**
 * Sanitize one self-audit reply into
 * `{ confidence, issues, revised, revisedPattern, revisedWarnings, revisedErrorCode }`.
 * Confidence is coerced (plain numeric strings allowed) and clamped to
 * 0–100; a missing/non-numeric confidence, unparseable JSON, a non-object
 * shape or dangerous keys throw `invalid_audit`. `revised` is the full
 * `{ pattern, warnings }` result of `validatePatternResponse` on the
 * embedded pattern fields, or null (with `revisedErrorCode`) when the
 * revision is structurally invalid.
 */
export function sanitizeAuditResponse(raw, context = {}) {
  const invalid = (message) => new PatternValidationError('invalid_audit', message);
  let parsed;
  try {
    parsed = parsePlannerObject(raw);
  } catch (error) {
    throw invalid(`The audit response is not a single strict JSON object (${(error && error.code) || 'invalid_json'}).`);
  }
  try {
    assertNoDangerousKeys(parsed);
  } catch (_) {
    throw invalid('The audit response contains a forbidden key.');
  }
  if (!isPlainObject(parsed)) throw invalid('The audit response must be a JSON object.');

  const confidenceNum = coercePlannerNumber(parsed.confidence);
  if (confidenceNum === null) throw invalid('The audit response must carry a numeric confidence.');
  const confidence = Math.round(Math.min(100, Math.max(0, confidenceNum)));
  const issues = sanitizeAuditIssues(parsed.issues);

  const revisedSource = {
    bpm: parsed.bpm,
    swing: parsed.swing,
    humanize: parsed.humanize,
    timeSignature: parsed.timeSignature,
    steps: parsed.steps,
    tracks: parsed.tracks,
  };
  let revised = null;
  let revisedErrorCode = null;
  try {
    revised = validatePatternResponse(JSON.stringify(revisedSource), context);
  } catch (error) {
    revisedErrorCode = (error && error.code) || 'invalid_json';
  }
  return {
    confidence,
    issues,
    revised,
    revisedPattern: revised ? revised.pattern : null,
    revisedWarnings: revised ? revised.warnings : [],
    revisedErrorCode,
  };
}
export const validateAuditResponse = sanitizeAuditResponse;
export const parseAuditResponse = sanitizeAuditResponse;
