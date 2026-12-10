import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  AiPatternService,
  MAX_AI_CANDIDATE_NAME_LENGTH,
  buildAiCandidateName,
  buildPreviewOverlay,
  createAiPatternCandidate,
  resolveAiCandidateTargetName,
} from '../src/app/ai-pattern-service.js';
import { validatePatternResponse } from '../src/ai/pattern-response-validator.js';
import { AppState } from '../src/state/app-state.js';
import { getPreviewOverlayState, normalizePreviewOverlay } from '../src/ui/grid.js';

function makeState() {
  let persistCount = 0;
  const state = new AppState({ onPersist: () => { persistCount += 1; } });
  return { state, persistCount: () => persistCount, resetPersist: () => { persistCount = 0; } };
}

function validatedResult(overrides = {}) {
  return validatePatternResponse(JSON.stringify({
    bpm: 200, swing: 55, humanize: 90, timeSignature: '4/4', steps: 16,
    tracks: { kick: [0, 8], snare: [4] },
    ...overrides,
  }), { timeSignature: '4/4', steps: 16, allowedTracks: ['kick', 'snare', 'close_hat', 'open_hat'] });
}

function fakePlayback() {
  const calls = [];
  return {
    calls,
    async setPatternPreview(pattern, shouldPlay) { calls.push(['preview', pattern, shouldPlay]); return true; },
    stopPlayback() { calls.push(['stop']); },
  };
}

function fakeGrid() {
  const overlays = [];
  return {
    overlays,
    overlay: undefined,
    setPreviewOverlay(overlay) { this.overlay = overlay; overlays.push(overlay); },
  };
}

function fakeToast() {
  return {
    shows: [],
    show(message, onUndo) { this.shows.push({ message, onUndo }); },
  };
}

test('candidate applies proposed bpm/swing/humanize and inherits signature/steps from active', () => {
  const { state } = makeState();
  state.selectPattern('pat_rock_1');
  state.setSwing(12);
  state.setHumanize(20);
  const active = state.activePattern;

  // validatedResult proposes bpm 200 / swing 55 / humanize 90.
  const candidate = createAiPatternCandidate(validatedResult(), active, { prompt: 'house groove' });

  assert.equal(candidate.pattern.bpm, 200);
  assert.equal(candidate.pattern.timeSignature, active.timeSignature);
  assert.equal(candidate.pattern.swing, 55);
  assert.equal(candidate.pattern.humanize, 90);
  assert.ok(candidate.warnings.includes('proposed_bpm:200'));
  assert.ok(candidate.warnings.includes('proposed_swing:55'));
  assert.ok(candidate.warnings.includes('proposed_humanize:90'));

  // Absent proposal falls back to the active values.
  const fallback = createAiPatternCandidate(
    { timeSignature: active.timeSignature, steps: 16, tracks: { kick: [0] } },
    active,
    { prompt: 'fallback' },
  );
  assert.equal(fallback.pattern.bpm, 100);
  assert.equal(fallback.pattern.swing, 12);
  assert.equal(fallback.pattern.humanize, 20);
  assert.equal(candidate.pattern.id, active.id);
  assert.equal(candidate.patternId, active.id);
  assert.equal(candidate.name, 'AI · house groove');
  assert.deepEqual(candidate.pattern.grid.kick.map((v, i) => (v ? i : null)).filter(v => v !== null), [0, 8]);
  assert.deepEqual(candidate.pattern.grid.snare.map((v, i) => (v ? i : null)).filter(v => v !== null), [4]);
  assert.equal(candidate.pattern.grid.close_hat.length, 16);
});

test('candidate name truncates long prompts safely and collapses whitespace', () => {
  assert.equal(buildAiCandidateName('  boom\n  bap\t'), 'AI · boom bap');
  assert.equal(buildAiCandidateName(''), 'AI · pattern');
  assert.equal(buildAiCandidateName(null), 'AI · pattern');
  const long = buildAiCandidateName('x'.repeat(200));
  assert.ok(long.length <= MAX_AI_CANDIDATE_NAME_LENGTH);
  assert.ok(long.startsWith('AI · '));
  assert.ok(long.endsWith('…'));
});

test('candidate creation does not mutate or alias the saved pattern', () => {
  const { state } = makeState();
  const active = state.activePattern;
  const before = JSON.parse(JSON.stringify(active));

  const candidate = createAiPatternCandidate(validatedResult(), active, { prompt: 'test' });
  candidate.pattern.grid.kick[0] = false;
  candidate.pattern.grid.kick[1] = true;

  assert.deepEqual(JSON.parse(JSON.stringify(active)), before);
  assert.notEqual(candidate.pattern.grid.kick, active.grid.kick);
});

test('candidate rejects missing/mismatched context and missing pattern', () => {
  const { state } = makeState();
  const active = state.activePattern;
  assert.throws(() => createAiPatternCandidate(validatedResult(), null), TypeError);
  assert.throws(() => createAiPatternCandidate(null, active), TypeError);
  assert.throws(() => createAiPatternCandidate(validatedResult({ steps: 32 }), active), /does not match/);
  assert.throws(() => createAiPatternCandidate(validatedResult({ timeSignature: '3/4' }), active), /does not match/);
});

test('buildPreviewOverlay distinguishes added from removed pads', () => {
  const current = { id: 'p1', grid: { kick: [true, false, true, false], snare: [false, true, false, false] } };
  const candidate = { id: 'p1', grid: { kick: [true, true, false, false], snare: [false, true, false, false] } };
  assert.deepEqual(buildPreviewOverlay(current, candidate), {
    patternId: 'p1',
    added: { kick: [1] },
    removed: { kick: [2] },
  });
});

test('grid overlay helpers normalize and classify pads; null overlay is inert', () => {
  assert.equal(normalizePreviewOverlay(null), null);
  assert.equal(normalizePreviewOverlay({ patternId: 'p1', added: {}, removed: {} }), null);
  const overlay = normalizePreviewOverlay({
    patternId: 'p1',
    added: { kick: [4, 0, 4, -1, 1.5] },
    removed: { snare: [12] },
  });
  assert.deepEqual(overlay, { patternId: 'p1', added: { kick: [0, 4] }, removed: { snare: [12] } });
  assert.equal(getPreviewOverlayState(overlay, 'kick', 0), 'added');
  assert.equal(getPreviewOverlayState(overlay, 'kick', 1), null);
  assert.equal(getPreviewOverlayState(overlay, 'snare', 12), 'removed');
  assert.equal(getPreviewOverlayState(null, 'kick', 0), null);
});

test('grid stylesheet marks ghost additions and removals by shape, not color alone', () => {
  const css = readFileSync(new URL('../styles/sequencer.css', import.meta.url), 'utf8');
  assert.match(css, /\.preview-added\s*\{[^}]*dashed/s);
  assert.match(css, /\.preview-added\s*\{[^}]*repeating-linear-gradient/s);
  assert.match(css, /\.preview-removed::after\s*\{[^}]*linear-gradient/s);
});

test('preview plays only the candidate, shows overlay and leaves saved pattern untouched', async () => {
  const { state, persistCount, resetPersist } = makeState();
  const active = state.activePattern;
  const before = JSON.parse(JSON.stringify(active));
  const playback = fakePlayback();
  const grid = fakeGrid();
  const service = new AiPatternService({ state, playback, grid, toast: fakeToast() });

  const candidate = service.createCandidate(validatedResult(), { prompt: 'preview me' });
  resetPersist();
  const started = await service.startPreview();

  assert.equal(started, true);
  assert.equal(service.isPreviewActive(), true);
  assert.deepEqual(playback.calls.map(c => c[0]), ['stop', 'preview']);
  assert.equal(playback.calls[1][1], candidate.pattern);
  // Preview plays with the proposed settings, not the active ones.
  assert.equal(playback.calls[1][1].bpm, 200);
  assert.equal(playback.calls[1][1].swing, 55);
  assert.equal(playback.calls[1][1].humanize, 90);
  assert.equal(playback.calls[1][2], true);
  assert.equal(grid.overlay, candidate.overlay);
  assert.equal(persistCount(), 0);
  assert.deepEqual(JSON.parse(JSON.stringify(active)), before);

  service.stopPreview();
  assert.equal(service.isPreviewActive(), false);
  assert.equal(grid.overlay, null);
  // Stopping preview must not restart anything (no further preview/play calls).
  assert.deepEqual(playback.calls.map(c => c[0]), ['stop', 'preview', 'stop']);
  assert.deepEqual(JSON.parse(JSON.stringify(active)), before);
  // Candidate survives a bare preview stop so it can be previewed again.
  assert.equal(service.getCandidate(), candidate);
});

test('discard clears candidate, preview and overlay without touching the pattern', async () => {
  const { state } = makeState();
  const active = state.activePattern;
  const before = JSON.parse(JSON.stringify(active));
  const playback = fakePlayback();
  const grid = fakeGrid();
  const service = new AiPatternService({ state, playback, grid, toast: fakeToast() });

  service.createCandidate(validatedResult(), { prompt: 'discard me' });
  await service.startPreview();
  service.discardCandidate();

  assert.equal(service.getCandidate(), null);
  assert.equal(service.isPreviewActive(), false);
  assert.equal(grid.overlay, null);
  assert.deepEqual(JSON.parse(JSON.stringify(active)), before);
});

test('apply replaces only the current pattern (one persist) and undo restores it fully', async () => {
  const { state, persistCount, resetPersist } = makeState();
  state.selectPattern('pat_rock_1');
  state.setSwing(12);
  state.setHumanize(20);
  const active = state.activePattern;
  const otherBefore = JSON.parse(JSON.stringify(state.getPattern(state.workspace.patterns.find(p => p.id !== active.id).id)));
  const before = JSON.parse(JSON.stringify(active));
  const playback = fakePlayback();
  const grid = fakeGrid();
  const toast = fakeToast();
  let stateChanges = 0;
  const service = new AiPatternService({
    state, playback, grid, toast, onStateChanged: () => { stateChanges += 1; },
  });

  service.createCandidate(validatedResult(), { prompt: 'apply me' });
  await service.startPreview();
  // Swing changed after candidate creation: the snapshot captures the value
  // at apply time, but apply persists the candidate's proposed settings.
  state.setSwing(30);
  resetPersist();

  const snapshot = service.applyCandidate();

  assert.ok(snapshot);
  assert.equal(snapshot.name, before.name);
  assert.equal(snapshot.swing, 30);
  assert.equal(snapshot.humanize, 20);
  assert.equal(persistCount(), 1);
  assert.equal(active.name, 'AI · apply me');
  // Proposed settings persisted together with name+grid (single persist above).
  assert.equal(active.bpm, 200);
  assert.equal(active.timeSignature, before.timeSignature);
  assert.equal(active.swing, 55);
  assert.equal(active.humanize, 90);
  assert.deepEqual(active.grid.kick.map((v, i) => (v ? i : null)).filter(v => v !== null), [0, 8]);
  assert.equal(service.getCandidate(), null);
  assert.equal(service.isPreviewActive(), false);
  assert.equal(grid.overlay, null);
  assert.equal(service.canUndo(), true);
  assert.equal(toast.shows.length, 1);
  assert.equal(typeof toast.shows[0].onUndo, 'function');
  assert.equal(stateChanges, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(state.getPattern(state.workspace.patterns.find(p => p.id !== active.id).id))),
    otherBefore,
  );

  // Undo through the toast callback restores steps/name/groove exactly.
  toast.shows[0].onUndo();
  assert.equal(active.name, before.name);
  assert.equal(active.bpm, before.bpm);
  assert.equal(active.timeSignature, before.timeSignature);
  assert.equal(active.swing, 30);
  assert.equal(active.humanize, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(active.grid)), before.grid);
  assert.equal(service.canUndo(), false);
  assert.equal(service.undoLastApply(), false);
});

test('new candidate carries mode/group/name; empty name uses the IA default', () => {
  const { state } = makeState();
  const active = state.activePattern;
  const named = createAiPatternCandidate(validatedResult(), active, {
    prompt: 'house groove', mode: 'new', groupId: 'grp_my_riffs', name: '  Meu   Pattern  ',
  });
  assert.equal(named.mode, 'new');
  assert.equal(named.groupId, 'grp_my_riffs');
  assert.equal(named.name, 'Meu Pattern');
  assert.equal(named.pattern.name, 'Meu Pattern');
  // Preview still ghosts against the active pattern.
  assert.equal(named.patternId, active.id);
  assert.equal(named.pattern.id, active.id);

  const unnamed = createAiPatternCandidate(validatedResult(), active, {
    prompt: 'house groove', mode: 'new', name: '   ',
  });
  assert.equal(unnamed.name, 'AI · house groove');
  assert.equal(unnamed.groupId, active.groupId);
  // The pure builder stays detached: provisional creation is the service's job.
  assert.equal(named.provisional, false);
  assert.equal(named.previousActivePatternId, null);
  assert.equal(resolveAiCandidateTargetName('', 'trap'), 'AI · trap');
  assert.ok(resolveAiCandidateTargetName('x'.repeat(200), 'trap').length <= MAX_AI_CANDIDATE_NAME_LENGTH);

  const variation = createAiPatternCandidate(validatedResult(), active, { prompt: 'house groove' });
  assert.equal(variation.mode, 'variation');
  assert.equal(variation.name, 'AI · house groove');
});

test('generating new creates the pattern provisionally in the chosen group; apply keeps it and undo removes it', async () => {
  const { state } = makeState();
  state.selectPattern('pat_rock_1');
  const previousActiveId = state.activePattern.id;
  const countBefore = state.workspace.patterns.length;
  const playback = fakePlayback();
  const grid = fakeGrid();
  const toast = fakeToast();
  let stateChanges = 0;
  const service = new AiPatternService({
    state, playback, grid, toast, onStateChanged: () => { stateChanges += 1; },
  });

  const candidate = service.createCandidate(validatedResult(), {
    prompt: 'house groove', mode: 'new', groupId: 'grp_my_riffs', name: 'AI · house groove',
  });
  assert.equal(candidate.mode, 'new');
  assert.equal(candidate.groupName, 'My Riffs & Ideas');
  // Generation already created + selected the pattern (no ghost overlay).
  assert.equal(candidate.provisional, true);
  assert.equal(candidate.previousActivePatternId, previousActiveId);
  assert.equal(candidate.overlay, null);
  assert.equal(state.workspace.patterns.length, countBefore + 1);
  const created = state.getPattern(candidate.patternId);
  assert.ok(created);
  assert.equal(candidate.pattern.id, created.id);
  assert.notEqual(created.id, previousActiveId);
  assert.equal(created.name, 'AI · house groove');
  assert.equal(created.groupId, 'grp_my_riffs');
  assert.equal(created.bpm, 200);
  assert.equal(created.swing, 55);
  assert.equal(created.humanize, 90);
  assert.equal(created.timeSignature, '4/4');
  assert.deepEqual(created.grid.kick.map((v, i) => (v ? i : null)).filter(v => v !== null), [0, 8]);
  assert.equal(state.activePattern.id, created.id);
  assert.equal(stateChanges, 1);

  await service.startPreview();
  // Preview creates nothing new and keeps the provisional selected.
  assert.equal(state.workspace.patterns.length, countBefore + 1);
  assert.equal(state.activePattern.id, created.id);
  assert.equal(grid.overlay, null);
  assert.equal(playback.calls.at(-1)[1], candidate.pattern);

  const snapshot = service.applyCandidate();
  assert.ok(snapshot);
  assert.equal(snapshot.kind, 'create');
  assert.equal(snapshot.patternId, created.id);
  assert.equal(snapshot.previousActivePatternId, previousActiveId);
  // Apply only keeps the provisional: no second pattern, no rename.
  assert.equal(state.workspace.patterns.length, countBefore + 1);
  assert.equal(state.getPattern(created.id).name, 'AI · house groove');
  assert.equal(state.activePattern.id, created.id);
  assert.equal(service.getCandidate(), null);
  assert.equal(service.canUndo(), true);
  assert.equal(toast.shows.length, 1);
  assert.equal(stateChanges, 1);

  // Undo via the toast callback removes the created pattern and restores
  // the previous selection; the previously active pattern is untouched.
  const previousBefore = JSON.parse(JSON.stringify(state.getPattern(previousActiveId)));
  toast.shows[0].onUndo();
  assert.equal(state.workspace.patterns.length, countBefore);
  assert.equal(state.getPattern(created.id), null);
  assert.equal(state.activePattern.id, previousActiveId);
  assert.deepEqual(JSON.parse(JSON.stringify(state.getPattern(previousActiveId))), previousBefore);
  assert.equal(service.canUndo(), false);
  assert.equal(service.undoLastApply(), false);
});

test('discard new deletes the provisional pattern, restores selection and leaves the previous pattern untouched', async () => {
  const { state } = makeState();
  state.selectPattern('pat_rock_1');
  const previousActiveId = state.activePattern.id;
  const previousBefore = JSON.parse(JSON.stringify(state.getPattern(previousActiveId)));
  const countBefore = state.workspace.patterns.length;
  const grid = fakeGrid();
  const toast = fakeToast();
  let stateChanges = 0;
  const service = new AiPatternService({
    state, playback: fakePlayback(), grid, toast, onStateChanged: () => { stateChanges += 1; },
  });

  const candidate = service.createCandidate(validatedResult(), {
    prompt: 'house groove', mode: 'new', groupId: 'grp_my_riffs', name: 'Throw Away',
  });
  assert.equal(candidate.provisional, true);
  const provisionalId = candidate.patternId;
  assert.ok(state.getPattern(provisionalId));
  assert.equal(state.activePattern.id, provisionalId);

  await service.startPreview();
  // Stopping preview never deletes anything.
  service.stopPreview();
  assert.ok(state.getPattern(provisionalId));
  assert.equal(state.activePattern.id, provisionalId);

  service.discardCandidate();
  assert.equal(service.getCandidate(), null);
  assert.equal(service.isPreviewActive(), false);
  assert.equal(grid.overlay, null);
  assert.equal(state.getPattern(provisionalId), null);
  assert.equal(state.workspace.patterns.length, countBefore);
  assert.equal(state.activePattern.id, previousActiveId);
  assert.deepEqual(JSON.parse(JSON.stringify(state.getPattern(previousActiveId))), previousBefore);
  assert.equal(service.canUndo(), false);
  assert.equal(stateChanges, 2); // provisional create + discard delete
});

test('generating new with an empty name uses the AI default name for the created pattern', () => {
  const { state } = makeState();
  const service = new AiPatternService({ state, toast: fakeToast() });
  const candidate = service.createCandidate(validatedResult(), {
    prompt: 'house groove', mode: 'new', groupId: 'grp_my_riffs', name: '   ',
  });
  assert.equal(candidate.name, 'AI · house groove');
  assert.equal(candidate.provisional, true);
  assert.equal(state.getPattern(candidate.patternId).name, 'AI · house groove');
  assert.equal(state.activePattern.id, candidate.patternId);
});

test('generating again supersedes a provisional new pattern without leaking it', () => {
  const { state } = makeState();
  state.selectPattern('pat_rock_1');
  const previousActiveId = state.activePattern.id;
  const countBefore = state.workspace.patterns.length;
  const service = new AiPatternService({ state, toast: fakeToast() });

  const first = service.createCandidate(validatedResult(), {
    prompt: 'first', mode: 'new', groupId: 'grp_my_riffs', name: 'First Draft',
  });
  const second = service.createCandidate(validatedResult(), {
    prompt: 'second', mode: 'new', groupId: 'grp_my_riffs', name: 'Second Draft',
  });
  assert.equal(state.getPattern(first.patternId), null);
  assert.equal(second.provisional, true);
  assert.equal(second.previousActivePatternId, previousActiveId);
  assert.equal(state.workspace.patterns.length, countBefore + 1);
  assert.equal(state.activePattern.id, second.patternId);
  assert.equal(state.getPattern(second.patternId).name, 'Second Draft');
});

test('generating new uniquifies a colliding name with a numeric suffix; apply does not rename', () => {
  const { state } = makeState();
  const first = new AiPatternService({ state, toast: fakeToast() });
  const firstCandidate = first.createCandidate(validatedResult(), {
    prompt: 'dup', mode: 'new', groupId: 'grp_my_riffs', name: 'Dup Name',
  });
  assert.equal(firstCandidate.name, 'Dup Name');
  assert.equal(state.getPattern(firstCandidate.patternId).name, 'Dup Name');
  const snap1 = first.applyCandidate();
  assert.equal(snap1.patternId, firstCandidate.patternId);
  assert.equal(state.getPattern(snap1.patternId).name, 'Dup Name');

  const second = new AiPatternService({ state, toast: fakeToast() });
  const secondCandidate = second.createCandidate(validatedResult(), {
    prompt: 'dup', mode: 'new', groupId: 'grp_my_riffs', name: 'Dup Name',
  });
  // The suffix is resolved at generation, before Apply.
  assert.equal(secondCandidate.name, 'Dup Name (2)');
  assert.equal(state.getPattern(secondCandidate.patternId).name, 'Dup Name (2)');
  const snap2 = second.applyCandidate();
  assert.equal(snap2.patternId, secondCandidate.patternId);
  assert.equal(state.getPattern(snap2.patternId).name, 'Dup Name (2)');
  assert.equal(state.activePattern.id, snap2.patternId);
});

test('generating new with an unknown group falls back to a valid group', () => {
  const { state } = makeState();
  const fallbackGroupId = state.activePattern.groupId;
  const service = new AiPatternService({ state, toast: fakeToast() });
  const candidate = service.createCandidate(validatedResult(), {
    prompt: 'fallback', mode: 'new', groupId: 'grp_does_not_exist', name: 'Fallback',
  });
  assert.equal(candidate.groupId, fallbackGroupId);
  assert.equal(candidate.provisional, true);
  assert.equal(state.getPattern(candidate.patternId).groupId, fallbackGroupId);
  const snapshot = service.applyCandidate(candidate);
  assert.equal(snapshot.patternId, candidate.patternId);
  assert.equal(state.getPattern(snapshot.patternId).groupId, fallbackGroupId);
});

test('apply without candidate or preview without playback is a no-op', async () => {
  const { state } = makeState();
  const service = new AiPatternService({ state });
  assert.equal(service.applyCandidate(), null);
  assert.equal(service.undoLastApply(), false);
  assert.equal(await service.startPreview(), false);
});
