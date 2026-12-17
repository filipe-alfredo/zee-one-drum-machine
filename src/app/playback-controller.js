import { buildCountInPlan, getBeatsPerBarForSig, getStepCountForSig } from '../sequencer/pattern.js';
import { isChannelAudible } from '../sequencer/mixer.js';

export class PlaybackController {
  constructor({ sequencer, state, toast, isCountInEnabled = () => false }) {
    this.sequencer = sequencer;
    this.state = state;
    this.toast = toast;
    this.isCountInEnabled = isCountInEnabled;
    this.controls = null;
    this.grid = null;
    this.playRequestToken = 0;
    this.previewPatternId = null;
    this.countInEndTimer = null;
    // The sequencer fires this once clicks are scheduled (absolute times
    // known); the overlay + re-enable are driven from here.
    this.sequencer.onCountInStart = state => this.beginCountInUI(state);
  }

  bind({ controls, grid = null }) {
    this.controls = controls;
    this.grid = grid;
  }

  /** Snapshot the count-in plan for a Play-from-stopped (docs §2.2/§4.3). */
  buildCountInPlanForPlay() {
    if (!this.isCountInEnabled()) return null;
    if (typeof this.sequencer.getScheduleSourceOverride === 'function') return null;

    const workspace = this.state.workspace || {};
    const arrangement = workspace.arrangement;
    if (arrangement && arrangement.enabled) {
      const patterns = Array.isArray(workspace.patterns) ? workspace.patterns : [];
      const rows = (Array.isArray(arrangement.rows) ? arrangement.rows : []).map(row => {
        const pattern = patterns.find(item => item.id === row.patternId) || null;
        const blocks = Array.isArray(row.blocks) ? row.blocks : [];
        const start = blocks.reduce(
          (min, block) => Math.min(min, Number(block && block.start)),
          Infinity,
        );
        const audible = Boolean(pattern) && blocks.length > 0
          && this.state.tracks.some(track => {
            const hits = pattern.grid && pattern.grid[track.patternKey];
            return isChannelAudible(workspace, track.id)
              && Array.isArray(hits) && hits.some(Boolean);
          });
        return {
          timeSignature: pattern ? pattern.timeSignature : undefined,
          start,
          audible,
        };
      });
      return buildCountInPlan({ mode: 'loop', rows });
    }

    const pattern = this.state.activePattern;
    return buildCountInPlan({
      mode: 'pattern',
      patternBeatsPerBar: pattern ? getBeatsPerBarForSig(pattern.timeSignature) : undefined,
    });
  }

  beginCountInUI(countInState) {
    if (!countInState || !countInState.plan) return;
    if (this.controls && typeof this.controls.setCountInActive === 'function') {
      this.controls.setCountInActive(true);
    }
    if (this.grid && typeof this.grid.showCountIn === 'function') {
      this.grid.showCountIn(countInState.plan, countInState, () => this.endCountInUI());
    }
    const now = Number(this.sequencer.audioEngine && this.sequencer.audioEngine.currentTime) || 0;
    const delayMs = Math.max(0, (countInState.endsAt - now) * 1000);
    if (this.countInEndTimer) clearTimeout(this.countInEndTimer);
    this.countInEndTimer = setTimeout(() => this.endCountInUI(), delayMs);
  }

  endCountInUI() {
    if (this.countInEndTimer) {
      clearTimeout(this.countInEndTimer);
      this.countInEndTimer = null;
    }
    if (this.grid && typeof this.grid.hideCountIn === 'function') this.grid.hideCountIn();
    if (this.controls && typeof this.controls.setCountInActive === 'function') {
      this.controls.setCountInActive(false);
    }
  }

  async togglePlayback() {
    if (this.previewPatternId) this.clearPatternPreview();
    if (this.sequencer.isPlaying) {
      this.stopPlayback();
      return;
    }

    // Snapshot first: the plan (and the Play→Stop flip) apply from the
    // moment Play is pressed; later BPM/TS/pattern changes do not alter it.
    const countIn = this.buildCountInPlanForPlay();
    if (countIn) {
      if (this.controls) this.controls.setPlaying(true);
      if (typeof this.controls?.setCountInActive === 'function') this.controls.setCountInActive(true);
    }

    const requestToken = ++this.playRequestToken;
    try {
      await this.sequencer.start({ countIn });
      if (requestToken !== this.playRequestToken) {
        this.endCountInUI();
        this.sequencer.stop();
        return;
      }
      if (this.controls) this.controls.setPlaying(this.sequencer.isPlaying);
    } catch (error) {
      this.endCountInUI();
      if (this.controls) this.controls.setPlaying(false);
      this.toast.show(`Audio could not start: ${error.message}`);
    }
  }

  stopPlayback() {
    this.playRequestToken += 1;
    this.endCountInUI();
    this.clearPatternPreview();
    this.sequencer.stop();
    if (this.controls) this.controls.setPlaying(false);
  }

  clearPatternPreview() {
    if (!this.previewPatternId) return;
    this.previewPatternId = null;
    this.sequencer.getScheduleSourceOverride = null;
  }

  /** Preview one workspace pattern at its own BPM without changing the loop. */
  async setPatternPreview(pattern, shouldPlay = true) {
    const active = Boolean(pattern) && Boolean(shouldPlay);

    this.stopPlayback();
    this.clearPatternPreview();
    if (!active) return false;

    this.previewPatternId = pattern.id;
    const previewPattern = pattern;
    this.sequencer.getScheduleSourceOverride = () => {
      const count = getStepCountForSig(previewPattern.timeSignature);
      const stepDuration = (60 / previewPattern.bpm) / 4;
      return {
        events: () => Array.from({ length: count }, (_, stepIndex) => ({
          source: 'preview',
          time: stepIndex * stepDuration,
          stepIndex,
          pattern: previewPattern,
        })),
        duration: () => count * stepDuration,
      };
    };

    try {
      await this.sequencer.start();
      if (this.previewPatternId !== previewPattern.id) return false;
      if (this.controls) this.controls.setPlaying(true);
      return true;
    } catch (error) {
      this.clearPatternPreview();
      this.toast.show(`Preview could not start: ${error.message}`);
      return false;
    }
  }

  afterLoopModeChanged() {
    this.clearPatternPreview();
    const enabled = this.state.arrangement.enabled;
    // Pattern cue is only valid in pattern mode playback.
    if (enabled && this.sequencer.getArmedCue()?.type === 'pattern') {
      this.sequencer.cancelCue();
    }
    // Loop restart cue is only meaningful in loop mode.
    if (!enabled && this.sequencer.getArmedCue()?.type === 'loopRestart') {
      this.sequencer.cancelCue();
    }
    this.stopPlayback();
    this.toast.show(enabled
      ? 'Loop Mode on: the bottom arrangement will play'
      : 'Loop Mode off: the active pattern will play');
  }
}
