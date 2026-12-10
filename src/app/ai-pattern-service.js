/**
 * AI pattern candidate service — Slice 1 (sequencer integration).
 *
 * Owns the validated-candidate lifecycle without any floating UI/Ollama/CSP:
 * build an isolated candidate from a validated pattern (inheriting the active
 * pattern's timeSignature; the model's clamped bpm/swing/humanize PROPOSAL
 * is applied to the candidate, falling back to the active values), preview it through the existing
 * schedule-source override (saved pattern untouched, main transport never
 * auto-resumed), apply it to the current pattern with a one-level undo
 * snapshot, or discard it.
 *
 * A candidate is plain data:
 *   { patternId, mode ('new'|'variation'), groupId, groupName, name, prompt,
 *     warnings, overlay, provisional, previousActivePatternId,
 *     pattern: { id, name, bpm, timeSignature, swing, humanize, grid } }
 * Variation replaces the active pattern on apply and ghosts against it in
 * preview. "new" creates its pattern immediately on generation — in
 * `groupId`, with the resolved/uniquified `name`, selected as active and
 * flagged `provisional` (preview shows it as a normal pattern, no ghost
 * overlay). Apply then only keeps it (one-level undo deletes it and
 * restores `previousActivePatternId`); discard deletes it outright.
 * `pattern` is a detached clone usable directly as a preview schedule source.
 */
import {
  buildGridFromHits,
  getStepCountForSig,
  normalizeHumanize,
  normalizeSwing,
} from '../sequencer/pattern.js';
import { clampBpm } from '../utils/helpers.js';
import {
  applyAiPatternCandidate,
  applyGeneratedPatternCreate,
  undoAiPatternCandidate,
  undoGeneratedPatternCreate,
} from './undoable-actions.js';

export const MAX_AI_CANDIDATE_NAME_LENGTH = 60;
const CANDIDATE_NAME_PREFIX = 'AI · ';

/** Proposed pattern name: `AI · <short prompt>`, whitespace-collapsed + capped. */
export function buildAiCandidateName(prompt) {
  const clean = String(prompt ?? '').replace(/\s+/g, ' ').trim();
  const body = clean || 'pattern';
  const maxBody = MAX_AI_CANDIDATE_NAME_LENGTH - CANDIDATE_NAME_PREFIX.length;
  if (body.length <= maxBody) return `${CANDIDATE_NAME_PREFIX}${body}`;
  return `${CANDIDATE_NAME_PREFIX}${body.slice(0, maxBody - 1).trimEnd()}…`;
}

/**
 * Target name for a "new" candidate: the explicit user name when non-empty
 * (whitespace-collapsed, capped like the default), otherwise the current
 * default `AI · <prompt>` name.
 */
export function resolveAiCandidateTargetName(name, prompt) {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return buildAiCandidateName(prompt);
  if (clean.length <= MAX_AI_CANDIDATE_NAME_LENGTH) return clean;
  return `${clean.slice(0, MAX_AI_CANDIDATE_NAME_LENGTH - 1).trimEnd()}…`;
}

function uniqueKeys(keys) {
  const seen = new Set();
  const out = [];
  for (const key of Array.isArray(keys) ? keys : []) {
    if (typeof key !== 'string' || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/**
 * Diff a candidate grid against the pattern it would replace.
 * Returns `{ patternId, added, removed }` with `{ rowKey: [stepIndices] }` —
 * the overlay consumed by `SequencerGrid.setPreviewOverlay`.
 */
export function buildPreviewOverlay(currentPattern, candidatePattern) {
  const added = {};
  const removed = {};
  if (!currentPattern || !candidatePattern) {
    return { patternId: candidatePattern?.id ?? currentPattern?.id ?? null, added, removed };
  }
  const rowKeys = uniqueKeys([
    ...Object.keys(currentPattern.grid || {}),
    ...Object.keys(candidatePattern.grid || {}),
  ]);
  for (const rowKey of rowKeys) {
    const currentRow = Array.isArray(currentPattern.grid?.[rowKey]) ? currentPattern.grid[rowKey] : [];
    const candidateRow = Array.isArray(candidatePattern.grid?.[rowKey]) ? candidatePattern.grid[rowKey] : [];
    const length = Math.max(currentRow.length, candidateRow.length);
    for (let step = 0; step < length; step += 1) {
      const was = Boolean(currentRow[step]);
      const is = Boolean(candidateRow[step]);
      if (is && !was) (added[rowKey] ??= []).push(step);
      else if (was && !is) (removed[rowKey] ??= []).push(step);
    }
  }
  return { patternId: candidatePattern.id ?? currentPattern.id, added, removed };
}

function proposedSettings(validatedPattern, activePattern) {
  const active = {
    bpm: clampBpm(activePattern.bpm),
    swing: normalizeSwing(activePattern.swing),
    humanize: normalizeHumanize(activePattern.humanize),
  };
  const proposed = {
    bpm: Number.isFinite(Number(validatedPattern.bpm)) && validatedPattern.bpm !== undefined && validatedPattern.bpm !== null && validatedPattern.bpm !== ''
      ? clampBpm(validatedPattern.bpm) : active.bpm,
    swing: Number.isFinite(Number(validatedPattern.swing)) && validatedPattern.swing !== undefined && validatedPattern.swing !== null && validatedPattern.swing !== ''
      ? normalizeSwing(validatedPattern.swing) : active.swing,
    humanize: Number.isFinite(Number(validatedPattern.humanize)) && validatedPattern.humanize !== undefined && validatedPattern.humanize !== null && validatedPattern.humanize !== ''
      ? normalizeHumanize(validatedPattern.humanize) : active.humanize,
  };
  const warnings = [];
  if (proposed.bpm !== active.bpm) warnings.push(`proposed_bpm:${proposed.bpm}`);
  if (proposed.swing !== active.swing) warnings.push(`proposed_swing:${proposed.swing}`);
  if (proposed.humanize !== active.humanize) warnings.push(`proposed_humanize:${proposed.humanize}`);
  return { proposed, warnings };
}

/**
 * Build an isolated candidate from a validated pattern (the
 * `{ pattern, warnings }` result of the Slice 0 validator, or its inner
 * pattern). timeSignature/steps come from the active pattern (exact echo
 * required); bpm/swing/humanize are the model's clamped proposal, falling
 * back to the active values when absent/invalid. Throws when there is no
 * active pattern or the echo no longer matches its context — a candidate
 * is never partially repaired here.
 */
export function createAiPatternCandidate(validated, activePattern, { prompt = '', allowedRowKeys = null, mode = 'variation', groupId = null, groupName = null, name = null } = {}) {
  if (!activePattern) {
    throw new TypeError('An active pattern is required to build an AI candidate.');
  }
  const validatedPattern = validated && validated.pattern ? validated.pattern : validated;
  if (!validatedPattern || typeof validatedPattern !== 'object' || Array.isArray(validatedPattern)
    || !validatedPattern.tracks || typeof validatedPattern.tracks !== 'object'
    || Array.isArray(validatedPattern.tracks)) {
    throw new TypeError('A validated pattern with a tracks map is required.');
  }

  const totalSteps = getStepCountForSig(activePattern.timeSignature);
  if (validatedPattern.timeSignature !== activePattern.timeSignature
    || validatedPattern.steps !== totalSteps) {
    throw new Error('Validated pattern does not match the active pattern context.');
  }

  const allowed = Array.isArray(allowedRowKeys) && allowedRowKeys.length > 0
    ? new Set(allowedRowKeys)
    : null;
  const hitsByRow = {};
  for (const [rowKey, indices] of Object.entries(validatedPattern.tracks)) {
    if (allowed && !allowed.has(rowKey)) continue;
    hitsByRow[rowKey] = Array.isArray(indices) ? indices : [];
  }

  const rowKeys = uniqueKeys([
    ...(allowedRowKeys || []),
    ...Object.keys(activePattern.grid || {}),
    ...Object.keys(hitsByRow),
  ]);
  const grid = buildGridFromHits(hitsByRow, totalSteps, rowKeys);
  const candidateMode = mode === 'new' ? 'new' : 'variation';
  // "new" carries the intended group/name (explicit name, else the default
  // IA name); preview still ghosts against the active pattern, so the
  // candidate pattern keeps the active id in both modes.
  const candidateName = candidateMode === 'new'
    ? resolveAiCandidateTargetName(name, prompt)
    : buildAiCandidateName(prompt);
  const candidateGroupId = groupId || activePattern.groupId || null;
  const { proposed, warnings: proposedWarnings } = proposedSettings(validatedPattern, activePattern);
  const pattern = {
    id: activePattern.id,
    name: candidateName,
    bpm: proposed.bpm,
    timeSignature: activePattern.timeSignature,
    swing: proposed.swing,
    humanize: proposed.humanize,
    grid,
  };

  return {
    patternId: activePattern.id,
    mode: candidateMode,
    provisional: false,
    previousActivePatternId: null,
    groupId: candidateGroupId,
    groupName: groupName || null,
    name: candidateName,
    prompt: String(prompt ?? ''),
    warnings: [
      ...(validated && Array.isArray(validated.warnings) ? validated.warnings : []),
      ...proposedWarnings,
    ],
    pattern,
    overlay: buildPreviewOverlay(activePattern, pattern),
  };
}

export class AiPatternService {
  constructor({ state, playback = null, grid = null, toast = null, onStateChanged = null }) {
    this.state = state;
    this.playback = playback;
    this.grid = grid;
    this.toast = toast;
    this.onStateChanged = onStateChanged;
    this.candidate = null;
    this.lastUndoSnapshot = null;
    this.previewActive = false;
  }

  getCandidate() { return this.candidate; }

  isPreviewActive() { return this.previewActive; }

  canUndo() { return Boolean(this.lastUndoSnapshot); }

  getLastUndoSnapshot() { return this.lastUndoSnapshot; }

  /**
   * Build (and store) a candidate from a validated pattern. Variation
   * never mutates state. "new" creates its pattern right away (selected
   * group/name, uniquified) and flags it provisional — see
   * `createProvisionalNewCandidate`.
   */
  createCandidate(validated, options = {}) {
    // A new candidate supersedes any preview in flight; stopping it never
    // resumes the main transport. A superseded provisional "new" pattern
    // is deleted (and the prior selection restored) before building, so
    // regenerating never leaks an orphan pattern.
    this.stopPreview();
    if (this.candidate && this.candidate.mode === 'new' && this.candidate.provisional) {
      this.discardCandidate();
    } else {
      this.candidate = null;
    }
    const activePattern = this.state.activePattern;
    const allowedRowKeys = options.allowedRowKeys ?? this.state.trackPatternKeys ?? null;
    // Unknown group ids fall back to the active pattern's group (addPattern
    // would also fall back, but the candidate should not carry a dead id).
    let groupId = options.groupId ?? null;
    if (groupId && typeof this.state.getGroup === 'function' && !this.state.getGroup(groupId)) {
      groupId = null;
    }
    const candidate = createAiPatternCandidate(validated, activePattern, {
      prompt: options.prompt ?? '',
      allowedRowKeys,
      mode: options.mode ?? 'variation',
      groupId,
      name: options.name ?? null,
    });
    if (candidate.groupId && typeof this.state.getGroup === 'function') {
      candidate.groupName = this.state.getGroup(candidate.groupId)?.name || null;
    }
    if (candidate.mode === 'new') {
      this.createProvisionalNewCandidate(candidate);
    }
    this.candidate = candidate;
    return candidate;
  }

  /**
   * "new" generation: create the pattern for real via the existing
   * create+select flow (resolved group, uniquified name, candidate
   * grid/BPM/swing/humanize), select it and flag the candidate
   * provisional. The ghost overlay against the previous pattern is
   * dropped — the provisional is now the active pattern, previewed as a
   * normal pattern. Returns false (candidate stays non-provisional, so
   * the legacy apply-time creation still works) when creation is
   * unavailable/fails.
   */
  createProvisionalNewCandidate(candidate) {
    const pattern = candidate && candidate.pattern;
    if (!pattern || !this.state || typeof this.state.addPattern !== 'function') return false;
    const previousActivePatternId = this.state.activePattern?.id ?? null;
    const baseName = candidate.name || pattern.name || buildAiCandidateName(candidate.prompt);
    const uniqueName = typeof this.state.makeUniquePatternName === 'function'
      ? this.state.makeUniquePatternName(baseName)
      : baseName;
    const created = applyGeneratedPatternCreate(this.state, {
      name: uniqueName,
      groupId: candidate.groupId || undefined,
      bpm: pattern.bpm,
      timeSignature: pattern.timeSignature,
      grid: pattern.grid,
      swing: pattern.swing,
      humanize: pattern.humanize,
    });
    if (!created || !created.patternId) return false;
    const createdPattern = typeof this.state.getPattern === 'function'
      ? this.state.getPattern(created.patternId)
      : null;
    candidate.patternId = created.patternId;
    candidate.previousActivePatternId = created.previousActivePatternId ?? previousActivePatternId;
    candidate.provisional = true;
    candidate.name = uniqueName;
    candidate.groupId = createdPattern?.groupId || candidate.groupId;
    if (candidate.groupId && typeof this.state.getGroup === 'function') {
      candidate.groupName = this.state.getGroup(candidate.groupId)?.name || candidate.groupName;
    }
    pattern.id = created.patternId;
    pattern.name = uniqueName;
    candidate.overlay = null;
    if (typeof this.onStateChanged === 'function') this.onStateChanged();
    return true;
  }

  /** Play only the candidate in a loop (existing preview override). */
  async startPreview(candidate = this.candidate) {
    if (!candidate || !this.playback) return false;
    this.candidate = candidate;
    if (this.grid && typeof this.grid.setPreviewOverlay === 'function') {
      this.grid.setPreviewOverlay(candidate.overlay);
    }
    const started = await this.playback.setPatternPreview(candidate.pattern, true);
    this.previewActive = Boolean(started);
    if (!started && this.grid && typeof this.grid.setPreviewOverlay === 'function') {
      this.grid.setPreviewOverlay(null);
    }
    return this.previewActive;
  }

  /** Stop candidate audio + ghost overlay. The main transport is NOT resumed. */
  stopPreview() {
    if (this.playback) this.playback.stopPlayback();
    if (this.grid && typeof this.grid.setPreviewOverlay === 'function') {
      this.grid.setPreviewOverlay(null);
    }
    this.previewActive = false;
  }

  /**
   * Clear the candidate and its preview. Variation leaves the saved
   * pattern untouched; a provisional "new" candidate additionally deletes
   * the pattern created at generation (removal cleans arrangement/setlist
   * refs) and restores the previous selection.
   */
  discardCandidate() {
    const candidate = this.candidate;
    this.stopPreview();
    this.candidate = null;
    if (!candidate || candidate.mode !== 'new' || !candidate.provisional || !candidate.patternId) {
      return null;
    }
    const removed = undoGeneratedPatternCreate(this.state, {
      patternId: candidate.patternId,
      previousActivePatternId: candidate.previousActivePatternId,
    });
    if (removed && typeof this.onStateChanged === 'function') this.onStateChanged();
    return removed || null;
  }

  /**
   * Replace the candidate's target pattern (name + grid + proposed
   * bpm/swing/humanize; signature stays inherited), persisting once.
   * Returns the pre-apply snapshot kept for one-level undo, or null.
   */
  applyCandidate(candidate = this.candidate) {
    if (!candidate) return null;
    this.stopPreview();
    if (candidate.mode === 'new') {
      return candidate.provisional
        ? this.keepProvisionalNewCandidate(candidate)
        : this.applyNewCandidate(candidate);
    }
    const snapshot = applyAiPatternCandidate(this.state, candidate);
    if (!snapshot) return null;
    this.lastUndoSnapshot = snapshot;
    this.candidate = null;
    if (this.toast && typeof this.toast.show === 'function') {
      this.toast.show(`Applied "${candidate.pattern.name}"`, () => this.undoLastApply());
    }
    if (typeof this.onStateChanged === 'function') this.onStateChanged();
    return snapshot;
  }

  /**
   * "new" apply for a provisional candidate: the pattern already exists
   * (created at generation, in its group/name), so Apply only keeps it —
   * no second creation, no rename. The kept `kind:'create'` snapshot
   * makes the one-level undo delete it and restore the prior selection.
   * Persisted state does not change here, so `onStateChanged` is not
   * fired again (generation already notified).
   */
  keepProvisionalNewCandidate(candidate) {
    const patternId = candidate.patternId || candidate.pattern?.id;
    if (!patternId) return null;
    const name = candidate.name || candidate.pattern?.name || buildAiCandidateName(candidate.prompt);
    candidate.provisional = false;
    const snapshot = {
      patternId,
      previousActivePatternId: candidate.previousActivePatternId || null,
      kind: 'create',
      mode: 'new',
      name,
      groupId: candidate.groupId || null,
    };
    this.lastUndoSnapshot = snapshot;
    this.candidate = null;
    if (this.toast && typeof this.toast.show === 'function') {
      this.toast.show(`Created "${name}"`, () => this.undoLastApply());
    }
    return snapshot;
  }

  /**
   * Legacy "new" apply (non-provisional candidates only, e.g. built
   * without the service): create a fresh pattern in the candidate's
   * group with the requested name (uniquified against existing
   * patterns), candidate grid/settings, persist via the existing
   * create+select flow and select it. Undo removes the created pattern
   * and restores the prior selection.
   */
  applyNewCandidate(candidate) {
    const pattern = candidate.pattern;
    if (!pattern) return null;
    const baseName = candidate.name || pattern.name || buildAiCandidateName(candidate.prompt);
    const uniqueName = typeof this.state.makeUniquePatternName === 'function'
      ? this.state.makeUniquePatternName(baseName)
      : baseName;
    const created = applyGeneratedPatternCreate(this.state, {
      name: uniqueName,
      groupId: candidate.groupId || undefined,
      bpm: pattern.bpm,
      timeSignature: pattern.timeSignature,
      grid: pattern.grid,
      swing: pattern.swing,
      humanize: pattern.humanize,
    });
    if (!created) return null;
    const snapshot = {
      ...created,
      kind: 'create',
      mode: 'new',
      name: uniqueName,
      groupId: candidate.groupId || null,
    };
    this.lastUndoSnapshot = snapshot;
    this.candidate = null;
    if (this.toast && typeof this.toast.show === 'function') {
      this.toast.show(`Created "${uniqueName}"`, () => this.undoLastApply());
    }
    if (typeof this.onStateChanged === 'function') this.onStateChanged();
    return snapshot;
  }

  /** Undo the last apply (one level). Returns false when there is nothing to undo. */
  undoLastApply() {
    if (!this.lastUndoSnapshot) return false;
    const snapshot = this.lastUndoSnapshot;
    this.lastUndoSnapshot = null;
    const restored = snapshot.kind === 'create'
      ? undoGeneratedPatternCreate(this.state, snapshot)
      : undoAiPatternCandidate(this.state, snapshot);
    if (restored && typeof this.onStateChanged === 'function') this.onStateChanged();
    return Boolean(restored);
  }
}
