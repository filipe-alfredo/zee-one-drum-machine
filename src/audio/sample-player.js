import { INSTRUMENT_RENDERERS } from './instrument-renderers.js';

/**
 * Procedural drum synthesis for all 23 instruments.
 *
 * A custom decoded AudioBuffer, when supplied, takes precedence over the
 * built-in synthesis for that instrument. The function only schedules Web
 * Audio nodes; it never uses timers for audio playback.
 */
export function renderInstrumentSound(
  audioContext,
  destinationNode,
  noiseBuffer,
  instrumentId,
  startTime,
  customBuffer = null,
) {
  const time = Math.max(audioContext.currentTime, startTime);

  if (customBuffer) {
    const source = audioContext.createBufferSource();
    source.buffer = customBuffer;
    source.connect(destinationNode);
    source.start(time);
    return;
  }

  const renderer = INSTRUMENT_RENDERERS[instrumentId];
  if (typeof renderer === 'function') {
    renderer(audioContext, destinationNode, noiseBuffer, time, instrumentId);
  }
}
