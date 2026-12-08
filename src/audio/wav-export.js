import { createNoiseBuffer } from './audio-utils.js';
import {
  getArrangementBeats,
  getArrangementDurationSec,
  getArrangementEvents,
} from '../sequencer/arrangement.js';
import { renderInstrumentSound } from './sample-player.js';
import { INSTRUMENTS } from '../kits/instruments.js';
import {
  getHumanizeSigned,
  getHumanizedGainMultiplier,
  getStepCountForSig,
  getStepDurationSec,
  getSwingOffsetForStep,
} from '../sequencer/pattern.js';
import { getChannelVolume, getGlobalVolume, isChannelAudible } from '../sequencer/mixer.js';

function getCustomBuffer(customBuffers, trackId) {
  if (!customBuffers) return null;
  if (typeof customBuffers.get === 'function') return customBuffers.get(trackId) || null;
  return customBuffers[trackId] || null;
}

/** Last audible frame plus a tiny guard, so decay is kept but silence is not. */
function getTrimmedFrameCount(audioBuffer, sampleRate) {
  const channels = [];
  for (let channel = 0; channel < audioBuffer.numberOfChannels; channel += 1) {
    channels.push(audioBuffer.getChannelData(channel));
  }

  const threshold = 0.0005;
  for (let frame = audioBuffer.length - 1; frame >= 0; frame -= 1) {
    for (const data of channels) {
      if (Math.abs(data[frame]) >= threshold) {
        return Math.min(
          audioBuffer.length,
          frame + 1 + Math.ceil(sampleRate * 0.02),
        );
      }
    }
  }
  return Math.min(audioBuffer.length, Math.ceil(sampleRate * 0.05));
}

function defaultTracks() {
  return INSTRUMENTS.map(instrument => ({
    id: instrument.id,
    name: instrument.name,
    kind: 'synth',
    sampleId: null,
    legacyInstrumentId: instrument.id,
    patternKey: instrument.id,
  }));
}

/**
 * Shared offline renderer. `events` are absolute { time, pattern, stepIndex }
 * entries, so multiple pattern rows with different BPMs can overlap in one
 * exported loop cycle.
 */
async function renderEventsToAudio({
  events,
  duration,
  workspace,
  customBuffers = null,
  tracks = null,
  trackLayers = null,
  cropSilentTail = false,
}) {
  const OfflineAudioContextClass = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineAudioContextClass) {
    throw new Error('Offline audio rendering is not supported in this environment.');
  }

  const totalDuration = Math.max(0.05, duration || 0) + 1.0;
  const sampleRate = 44100;
  const offlineContext = new OfflineAudioContextClass(
    2,
    Math.ceil(sampleRate * totalDuration),
    sampleRate,
  );
  const masterGain = offlineContext.createGain();
  masterGain.gain.value = getGlobalVolume(workspace);
  masterGain.connect(offlineContext.destination);
  const noiseBuffer = createNoiseBuffer(offlineContext);

  const activeTracks = Array.isArray(tracks) ? tracks : defaultTracks();
  const layersByTrack = trackLayers && typeof trackLayers === 'object' ? trackLayers : {};
  for (const event of Array.isArray(events) ? events : []) {
    const pattern = event.pattern;
    if (!pattern) continue;

    const eventBpm = Number(event.bpm) || pattern.bpm;
    const stepDurationSec = getStepDurationSec(eventBpm);
    const swingOffset = getSwingOffsetForStep(event.stepIndex, pattern.swing, stepDurationSec);
    const occurrenceKey = (event.rowId && event.blockId)
      ? `row:${event.rowId}:block:${event.blockId}`
      : (event.occurrenceKey || 'export:0');

    for (const track of activeTracks) {
      if (!isChannelAudible(workspace, track.id)) continue;
      const row = pattern.grid[track.patternKey];
      if (!row || !row[event.stepIndex]) continue;

      const trackGainValue = getChannelVolume(workspace, track.id);
      const buffer = getCustomBuffer(customBuffers, track.id);
      const layers = Array.isArray(layersByTrack[track.id]) ? layersByTrack[track.id] : [];
      const hasBase = Boolean(buffer || track.legacyInstrumentId);
      const hasLayer = layers.some(layer => !layer.muted && getCustomBuffer(customBuffers, layer.sampleId));
      if (!hasBase && !hasLayer) continue;

      const signed = getHumanizeSigned({
        patternId: pattern.id,
        trackKey: track.patternKey,
        stepIndex: event.stepIndex,
        occurrenceKey,
      });
      const humanGainMul = getHumanizedGainMultiplier(pattern.humanize, signed);
      const when = Math.max(0, (Number(event.time) || 0) + swingOffset);
      if (hasBase) {
        const trackGain = offlineContext.createGain();
        trackGain.gain.value = trackGainValue * humanGainMul;
        trackGain.connect(masterGain);
        renderInstrumentSound(
          offlineContext,
          trackGain,
          noiseBuffer,
          track.legacyInstrumentId,
          when,
          buffer,
        );
      }

      for (const layer of layers) {
        if (!layer || layer.muted) continue;
        const layerBuffer = getCustomBuffer(customBuffers, layer.sampleId);
        if (!layerBuffer) continue;
        const layerGain = offlineContext.createGain();
        layerGain.gain.value = trackGainValue * (Math.max(0, Math.min(100, Number(layer.gain) || 0)) / 100) * humanGainMul;
        layerGain.connect(masterGain);
        renderInstrumentSound(
          offlineContext,
          layerGain,
          noiseBuffer,
          '',
          when,
          layerBuffer,
        );
      }
    }
  }

  const renderedBuffer = await offlineContext.startRendering();
  const frameCount = cropSilentTail
    ? getTrimmedFrameCount(renderedBuffer, sampleRate)
    : renderedBuffer.length;
  return { audioBuffer: renderedBuffer, frameCount };
}

/** Plain channel carrier accepted by every encoder, including the Node tests. */
export function trimAudioBuffer(audioBuffer, frameCount = audioBuffer.length) {
  const frames = Math.max(0, Math.min(Math.floor(frameCount), audioBuffer.length));
  if (frames === audioBuffer.length) return audioBuffer;
  const channels = Array.from({ length: audioBuffer.numberOfChannels }, (_, channel) =>
    audioBuffer.getChannelData(channel).slice(0, frames));
  return {
    numberOfChannels: audioBuffer.numberOfChannels,
    length: frames,
    sampleRate: audioBuffer.sampleRate,
    getChannelData: channel => channels[channel],
  };
}

/** Render the active pattern offline and return the audio buffer plus usable frame count. */
export async function renderPatternToAudioBuffer({ pattern, workspace, customBuffers = null, tracks = null, trackLayers = null }) {
  if (!pattern) throw new Error('No active pattern to export.');

  const count = getStepCountForSig(pattern.timeSignature);
  const stepDuration = getStepDurationSec(pattern.bpm);
  return renderEventsToAudio({
    events: Array.from({ length: count }, (_, stepIndex) => ({
      time: stepIndex * stepDuration,
      stepIndex,
      pattern,
    })),
    duration: count * stepDuration,
    workspace,
    customBuffers,
    tracks,
    trackLayers,
  });
}

/** Render one full cycle of the painted loop grid offline. */
export async function renderArrangementToAudioBuffer({
  arrangement,
  patterns,
  workspace,
  customBuffers = null,
  tracks = null,
  trackLayers = null,
}) {
  if (!arrangement) throw new Error('No loop arrangement to export.');

  return renderEventsToAudio({
    events: getArrangementEvents(arrangement, patterns),
    duration: getArrangementDurationSec(arrangement, patterns),
    workspace,
    customBuffers,
    tracks,
    trackLayers,
    cropSilentTail: true,
  });
}

export function buildWavFileName(pattern) {
  const safeName = pattern.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  return `zeeone_${safeName}_${pattern.bpm}bpm.wav`;
}

export function buildLoopWavFileName(arrangement, patterns = []) {
  const beats = Math.max(1, getArrangementBeats(arrangement));
  const rows = arrangement && Array.isArray(arrangement.rows) ? arrangement.rows.length : 0;
  return `zeeone_loop_${rows}rows_${beats}beats.wav`;
}
