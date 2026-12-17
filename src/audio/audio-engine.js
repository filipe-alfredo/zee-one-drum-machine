import { clampVolume } from '../utils/helpers.js';
import { createNoiseBuffer } from './audio-utils.js';
import { renderInstrumentSound } from './sample-player.js';

/**
 * Owns the live AudioContext, the user-controlled master gain, and shared noise
 * buffer. Each scheduled note gets a short-lived gain node for its track's
 * volume before reaching the master gain.
 *
 * The context is created lazily from a user gesture (any first pointer, touch
 * or key interaction, or directly by play/audition/sample load). Audio is
 * always scheduled against AudioContext.currentTime; no audio is triggered
 * directly from a JavaScript interval.
 */
export class AudioEngine {
  constructor() {
    this.audioContext = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.initialization = null;
    this.globalVolume = 0.85;
    this.gestureUnlock = null;
  }

  get context() {
    return this.audioContext;
  }

  get currentTime() {
    return this.audioContext ? this.audioContext.currentTime : 0;
  }

  get isReady() {
    return Boolean(this.audioContext);
  }

  setMasterVolume(value) {
    this.globalVolume = clampVolume(value, 0.85);
    if (this.masterGain) this.masterGain.gain.value = this.globalVolume;
    return this.globalVolume;
  }

  async ensureStarted() {
    if (this.audioContext) {
      await this.resumeIfSuspended();
      return this.audioContext;
    }

    if (!this.initialization) {
      this.initialization = this.createContext().catch(error => {
        this.initialization = null;
        throw error;
      });
    }

    await this.initialization;
    await this.resumeIfSuspended();
    return this.audioContext;
  }

  async createContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      throw new Error('Web Audio API is not supported in this environment.');
    }

    this.audioContext = new AudioContextClass();
    this.masterGain = this.audioContext.createGain();
    this.masterGain.gain.value = this.globalVolume;
    this.masterGain.connect(this.audioContext.destination);
    this.noiseBuffer = createNoiseBuffer(this.audioContext);
  }

  async resumeIfSuspended() {
    if (this.audioContext && this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }
  }

  /**
   * Prime the single context on the first real user interaction. Mobile
   * WebViews (WKWebView in particular) can keep a context suspended until a
   * gesture, even if the page later calls resume() outside one. Listeners are
   * capture/passive so they never interfere with scrolling or controls, and
   * they are removed on the first event. Only the context and its master gain
   * are prepared here — no note is scheduled by the unlock itself.
   */
  installFirstGestureUnlock(target = window) {
    if (this.gestureUnlock) return;

    const events = ['pointerdown', 'touchstart', 'keydown'];
    const handler = () => {
      for (const eventName of events) {
        target.removeEventListener(eventName, handler, true);
      }
      this.gestureUnlock = null;
      this.ensureStarted().catch(() => {});
    };

    this.gestureUnlock = handler;
    for (const eventName of events) {
      target.addEventListener(eventName, handler, { capture: true, passive: true });
    }
  }

  play(trackId, when, customBuffer = null, synthInstrumentId = trackId, trackVolume = 1) {
    if (!this.audioContext || !this.masterGain) return false;

    const trackGain = this.audioContext.createGain();
    trackGain.gain.value = clampVolume(trackVolume, 1);
    trackGain.connect(this.masterGain);

    renderInstrumentSound(
      this.audioContext,
      trackGain,
      this.noiseBuffer,
      synthInstrumentId,
      when,
      customBuffer,
    );

    // Procedural envelopes are under a second; custom samples may be much
    // longer. The handle lets a preview button interrupt either one without
    // touching notes scheduled by the sequencer.
    const durationSeconds = Math.max(0.05, customBuffer ? customBuffer.duration : 1);
    let cleanupTimer = null;
    let endTimer = null;
    let released = false;

    const handle = {
      gain: trackGain,
      duration: durationSeconds,
      stopped: false,
      onEnded: null,
      release: null,
      stop: () => this.stopAudition(handle),
    };

    const release = notifyEnd => {
      if (released) return;
      released = true;
      if (cleanupTimer) clearTimeout(cleanupTimer);
      if (endTimer) clearTimeout(endTimer);
      try { trackGain.disconnect(); } catch (_) { /* already disconnected */ }
      if (notifyEnd && typeof handle.onEnded === 'function') {
        const callback = handle.onEnded;
        handle.onEnded = null;
        callback();
      }
    };
    handle.release = release;

    endTimer = setTimeout(() => release(true), durationSeconds * 1000 + 40);
    // Keep the gain connected a little longer than the source so a stopped
    // preview can always ramp down before the node is released.
    cleanupTimer = setTimeout(() => release(false), Math.max(2, durationSeconds + 0.5) * 1000);

    return handle;
  }

  /**
   * Dedicated count-in click voice (docs/COUNT-IN.md §4.2): a short
   * synthesized osc burst routed straight to the master gain — outside
   * track mute/solo/volume and swing/humanize (the caller supplies the
   * absolute AudioContext time). Returns a cancelable handle, or null
   * when the context is not ready. No audio asset is involved.
   */
  playClick(time, { accented = false } = {}) {
    if (!this.audioContext || !this.masterGain) return null;
    const ctx = this.audioContext;
    const when = Number.isFinite(Number(time)) ? Number(time) : ctx.currentTime;
    const duration = accented ? 0.09 : 0.055;
    const peak = accented ? 0.9 : 0.5;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(peak, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, when + duration);
    gain.connect(this.masterGain);

    const source = ctx.createOscillator();
    source.type = 'sine';
    source.frequency.setValueAtTime(accented ? 1568 : 1046, when);
    source.connect(gain);
    source.start(when);
    source.stop(when + duration + 0.02);

    const handle = {
      time: when,
      accented: Boolean(accented),
      duration,
      source,
      gain,
      stopped: false,
      stop: () => {
        if (handle.stopped) return false;
        handle.stopped = true;
        try { source.stop(ctx.currentTime); } catch (_) { /* already ended */ }
        try { gain.disconnect(); } catch (_) { /* already disconnected */ }
        try { source.disconnect(); } catch (_) { /* already disconnected */ }
        return true;
      },
    };
    return handle;
  }

  /** Fade out one audition handle; sequencer notes keep their own gains. */
  stopAudition(handle) {
    if (!handle || handle.stopped || !this.audioContext) return false;
    handle.stopped = true;

    const gainParam = handle.gain ? handle.gain.gain : null;
    if (gainParam) {
      const now = this.audioContext.currentTime;
      const current = Number.isFinite(gainParam.value) ? gainParam.value : 1;
      gainParam.cancelScheduledValues(now);
      gainParam.setValueAtTime(current, now);
      gainParam.linearRampToValueAtTime(0, now + 0.03);
    }
    setTimeout(() => {
      if (typeof handle.release === 'function') handle.release(false);
    }, 60);

    return true;
  }

  async audition(trackId, customBuffer = null, synthInstrumentId = trackId, trackVolume = 1) {
    await this.ensureStarted();
    return this.play(trackId, this.audioContext.currentTime, customBuffer, synthInstrumentId, trackVolume);
  }

  async decodeAudioFile(file) {
    await this.ensureStarted();
    const arrayBuffer = await file.arrayBuffer();
    return this.audioContext.decodeAudioData(arrayBuffer);
  }
}
