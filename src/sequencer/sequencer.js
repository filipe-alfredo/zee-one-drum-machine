import {
  getArrangementDurationSec,
  getArrangementEvents,
} from './arrangement.js';
import { SchedulerClock } from './clock.js';
import {
  getHumanizeSigned,
  getHumanizedGainMultiplier,
  getStepCountForSig,
  getStepDurationSec,
  getSwingOffsetForStep,
} from './pattern.js';
import { getChannelVolume, isChannelAudible } from './mixer.js';

/**
 * Coordinates the lookahead clock, the active pattern or the bottom loop
 * arrangement, mixer rules, and the audio engine. It does not render UI; the
 * playhead callback is supplied by the application.
 */
export class Sequencer {
  constructor({ audioEngine, state, kitManager, onStep = null, getScheduleSource = null }) {
    this.audioEngine = audioEngine;
    this.state = state;
    this.kitManager = kitManager;
    this.onStep = onStep;
    this.getScheduleSourceOverride = getScheduleSource;
    this.playbackGeneration = 0;
    this.visualQueue = [];
    this.visualRafId = null;

    this.clock = new SchedulerClock({
      getCurrentTime: () => this.audioEngine.currentTime,
      getEvents: () => this.getScheduleSource().events(),
      getCycleDuration: () => this.getScheduleSource().duration(),
      onEvent: (event, nominalTime) => this.scheduleEvent(event, nominalTime),
    });
  }

  get isPlaying() {
    return this.clock.isRunning;
  }

  get currentStep() {
    return this.clock.currentStep;
  }

  /**
   * A source supplies the repeating cycle: absolute event times plus a total
   * duration. The active pattern source keeps the original step grid; the
   * arrangement source lets each pattern row run at its own BPM.
   */
  getScheduleSource() {
    if (typeof this.getScheduleSourceOverride === 'function') {
      return this.getScheduleSourceOverride();
    }

    const arrangement = this.state.workspace && this.state.workspace.arrangement;
    if (arrangement && arrangement.enabled) {
      const patterns = this.state.workspace.patterns;
      return {
        events: () => getArrangementEvents(arrangement, patterns),
        duration: () => getArrangementDurationSec(arrangement, patterns),
      };
    }

    return {
      events: () => {
        const pattern = this.state.activePattern;
        if (!pattern) return [];
        const count = getStepCountForSig(pattern.timeSignature);
        const stepDuration = getStepDurationSec(pattern.bpm);
        return Array.from({ length: count }, (_, stepIndex) => ({
          source: 'pattern',
          time: stepIndex * stepDuration,
          stepIndex,
          pattern,
        }));
      },
      duration: () => {
        const pattern = this.state.activePattern;
        if (!pattern) return 1;
        return getStepCountForSig(pattern.timeSignature) * getStepDurationSec(pattern.bpm);
      },
    };
  }

  async start() {
    if (this.isPlaying) return false;

    // AudioContext creation/resume is asynchronous. Re-check after awaiting so
    // two rapid clicks cannot start two scheduler timers.
    await this.audioEngine.ensureStarted();
    if (this.isPlaying) return false;

    this.playbackGeneration += 1;
    this.visualQueue.length = 0;
    this.startVisualLoop();
    return this.clock.start();
  }

  stop() {
    this.clock.stop();
    this.playbackGeneration += 1;
    this.stopVisualLoop();
    if (typeof this.onStep === 'function') this.onStep(0, true);
  }

  async toggle() {
    if (this.isPlaying) {
      this.stop();
      return false;
    }
    await this.start();
    return true;
  }

  ensureValidStep() {
    this.clock.ensureValidStep();
  }

  scheduleEvent(event, nominalStepTime) {
    const workspace = this.state.workspace;
    const pattern = event.pattern;

    if (pattern) {
      const trackLayers = (workspace.kits && workspace.kits.trackLayers) || {};
      const eventBpm = Number(event.bpm) || pattern.bpm;
      const stepDurationSec = getStepDurationSec(eventBpm);
      const swingOffset = getSwingOffsetForStep(event.stepIndex, pattern.swing, stepDurationSec);
      const audioTime = nominalStepTime + swingOffset;
      const occurrenceKey = event.source === 'loop'
        ? `row:${event.rowId || ''}:block:${event.blockId || ''}`
        : `cycle:${this.clock.cycleIndex}`;

      for (const track of this.state.tracks) {
        const row = pattern.grid[track.patternKey];
        if (!row || !row[event.stepIndex]) continue;
        if (!isChannelAudible(workspace, track.id)) continue;

        const trackGain = getChannelVolume(workspace, track.id);
        const buffer = this.kitManager.getBuffer(track.id);
        const layers = Array.isArray(trackLayers[track.id]) ? trackLayers[track.id] : [];
        const hasBase = Boolean(buffer || track.legacyInstrumentId);
        const hasPlayableLayer = layers.some(layer => !layer.muted && this.kitManager.getBuffer(layer.sampleId));
        if (!hasBase && !hasPlayableLayer) continue;

        const signed = getHumanizeSigned({
          patternId: pattern.id,
          trackKey: track.patternKey,
          stepIndex: event.stepIndex,
          occurrenceKey,
        });
        const humanGainMul = getHumanizedGainMultiplier(pattern.humanize, signed);
        const actualAudioTime = Math.max(this.audioEngine.currentTime, audioTime);
        if (hasBase) {
          this.audioEngine.play(
            track.id,
            actualAudioTime,
            buffer,
            track.legacyInstrumentId,
            trackGain * humanGainMul,
          );
        }
        for (const layer of layers) {
          if (!layer || layer.muted) continue;
          const layerBuffer = this.kitManager.getBuffer(layer.sampleId);
          if (!layerBuffer) continue;
          const gain = trackGain * (Math.max(0, Math.min(100, Number(layer.gain) || 0)) / 100) * humanGainMul;
          this.audioEngine.play(track.id, actualAudioTime, layerBuffer, '', gain);
        }
      }
    }

    this.visualQueue.push({
      time: nominalStepTime,
      stepIndex: event.stepIndex,
      event,
      generation: this.playbackGeneration,
    });
  }

  startVisualLoop() {
    if (this.visualRafId !== null) return;
    const tick = () => {
      if (this.visualRafId === null) return;
      this.drainVisualQueue();
      this.visualRafId = requestAnimationFrame(tick);
    };
    this.visualRafId = requestAnimationFrame(tick);
  }

  stopVisualLoop() {
    if (this.visualRafId !== null) {
      cancelAnimationFrame(this.visualRafId);
      this.visualRafId = null;
    }
    this.visualQueue.length = 0;
  }

  drainVisualQueue() {
    if (!this.isPlaying || typeof this.onStep !== 'function') return;
    const now = this.audioEngine.currentTime;
    const generation = this.playbackGeneration;
    let lastDue = null;

    while (this.visualQueue.length > 0 && this.visualQueue[0].time <= now) {
      const item = this.visualQueue.shift();
      if (item.generation === generation) lastDue = item;
    }

    if (lastDue) this.onStep(lastDue.stepIndex, false, lastDue.event);
  }
}
