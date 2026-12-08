export const TAP_TEMPO_MIN_BPM = 40;
export const TAP_TEMPO_MAX_BPM = 240;
export const TAP_TEMPO_RESET_MS = 2000;
export const TAP_TEMPO_MAX_INTERVALS = 4;

export function clampTapTempoBpm(value) {
  const numeric = Math.round(Number(value));
  if (!Number.isFinite(numeric)) return TAP_TEMPO_MIN_BPM;
  return Math.max(TAP_TEMPO_MIN_BPM, Math.min(TAP_TEMPO_MAX_BPM, numeric));
}

/**
 * Pure tap-tempo tracker. Call `tap(nowMs)` for each tap; returns the
 * computed BPM (integer, clamped 40-240) once >=2 taps are within the reset
 * window, otherwise null. Only the last <=4 intervals are averaged.
 */
export function createTapTempoTracker({
  resetMs = TAP_TEMPO_RESET_MS,
  maxIntervals = TAP_TEMPO_MAX_INTERVALS,
  minBpm = TAP_TEMPO_MIN_BPM,
  maxBpm = TAP_TEMPO_MAX_BPM,
  now = () => Date.now(),
} = {}) {
  let taps = [];

  function reset() {
    taps = [];
  }

  function tap(atMs = now()) {
    const at = Number(atMs);
    if (!Number.isFinite(at)) return null;
    const last = taps[taps.length - 1];
    if (last !== undefined && (at - last) > resetMs) {
      taps = [];
    }
    taps.push(at);
    if (taps.length < 2) return null;
    // keep only the last (maxIntervals + 1) taps => maxIntervals intervals
    const maxTaps = maxIntervals + 1;
    if (taps.length > maxTaps) taps = taps.slice(taps.length - maxTaps);
    const intervals = [];
    for (let i = 1; i < taps.length; i += 1) {
      const delta = taps[i] - taps[i - 1];
      if (delta > 0) intervals.push(delta);
    }
    if (intervals.length === 0) return null;
    const avgMs = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
    if (!Number.isFinite(avgMs) || avgMs <= 0) return null;
    const bpm = Math.round(60000 / avgMs);
    return Math.max(minBpm, Math.min(maxBpm, bpm));
  }

  function getTapCount() {
    return taps.length;
  }

  return { tap, reset, getTapCount };
}
