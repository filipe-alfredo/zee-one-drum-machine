import { getStepCountForSig } from '../sequencer/pattern.js';

export class PlaybackController {
  constructor({ sequencer, state, toast }) {
    this.sequencer = sequencer;
    this.state = state;
    this.toast = toast;
    this.controls = null;
    this.playRequestToken = 0;
    this.previewPatternId = null;
  }

  bind({ controls }) {
    this.controls = controls;
  }

  async togglePlayback() {
    if (this.previewPatternId) this.clearPatternPreview();
    if (this.sequencer.isPlaying) {
      this.stopPlayback();
      return;
    }

    const requestToken = ++this.playRequestToken;
    try {
      await this.sequencer.start();
      if (requestToken !== this.playRequestToken) {
        this.sequencer.stop();
        return;
      }
      if (this.controls) this.controls.setPlaying(this.sequencer.isPlaying);
    } catch (error) {
      if (this.controls) this.controls.setPlaying(false);
      this.toast.show(`Audio could not start: ${error.message}`);
    }
  }

  stopPlayback() {
    this.playRequestToken += 1;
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
