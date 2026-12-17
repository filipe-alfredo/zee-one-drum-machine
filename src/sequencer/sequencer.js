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
  constructor({ audioEngine, state, kitManager, onStep = null, getScheduleSource = null, onCueChange = null, onPatternCueApplied = null, onLoopRestartCueApplied = null }) {
    this.audioEngine = audioEngine;
    this.state = state;
    this.kitManager = kitManager;
    this.onStep = onStep;
    this.getScheduleSourceOverride = getScheduleSource;
    this.onCueChange = onCueChange;
    this.onPatternCueApplied = onPatternCueApplied;
    this.onLoopRestartCueApplied = onLoopRestartCueApplied;
    this.playbackGeneration = 0;
    this.visualQueue = [];
    this.visualRafId = null;
    this.countInPlan = null;
    this.countInHandles = [];
    this.countInFirstClickAt = null;
    this.countInEndsAt = null;
    this.onCountInStart = null;
    this.armedPatternCueId = null;
    this.armedLoopRestart = false;
    this._lastAppliedPatternCueId = null;

    this.clock = new SchedulerClock({
      getCurrentTime: () => this.audioEngine.currentTime,
      getEvents: () => this.getScheduleSource().events(),
      getCycleDuration: () => this.getScheduleSource().duration(),
      onEvent: (event, nominalTime) => this.scheduleEvent(event, nominalTime),
      onCycleWrap: (info) => this.handleCycleWrap(info),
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

  /**
   * Count-in snapshot while armed/playing, or null. `active` is true only
   * until the last click's bar elapses on the AudioContext clock.
   */
  getCountInState() {
    if (!this.countInPlan) return null;
    const now = Number(this.audioEngine.currentTime) || 0;
    return {
      plan: this.countInPlan,
      firstClickAt: this.countInFirstClickAt,
      endsAt: this.countInEndsAt,
      active: Boolean(this.isPlaying && now < this.countInEndsAt),
    };
  }

  cancelCountIn() {
    const handles = this.countInHandles;
    this.countInHandles = [];
    this.countInPlan = null;
    this.countInFirstClickAt = null;
    this.countInEndsAt = null;
    for (const handle of handles) {
      try {
        if (handle && typeof handle.stop === 'function') handle.stop();
      } catch (_) { /* cancelling is idempotent */ }
    }
  }

  /**
   * Start playback. With a count-in plan (main Play-from-stopped only —
   * preview overrides never count in), clicks are scheduled one-shot on
   * the AudioContext clock with cancelable handles and the first cycle
   * is offset by the plan's total duration (docs/COUNT-IN.md §4.1/§4.4).
   * Clicks are never part of the cycle events returned by getEvents().
   */
  async start({ countIn = null } = {}) {
    if (this.isPlaying) return false;

    // AudioContext creation/resume is asynchronous. Re-check after awaiting so
    // two rapid clicks cannot start two scheduler timers.
    await this.audioEngine.ensureStarted();
    if (this.isPlaying) return false;

    const plan = (countIn && typeof this.getScheduleSourceOverride !== 'function')
      ? countIn
      : null;

    this.playbackGeneration += 1;
    this.visualQueue.length = 0;
    this.cancelCountIn();

    let startAt = null;
    if (plan) {
      const firstClickAt = Number(this.audioEngine.currentTime) + this.clock.startDelaySec;
      for (let i = 0; i < plan.beats; i += 1) {
        const handle = typeof this.audioEngine.playClick === 'function'
          ? this.audioEngine.playClick(firstClickAt + i * plan.beatSec, { accented: i === 0 })
          : null;
        if (handle) this.countInHandles.push(handle);
      }
      this.countInPlan = plan;
      this.countInFirstClickAt = firstClickAt;
      this.countInEndsAt = firstClickAt + plan.totalSec;
      startAt = this.countInEndsAt;
    }

    this.startVisualLoop();
    const started = this.clock.start(startAt);
    if (!started) {
      this.cancelCountIn();
      return false;
    }
    if (plan && typeof this.onCountInStart === 'function') {
      this.onCountInStart(this.getCountInState());
    }
    return true;
  }

  stop() {
    this.cancelCountIn();
    this.clock.stop();
    this.playbackGeneration += 1;
    this.stopVisualLoop();
    // Cancel any armed performance cues; stopped transport has no boundary.
    this.armedPatternCueId = null;
    this.armedLoopRestart = false;
    if (typeof this.onCueChange === 'function') this.onCueChange(null);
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

  isArrangementPlaybackActive() {
    const arrangement = this.state.workspace && this.state.workspace.arrangement;
    return Boolean(arrangement && arrangement.enabled) && typeof this.getScheduleSourceOverride !== 'function';
  }

  isPatternPlaybackActive() {
    return !this.isArrangementPlaybackActive() && typeof this.getScheduleSourceOverride !== 'function';
  }

  getArmedCue() {
    if (this.armedPatternCueId) return { type: 'pattern', patternId: this.armedPatternCueId };
    if (this.armedLoopRestart) return { type: 'loopRestart' };
    return null;
  }

  notifyCueChange() {
    if (typeof this.onCueChange === 'function') this.onCueChange(this.getArmedCue());
  }

  armPatternCue(patternId) {
    if (!patternId) return false;
    this.armedPatternCueId = patternId;
    this.armedLoopRestart = false;
    this.notifyCueChange();
    return true;
  }

  armLoopRestartCue() {
    this.armedLoopRestart = true;
    this.armedPatternCueId = null;
    this.notifyCueChange();
    return true;
  }

  cancelCue() {
    const had = Boolean(this.armedPatternCueId || this.armedLoopRestart);
    this.armedPatternCueId = null;
    this.armedLoopRestart = false;
    if (had) this.notifyCueChange();
    return had;
  }

  handleCycleWrap(_info) {
    // Ignore cues during preview/special override.
    if (typeof this.getScheduleSourceOverride === 'function') return;

    if (this.armedPatternCueId) {
      // Only apply in pattern mode.
      const arrangement = this.state.workspace && this.state.workspace.arrangement;
      if (!(arrangement && arrangement.enabled)) {
        const targetId = this.armedPatternCueId;
        this.armedPatternCueId = null;
        // Select pattern; caller (app) will refresh via onCueChange + selection hook.
        const selected = this.state.selectPattern(targetId);
        this.notifyCueChange();
        if (selected && typeof this.onCueChange === 'function') {
          // onCueChange already fired; app can also listen via a separate hook.
        }
        // expose applied target for app through a property read on next tick
        this._lastAppliedPatternCueId = targetId;
        if (typeof this.onPatternCueApplied === 'function') this.onPatternCueApplied(targetId);
        return;
      }
      // If we got here, arrangement is enabled: cue is invalid.
      this.armedPatternCueId = null;
      this.notifyCueChange();
      return;
    }

    if (this.armedLoopRestart) {
      const arrangement = this.state.workspace && this.state.workspace.arrangement;
      if (arrangement && arrangement.enabled) {
        this.armedLoopRestart = false;
        this.notifyCueChange();
        if (typeof this.onLoopRestartCueApplied === 'function') this.onLoopRestartCueApplied();
      } else {
        // Not in loop mode anymore; cancel.
        this.armedLoopRestart = false;
        this.notifyCueChange();
      }
    }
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
