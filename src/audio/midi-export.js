/**
 * Standard MIDI File (SMF) export for pattern/loop arrangements.
 *
 * Exports note/timing data only (no audio). MIDI files are generated locally and
 * instantly.
 *
 * Mapping (deterministic, MVP):
 * - Channel: 10 (MIDI channel index 9), percussion.
 * - Known drum instruments: General MIDI percussion note map (GM/GM2).
 * - Unknown/custom tracks: deterministic hash of track key into GM percussion
 *   range 35..81 (documented fallback; collisions possible).
 * - Velocity: 100 (fixed; app has no per-step velocity).
 * - PPQ: 480.
 * - Pattern export: uses the pattern BPM as the MIDI tempo.
 * - Loop export: preserves absolute event timing from the arrangement (including
 *   per-row BPMs) by encoding times against a fixed 120 BPM reference tempo.
 *   This keeps real-time placement correct even when rows use different BPMs.
 */
import { getArrangementEvents } from '../sequencer/arrangement.js';
import {
  getHumanizeSigned,
  getHumanizedVelocity,
  getStepCountForSig,
  getStepDurationSec,
  getSwingOffsetForStep,
} from '../sequencer/pattern.js';
import { isChannelAudible } from '../sequencer/mixer.js';

export const MIDI_PPQ = 480;
export const MIDI_DRUM_CHANNEL = 9; // channel 10 (0-based)
export const MIDI_DEFAULT_VELOCITY = 100;
const REFERENCE_LOOP_BPM = 120;

const GM_DRUM_NOTE_BY_INSTRUMENT = Object.freeze({
  kick: 36,        // Bass Drum 1
  kick_dry: 35,    // Acoustic Bass Drum
  kick_boom: 36,   // Bass Drum 1
  snare: 38,       // Acoustic Snare
  snare_stick: 37, // Side Stick
  snare_brush: 40, // Electric Snare (brush-like layer)
  close_hat: 42,   // Closed Hi-Hat
  open_hat: 46,    // Open Hi-Hat
  ride: 51,        // Ride Cymbal 1
  crash: 49,       // Crash Cymbal 1
  tom_low: 45,     // Low Tom
  tom_mid: 47,     // Low-Mid Tom
  tom_high: 50,    // High Tom
  clap: 39,        // Hand Clap
  cowbell: 56,     // Cowbell
  wood_low: 77,    // Low Wood Block
  wood_hi: 76,     // Hi Wood Block
  maracas: 70,     // Maracas
  tambourine: 54,  // Tambourine
  shaker: 82,      // Shaker (GM2)
  rimshot: 37,     // Side Stick / rimshot
  bongo_low: 61,   // Low Bongo
  bongo_high: 60,  // Hi Bongo
});

export function getMidiNoteForTrack(track) {
  const legacyId = track && track.legacyInstrumentId;
  if (legacyId && Object.prototype.hasOwnProperty.call(GM_DRUM_NOTE_BY_INSTRUMENT, legacyId)) {
    return GM_DRUM_NOTE_BY_INSTRUMENT[legacyId];
  }
  const key = String((track && (track.patternKey || track.id || track.name)) || 'track');
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) | 0;
  }
  return 35 + (Math.abs(hash) % 47);
}

function ticksPerSecond(referenceBpm) {
  return (referenceBpm / 60) * MIDI_PPQ;
}

function secondsToTicks(seconds, referenceBpm) {
  return Math.max(0, Math.round(seconds * ticksPerSecond(referenceBpm)));
}

function pushVarLen(bytes, value) {
  let v = Math.max(0, Math.floor(value));
  let buffer = v & 0x7f;
  const parts = [];
  while ((v >>= 7) > 0) {
    parts.unshift((v & 0x7f) | 0x80);
  }
  for (const part of parts) bytes.push(part);
  bytes.push(buffer);
}

function pushU16(bytes, value) {
  bytes.push((value >> 8) & 0xff, value & 0xff);
}

function pushU32(bytes, value) {
  bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

function pushBytes(bytes, values) {
  for (const value of values) bytes.push(value & 0xff);
}

function pushAscii(bytes, text) {
  for (let index = 0; index < text.length; index += 1) bytes.push(text.charCodeAt(index) & 0xff);
}

function buildTrackChunk(events, tempoBpm) {
  const bytes = [];
  // Tempo meta event at tick 0.
  const mpq = Math.max(1, Math.round(60000000 / Math.max(1, tempoBpm)));
  pushVarLen(bytes, 0);
  pushBytes(bytes, [0xff, 0x51, 0x03]);
  bytes.push((mpq >> 16) & 0xff, (mpq >> 8) & 0xff, mpq & 0xff);

  // Name meta event (helps DAWs label the track).
  const name = 'ZeeOne Drum Machine';
  pushVarLen(bytes, 0);
  pushBytes(bytes, [0xff, 0x03, name.length]);
  pushAscii(bytes, name);

  const ordered = events.slice().sort((left, right) => {
    if (left.tick !== right.tick) return left.tick - right.tick;
    if (left.type !== right.type) return left.type === 'off' ? -1 : 1;
    return left.note - right.note;
  });

  let lastTick = 0;
  for (const event of ordered) {
    const delta = Math.max(0, event.tick - lastTick);
    pushVarLen(bytes, delta);
    const status = (event.type === 'on' ? 0x90 : 0x80) | (MIDI_DRUM_CHANNEL & 0x0f);
    bytes.push(status, event.note & 0x7f, event.velocity & 0x7f);
    lastTick = event.tick;
  }

  // End of track.
  pushVarLen(bytes, 0);
  pushBytes(bytes, [0xff, 0x2f, 0x00]);

  const chunk = [];
  pushAscii(chunk, 'MTrk');
  pushU32(chunk, bytes.length);
  pushBytes(chunk, bytes);
  return chunk;
}

function buildMidiFile({ events, tempoBpm }) {
  const header = [];
  pushAscii(header, 'MThd');
  pushU32(header, 6);
  pushU16(header, 0); // format 0
  pushU16(header, 1); // one track
  pushU16(header, MIDI_PPQ);

  const track = buildTrackChunk(events, tempoBpm);
  return new Uint8Array([...header, ...track]);
}

function collectPatternNoteEvents({ pattern, workspace, tracks }) {
  if (!pattern) throw new Error('No active pattern to export.');
  const totalSteps = getStepCountForSig(pattern.timeSignature);
  const stepDuration = getStepDurationSec(pattern.bpm);
  const activeTracks = Array.isArray(tracks) ? tracks : [];
  const events = [];

  for (const track of activeTracks) {
    if (!isChannelAudible(workspace, track.id)) continue;
    const row = pattern.grid ? pattern.grid[track.patternKey] : null;
    if (!Array.isArray(row)) continue;
    const note = getMidiNoteForTrack(track);
    for (let stepIndex = 0; stepIndex < totalSteps; stepIndex += 1) {
      if (!row[stepIndex]) continue;
      const swingOffset = getSwingOffsetForStep(stepIndex, pattern.swing, stepDuration);
      const signed = getHumanizeSigned({
        patternId: pattern.id,
        trackKey: track.patternKey,
        stepIndex,
        occurrenceKey: 'export:0',
      });
      const velocity = getHumanizedVelocity(pattern.humanize, signed);
      const startTick = secondsToTicks((stepIndex * stepDuration) + swingOffset, pattern.bpm);
      const endTick = Math.max(startTick + 1, secondsToTicks((stepIndex * stepDuration) + swingOffset + stepDuration, pattern.bpm));
      events.push({ tick: startTick, type: 'on', note, velocity });
      events.push({ tick: endTick, type: 'off', note, velocity: 0 });
    }
  }

  return { events, tempoBpm: pattern.bpm };
}

function collectLoopNoteEvents({ arrangement, patterns, workspace, tracks }) {
  if (!arrangement) throw new Error('No loop arrangement to export.');
  const activeTracks = Array.isArray(tracks) ? tracks : [];
  const sourceEvents = getArrangementEvents(arrangement, patterns);
  const events = [];

  for (const source of sourceEvents) {
    const pattern = source.pattern;
    if (!pattern) continue;
    const stepDurationSec = getStepDurationSec(source.bpm);
    const swingOffset = getSwingOffsetForStep(source.stepIndex, pattern.swing, stepDurationSec);
    const occurrenceKey = `row:${source.rowId || ''}:block:${source.blockId || ''}`;
    for (const track of activeTracks) {
      if (!isChannelAudible(workspace, track.id)) continue;
      const row = pattern.grid ? pattern.grid[track.patternKey] : null;
      if (!Array.isArray(row) || !row[source.stepIndex]) continue;
      const note = getMidiNoteForTrack(track);
      const signed = getHumanizeSigned({
        patternId: pattern.id,
        trackKey: track.patternKey,
        stepIndex: source.stepIndex,
        occurrenceKey,
      });
      const velocity = getHumanizedVelocity(pattern.humanize, signed);
      const startSec = source.time + swingOffset;
      const startTick = secondsToTicks(startSec, REFERENCE_LOOP_BPM);
      const endTick = Math.max(startTick + 1, secondsToTicks(startSec + stepDurationSec, REFERENCE_LOOP_BPM));
      events.push({ tick: startTick, type: 'on', note, velocity });
      events.push({ tick: endTick, type: 'off', note, velocity: 0 });
    }
  }

  return { events, tempoBpm: REFERENCE_LOOP_BPM };
}

export function renderMidiExport({
  kind,
  pattern = null,
  arrangement = null,
  patterns = [],
  workspace,
  tracks = null,
}) {
  const result = kind === 'loop'
    ? collectLoopNoteEvents({ arrangement, patterns, workspace, tracks })
    : collectPatternNoteEvents({ pattern, workspace, tracks });

  const bytes = buildMidiFile(result);
  return new Blob([bytes], { type: 'audio/midi' });
}

export function buildMidiFileForPattern(options) {
  return buildMidiFile(collectPatternNoteEvents(options));
}

export function buildMidiFileForLoop(options) {
  return buildMidiFile(collectLoopNoteEvents(options));
}
