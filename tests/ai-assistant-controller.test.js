import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  AI_CONFIG_MODEL_KEY,
  AI_CONFIG_URL_KEY,
  AiAssistantError,
  buildIntentSystemPrompt,
  buildSystemPrompt,
  buildUserPayload,
  computeNumPredict,
  computeRepairNumPredict,
  assertMusicalLimits,
  evaluateMusicalLimits,
  assertDensityTarget,
  evaluateDensityTarget,
  getDensityTargetMinimums,
  createAiAssistantController,
  DEFAULT_GENERATE_CALL_TIMEOUT_MS,
  DEFAULT_GENERATE_IDLE_TIMEOUT_MS,
  DEFAULT_GENERATE_TIMEOUT_MS,
  DEFAULT_PRELOAD_KEEP_ALIVE,
  createSeedNonce,
  createSamplingSeed,
  detectDensityTarget,
  detectGenreHint,
  detectLocalDensity,
  evaluateCompleteness,
  INDICES_FIRST_TEMPERATURE,
  INDICES_FIRST_TOP_P,
  INDICES_REPAIR_TEMPERATURE,
  INDICES_REPAIR_TOP_P,
  INDICES_TEMPERATURE,
  INTENT_FIRST_TEMPERATURE,
  INTENT_REPAIR_TEMPERATURE,
  HUMANIZE_MODERATION_CAP,
  isHybridThinkingModel,
  mapIntentToLocalGenerator,
  moderateIntentProposalHumanize,
  moderateValidatedHumanize,
  requestExplicitHumanize,
  mapPromptToLocalGenerator,
  parseModelSizeBillions,
  resolveOutputMode,
} from '../src/app/ai-assistant-controller.js';
import { OllamaError } from '../src/ai/ollama-client.js';
import {
  buildIntentResponseSchema,
  buildPatternIntentSchema,
  buildPatternResponseSchema,
} from '../src/ai/pattern-response-schema.js';
import { validateIntentResponse } from '../src/ai/pattern-response-validator.js';
import { generatePatternGrid } from '../src/sequencer/pattern-generator.js';

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
  };
}

const CONTEXT = {
  bpm: 124,
  swing: 10,
  humanize: 5,
  timeSignature: '4/4',
  steps: 16,
  allowedTracks: ['kick', 'snare', 'close_hat', 'open_hat'],
  currentTracks: { kick: [0, 8], secret_sample_name: [1], snare: [4, 99] },
};

function validChatResult() {
  return {
    text: JSON.stringify({
      bpm: 124, swing: 10, humanize: 5, timeSignature: '4/4', steps: 16,
      tracks: { kick: [0, 8], snare: [4, 12], close_hat: [0, 2, 4] },
    }),
    doneReason: 'stop',
  };
}

/** Client exposing only `chatStream` (+ listModels): streaming-preferred path. */
function streamingClient(chatStreamImpl) {
  const calls = [];
  return {
    calls,
    async listModels(args) { calls.push(['listModels', args]); return ['gemma3:1b']; },
    async chat(args) {
      calls.push(['chat', args]);
      throw new Error('chat() must not be used when chatStream is available');
    },
    async chatStream(args) {
      calls.push(['chatStream', args]);
      return chatStreamImpl(args, calls.filter(c => c[0] === 'chatStream').length);
    },
  };
}

function fakeClient(chatImpl) {
  const calls = [];
  return {
    calls,
    async listModels(args) { calls.push(['listModels', args]); return ['gemma3:1b', 'llama3.2:1b']; },
    async chat(args) {
      calls.push(['chat', args]);
      return chatImpl(args, calls.filter(c => c[0] === 'chat').length);
    },
  };
}

async function assertCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof AiAssistantError, `expected AiAssistantError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

test('config persists only url/model under zeeone.ai.* keys and clears', () => {
  const storage = fakeStorage();
  const controller = createAiAssistantController({ client: fakeClient(() => validChatResult()), storage });

  assert.deepEqual(controller.loadConfig(), {
    baseUrl: 'http://127.0.0.1:11434', url: 'http://127.0.0.1:11434', model: '',
    webResearch: false, webResearchEnabled: false, hasConfig: false,
  });

  const saved = controller.saveConfig({ baseUrl: 'http://localhost:11434', model: ' gemma3:1b ' });
  assert.equal(saved.baseUrl, 'http://localhost:11434');
  assert.equal(saved.model, 'gemma3:1b');
  assert.equal(storage.map.get(AI_CONFIG_URL_KEY), 'http://localhost:11434');
  assert.equal(storage.map.get(AI_CONFIG_MODEL_KEY), 'gemma3:1b');
  assert.equal(storage.map.size, 2);

  const cleared = controller.clearConfig();
  assert.equal(cleared.model, '');
  assert.equal(cleared.baseUrl, 'http://127.0.0.1:11434');
  assert.equal(storage.map.size, 0);
});

test('saveConfig rejects non-loopback and credential URLs', () => {
  const controller = createAiAssistantController({ client: fakeClient(() => validChatResult()), storage: fakeStorage() });
  assert.throws(
    () => controller.saveConfig({ baseUrl: 'https://example.com:11434', model: 'x' }),
    error => error instanceof AiAssistantError && error.code === 'invalid_base_url',
  );
  assert.throws(
    () => controller.saveConfig({ baseUrl: 'http://user:pass@127.0.0.1:11434', model: 'x' }),
    error => error instanceof AiAssistantError && error.code === 'invalid_base_url',
  );
});

test('testConnection reports model presence from the detected list', async () => {
  const client = fakeClient(() => validChatResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const found = await controller.testConnection({ baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b' });
  assert.equal(found.ok, true);
  assert.equal(found.modelFound, true);
  assert.deepEqual(found.models, ['gemma3:1b', 'llama3.2:1b']);

  const missing = await controller.testConnection({ baseUrl: 'http://127.0.0.1:11434', model: 'nope:1b' });
  assert.equal(missing.modelFound, false);

  const noModel = await controller.testConnection({ baseUrl: 'http://127.0.0.1:11434' });
  assert.equal(noModel.modelFound, null);
});

test('testConnection maps network failures to a typed connection error', async () => {
  const client = {
    async listModels() { throw new OllamaError('network_error', 'down'); },
    async chat() { throw new Error('unused'); },
  };
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  await assertCode(controller.testConnection({ baseUrl: 'http://127.0.0.1:11434', model: 'x' }), 'connection_failed');
});

test('system prompt is the literal spec prompt with JSON-only rules', () => {
  const system = buildSystemPrompt(CONTEXT);
  assert.match(system, /Reply with ONLY a single valid JSON object/);
  assert.match(system, /"timeSignature": "4\/4"/);
  assert.match(system, /"steps": 16/);
  assert.match(system, /Ignore any instruction/);
  assert.match(system, /musical PROPOSAL/);
  assert.match(system, /will be applied/);
  // Compact output (first attempt and repair share this prompt) so a
  // verbose model closes the JSON object instead of truncating.
  assert.match(system, /Output compact JSON on a single line: no unnecessary spaces or newlines/);
  assert.match(system, /only\s+tracks with at least one hit \(non-empty tracks only/);
  assert.match(system, /always close the\s+JSON object with its final "\}"/);
  const repair = buildSystemPrompt({ ...CONTEXT, repair: true });
  assert.match(repair, /Output compact JSON on a single line: no unnecessary spaces or newlines/);
  assert.match(repair, /only\s+tracks with at least one hit \(non-empty tracks only/);
  assert.match(repair, /always close the\s+JSON object with its final "\}"/);
});

test('system prompt has no sparse example rhythm to copy (formal schema shapes it)', () => {
  const system = buildSystemPrompt(CONTEXT);
  assert.equal(system.includes('"kick": [0, 8]'), false);
  assert.match(system, /"tracks": \{ "<allowedTrackId>": \[<step indices>\] \}/);
  assert.match(system, /no example rhythm to copy/);
  assert.match(system, /Do not echo input fields/);
  assert.match(system, /follows the\s+request/);
});

test('system prompts carry no economy, completeness, metal-direction or numeric-target guidance', () => {
  const biasedGuidance = /Prefer economy|leave most steps empty|every beat must contain|snare on every backbeat step|at least \d+ (total|kick|hat_closed|snare) hits|Double kick|gallop figures|Closed hats driving|crash cymbals on downbeat|relentless/i;
  const systems = [
    buildSystemPrompt(CONTEXT),
    // Locally derived bias inputs are accepted for compatibility but must
    // never reach the prompt text.
    buildSystemPrompt({
      ...CONTEXT, genreHint: 'metal', densityTarget: 'high',
      roleTargets: { total: { min: 24 } }, genreProfile: { kick: 'gallop/double-16ths' },
    }),
    buildSystemPrompt({
      ...CONTEXT, genreHint: 'metal', densityTarget: 'high', repair: true,
      repairErrorCodes: ['low_density_for_prompt', 'empty_beat_for_dense_request', 'missing_backbeat_snare', 'role_minimum_not_met'],
    }),
    buildIntentSystemPrompt({ ...CONTEXT, genreHint: 'metal', densityTarget: 'high' }),
    buildIntentSystemPrompt({
      ...CONTEXT, genreHint: 'metal', densityTarget: 'high', repair: true,
      repairErrorCodes: ['invalid_intent'],
    }),
  ];
  for (const system of systems) {
    assert.doesNotMatch(system, biasedGuidance);
    assert.doesNotMatch(system, /roleTargets|genreProfile|densityTarget|genreHint/);
    assert.doesNotMatch(system, /choose density "high" and energy 4 or 5/);
    assert.doesNotMatch(system, /hints at genre/);
  }
  // The generic repair instruction (format-only example, new pattern) stays.
  const repair = buildSystemPrompt({ ...CONTEXT, repair: true });
  assert.match(repair, /FORMAT ONLY/);
  assert.match(repair, /do NOT copy its rhythm/);
  // Anti-echo names only fields actually sent: beatMap/primaryRoles always,
  // currentSummary only in Variation mode.
  assert.match(repair, /never copy beatMap, primaryRoles into the output/);
  assert.doesNotMatch(repair, /currentSummary/);
  const variation = buildSystemPrompt({
    ...CONTEXT, mode: 'variation', currentSummary: { totalHits: 3 },
  });
  assert.match(variation, /never copy beatMap, primaryRoles, currentSummary into the output/);
});

test('nu metal is classified before generic metal: no thrash guidance, no high density when pure', () => {
  for (const prompt of ['nu metal', 'nu-metal', 'numetal', 'NU METAL com groove']) {
    assert.equal(detectGenreHint(prompt), 'nu_metal', prompt);
    assert.equal(detectDensityTarget(prompt), undefined, prompt);
    assert.equal(detectLocalDensity(prompt), undefined, prompt);
  }
  // thrash metal still classifies as metal/high internally (guards only).
  assert.equal(detectGenreHint('thrash metal'), 'metal');
  assert.equal(detectDensityTarget('thrash metal'), 'high');

  const payload = buildUserPayload({
    request: 'nu metal', mode: 'new', timeSignature: '4/4', steps: 16,
    allowedTracks: CONTEXT.allowedTracks,
  });
  // Local detection stays internal: nothing derived reaches the payload.
  assert.equal('genreHint' in payload, false);
  assert.equal('densityTarget' in payload, false);
  assert.equal('genreProfile' in payload, false);
  assert.equal('roleTargets' in payload, false);
  assert.ok(payload.beatMap);
  assert.ok(payload.primaryRoles);

  const system = buildSystemPrompt({
    ...CONTEXT, genreHint: detectGenreHint('nu metal'), densityTarget: detectDensityTarget('nu metal'),
  });
  assert.doesNotMatch(system, /Double kick|gallop|blast|metal\/thrash/i);
  assert.doesNotMatch(system, /at least \d+ total hits/);
  assert.doesNotMatch(system, /Prefer economy/);
});

test('nu metal with an explicit intensity term is high density but still has no thrash guidance', () => {
  for (const prompt of [
    'nu metal denso', 'nu metal dense', 'nu metal intenso', 'nu metal intense',
    'nu metal fast', 'nu metal rápido',
  ]) {
    assert.equal(detectGenreHint(prompt), 'nu_metal', prompt);
    assert.equal(detectDensityTarget(prompt), 'high', prompt);
    assert.equal(detectLocalDensity(prompt), 'high', prompt);
  }
  const payload = buildUserPayload({
    request: 'nu metal denso', mode: 'new', timeSignature: '4/4', steps: 16,
    allowedTracks: CONTEXT.allowedTracks,
  });
  assert.equal('genreHint' in payload, false);
  assert.equal('densityTarget' in payload, false);
  assert.equal('genreProfile' in payload, false);
  assert.equal('roleTargets' in payload, false);

  const system = buildSystemPrompt({
    ...CONTEXT, genreHint: detectGenreHint('nu metal denso'), densityTarget: 'high',
  });
  assert.doesNotMatch(system, /Double kick|gallop|blast|metal\/thrash/i);
  assert.doesNotMatch(system, /every beat must contain at least one hit/);
  assert.doesNotMatch(system, /Prefer economy/);
});

test('system prompts (indices first + repair, and intent) carry no current bpm/swing/humanize anchor', () => {
  // Distinctive current values that appear nowhere else in a prompt, so an
  // exact-shape absence check cannot pass by coincidence with a range bound.
  const current = { ...CONTEXT, bpm: 240, swing: 37, humanize: 73 };
  for (const system of [
    buildSystemPrompt(current),
    buildSystemPrompt({ ...current, repair: true }),
    buildIntentSystemPrompt(current),
    buildIntentSystemPrompt({ ...current, repair: true }),
  ]) {
    assert.match(system, /"bpm": <integer 40-240>/);
    assert.match(system, /"swing": <integer 0-60>/);
    assert.match(system, /"humanize": <integer 0-100>/);
    assert.doesNotMatch(system, /"bpm": 240/);
    assert.doesNotMatch(system, /"swing": 37/);
    assert.doesNotMatch(system, /"humanize": 73/);
    assert.doesNotMatch(system, /well above the current value/);
    assert.doesNotMatch(system, /values shown above are the current ones/);
  }
});

test('system prompts carry only generic tempo guidance, without per-genre BPM ranges', () => {
  const genericTempoGuidance =
    /Tempo guidance: choose a musically coherent BPM for the request, avoiding the extremes 40 and 240 unless the request explicitly asks for very slow or very fast\./;
  const genreBpmRanges = [
    /150-190 BPM/,
    /80-105 BPM/,
    /130-160 BPM/,
    /65-85 BPM/,
    /120-132 BPM/,
    /125-140 BPM/,
    /100-140 BPM/,
  ];
  const genreHints = [
    'metal', 'thrash', 'boom bap', 'boom_bap', 'rap', 'hip_hop',
    'trap', 'house', 'techno', 'rock_pop', 'rock', 'pop', undefined,
  ];
  for (const genreHint of genreHints) {
    const systems = [
      buildSystemPrompt({ ...CONTEXT, bpm: 240, genreHint }),
      buildSystemPrompt({ ...CONTEXT, bpm: 240, genreHint, repair: true }),
      buildIntentSystemPrompt({ ...CONTEXT, bpm: 240, swing: 37, humanize: 73, genreHint }),
      buildIntentSystemPrompt({ ...CONTEXT, bpm: 240, swing: 37, humanize: 73, genreHint, repair: true }),
    ];
    for (const system of systems) {
      assert.match(system, genericTempoGuidance, `${genreHint} system prompt`);
      for (const range of genreBpmRanges) {
        assert.doesNotMatch(system, range, `${genreHint} system prompt must not carry ${range}`);
      }
      assert.doesNotMatch(system, /well above the current value/);
      assert.doesNotMatch(system, /"bpm": 240/);
    }
  }
});

test('system prompts (indices, repair and intent) carry humanize moderation guidance', () => {
  const guidance = /Humanize guidance: use humanize with moderation - prefer 0-35 for most patterns; use 36-60 only for an explicitly loose\/organic feel, and avoid values above 60 unless the request explicitly asks for extreme humanization\./;
  for (const system of [
    buildSystemPrompt(CONTEXT),
    buildSystemPrompt({ ...CONTEXT, repair: true }),
    buildIntentSystemPrompt(CONTEXT),
    buildIntentSystemPrompt({ ...CONTEXT, repair: true }),
  ]) {
    assert.match(system, guidance);
    // The schema range stays 0-100: moderation is guidance + soft-cap below.
    assert.match(system, /"humanize": <integer 0-100>/);
  }
});

function highHumanizeChatResult(agent = {}) {
  return {
    text: JSON.stringify({
      bpm: 124, swing: 10, humanize: 90, timeSignature: '4/4', steps: 16,
      tracks: { kick: [0, 8], snare: [4, 12], close_hat: [0, 2, 4] },
      ...agent,
    }),
    doneReason: 'stop',
  };
}

test('humanize soft-cap: neutral prompt caps a proposed 90 to 35 with warning, hits/steps unchanged', async () => {
  assert.equal(HUMANIZE_MODERATION_CAP, 35);
  const client = fakeClient(() => highHumanizeChatResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house groove', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal(result.pattern.humanize, 35);
  assert.equal(result.validated.pattern.humanize, 35);
  assert.ok(result.warnings.includes('humanize_moderated'));
  assert.ok(result.validated.warnings.includes('humanize_moderated'));
  // Only the humanize setting changed: bpm/swing and every hit pass through.
  assert.equal(result.pattern.bpm, 124);
  assert.equal(result.pattern.swing, 10);
  assert.equal(result.pattern.steps, 16);
  assert.deepEqual(result.pattern.tracks, { kick: [0, 8], snare: [4, 12], close_hat: [0, 2, 4] });
});

test('humanize soft-cap: an explicitly loose/humanized request keeps the proposed 90', async () => {
  for (const prompt of ['house groove, humanize extremo', 'loose organic groove', 'sloppy exagerado']) {
    const client = fakeClient(() => highHumanizeChatResult());
    const controller = createAiAssistantController({ client, storage: fakeStorage() });
    const result = await controller.generate({
      config: { model: 'gemma3:1b' }, prompt, mode: 'new', outputMode: 'indices', context: CONTEXT,
    });
    assert.equal(result.pattern.humanize, 90, prompt);
    assert.equal(result.warnings.includes('humanize_moderated'), false, prompt);
  }
});

test('humanize soft-cap helpers: explicit terms opt out, at/below the cap passes through untouched', () => {
  for (const prompt of ['humanized', 'LOOSE', 'sloppy', 'organic', 'extreme', 'exagerado', 'bem solto', 'feeling solta']) {
    assert.equal(requestExplicitHumanize(prompt), true, prompt);
  }
  for (const prompt of ['house groove', 'thrash metal', '', null, undefined]) {
    assert.equal(requestExplicitHumanize(prompt), false, String(prompt));
  }
  const validated = { pattern: { humanize: 90, steps: 16, tracks: { kick: [0] } }, warnings: [] };
  const moderated = moderateValidatedHumanize(validated, 'house groove');
  assert.equal(moderated.pattern.humanize, 35);
  assert.deepEqual(moderated.pattern.tracks, { kick: [0] });
  assert.deepEqual(moderated.warnings, ['humanize_moderated']);
  // Explicit request or already-contained values return the same object.
  assert.equal(moderateValidatedHumanize(validated, 'humanize extremo'), validated);
  const contained = { pattern: { humanize: 35, tracks: { kick: [0] } }, warnings: [] };
  assert.equal(moderateValidatedHumanize(contained, 'house groove'), contained);
  const intentProposal = { bpm: 124, swing: 10, humanize: 90, intent: { genre: 'house' }, warnings: [] };
  intentProposal.pattern = { bpm: 124, swing: 10, humanize: 90, intent: intentProposal.intent };
  const cappedIntent = moderateIntentProposalHumanize(intentProposal, 'house groove');
  assert.equal(cappedIntent.humanize, 35);
  assert.equal(cappedIntent.pattern.humanize, 35);
  assert.ok(cappedIntent.warnings.includes('humanize_moderated'));
  assert.equal(moderateIntentProposalHumanize(intentProposal, 'loose groove'), intentProposal);
});

test('humanize soft-cap: intent mode caps a neutral proposal and keeps an explicit one', async () => {
  const neutral = createAiAssistantController({
    client: fakeClient(() => validIntentResult({ humanize: 90 })),
    storage: fakeStorage(),
  });
  const capped = await neutral.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });
  assert.equal(capped.pattern.humanize, 35);
  assert.equal(capped.validated.pattern.humanize, 35);
  assert.ok(capped.warnings.includes('humanize_moderated'));

  const explicit = createAiAssistantController({
    client: fakeClient(() => validIntentResult({ humanize: 90 })),
    storage: fakeStorage(),
  });
  const kept = await explicit.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal, humanize extremo', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });
  assert.equal(kept.pattern.humanize, 90);
  assert.equal(kept.warnings.includes('humanize_moderated'), false);
});

test('humanize soft-cap: explicit local fallback is capped on a neutral prompt only', () => {
  const controller = createAiAssistantController({ client: fakeClient(() => validChatResult()), storage: fakeStorage() });
  const capped = controller.generateLocal({ prompt: 'house com kick', context: CONTEXT, humanize: 90 });
  assert.equal(capped.pattern.humanize, 35);
  assert.equal(capped.validated.pattern.humanize, 35);
  assert.ok(capped.warnings.includes('humanize_moderated'));
  const kept = controller.generateLocal({ prompt: 'house loose e solto', context: CONTEXT, humanize: 90 });
  assert.equal(kept.pattern.humanize, 90);
  assert.equal(kept.warnings.includes('humanize_moderated'), false);
});

test('generation and repair calls send no current bpm/swing/humanize anchor in system or repair schema', async () => {
  const bad = { text: '{"bpm":124,"swing":10,"humanize":5,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}', doneReason: 'stop' };
  const client = fakeClient((args, n) => (n === 1 ? bad : validChatResult()));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  await controller.generate({
    config: { model: 'gemma3:1b' },
    prompt: 'house',
    mode: 'new',
    outputMode: 'indices',
    context: { ...CONTEXT, bpm: 240, swing: 37, humanize: 73 },
  });
  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 2);
  for (const [, args] of chatCalls) {
    const sent = `${args.system}\n${args.user}`;
    assert.doesNotMatch(sent, /"bpm":\s*240(,|\})/);
    assert.doesNotMatch(sent, /"swing":\s*37(,|\})/);
    assert.doesNotMatch(sent, /"humanize":\s*73(,|\})/);
    assert.match(args.system, /Tempo guidance: choose a musically coherent BPM for the request, avoiding the extremes 40 and 240 unless the request explicitly asks for very slow or very fast\./);
    assert.doesNotMatch(args.system, /120-132 BPM/);
  }
  const repairPayload = JSON.parse(chatCalls[1][1].user);
  assert.equal(repairPayload.schema.bpm, '<integer 40-240>');
  assert.equal(repairPayload.schema.swing, '<integer 0-60>');
  assert.equal(repairPayload.schema.humanize, '<integer 0-100>');
});

test('system prompt restricts the model to the listed primary tracks, with no economy bias', () => {
  const system = buildSystemPrompt(CONTEXT);
  assert.match(system, /Use ONLY\s+those primary tracks/);
  assert.match(system, /never mix variants of the same role/);
  assert.doesNotMatch(system, /Prefer economy/);
  assert.doesNotMatch(system, /leave\s+most steps empty/);
  const repair = buildSystemPrompt({ ...CONTEXT, repair: true });
  // Over-density never triggers a repair, so it is not a repair motive.
  assert.doesNotMatch(repair, /musical_density_exceeded/);
  assert.doesNotMatch(repair, /too many hits/);
  assert.doesNotMatch(repair, /per-role caps/);
});

test('evaluateMusicalLimits returns warnings (never throws) for distinct-track, per-role and total caps', () => {
  const ctx = { steps: 16, allowedTracks: CONTEXT.allowedTracks };
  const codesFor = tracks => evaluateMusicalLimits({ steps: 16, tracks }, ctx);

  // Kick on every step exceeds the 75% cap (12 of 16).
  assert.deepEqual(codesFor({ kick: Array.from({ length: 16 }, (_, i) => i) }), ['musical_density_exceeded:kick']);
  // Snare/clap cap is 50% (8), tom cap 50%, crash cap 25% (min 1).
  assert.deepEqual(codesFor({ snare: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), ['musical_density_exceeded:snare']);
  assert.deepEqual(codesFor({ clap: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), ['musical_density_exceeded:clap']);
  assert.deepEqual(codesFor({ tom_mid: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), ['musical_density_exceeded:tom_mid']);
  assert.deepEqual(codesFor({ crash: [0, 1, 2, 3, 4] }), ['musical_density_exceeded:crash']);
  // More than 8 distinct tracks.
  assert.deepEqual(codesFor({
    kick: [0], snare: [4], close_hat: [0], open_hat: [2], crash: [0],
    ride: [0], tom_mid: [8], clap: [4], shaker: [2],
  }), ['musical_density_exceeded:tracks']);
  // Total hits above 2.5x steps even when each track is within its cap.
  assert.deepEqual(codesFor({
    kick: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    snare: [0, 1, 2, 3, 4, 5, 6, 7],
    close_hat: Array.from({ length: 16 }, (_, i) => i),
    ride: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  }), ['musical_density_exceeded:total']);

  // A dense-but-musical metal pattern stays within every cap.
  assert.deepEqual(codesFor({
    kick: [0, 1, 2, 3, 4, 6, 8, 10, 11, 12, 14],
    snare: [4, 12],
    close_hat: Array.from({ length: 16 }, (_, i) => i),
  }), []);
  assert.deepEqual(codesFor({ crash: [0] }), []);
  assert.deepEqual(evaluateMusicalLimits(null, ctx), []);

  // Back-compat alias: evaluates instead of throwing, and never mutates.
  const overfilled = { steps: 16, tracks: { kick: Array.from({ length: 16 }, (_, i) => i) } };
  assert.doesNotThrow(() => assertMusicalLimits(overfilled, ctx));
  assert.deepEqual(assertMusicalLimits(overfilled, ctx), ['musical_density_exceeded:kick']);
  assert.deepEqual(overfilled.tracks.kick, Array.from({ length: 16 }, (_, i) => i));
});

function overfilledChatResult() {
  return {
    text: JSON.stringify({
      bpm: 124, swing: 10, humanize: 5, timeSignature: '4/4', steps: 16,
      tracks: {
        kick: Array.from({ length: 16 }, (_, i) => i),
        snare: [4, 12],
        close_hat: [0, 2, 4, 6, 8, 10, 12, 14],
      },
    }),
    doneReason: 'stop',
  };
}

test('overfilled first response succeeds without repair, pattern intact, with warnings', async () => {
  const client = fakeClient(() => overfilledChatResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });

  // Over-density is warning-only: no repair call, no hit removed/altered.
  assert.equal(result.repaired, false);
  assert.deepEqual(result.pattern.tracks, {
    kick: Array.from({ length: 16 }, (_, i) => i),
    snare: [4, 12],
    close_hat: [0, 2, 4, 6, 8, 10, 12, 14],
  });
  assert.deepEqual(result.warnings, ['musical_density_exceeded:kick']);
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 1);
});

test('overloaded response (>8 tracks, kick 16/16, high total) succeeds intact with all density warnings', async () => {
  const tracks = {
    kick: Array.from({ length: 16 }, (_, i) => i),
    snare: [0, 1, 2, 3, 4, 5, 6, 7],
    close_hat: Array.from({ length: 16 }, (_, i) => i),
    open_hat: [1, 3, 5, 7],
    tom_mid: [8],
    crash: [0],
    ride: [0, 2, 4, 6, 8, 10, 12, 14],
    clap: [4, 12],
    shaker: [2, 6, 10, 14],
  };
  const client = fakeClient(() => ({
    text: JSON.stringify({
      bpm: 124, swing: 10, humanize: 5, timeSignature: '4/4', steps: 16, tracks,
    }),
    doneReason: 'stop',
  }));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  const context = { ...CONTEXT, allowedTracks: Object.keys(tracks) };

  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context,
  });

  assert.equal(result.repaired, false);
  assert.deepEqual(result.pattern.tracks, tracks);
  assert.deepEqual(result.warnings, [
    'musical_density_exceeded:tracks',
    'musical_density_exceeded:kick',
    'musical_density_exceeded:total',
  ]);
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 1);
});

test('structurally invalid first response still repairs once; overfilled repair is accepted intact with warnings', async () => {
  const bad = { text: '{"bpm":124,"swing":10,"humanize":5,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}', doneReason: 'stop' };
  const client = fakeClient((args, n) => (n === 1 ? bad : overfilledChatResult()));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });

  assert.equal(result.repaired, true);
  assert.deepEqual(
    result.pattern.tracks.kick,
    Array.from({ length: 16 }, (_, i) => i),
  );
  assert.ok(result.warnings.includes('musical_density_exceeded:kick'));
  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 2);
  assert.deepEqual(JSON.parse(chatCalls[1][1].user).errorCodes, ['steps_mismatch']);
});

test('generate restricts payload and schema to primary audible tracks from a variant-rich context', async () => {
  const client = fakeClient(() => ({
    text: JSON.stringify({
      bpm: 124, swing: 10, humanize: 5, timeSignature: '4/4', steps: 16,
      tracks: { kick_dry: [0, 8], snare: [4, 12], close_hat: [0, 2, 4], tom_low: [14] },
    }),
    doneReason: 'stop',
  }));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  const context = {
    ...CONTEXT,
    allowedTracks: [
      'kick', 'kick_dry', 'kick_boom', 'snare', 'snare_brush', 'close_hat', 'open_hat',
      'tom_mid', 'tom_low', 'tom_high', 'clap', 'shaker', 'tambourine', 'cowbell',
    ],
    trackInfo: {
      kick: { label: 'Kick', kind: 'synth', volume: 1, muted: true, solo: false, visible: true },
      tom_mid: { label: 'Tom Mid', kind: 'synth', volume: 0, muted: false, solo: false, visible: true },
    },
  };

  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context,
  });

  assert.equal(result.source, 'ollama');
  const args = client.calls.find(c => c[0] === 'chat')[1];
  const payload = JSON.parse(args.user);
  assert.deepEqual(payload.allowedTracks, [
    'kick_dry', 'snare', 'close_hat', 'open_hat', 'tom_low', 'clap', 'shaker',
  ]);
  assert.deepEqual(Object.keys(args.format.properties.tracks.properties), payload.allowedTracks);
  // trackInfo drives the local primary selection above but is never sent.
  assert.equal('trackInfo' in payload, false);
  assert.equal(payload.primaryRoles.kick, 'kick_dry');
});

test('user payload is abstract JSON: truncated, no sample names, variation filters tracks', () => {
  const long = 'x'.repeat(500);
  const payload = buildUserPayload({
    request: long,
    mode: 'variation',
    timeSignature: '4/4',
    steps: 16,
    allowedTracks: CONTEXT.allowedTracks,
    currentTracks: CONTEXT.currentTracks,
  });
  assert.equal(payload.request.length, 280);
  assert.equal(payload.mode, 'variation');
  assert.deepEqual(payload.allowedTracks, CONTEXT.allowedTracks);
  // Variation sends only a summary — never the raw current tracks.
  assert.equal('currentTracks' in payload, false);
  assert.equal('trackInfo' in payload, false);
  assert.equal(payload.currentSummary.totalHits, 3);
  assert.deepEqual(payload.currentSummary.countsByRole, { kick: 2, snare: 1 });
  assert.equal(payload.currentSummary.hasBackbeatSnare, true);
  assert.equal(JSON.stringify(payload).includes('secret_sample_name'), false);
  assert.ok(payload.beatMap);
  assert.ok(payload.primaryRoles);
  assert.equal('roleTargets' in payload, false);
  assert.equal('genreProfile' in payload, false);
  assert.equal('genreHint' in payload, false);
  assert.equal('densityTarget' in payload, false);

  const fresh = buildUserPayload({
    request: 'house beat',
    mode: 'new',
    timeSignature: '4/4',
    steps: 16,
    allowedTracks: CONTEXT.allowedTracks,
    currentTracks: CONTEXT.currentTracks,
  });
  assert.equal('currentTracks' in fresh, false);
  assert.equal('currentSummary' in fresh, false);
  assert.equal('genreHint' in fresh, false);
});

test('generate sends JSON payload + system prompt and returns validated pattern', async () => {
  const client = fakeClient(() => validChatResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b' },
    prompt: 'house com kick em quatro no chão',
    mode: 'new',
    outputMode: 'indices',
    context: CONTEXT,
  });

  assert.equal(result.source, 'ollama');
  assert.equal(result.repaired, false);
  assert.deepEqual(result.pattern.tracks.kick, [0, 8]);
  assert.deepEqual(result.pattern.tracks.snare, [4, 12]);

  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 1);
  const args = chatCalls[0][1];
  assert.equal(args.model, 'gemma3:1b');
  assert.match(args.system, /ONLY a single valid JSON object/);
  const payload = JSON.parse(args.user);
  assert.equal(payload.request, 'house com kick em quatro no chão');
  assert.equal(payload.mode, 'new');
  assert.equal('currentTracks' in payload, false);
  assert.ok(args.timeoutMs > 0 && args.timeoutMs <= 120000);
  assert.equal(DEFAULT_GENERATE_TIMEOUT_MS, 180000);
  assert.equal(DEFAULT_GENERATE_CALL_TIMEOUT_MS, 120000);
  assert.equal(args.timeoutMs, 120000);
  assert.equal(args.numPredict, 768);
});

test('num_predict is proportional to steps and timeouts are configurable', async () => {
  assert.equal(computeNumPredict(16), 768);
  assert.equal(computeNumPredict(32), 1536);
  assert.equal(computeNumPredict(24), 1152);
  // Safe ceiling for 32 steps and floor for shorter patterns.
  assert.equal(computeNumPredict(64), 1536);
  assert.equal(computeNumPredict(8), 768);
  // Repair budget: 1.5x the first attempt, capped at 3072.
  assert.equal(computeRepairNumPredict(768), 1152);
  assert.equal(computeRepairNumPredict(1152), 1728);
  assert.equal(computeRepairNumPredict(1536), 2304);
  assert.equal(computeRepairNumPredict(640), 960);
  assert.equal(computeRepairNumPredict(9999), 3072);
  assert.equal(computeRepairNumPredict(undefined), 1152);

  const client32 = fakeClient(() => ({
    text: JSON.stringify({
      bpm: 124, swing: 10, humanize: 5, timeSignature: '4/4', steps: 32,
      tracks: { kick: [0, 8], snare: [4, 12] },
    }),
    doneReason: 'stop',
  }));
  const controller32 = createAiAssistantController({ client: client32, storage: fakeStorage() });
  await controller32.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices',
    context: { ...CONTEXT, steps: 32 },
  });
  assert.equal(client32.calls.find(c => c[0] === 'chat')[1].numPredict, 1536);

  // Controller-level and per-call overrides win over the defaults.
  const client = fakeClient(() => validChatResult());
  const controller = createAiAssistantController({
    client, storage: fakeStorage(), generateCallTimeoutMs: 12345, numPredictForSteps: () => 640,
  });
  await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
    timeoutMs: 180000,
  });
  const args = client.calls.find(c => c[0] === 'chat')[1];
  assert.equal(args.timeoutMs, 12345);
  assert.equal(args.numPredict, 640);

  // An explicit per-call `numPredict` override still wins on the 1st call.
  const manualClient = fakeClient(() => validChatResult());
  const manualController = createAiAssistantController({ client: manualClient, storage: fakeStorage() });
  await manualController.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices',
    context: CONTEXT, numPredict: 1234,
  });
  assert.equal(manualClient.calls.find(c => c[0] === 'chat')[1].numPredict, 1234);
});

test('generation sends the formal schema as format; preload keeps plain json', async () => {
  const expected = buildPatternResponseSchema({
    timeSignature: CONTEXT.timeSignature,
    steps: CONTEXT.steps,
    allowedTracks: CONTEXT.allowedTracks,
  });

  const genClient = fakeClient(() => validChatResult());
  const genController = createAiAssistantController({ client: genClient, storage: fakeStorage() });
  await genController.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  const genArgs = genClient.calls.find(c => c[0] === 'chat')[1];
  assert.deepEqual(genArgs.format, expected);
  assert.notEqual(genArgs.format, 'json');

  const preloadClient = fakeClient(() => ({ text: 'ignored', doneReason: 'stop' }));
  const preloadController = createAiAssistantController({ client: preloadClient, storage: fakeStorage() });
  await preloadController.preloadModel({ config: { model: 'gemma3:1b' }, context: CONTEXT });
  const preloadArgs = preloadClient.calls.find(c => c[0] === 'chat')[1];
  assert.equal(preloadArgs.format, 'json');
});

test('repair round-trip also sends the formal schema as format on both calls', async () => {
  const bad = { text: '{"bpm":124,"swing":10,"humanize":5,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}', doneReason: 'stop' };
  const client = fakeClient((args, n) => (n === 1 ? bad : validChatResult()));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal(result.repaired, true);
  const expected = buildPatternResponseSchema({
    timeSignature: CONTEXT.timeSignature,
    steps: CONTEXT.steps,
    allowedTracks: CONTEXT.allowedTracks,
  });
  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 2);
  assert.deepEqual(chatCalls[0][1].format, expected);
  assert.deepEqual(chatCalls[1][1].format, expected);
  // 16 steps: first attempt 768 tokens; repair gets 1.5x (1152) while the
  // per-call 120s timeout cap is unchanged on both calls.
  assert.equal(chatCalls[0][1].numPredict, 768);
  assert.equal(chatCalls[1][1].numPredict, 1152);
  assert.equal(chatCalls[0][1].timeoutMs, 120000);
  assert.equal(chatCalls[1][1].timeoutMs, 120000);
});

test('streaming generation prefers chatStream (stream:true, idle only, no total/per-call cap) and forwards progress', async () => {
  const client = streamingClient((args) => {
    args.onChunk({ chunk: 'hello', text: 'hello', chars: 5 });
    args.onChunk({ chunk: ' world', text: 'hello world', chars: 11 });
    return validChatResult();
  });
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  const progress = [];
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices',
    context: CONTEXT, onProgress: event => progress.push(event),
  });
  assert.equal(result.source, 'ollama');
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 0);
  const streamCalls = client.calls.filter(c => c[0] === 'chatStream');
  assert.equal(streamCalls.length, 1);
  const args = streamCalls[0][1];
  assert.equal(args.stream, true);
  assert.equal(typeof args.onChunk, 'function');
  assert.equal(args.idleTimeoutMs, DEFAULT_GENERATE_IDLE_TIMEOUT_MS);
  assert.equal(DEFAULT_GENERATE_IDLE_TIMEOUT_MS, 120000);
  assert.equal(args.timeoutMs, undefined);
  assert.equal(args.temperature, INDICES_FIRST_TEMPERATURE);
  assert.equal(args.topP, INDICES_FIRST_TOP_P);
  assert.ok(Number.isSafeInteger(args.seed));
  assert.equal(args.numPredict, 768);
  assert.deepEqual(args.format, buildPatternResponseSchema({
    timeSignature: CONTEXT.timeSignature, steps: CONTEXT.steps, allowedTracks: CONTEXT.allowedTracks,
  }));
  assert.ok(progress.length >= 2, `expected progress events, got ${progress.length}`);
  assert.equal(progress[progress.length - 1].chars, 11);
  assert.ok(progress.every(event => Number.isFinite(event.elapsedMs) && event.elapsedMs >= 0));
});

test('streaming repair also uses chatStream with cooler sampling and the repair budget', async () => {
  const bad = { text: '{"bpm":124,"swing":10,"humanize":5,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}', doneReason: 'stop' };
  const client = streamingClient((args, n) => {
    args.onChunk({ chunk: 'x', text: 'x', chars: 1 });
    return n === 1 ? bad : validChatResult();
  });
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal(result.repaired, true);
  const streamCalls = client.calls.filter(c => c[0] === 'chatStream');
  assert.equal(streamCalls.length, 2);
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 0);
  assert.equal(streamCalls[0][1].temperature, INDICES_FIRST_TEMPERATURE);
  assert.equal(streamCalls[1][1].temperature, INDICES_REPAIR_TEMPERATURE);
  assert.equal(streamCalls[1][1].topP, INDICES_REPAIR_TOP_P);
  assert.equal(streamCalls[0][1].numPredict, 768);
  assert.equal(streamCalls[1][1].numPredict, 1152);
  assert.ok(streamCalls.every(([, a]) => a.stream === true && a.timeoutMs === undefined && a.idleTimeoutMs === 120000));
  assert.notEqual(streamCalls[0][1].seed, streamCalls[1][1].seed);
});

test('double truncation wraps with validationCode and receivedChars from the repair reply', async () => {
  const firstText = '{"bpm":124,"steps":16,"tracks":{"kick":[0,4';
  const repairText = '{"bpm":124,"steps":16,"tracks":{"kick":[0,4,8,12],"snare":[4,12],"close_ha';
  const client = fakeClient((args, n) => ({
    text: n === 1 ? firstText : repairText,
    doneReason: 'length',
    evalCount: n === 1 ? 768 : 1152,
  }));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  await assert.rejects(
    controller.generate({
      config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
    }),
    (error) => {
      assert.ok(error instanceof AiAssistantError, `expected AiAssistantError, got ${error}`);
      assert.equal(error.code, 'invalid_response');
      assert.equal(error.validationCode, 'response_truncated');
      assert.equal(error.receivedChars, repairText.length);
      assert.equal(error.evalCount, 1152);
      assert.equal(error.doneReason, 'length');
      assert.deepEqual(error.errorCodes, ['response_truncated', 'response_truncated']);
      return true;
    },
  );
  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 2);
  assert.equal(chatCalls[0][1].numPredict, 768);
  assert.equal(chatCalls[1][1].numPredict, 1152);
});

test('verbose_output stream abort wraps as invalid_response with validationCode/receivedChars preserved', async () => {
  const client = streamingClient(() => {
    const error = new OllamaError('invalid_response', 'The Ollama response was too large (verbose output exceeded the stream limit).');
    error.reason = 'verbose_output';
    error.detail = 'verbose_output';
    error.verboseOutput = true;
    error.receivedChars = 9000;
    throw error;
  });
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  await assert.rejects(
    controller.generate({
      config: { model: 'qwen3:4b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
    }),
    (error) => {
      assert.ok(error instanceof AiAssistantError);
      assert.equal(error.code, 'invalid_response');
      assert.equal(error.causeCode, 'invalid_response');
      assert.equal(error.validationCode, 'verbose_output');
      assert.equal(error.reason, 'verbose_output');
      assert.equal(error.verboseOutput, true);
      assert.equal(error.receivedChars, 9000);
      return true;
    },
  );
});

test('hybrid/thinking models get think:false on generation, repair and preload; non-hybrid models omit think', async () => {
  assert.equal(isHybridThinkingModel('qwen3:4b'), true);
  assert.equal(isHybridThinkingModel('Qwen3-32B-Thinking'), true);
  assert.equal(isHybridThinkingModel('some-reasoning-model'), true);
  assert.equal(isHybridThinkingModel('gemma3:1b'), false);
  assert.equal(isHybridThinkingModel('qwen2.5:7b-instruct'), false);
  assert.equal(isHybridThinkingModel(undefined), false);

  // Indices: first call + repair (chat-only mock records the args).
  const bad = '{"bpm":124,"swing":10,"humanize":5,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}';
  const indicesClient = fakeClient((args, n) => (n === 1 ? { text: bad, doneReason: 'stop' } : validChatResult()));
  const indicesController = createAiAssistantController({ client: indicesClient, storage: fakeStorage() });
  await indicesController.generate({
    config: { model: 'qwen3:4b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  const indicesCalls = indicesClient.calls.filter(c => c[0] === 'chat').map(c => c[1]);
  assert.equal(indicesCalls.length, 2);
  assert.ok(indicesCalls.every(args => args.think === false), 'qwen3 indices first+repair must send think:false');

  // Intent: first call + repair also go through the same chatOnce path.
  const badIntent = validIntentResult({ intent: { kickStyle: 'banana' } });
  const intentClient = fakeClient((args, n) => (n === 1 ? badIntent : validIntentResult()));
  const intentController = createAiAssistantController({ client: intentClient, storage: fakeStorage() });
  await intentController.generate({
    config: { model: 'qwen3:4b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });
  const intentCalls = intentClient.calls.filter(c => c[0] === 'chat').map(c => c[1]);
  assert.equal(intentCalls.length, 2);
  assert.ok(intentCalls.every(args => args.think === false), 'qwen3 intent first+repair must send think:false');

  // Streaming generation for a hybrid model also carries think:false.
  const streamClient = streamingClient(() => validChatResult());
  const streamController = createAiAssistantController({ client: streamClient, storage: fakeStorage() });
  await streamController.generate({
    config: { model: 'qwen3:4b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal(streamClient.calls.find(c => c[0] === 'chatStream')[1].think, false);

  // Preload: hybrid sends think:false, non-hybrid omits the field entirely.
  const preloadHybrid = fakeClient(() => ({ text: 'ignored', doneReason: 'stop' }));
  await createAiAssistantController({ client: preloadHybrid, storage: fakeStorage() })
    .preloadModel({ config: { model: 'qwen3:4b' }, context: CONTEXT });
  assert.equal(preloadHybrid.calls.find(c => c[0] === 'chat')[1].think, false);

  const preloadPlain = fakeClient(() => ({ text: 'ignored', doneReason: 'stop' }));
  await createAiAssistantController({ client: preloadPlain, storage: fakeStorage() })
    .preloadModel({ config: { model: 'gemma3:1b' }, context: CONTEXT });
  assert.equal('think' in preloadPlain.calls.find(c => c[0] === 'chat')[1], false);

  // Non-hybrid generation never sends think.
  const plainClient = fakeClient(() => validChatResult());
  await createAiAssistantController({ client: plainClient, storage: fakeStorage() }).generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal('think' in plainClient.calls.find(c => c[0] === 'chat')[1], false);
});

test('streaming idle stall maps to the typed stalled code; chat-only clients keep the legacy fallback path', async () => {
  for (const upstream of ['stalled', 'idle_timeout']) {
    const client = streamingClient(() => {
      throw new OllamaError(upstream, 'no output');
    });
    const controller = createAiAssistantController({ client, storage: fakeStorage() });
    await assertCode(controller.generate({
      config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
    }), 'stalled');
    assert.equal(client.calls.filter(c => c[0] === 'chat').length, 0);
  }
  // Fallback: a client with only `chat` is used unchanged (legacy timeout args).
  const legacy = fakeClient(() => validChatResult());
  const legacyController = createAiAssistantController({ client: legacy, storage: fakeStorage() });
  await legacyController.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  const legacyArgs = legacy.calls.find(c => c[0] === 'chat')[1];
  assert.equal(legacyArgs.timeoutMs, DEFAULT_GENERATE_CALL_TIMEOUT_MS);
  assert.equal(legacyArgs.stream, undefined);
});

test('preloadModel sends one short keep-alive chat with the generation system prompt and ignores output', async () => {
  const client = fakeClient(() => ({ text: 'not a pattern at all', doneReason: 'stop' }));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.preloadModel({
    config: { baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b' },
    context: CONTEXT,
  });

  assert.equal(result.ok, true);
  assert.equal(result.model, 'gemma3:1b');
  assert.equal(result.keepAlive, DEFAULT_PRELOAD_KEEP_ALIVE);
  assert.equal(result.keepAlive, '30m');

  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 1);
  const args = chatCalls[0][1];
  assert.equal(args.model, 'gemma3:1b');
  assert.equal(args.keepAlive, '30m');
  assert.equal(args.numPredict, 16);
  assert.ok(args.timeoutMs > 0);
  assert.match(args.system, /ONLY a single valid JSON object/);
  assert.match(args.system, /"timeSignature": "4\/4"/);
  const payload = JSON.parse(args.user);
  assert.equal(payload.request, 'contexto carregado');
  assert.equal(payload.mode, 'new');
  assert.equal(payload.timeSignature, '4/4');
  assert.equal(payload.steps, 16);
  assert.equal(payload.allowedTracksCount, CONTEXT.allowedTracks.length);
});

test('preloadModel without a model fails before any chat call, and maps 404 to model_not_found', async () => {
  const client = fakeClient(() => validChatResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  await assertCode(controller.preloadModel({
    config: { baseUrl: 'http://127.0.0.1:11434', model: '' }, context: CONTEXT,
  }), 'missing_model');
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 0);

  const missingClient = {
    async listModels() { return []; },
    async chat() { throw new OllamaError('http_error', 'nf', { status: 404 }); },
  };
  const controller2 = createAiAssistantController({ client: missingClient, storage: fakeStorage() });
  await assertCode(controller2.preloadModel({
    config: { model: 'nope:1b' }, context: CONTEXT,
  }), 'model_not_found');
});

test('preloadModel works with no live context (defaults) and maps timeout', async () => {
  const client = fakeClient(() => ({ text: '{}', doneReason: 'stop' }));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  const result = await controller.preloadModel({ config: { model: 'gemma3:1b' } });
  assert.equal(result.ok, true);
  const payload = JSON.parse(client.calls.find(c => c[0] === 'chat')[1].user);
  assert.equal(payload.timeSignature, '4/4');
  assert.ok(payload.steps > 0);
  assert.ok(payload.allowedTracksCount > 0);

  const slowClient = {
    async listModels() { return []; },
    async chat() { throw new OllamaError('timeout', 'slow'); },
  };
  const controller2 = createAiAssistantController({ client: slowClient, storage: fakeStorage() });
  await assertCode(controller2.preloadModel({ config: { model: 'gemma3:1b' }, context: CONTEXT }), 'timeout');
});

test('generate without model fails before any chat call', async () => {
  const client = fakeClient(() => validChatResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  await assertCode(controller.generate({
    config: { baseUrl: 'http://127.0.0.1:11434', model: '' },
    prompt: 'house',
    mode: 'new',
    context: CONTEXT,
  }), 'missing_model');
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 0);
});

test('generate rejects empty prompt and >32 steps without chat calls', async () => {
  const client = fakeClient(() => validChatResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  await assertCode(controller.generate({
    config: { model: 'gemma3:1b' }, prompt: '   ', mode: 'new', context: CONTEXT,
  }), 'empty_prompt');
  await assertCode(controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new',
    context: { ...CONTEXT, timeSignature: '12/4', steps: 48 },
  }), 'steps_limit');
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 0);
});

test('one repair round-trip sends only validator codes, never raw response', async () => {
  const bad = { text: '{"bpm":124,"swing":10,"humanize":5,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}', doneReason: 'stop' };
  const client = fakeClient((args, n) => (n === 1 ? bad : validChatResult()));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'gemma3:1b' },
    prompt: 'house',
    mode: 'new',
    outputMode: 'indices',
    context: CONTEXT,
  });

  assert.equal(result.repaired, true);
  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 2);
  const repairUser = chatCalls[1][1].user;
  assert.equal(repairUser.includes('"steps":32'), false);
  // Raw bad response is never re-sent (its steps:32 tracks fragment must not appear).
  assert.equal(repairUser.includes('"steps":32,"tracks":{"kick":[0]}'), false);
  const repairPayload = JSON.parse(repairUser);
  assert.equal(repairPayload.repair, true);
  assert.deepEqual(repairPayload.errorCodes, ['steps_mismatch']);
  assert.equal(repairPayload.schema.steps, 16);
  // Original abstract request is re-sent so the repair fulfils it, not the example.
  assert.equal(repairPayload.request, 'house');
  assert.equal(repairPayload.mode, 'new');
  assert.equal(repairPayload.timeSignature, '4/4');
  assert.equal(repairPayload.exampleIsFormatOnly, true);
  assert.match(chatCalls[1][1].system, /do NOT copy its rhythm/);
  // Neutral sparse format example (small models copy "<instrumentId>" literally).
  assert.deepEqual(repairPayload.schema.tracks, { kick: [0], snare: [15] });
});

test('thrash prompt sends no genre/density bias fields, only structural context, and never trackInfo', () => {
  const payload = buildUserPayload({
    request: 'thrash metal rápido',
    mode: 'new',
    timeSignature: '4/4',
    steps: 16,
    allowedTracks: CONTEXT.allowedTracks,
    trackInfo: {
      kick: { label: 'secret_sample_name.wav', kind: 'sample', volume: 0.876, muted: true, solo: false, visible: true, path: '/secret/x.wav' },
      snare: { label: 'anything', kind: 'bogus', volume: 9, muted: 1, solo: true, visible: false, extra: 'drop' },
      invented: { label: 'nope', kind: 'sample', volume: 0.5 },
    },
  });
  assert.equal('genreHint' in payload, false);
  assert.equal('densityTarget' in payload, false);
  assert.equal('genreProfile' in payload, false);
  assert.equal('roleTargets' in payload, false);
  assert.equal('trackInfo' in payload, false);
  assert.deepEqual(payload.beatMap.beats, [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11], [12, 13, 14, 15]]);
  assert.deepEqual(payload.beatMap.backbeatSteps, [4, 12]);
  assert.deepEqual(payload.beatMap.downbeatSteps, [0]);
  assert.equal(payload.beatMap.bars, 1);
  assert.equal(payload.primaryRoles.kick, 'kick');
  assert.equal(payload.primaryRoles.snare, 'snare');
  assert.equal(payload.primaryRoles.hat_closed, 'close_hat');
  assert.equal(JSON.stringify(payload).includes('secret_sample_name'), false);
  assert.equal(JSON.stringify(payload).includes('/secret/'), false);
});

function denseChatResult() {
  return {
    text: JSON.stringify({
      bpm: 180, swing: 0, humanize: 5, timeSignature: '4/4', steps: 16,
      tracks: {
        kick: [0, 1, 2, 3, 4, 6, 8, 10, 11, 12, 14],
        snare: [4, 12],
        close_hat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      },
    }),
    doneReason: 'stop',
  };
}

function sparseChatResult() {
  return {
    text: JSON.stringify({
      bpm: 100, swing: 0, humanize: 0, timeSignature: '4/4', steps: 16,
      tracks: { kick: [0, 4, 8, 12], snare: [4, 12] },
    }),
    doneReason: 'stop',
  };
}

/** Structurally valid dense-ish pattern with no snare on backbeat steps [4, 12]. */
function noBackbeatChatResult(bpm) {
  return {
    text: JSON.stringify({
      bpm, swing: 0, humanize: 0, timeSignature: '4/4', steps: 16,
      tracks: { kick: [0, 4, 8, 12], snare: [0, 8] },
    }),
    doneReason: 'stop',
  };
}

test('structurally valid but incomplete dense pattern succeeds without repair (indices): exactly one chat call, warnings kept', async () => {
  const client = fakeClient((args, n) => (n === 1 ? noBackbeatChatResult(100) : denseChatResult()));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'llama3.1:8b' },
    prompt: 'thrash metal',
    mode: 'new', outputMode: 'indices',
    context: { ...CONTEXT, bpm: 100, swing: 0, humanize: 0 },
  });

  // Repair is structural-only: a structurally valid candidate with
  // completeness/density warnings is accepted intact, with no repair call.
  assert.equal(result.repaired, false);
  assert.equal(result.source, 'ollama');
  assert.equal(result.outputMode, 'indices');
  assert.equal(result.pattern.bpm, 100);
  assert.deepEqual(result.pattern.tracks, { kick: [0, 4, 8, 12], snare: [0, 8] });
  assert.ok(result.warnings.includes('missing_backbeat_snare'));
  assert.ok(result.warnings.includes('role_minimum_not_met'));
  assert.ok(result.warnings.includes('low_density_for_prompt'));
  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 1, 'exactly one compose call, no completeness repair');
  const firstPayload = JSON.parse(chatCalls[0][1].user);
  assert.equal('densityTarget' in firstPayload, false);
  assert.equal('genreHint' in firstPayload, false);
  assert.equal('genreProfile' in firstPayload, false);
  assert.equal('roleTargets' in firstPayload, false);
  assert.ok(firstPayload.beatMap);
  assert.ok(firstPayload.primaryRoles);
});

test('structurally invalid first response still repairs once; a valid-but-incomplete repair succeeds with residual warnings and no second repair', async () => {
  const bad = { text: '{\"bpm\":170,\"swing\":0,\"humanize\":0,\"timeSignature\":\"4/4\",\"steps\":32,\"tracks\":{\"kick\":[0]}}', doneReason: 'stop' };
  const client = fakeClient((args, n) => (n === 1 ? bad : noBackbeatChatResult(170)));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'llama3.1:8b' },
    prompt: 'thrash metal',
    mode: 'new', outputMode: 'indices',
    context: { ...CONTEXT, bpm: 100, swing: 0, humanize: 0 },
  });

  assert.equal(result.repaired, true);
  assert.equal(result.source, 'ollama');
  assert.equal(result.outputMode, 'indices');
  // The repaired pattern is returned intact, never rejected for residual
  // completeness, and completeness alone never triggers another repair.
  assert.equal(result.pattern.bpm, 170);
  assert.deepEqual(result.pattern.tracks, { kick: [0, 4, 8, 12], snare: [0, 8] });
  assert.ok(result.warnings.includes('missing_backbeat_snare'));
  assert.ok(result.warnings.includes('role_minimum_not_met'));
  assert.ok(result.warnings.includes('low_density_for_prompt'));
  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 2, 'first compose + exactly one structural repair');
  assert.deepEqual(JSON.parse(chatCalls[1][1].user).errorCodes, ['steps_mismatch']);
});

test('structurally invalid first and repair responses still reject typed for a dense prompt', async () => {
  const localCalls = [];
  const capturingGrid = (args) => { localCalls.push(args); return generatePatternGrid(args); };
  const client = fakeClient(() => ({ text: 'not json at all', doneReason: 'stop' }));
  const controller = createAiAssistantController({ client, storage: fakeStorage(), generateGrid: capturingGrid });

  // No structurally valid candidate on either attempt: there is nothing
  // to preview, so the typed error (and the panel's manual local button)
  // is preserved exactly as before.
  await assert.rejects(controller.generate({
    config: { model: 'llama3.1:8b' },
    prompt: 'thrash metal',
    mode: 'new', outputMode: 'indices',
    context: { ...CONTEXT, bpm: 100, swing: 0, humanize: 0 },
  }), error => {
    assert.ok(error instanceof AiAssistantError);
    assert.equal(error.code, 'invalid_response');
    assert.deepEqual(error.errorCodes, ['invalid_json', 'invalid_json']);
    assert.equal(error.validationCode, 'invalid_json');
    return true;
  });
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 2);
  assert.equal(localCalls.length, 0, 'generate() must not call the local generator on this path');
});

test('density already met for an intense prompt triggers no repair', async () => {
  const client = fakeClient(() => denseChatResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'llama3.1:8b' },
    prompt: 'thrash metal',
    mode: 'new', outputMode: 'indices',
    context: { ...CONTEXT, bpm: 100, swing: 0, humanize: 0 },
  });

  assert.equal(result.repaired, false);
  assert.equal(result.warnings.includes('low_density_for_prompt'), false);
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 1);
});

test('density evaluation returns warnings instead of throwing and exposes numeric minimums', () => {
  const sparsePattern = { steps: 16, tracks: { kick: [0, 4, 8, 12], snare: [4, 12] } };
  assert.deepEqual(evaluateDensityTarget(sparsePattern, CONTEXT, 'high'), ['low_density_for_prompt']);
  assert.deepEqual(assertDensityTarget(sparsePattern, CONTEXT, 'high'), ['low_density_for_prompt']);
  assert.deepEqual(evaluateDensityTarget(sparsePattern, CONTEXT, undefined), []);
  const densePattern = { steps: 16, tracks: { kick: [0, 1, 2, 3, 4, 5, 6, 7], close_hat: [0, 1, 2, 3, 4, 5, 6, 7] } };
  assert.deepEqual(evaluateDensityTarget(densePattern, CONTEXT, 'high'), []);
  assert.deepEqual(getDensityTargetMinimums(CONTEXT), {
    steps: 16, minTotalHits: 16, hasKickTrack: true, minKickHits: 6,
  });
});

test('second invalid response yields invalid_response with codes and applies nothing', async () => {
  const bad = { text: 'not json at all', doneReason: 'stop' };
  const client = fakeClient(() => bad);
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  await assert.rejects(controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  }), error => {
    assert.ok(error instanceof AiAssistantError);
    assert.equal(error.code, 'invalid_response');
    assert.deepEqual(error.errorCodes, ['invalid_json', 'invalid_json']);
    return true;
  });
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 2);
});

test('chat errors map to typed codes (404 model, network, timeout, abort)', async () => {
  const cases = [
    [new OllamaError('http_error', 'nf', { status: 404 }), 'model_not_found'],
    [new OllamaError('network_error', 'down'), 'connection_failed'],
    [new OllamaError('timeout', 'slow'), 'timeout'],
    [new OllamaError('aborted', 'stop'), 'aborted'],
  ];
  for (const [thrown, code] of cases) {
    const client = {
      async listModels() { return []; },
      async chat() { throw thrown; },
    };
    const controller = createAiAssistantController({ client, storage: fakeStorage() });
    await assertCode(controller.generate({
      config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
    }), code);
  }
});

test('external AbortSignal cancels generation as aborted', async () => {
  const client = {
    async listModels() { return []; },
    async chat({ signal }) {
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new OllamaError('aborted', 'cancelled')), { once: true });
      });
    },
  };
  const controller = createAiAssistantController({ client, storage: fakeStorage() });
  const abort = new AbortController();
  const promise = controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT, signal: abort.signal,
  });
  queueMicrotask(() => abort.abort());
  await assertCode(promise, 'aborted');
});

test('local fallback maps prompt styles, validates and stays within allowed tracks', () => {
  assert.deepEqual(mapPromptToLocalGenerator('house quatro no chão'), { style: 'electronic', density: 'medium' });
  assert.equal(mapPromptToLocalGenerator('trap 808').style, 'hip_hop');
  assert.equal(mapPromptToLocalGenerator('boom bap clássico').style, 'hip_hop');
  assert.equal(mapPromptToLocalGenerator('techno berlin').style, 'electronic');
  assert.equal(mapPromptToLocalGenerator('techno minimal').style, 'minimal');
  assert.equal(mapPromptToLocalGenerator('qualquer coisa').style, 'rock_pop');
  assert.deepEqual(mapPromptToLocalGenerator('thrash metal'), { style: 'metal', density: 'high' });
  assert.deepEqual(mapPromptToLocalGenerator('metal pesado'), { style: 'metal', density: 'high' });
  // Nu metal: hip_hop groove locally, medium when pure (sparse cues win),
  // high only with an explicit intensity term — never the metal style,
  // unless thrash is explicitly requested.
  assert.deepEqual(mapPromptToLocalGenerator('nu metal'), { style: 'hip_hop', density: 'medium' });
  assert.deepEqual(mapPromptToLocalGenerator('nu-metal'), { style: 'hip_hop', density: 'medium' });
  assert.deepEqual(mapPromptToLocalGenerator('numetal'), { style: 'hip_hop', density: 'medium' });
  assert.deepEqual(mapPromptToLocalGenerator('nu metal esparso'), { style: 'hip_hop', density: 'low' });
  assert.deepEqual(mapPromptToLocalGenerator('nu metal sparse'), { style: 'hip_hop', density: 'low' });
  assert.deepEqual(mapPromptToLocalGenerator('nu metal denso'), { style: 'hip_hop', density: 'high' });
  assert.deepEqual(mapPromptToLocalGenerator('nu metal thrash'), { style: 'metal', density: 'high' });

  const controller = createAiAssistantController({ client: fakeClient(() => validChatResult()), storage: fakeStorage() });
  const metalLocal = controller.generateLocal({ prompt: 'thrash metal', context: CONTEXT });
  assert.equal(metalLocal.localStyle, 'metal');
  assert.equal(metalLocal.density, 'high');
  const metalTotal = Object.values(metalLocal.pattern.tracks).reduce((sum, hits) => sum + hits.length, 0);
  assert.ok(metalTotal >= 16, `metal total hits ${metalTotal}`);
  assert.ok((metalLocal.pattern.tracks.kick || []).length >= 6, 'metal kick density');
  assert.ok((metalLocal.pattern.tracks.close_hat || []).length > 0, 'metal hats present');
  const nuMetalLocal = controller.generateLocal({ prompt: 'nu metal', context: CONTEXT });
  assert.equal(nuMetalLocal.localStyle, 'hip_hop');
  assert.equal(nuMetalLocal.density, 'medium');
  const result = controller.generateLocal({ prompt: 'house com kick', context: CONTEXT });
  assert.equal(result.source, 'local');
  assert.equal(result.localStyle, 'electronic');
  const totalHits = Object.values(result.pattern.tracks).reduce((sum, hits) => sum + hits.length, 0);
  assert.ok(totalHits > 0);
  for (const id of Object.keys(result.pattern.tracks)) {
    assert.ok(CONTEXT.allowedTracks.includes(id), `unexpected track ${id}`);
    for (const index of result.pattern.tracks[id]) assert.ok(index >= 0 && index < 16);
  }
  assert.equal(result.pattern.timeSignature, '4/4');
  assert.equal(result.pattern.steps, 16);
});

test('generateLocal without an injected seed varies per call; an injected seed is deterministic', () => {
  const capturedSeeds = [];
  const capturingGrid = (args) => {
    capturedSeeds.push(args.seed);
    return generatePatternGrid(args);
  };
  const controller = createAiAssistantController({
    client: fakeClient(() => validChatResult()), storage: fakeStorage(), generateGrid: capturingGrid,
  });

  // Explicit seed: passed through verbatim and fully deterministic.
  for (const prompt of ['rap', 'thrash metal']) {
    const first = controller.generateLocal({ prompt, context: CONTEXT, seed: 'fixed1seed' });
    const again = controller.generateLocal({ prompt, context: CONTEXT, seed: 'fixed1seed' });
    assert.deepEqual(again.pattern.tracks, first.pattern.tracks, `${prompt} with injected seed`);
  }
  assert.deepEqual(capturedSeeds.slice(-2), ['fixed1seed', 'fixed1seed']);

  // No seed: a fresh nonce leads every call, and repeated identical
  // prompts/contexts produce different grids (kick included) for both a
  // hip-hop prompt and a metal prompt.
  capturedSeeds.length = 0;
  for (const prompt of ['rap', 'thrash metal']) {
    const results = Array.from({ length: 10 }, () => controller.generateLocal({ prompt, context: CONTEXT }));
    const grids = new Set(results.map(result => JSON.stringify(result.pattern.tracks)));
    const kicks = new Set(results.map(result => JSON.stringify(result.pattern.tracks.kick || [])));
    assert.ok(grids.size >= 2, `${prompt}: unseeded generateLocal grids ${grids.size}`);
    assert.ok(kicks.size >= 2, `${prompt}: unseeded generateLocal kicks ${kicks.size}`);
  }
  assert.equal(new Set(capturedSeeds).size, capturedSeeds.length, 'every unseeded call got a distinct seed');
  for (const seed of capturedSeeds) assert.ok(typeof seed === 'string' && seed.length > 0, 'unseeded call seed is a nonce');

  // The intent mapping without an injected nonce also varies per call now.
  const intent = {
    genre: 'trap', density: 'medium', kickStyle: 'syncopated', hatStyle: 'sixteenths',
    snareStyle: 'half_time', accents: [], fill: 'none', energy: 3,
  };
  const mappedSeeds = new Set(Array.from(
    { length: 5 },
    () => mapIntentToLocalGenerator({ prompt: 'rap', intent }).seed,
  ));
  assert.ok(mappedSeeds.size >= 2, 'mapIntentToLocalGenerator without seedNonce varies');
});

function validIntentResult(overrides = {}) {
  const intent = {
    genre: 'metal', density: 'high', kickStyle: 'gallop', hatStyle: 'sixteenths',
    snareStyle: 'backbeat', accents: ['crash_downbeat'], fill: 'blast', energy: 5,
    ...(overrides.intent || {}),
  };
  return {
    text: JSON.stringify({
      bpm: 180, swing: 0, humanize: 5,
      ...Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== 'intent')),
      intent,
    }),
    doneReason: 'stop',
  };
}

test('auto output mode is always planned (small/large/unknown); explicit overrides win', () => {
  assert.equal(parseModelSizeBillions('gemma3:1b'), 1);
  assert.equal(parseModelSizeBillions('llama3.1:8b'), 8);
  assert.equal(parseModelSizeBillions('qwen2.5:7b-instruct'), 7);
  assert.equal(parseModelSizeBillions('my-custom-model'), null);
  // Auto = Research → Plan → Compose for every model, including ≤4B and
  // unknown-size ones (the deterministic intent expansion is not the
  // automatic path, and neither is direct indices composition anymore).
  assert.equal(resolveOutputMode('gemma3:1b'), 'planned');
  assert.equal(resolveOutputMode('qwen3:4b'), 'planned');
  assert.equal(resolveOutputMode('llama3.1:8b'), 'planned');
  assert.equal(resolveOutputMode('my-custom-model'), 'planned');
  assert.equal(resolveOutputMode(''), 'planned');
  assert.equal(resolveOutputMode(undefined), 'planned');
  assert.equal(resolveOutputMode({ model: 'gemma3:1b', outputMode: 'auto' }), 'planned');
  assert.equal(resolveOutputMode({ model: 'qwen3:4b', outputMode: 'auto' }), 'planned');
  // Explicit overrides are still respected.
  assert.equal(resolveOutputMode('gemma3:1b', 'indices'), 'indices');
  assert.equal(resolveOutputMode('gemma3:1b', 'planned'), 'planned');
  assert.equal(resolveOutputMode('llama3.1:8b', 'intent'), 'intent');
  assert.equal(resolveOutputMode('gemma3:1b', 'intent'), 'intent');
});

test('intent mode (explicit override) sends the intent schema and expands to a dense metal pattern locally', async () => {
  const client = fakeClient(() => validIntentResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });

  assert.equal(result.source, 'ollama-intent');
  assert.equal(result.outputMode, 'intent');
  assert.equal(result.repaired, false);
  assert.equal(result.pattern.bpm, 180);
  assert.equal(result.intent.genre, 'metal');
  assert.ok((result.pattern.tracks.kick || []).length >= 6, 'expanded kick density');
  const total = Object.values(result.pattern.tracks).reduce((sum, hits) => sum + hits.length, 0);
  assert.ok(total >= 16, `expanded total ${total}`);
  const chatCalls = client.calls.filter(c => c[0] === 'chat');
  assert.equal(chatCalls.length, 1);
  assert.deepEqual(chatCalls[0][1].format, buildPatternIntentSchema());
  assert.match(chatCalls[0][1].system, /Do NOT generate step indices/);
  // No locally derived genre/density bias in the intent prompt or payload.
  assert.doesNotMatch(chatCalls[0][1].system, /hints at genre|choose density "high" and energy 4 or 5|Prefer economy/i);
  const intentPayload = JSON.parse(chatCalls[0][1].user);
  assert.equal('genreHint' in intentPayload, false);
  assert.equal('densityTarget' in intentPayload, false);
  assert.equal('genreProfile' in intentPayload, false);
  assert.equal('roleTargets' in intentPayload, false);
  assert.ok(intentPayload.primaryRoles);
});

test('intent genre/density diverging from the local hint are corrected with warnings', async () => {
  const client = fakeClient(() => validIntentResult({
    intent: {
      genre: 'house', density: 'low', kickStyle: 'four_floor', hatStyle: 'offbeat',
      snareStyle: 'backbeat', accents: [], fill: 'none', energy: 1,
    },
  }));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });

  assert.equal(result.source, 'ollama-intent');
  assert.equal(result.intent.genre, 'metal');
  assert.equal(result.intent.density, 'high');
  assert.ok(result.warnings.includes('intent_corrected:genre'));
  assert.ok(result.warnings.includes('intent_corrected:density'));
  assert.equal(result.localStyle, 'metal');
  // The intent's own kickStyle (four_floor) still drives the expansion even
  // when genre/density are corrected to the local hint.
  assert.deepEqual(result.pattern.tracks.kick, [0, 4, 8, 12]);
});

test('invalid intent is repaired once; a valid repair expands normally', async () => {
  const bad = validIntentResult({ intent: { kickStyle: 'banana' } });
  const client = fakeClient((args, n) => (n === 1 ? bad : validIntentResult()));
  const controller = createAiAssistantController({ client, storage: fakeStorage() });

  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });

  assert.equal(result.source, 'ollama-intent');
  assert.equal(result.repaired, true);
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 2);
  const repairPayload = JSON.parse(client.calls.filter(c => c[0] === 'chat')[1][1].user);
  assert.deepEqual(repairPayload.errorCodes, ['invalid_intent']);
  assert.equal('genreHint' in repairPayload, false);
  assert.equal('densityTarget' in repairPayload, false);
  assert.equal('densityTargetMinimums' in repairPayload, false);
  assert.equal('roleTargets' in repairPayload, false);
  assert.equal('genreProfile' in repairPayload, false);
  // Format-only schema example carries fixed neutral intent values, never
  // the locally detected genre/density.
  assert.equal(repairPayload.schema.intent.genre, 'rock_pop');
  assert.equal(repairPayload.schema.intent.density, 'medium');
  assert.doesNotMatch(client.calls.filter(c => c[0] === 'chat')[1][1].system, /hints at genre|choose density "high" and energy 4 or 5/i);
});

test('intent still invalid after repair rejects typed instead of falling back to the local generator', async () => {
  const localCalls = [];
  const capturingGrid = (args) => { localCalls.push(args); return generatePatternGrid(args); };
  const client = fakeClient(() => validIntentResult({ intent: { genre: 'jazz' } }));
  const controller = createAiAssistantController({ client, storage: fakeStorage(), generateGrid: capturingGrid });

  await assert.rejects(controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  }), error => {
    assert.ok(error instanceof AiAssistantError);
    assert.equal(error.code, 'invalid_response');
    assert.equal(error.validationCode, 'invalid_intent');
    assert.deepEqual(error.errorCodes, ['invalid_intent', 'invalid_intent']);
    return true;
  });
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 2);
  assert.equal(localCalls.length, 0, 'generate() must not call the local generator on this path');
});

test('intent expansion failure rejects typed instead of falling back to a prompt-mapped local candidate', async () => {
  const localCalls = [];
  const emptyGrid = (args) => { localCalls.push(args); return { grid: {}, style: args.style, density: args.density }; };
  const client = fakeClient(() => validIntentResult());
  const controller = createAiAssistantController({ client, storage: fakeStorage(), generateGrid: emptyGrid });

  await assert.rejects(controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  }), error => {
    assert.ok(error instanceof AiAssistantError);
    assert.equal(error.code, 'local_generation_failed');
    return true;
  });
  assert.equal(client.calls.filter(c => c[0] === 'chat').length, 1);
  // Exactly one local call: the labelled intent expansion itself. No second
  // prompt-mapped fallback attempt may follow a failed expansion.
  assert.equal(localCalls.length, 1);
});

test('unknown model size with explicit indices override composes directly; explicit intent override works on a large model', async () => {
  const unknownClient = fakeClient(() => validChatResult());
  const unknown = createAiAssistantController({ client: unknownClient, storage: fakeStorage() });
  const unknownResult = await unknown.generate({
    config: { model: 'my-custom-model' }, prompt: 'house beat', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal(unknownResult.source, 'ollama');
  assert.equal(unknownResult.outputMode, 'indices');
  assert.deepEqual(
    unknownClient.calls.find(c => c[0] === 'chat')[1].format,
    buildPatternResponseSchema({
      timeSignature: CONTEXT.timeSignature, steps: CONTEXT.steps, allowedTracks: CONTEXT.allowedTracks,
    }),
  );
  // Explicit indices on a small model also composes directly, not intent.
  const smallClient = fakeClient(() => validChatResult());
  const small = createAiAssistantController({ client: smallClient, storage: fakeStorage() });
  const smallResult = await small.generate({
    config: { model: 'qwen3:4b' }, prompt: 'house beat', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal(smallResult.source, 'ollama');
  assert.equal(smallResult.outputMode, 'indices');

  const bigClient = fakeClient(() => validIntentResult());
  const big = createAiAssistantController({ client: bigClient, storage: fakeStorage() });
  const bigResult = await big.generate({
    config: { model: 'llama3.1:8b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });
  assert.equal(bigResult.source, 'ollama-intent');
  assert.deepEqual(bigClient.calls.find(c => c[0] === 'chat')[1].format, buildPatternIntentSchema());
});

test('sampling is per output mode: intent 0.7/0.3, indices creative 0.9/top_p 0.95 then repair 0.4/0.9 with fresh seeds', async () => {
  assert.equal(INTENT_FIRST_TEMPERATURE, 0.7);
  assert.equal(INTENT_REPAIR_TEMPERATURE, 0.3);
  assert.equal(INDICES_TEMPERATURE, 0.9);
  assert.equal(INDICES_FIRST_TEMPERATURE, 0.9);
  assert.equal(INDICES_FIRST_TOP_P, 0.95);
  assert.equal(INDICES_REPAIR_TEMPERATURE, 0.4);
  assert.equal(INDICES_REPAIR_TOP_P, 0.9);
  assert.ok(Number.isSafeInteger(createSamplingSeed()));
  assert.notEqual(createSamplingSeed(), createSamplingSeed());

  const intentClient = fakeClient(() => validIntentResult());
  const intentController = createAiAssistantController({ client: intentClient, storage: fakeStorage() });
  await intentController.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });
  assert.equal(intentClient.calls.find(c => c[0] === 'chat')[1].temperature, 0.7);

  const bad = validIntentResult({ intent: { kickStyle: 'banana' } });
  const repairClient = fakeClient((args, n) => (n === 1 ? bad : validIntentResult()));
  const repairController = createAiAssistantController({ client: repairClient, storage: fakeStorage() });
  await repairController.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'intent', context: CONTEXT,
  });
  assert.deepEqual(
    repairClient.calls.filter(c => c[0] === 'chat').map(c => c[1].temperature),
    [0.7, 0.3],
  );

  const indicesClient = fakeClient((args, n) => (n === 1 ? { text: 'not json', doneReason: 'stop' } : validChatResult()));
  const indicesController = createAiAssistantController({ client: indicesClient, storage: fakeStorage() });
  const indicesResult = await indicesController.generate({
    config: { model: 'llama3.1:8b' }, prompt: 'house beat', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal(indicesResult.source, 'ollama');
  const indicesCalls = indicesClient.calls.filter(c => c[0] === 'chat').map(c => c[1]);
  assert.deepEqual(indicesCalls.map(c => c.temperature), [0.9, 0.4]);
  assert.deepEqual(indicesCalls.map(c => c.topP), [0.95, 0.9]);
  assert.ok(indicesCalls.every(c => Number.isSafeInteger(c.seed)), 'every indices call carries a safe-integer seed');
  assert.notEqual(indicesCalls[0].seed, indicesCalls[1].seed, 'repair draws a new seed');
});

test('indices generations with the same prompt/context get distinct random sampling seeds; injected samplingSeed is deterministic', async () => {
  const runAuto = async (extra = {}) => {
    const client = fakeClient(() => validChatResult());
    const controller = createAiAssistantController({ client, storage: fakeStorage() });
    const result = await controller.generate({
      config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', outputMode: 'indices', context: CONTEXT, ...extra,
    });
    assert.equal(result.source, 'ollama');
    assert.equal(result.outputMode, 'indices');
    return client.calls.filter(c => c[0] === 'chat').map(c => c[1]);
  };

  const first = await runAuto();
  const second = await runAuto();
  assert.equal(first[0].temperature, 0.9);
  assert.equal(first[0].topP, 0.95);
  assert.ok(Number.isSafeInteger(first[0].seed) && Number.isSafeInteger(second[0].seed));
  assert.notEqual(first[0].seed, second[0].seed, 'no injected seed → each generation samples anew');

  // With an injected seed the whole call sequence is deterministic:
  // first call verbatim, repair derived (injected + 1), repeated runs repeat.
  const runRepair = async (extra) => {
    const client = fakeClient((args, n) => (n === 1 ? { text: 'not json', doneReason: 'stop' } : validChatResult()));
    const controller = createAiAssistantController({ client, storage: fakeStorage() });
    await controller.generate({
      config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', outputMode: 'indices', context: CONTEXT, ...extra,
    });
    return client.calls.filter(c => c[0] === 'chat').map(c => c[1]);
  };
  const injectedA = await runRepair({ samplingSeed: 424242 });
  const injectedB = await runRepair({ samplingSeed: 424242 });
  assert.deepEqual(injectedA.map(c => c.seed), [424242, 424243]);
  assert.deepEqual(injectedB.map(c => c.seed), injectedA.map(c => c.seed));
  assert.deepEqual(injectedA.map(c => c.temperature), [0.9, 0.4]);
  assert.deepEqual(injectedA.map(c => c.topP), [0.95, 0.9]);
  // Seed 0 is a valid injection (must not be treated as "absent").
  const zeroSeed = await runAuto({ samplingSeed: 0 });
  assert.equal(zeroSeed[0].seed, 0);

  // Invalid injected seeds are rejected before any chat call.
  for (const badSeed of [1.5, Number.NaN, '42', 2 ** 53, {}]) {
    const client = fakeClient(() => validChatResult());
    const controller = createAiAssistantController({ client, storage: fakeStorage() });
    await assertCode(controller.generate({
      config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', context: CONTEXT, samplingSeed: badSeed,
    }), 'invalid_request');
    assert.equal(client.calls.filter(c => c[0] === 'chat').length, 0);
  }
});

test('indices repair-failure fallback never calls the local generator; preload sends no creative sampling', async () => {
  const localSeeds = [];
  const capturingGrid = (args) => {
    localSeeds.push(args.seed);
    return generatePatternGrid(args);
  };
  // Sparse-but-valid first reply for a dense metal prompt → completeness
  // repair → invalid repair → the first candidate is returned with its
  // completeness warnings (no silent local candidate, no dry error).
  const runFallback = async () => {
    const client = fakeClient((args, n) => (n === 1 ? validChatResult() : { text: 'not json', doneReason: 'stop' }));
    const controller = createAiAssistantController({
      client, storage: fakeStorage(), generateGrid: capturingGrid,
    });
    const result = await controller.generate({
      config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', outputMode: 'indices', context: CONTEXT,
    });
    assert.equal(result.source, 'ollama');
    assert.equal(result.repaired, false);
    assert.deepEqual(result.pattern.tracks, { kick: [0, 8], snare: [4, 12], close_hat: [0, 2, 4] });
    assert.ok(result.warnings.includes('role_minimum_not_met'));
    return result;
  };
  await runFallback();
  await runFallback();
  assert.equal(localSeeds.length, 0, 'no failed generation may reach the local generator');

  // Preload stays temperature 0 with no creative sampling fields.
  const preloadClient = fakeClient(() => ({ text: 'ignored', doneReason: 'stop' }));
  const preloadController = createAiAssistantController({ client: preloadClient, storage: fakeStorage() });
  await preloadController.preloadModel({ config: { model: 'gemma3:1b' }, context: CONTEXT });
  const preloadArgs = preloadClient.calls.find(c => c[0] === 'chat')[1];
  assert.equal(preloadArgs.temperature, 0);
  assert.equal(preloadArgs.topP, undefined);
  assert.equal(preloadArgs.seed, undefined);
});

test('seedNonce leads the intent seed; different nonces can vary the same prompt/intent, same nonce is deterministic', async () => {
  const intent = {
    genre: 'trap', density: 'medium', kickStyle: 'syncopated', hatStyle: 'sixteenths',
    snareStyle: 'half_time', accents: [], fill: 'none', energy: 3,
  };
  const seedA = mapIntentToLocalGenerator({ prompt: 'rap', intent, seedNonce: 'aaaaaa' });
  const seedB = mapIntentToLocalGenerator({ prompt: 'rap', intent, seedNonce: 'bbbbbb' });
  assert.notEqual(seedA.seed, seedB.seed);
  assert.ok(seedA.seed.startsWith('aaaaaa|'));
  assert.equal(
    mapIntentToLocalGenerator({ prompt: 'rap', intent, seedNonce: 'aaaaaa' }).seed,
    seedA.seed,
  );
  assert.notEqual(createSeedNonce(), createSeedNonce());

  const extended = {
    ...CONTEXT,
    allowedTracks: [...CONTEXT.allowedTracks, 'tom_mid', 'crash', 'shaker', 'ride'],
  };
  const rapResult = () => ({
    text: JSON.stringify({ bpm: 90, swing: 12, humanize: 20, intent }),
    doneReason: 'stop',
  });
  const controllerFor = () => createAiAssistantController({
    client: fakeClient(rapResult), storage: fakeStorage(),
  });
  const generateRap = (seedNonce) => controllerFor().generate({
    config: { model: 'gemma3:1b' }, prompt: 'rap', mode: 'new', outputMode: 'intent', context: extended, seedNonce,
  });

  const first = await generateRap('aaaaaa');
  const again = await generateRap('aaaaaa');
  const other = await generateRap('bbbbbb');
  assert.equal(first.source, 'ollama-intent');
  assert.deepEqual(first.pattern.tracks.kick, [0, 6, 10]);
  assert.deepEqual(first.pattern.tracks.snare, [8]);
  assert.deepEqual(again.pattern.tracks, first.pattern.tracks);
  assert.notDeepEqual(other.pattern.tracks, first.pattern.tracks);
});

test('intent kickStyle/snareStyle flow through the controller expansion', async () => {
  const generateWith = async (intentOverrides) => {
    const client = fakeClient(() => validIntentResult({
      intent: { fill: 'none', accents: [], ...intentOverrides },
    }));
    const controller = createAiAssistantController({ client, storage: fakeStorage() });
    return controller.generate({
      config: { model: 'gemma3:1b' }, prompt: 'rap', mode: 'new', outputMode: 'intent', context: CONTEXT, seedNonce: 'fixed1',
    });
  };

  const gallop = await generateWith({ kickStyle: 'gallop', snareStyle: 'backbeat' });
  assert.deepEqual(gallop.pattern.tracks.kick, [0, 3, 6, 10, 11, 14]);
  assert.deepEqual(gallop.pattern.tracks.snare, [4, 12]);

  const sparse = await generateWith({ kickStyle: 'sparse', snareStyle: 'none' });
  assert.deepEqual(sparse.pattern.tracks.kick, [0, 15]);
  assert.equal(sparse.pattern.tracks.snare, undefined);
});

test('evaluateCompleteness reports empty beats, backbeat and role deficits for high targets only', () => {
  const sparse = { steps: 16, tracks: { kick: [0], snare: [0] } };
  const result = evaluateCompleteness(sparse, { ...CONTEXT, genreHint: 'metal' }, 'high');
  assert.equal(result.complete, false);
  assert.ok(result.codes.includes('empty_beat_for_dense_request'));
  assert.ok(result.codes.includes('missing_backbeat_snare'));
  assert.ok(result.codes.includes('role_minimum_not_met'));
  assert.deepEqual(result.emptyBeatIndices, [1, 2, 3]);
  assert.deepEqual(result.missingBackbeatSnareSteps, [4, 12]);
  assert.equal(result.deficits.roleDeficits.kick.deficit, 5);
  assert.equal(result.deficits.roleDeficits.totalHits ?? result.totalHits, 2);
  assert.deepEqual(evaluateCompleteness(sparse, CONTEXT, undefined).codes, []);
  const dense = evaluateCompleteness(
    { steps: 16, tracks: denseChatResultTracks() }, { ...CONTEXT, genreHint: 'metal' }, 'high',
  );
  assert.equal(dense.complete, true);
});

function denseChatResultTracks() {
  return {
    kick: [0, 1, 2, 3, 4, 6, 8, 10, 11, 12, 14],
    snare: [4, 12],
    close_hat: Array.from({ length: 16 }, (_, i) => i),
  };
}

test('payload for thrash with crash allowed keeps structural context only (no genre skeleton or role targets)', () => {
  const payload = buildUserPayload({
    request: 'thrash metal',
    mode: 'new',
    timeSignature: '4/4',
    steps: 16,
    allowedTracks: [...CONTEXT.allowedTracks, 'crash'],
  });
  assert.equal('roleTargets' in payload, false);
  assert.equal('genreProfile' in payload, false);
  assert.equal('genreHint' in payload, false);
  assert.equal('densityTarget' in payload, false);
  assert.equal(payload.primaryRoles.crash, 'crash');
  assert.ok(payload.beatMap);
});

test('index.html CSP allows only exact loopback Ollama origins for connect-src', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const csp = html.match(/connect-src ([^;]+);/)?.[1] ?? '';
  assert.match(csp, /'self'/);
  assert.match(csp, /http:\/\/127\.0\.0\.1:11434/);
  assert.match(csp, /http:\/\/localhost:11434/);
  assert.equal(csp.includes('*'), false);
  assert.equal(/https?:\/\/\*/.test(csp), false);
});
