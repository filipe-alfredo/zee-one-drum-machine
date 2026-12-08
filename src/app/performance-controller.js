import { createTapTempoTracker } from '../sequencer/tap-tempo.js';

/**
 * Coordinates Performance Mode (opt-in): tap tempo, quantized pattern cue,
 * setlist navigation, and loop restart cue. Keeps runtime-only state out of
 * the persisted workspace.
 */
export class PerformanceController {
  constructor({ state, sequencer, toast }) {
    this.state = state;
    this.sequencer = sequencer;
    this.toast = toast;
    this.tapTracker = createTapTempoTracker();
    this.lastEditedLoopRowId = null;

    // UI hooks (bound by app)
    this.onStateChanged = null; // () => void, refresh UI
    this.onPatternSelected = null; // (patternId) => void
  }

  bind({ onStateChanged, onPatternSelected }) {
    this.onStateChanged = onStateChanged;
    this.onPatternSelected = onPatternSelected;
  }

  isEnabled() {
    return this.state.isPerformanceEnabled();
  }

  setEnabled(enabled) {
    const next = this.state.setPerformanceEnabled(enabled);
    if (!next) {
      this.tapTracker.reset();
      this.sequencer.cancelCue();
    }
    this.notify();
    return next;
  }

  notify() {
    if (typeof this.onStateChanged === 'function') this.onStateChanged();
  }

  getCueStatus() {
    return this.sequencer.getArmedCue();
  }

  /** Record a tap and apply BPM to the active playback/edit context. */
  tap(nowMs) {
    if (!this.isEnabled()) return null;
    const bpm = this.tapTracker.tap(nowMs);
    if (bpm === null) return null;
    this.applyTapTempoBpm(bpm);
    return bpm;
  }

  applyTapTempoBpm(bpm) {
    const arrangement = this.state.workspace.arrangement;
    const inLoopMode = Boolean(arrangement && arrangement.enabled);

    if (!inLoopMode) {
      const applied = this.state.setBpm(bpm);
      this.notify();
      return { context: 'pattern', bpm: applied };
    }

    // Loop mode: apply to last edited loop row, else first row, else no-op.
    const rows = Array.isArray(arrangement.rows) ? arrangement.rows : [];
    if (rows.length === 0) return { context: 'none', bpm };
    let target = rows.find(r => r.id === this.lastEditedLoopRowId) || null;
    if (!target) target = rows[0];
    const applied = this.state.setLoopRowBpm(target.id, bpm);
    this.lastEditedLoopRowId = target.id;
    this.notify();
    return { context: 'loopRow', bpm: applied, rowId: target.id };
  }

  setLastEditedLoopRowId(rowId) {
    if (rowId) this.lastEditedLoopRowId = rowId;
  }

  /**
   * Arm/cancel a quantized pattern cue. When not playing (or previewing),
   * apply immediately. Only valid in pattern mode.
   */
  requestPatternSelection(patternId) {
    if (!patternId) return { applied: false };
    const pattern = this.state.getPattern(patternId);
    if (!pattern) return { applied: false };

    const perfOn = this.isEnabled();
    const arrangement = this.state.workspace.arrangement;
    const loopMode = Boolean(arrangement && arrangement.enabled);
    const playing = this.sequencer.isPlaying;
    const previewing = typeof this.sequencer.getScheduleSourceOverride === 'function';

    // In loop mode, pattern selection is immediate (editing context).
    if (loopMode) {
      this.sequencer.cancelCue();
      if (typeof this.onPatternSelected === 'function') this.onPatternSelected(patternId);
      return { applied: true, immediate: true };
    }

    // Performance off: immediate selection.
    if (!perfOn) {
      this.sequencer.cancelCue();
      if (typeof this.onPatternSelected === 'function') this.onPatternSelected(patternId);
      return { applied: true, immediate: true };
    }

    // Stopped or previewing: immediate.
    if (!playing || previewing) {
      this.sequencer.cancelCue();
      if (typeof this.onPatternSelected === 'function') this.onPatternSelected(patternId);
      return { applied: true, immediate: true };
    }

    // Playing in pattern mode + perf on: arm/re-arm/cancel.
    const armed = this.sequencer.getArmedCue();
    if (armed && armed.type === 'pattern' && armed.patternId === patternId) {
      this.sequencer.cancelCue();
      this.notify();
      return { applied: false, canceled: true };
    }
    this.sequencer.armPatternCue(patternId);
    this.notify();
    return { applied: false, armed: true, patternId };
  }

  cancelCue() {
    const canceled = this.sequencer.cancelCue();
    this.notify();
    return canceled;
  }

  armLoopRestart() {
    if (!this.isEnabled()) return { ok: false, reason: 'disabled' };
    const arrangement = this.state.workspace.arrangement;
    const loopMode = Boolean(arrangement && arrangement.enabled);
    if (!loopMode) return { ok: false, reason: 'not-loop-mode' };
    if (!this.sequencer.isPlaying || typeof this.sequencer.getScheduleSourceOverride === 'function') {
      // Not playing: already at start / no-op meaningful; restart is immediate by stopping position conceptually.
      // For MVP, just show feedback; transport is stopped so "jump at next boundary" is moot.
      this.toast.show('Loop will restart from the beginning on next play');
      return { ok: false, reason: 'stopped' };
    }
    const armed = this.sequencer.getArmedCue();
    if (armed && armed.type === 'loopRestart') {
      this.sequencer.cancelCue();
      this.notify();
      return { ok: true, canceled: true };
    }
    this.sequencer.armLoopRestartCue();
    this.notify();
    return { ok: true, armed: true };
  }

  /** Next/prev in active setlist. Returns target patternId or null. */
  stepSetlist(direction) {
    if (!this.isEnabled()) return null;
    const targetId = this.state.stepSetlistPattern(direction);
    if (!targetId) {
      this.toast.show('Setlist is empty. Add the current pattern first.');
      return null;
    }
    this.requestPatternSelection(targetId);
    return targetId;
  }

  // Setlist CRUD
  addCurrentPatternToSetlist() {
    const active = this.state.activePattern;
    if (!active) return null;
    const item = this.state.addPatternToActiveSetlist(active.id);
    this.notify();
    return item;
  }

  removeSetlistItem(itemId) {
    const ok = this.state.removeSetlistItem(itemId);
    if (ok) this.notify();
    return ok;
  }

  moveSetlistItem(itemId, direction) {
    const ok = this.state.moveSetlistItem(itemId, direction);
    if (ok) this.notify();
    return ok;
  }
}
