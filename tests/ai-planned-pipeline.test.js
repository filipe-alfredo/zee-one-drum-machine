import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  AiAssistantError,
  buildResearchPayload,
  createAiAssistantController,
  evaluatePlanDivergences,
  PLAN_TEMPERATURE,
  PLAN_TOP_P,
  RESEARCH_TEMPERATURE,
  RESEARCH_TOP_P,
  resolveOutputMode,
  sanitizeExecutionPlan,
  sanitizeResearchBrief,
} from '../src/app/ai-assistant-controller.js';
import { OllamaError } from '../src/ai/ollama-client.js';
import {
  buildAuditResponseSchema,
  buildExecutionPlanSchema,
  buildPatternResponseSchema,
  buildResearchBriefSchema,
} from '../src/ai/pattern-response-schema.js';
import {
  formatExecutionPlanText,
  formatPhaseStatus,
  formatResearchBriefText,
} from '../src/ui/ai-assistant-panel.js';

const CONTEXT = {
  bpm: 124, swing: 10, humanize: 5,
  timeSignature: '4/4', steps: 16,
  allowedTracks: ['kick', 'snare', 'close_hat', 'open_hat'],
};

function storage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  };
}

function researchResult(overrides = {}) {
  return {
    text: JSON.stringify({
      genreInterpretation: 'Driving house groove with a steady pulse',
      bpmRange: { min: 118, max: 128 },
      grooveFeel: 'straight',
      density: 'medium',
      energy: 3,
      kickCharacter: 'four on the floor',
      snareCharacter: 'dry backbeat',
      hatsCharacter: 'offbeat open hats',
      ...overrides,
    }),
    doneReason: 'stop',
  };
}

function planResult(overrides = {}) {
  return {
    text: JSON.stringify({
      bpm: 124, swing: 8, humanize: 6,
      density: 'medium', energy: 3, grooveFeel: 'straight',
      kickStyle: 'four_floor', snareStyle: 'backbeat',
      hatStyle: 'eighths', openHatStyle: 'offbeat',
      accents: ['open_hat_offbeat'], fill: 'none',
      targets: { kick: 4, snare: 2, hat_closed: 8, hat_open: 2 },
      rationale: 'Steady house pulse for the request',
      ...overrides,
    }),
    doneReason: 'stop',
  };
}

function composeResult(overrides = {}) {
  return {
    text: JSON.stringify({
      bpm: 124, swing: 8, humanize: 6, timeSignature: '4/4', steps: 16,
      tracks: { kick: [0, 4, 8, 12], snare: [4, 12], close_hat: [0, 2, 4, 6, 8, 10, 12, 14], open_hat: [2, 6] },
      ...overrides,
    }),
    doneReason: 'stop',
  };
}

/** High-confidence self-audit reply: keeps the composed candidate intact. */
function auditResult(overrides = {}) {
  return {
    text: JSON.stringify({
      confidence: 90, issues: [],
      bpm: 124, swing: 8, humanize: 6, timeSignature: '4/4', steps: 16,
      tracks: { kick: [0, 4, 8, 12], snare: [4, 12], close_hat: [0, 2, 4, 6, 8, 10, 12, 14], open_hat: [2, 6] },
      ...overrides,
    }),
    doneReason: 'stop',
  };
}

/** Ordered chat mock: replies[n-1] returned for call n (Error entries throw). */
function sequenceClient(replies) {
  const calls = [];
  return {
    calls,
    async listModels() { return ['gemma3:1b']; },
    async chat(args) {
      calls.push(args);
      const reply = replies[calls.length - 1];
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

test('planned sequence: 4 ordered calls (research, plan, compose, audit), distinct schemas, sampling per phase, approvedPlan without rationale/research text, research/plan exposed', async () => {
  const client = sequenceClient([researchResult(), planResult(), composeResult(), auditResult()]);
  const controller = createAiAssistantController({ client, storage: storage() });
  const phases = [];
  const result = await controller.generate({
    config: { model: 'gemma3:1b' },
    prompt: 'house beat',
    mode: 'new',
    context: CONTEXT,
    onPhase: event => phases.push(event),
  });

  assert.equal(result.source, 'ollama');
  assert.equal(result.outputMode, 'planned');
  assert.equal(result.repaired, false);
  assert.equal(client.calls.length, 4);
  assert.deepEqual(client.calls[0].format, buildResearchBriefSchema());
  assert.deepEqual(client.calls[1].format, buildExecutionPlanSchema());
  assert.deepEqual(client.calls[2].format, buildPatternResponseSchema({
    timeSignature: '4/4', steps: 16, allowedTracks: CONTEXT.allowedTracks,
  }));
  assert.deepEqual(client.calls[3].format, buildAuditResponseSchema({
    timeSignature: '4/4', steps: 16, allowedTracks: CONTEXT.allowedTracks,
  }));
  assert.equal(RESEARCH_TEMPERATURE, 0.3);
  assert.equal(RESEARCH_TOP_P, 0.9);
  assert.equal(PLAN_TEMPERATURE, 0.5);
  assert.equal(PLAN_TOP_P, 0.9);
  assert.deepEqual(client.calls.map(c => c.temperature), [0.3, 0.5, 0.9, 0.3]);
  assert.deepEqual(client.calls.map(c => c.topP), [0.9, 0.9, 0.95, 0.9]);
  assert.ok(client.calls.every(c => Number.isSafeInteger(c.seed)));
  assert.equal(new Set(client.calls.map(c => c.seed)).size, 4, 'fresh seed per phase');
  assert.equal(result.auditTrail.length, 1, 'high-confidence audit stops after one cycle');

  // Research payload: no current settings anchor.
  const researchPayload = JSON.parse(client.calls[0].user);
  assert.equal(researchPayload.request, 'house beat');
  assert.equal('bpm' in researchPayload, false);
  assert.equal('swing' in researchPayload, false);
  assert.equal('humanize' in researchPayload, false);
  assert.ok(researchPayload.beatMap);
  assert.ok(researchPayload.primaryRoles);
  assert.match(client.calls[0].system, /research analyst/i);
  assert.match(client.calls[0].system, /Do NOT search the web/);

  // Plan payload: original request + sanitized brief + structural context.
  const planPayload = JSON.parse(client.calls[1].user);
  assert.equal(planPayload.request, 'house beat');
  assert.equal(planPayload.researchBrief.genreInterpretation, 'Driving house groove with a steady pulse');
  assert.ok(planPayload.beatMap);
  assert.ok(planPayload.primaryRoles);

  // Compose payload: structured approvedPlan only.
  const composePayload = JSON.parse(client.calls[2].user);
  assert.ok(composePayload.approvedPlan);
  assert.equal(composePayload.approvedPlan.bpm, 124);
  assert.equal(composePayload.approvedPlan.kickStyle, 'four_floor');
  assert.deepEqual(composePayload.approvedPlan.targets, { kick: 4, snare: 2, hat_closed: 8, hat_open: 2 });
  assert.equal('rationale' in composePayload.approvedPlan, false);
  assert.equal(JSON.stringify(composePayload).includes('Steady house pulse'), false);
  assert.equal(JSON.stringify(composePayload).includes('Driving house groove'), false);
  assert.match(client.calls[2].system, /never copy beatMap, primaryRoles, approvedPlan/);

  // Result + phase events expose sanitized research/plan for the UI.
  assert.equal(result.research.grooveFeel, 'straight');
  assert.deepEqual(result.research.bpmRange, { min: 118, max: 128 });
  assert.equal(result.plan.bpm, 124);
  assert.equal(result.plan.rationale, 'Steady house pulse for the request');
  const researching = phases.find(e => e.phase === 'researching' && e.research);
  const planning = phases.find(e => e.phase === 'planning' && e.plan);
  const composing = phases.find(e => e.phase === 'composing');
  assert.ok(researching, 'researching phase event with brief');
  assert.ok(planning, 'planning phase event with plan');
  assert.ok(composing, 'composing phase event');
  assert.ok(phases.every(e => Number.isFinite(e.elapsedMs)));
});

test('auto resolves to planned; explicit indices stays one call (+repair) and intent is unchanged', async () => {
  assert.equal(resolveOutputMode('gemma3:1b'), 'planned');
  assert.equal(resolveOutputMode('gemma3:1b', 'indices'), 'indices');

  const bad = { text: '{"bpm":124,"swing":8,"humanize":6,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}', doneReason: 'stop' };
  const indicesClient = sequenceClient([bad, composeResult()]);
  const indicesController = createAiAssistantController({ client: indicesClient, storage: storage() });
  const indicesResult = await indicesController.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', outputMode: 'indices', context: CONTEXT,
  });
  assert.equal(indicesResult.repaired, true);
  assert.equal(indicesResult.outputMode, 'indices');
  assert.equal(indicesClient.calls.length, 2);
  assert.equal('approvedPlan' in JSON.parse(indicesClient.calls[0].user), false);
  assert.equal('research' in indicesResult, false);
  assert.equal('plan' in indicesResult, false);
});

test('invalid research JSON degrades to empty brief + warning; plan still runs with empty brief', async () => {
  const client = sequenceClient([{ text: 'not json', doneReason: 'stop' }, planResult(), composeResult(), auditResult()]);
  const controller = createAiAssistantController({ client, storage: storage() });
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', context: CONTEXT,
  });
  assert.deepEqual(result.research, {});
  assert.ok(result.warnings.includes('research_invalid:invalid_json'));
  assert.deepEqual(JSON.parse(client.calls[1].user).researchBrief, {});
  assert.equal(result.plan.bpm, 124);
  assert.equal(client.calls.length, 4);
});

test('research fields with URLs are discarded per field with warnings; lengths are truncated', () => {
  const { brief, warnings } = sanitizeResearchBrief({
    text: JSON.stringify({
      genreInterpretation: 'see https://example.com/groove for details',
      bpmRange: { min: 100, max: 120 },
      grooveFeel: 'swung',
      density: 'high',
      energy: 9,
      kickCharacter: 'www.example.com kick',
      snareCharacter: 'x'.repeat(120),
      hatsCharacter: 'crisp hats',
    }),
    doneReason: 'stop',
  });
  assert.equal('genreInterpretation' in brief, false);
  assert.equal('kickCharacter' in brief, false);
  assert.ok(warnings.includes('research_discarded:genreInterpretation'));
  assert.ok(warnings.includes('research_discarded:kickCharacter'));
  assert.equal(brief.snareCharacter.length, 80);
  assert.equal(brief.energy, 5, 'energy clamped to 1-5');
  assert.deepEqual(brief.bpmRange, { min: 100, max: 120 });
});

test('dangerous keys invalidate the whole research brief', () => {
  const { brief, warnings } = sanitizeResearchBrief('{"__proto__":{"polluted":true},"grooveFeel":"swung"}');
  assert.deepEqual(brief, {});
  assert.ok(warnings.includes('research_invalid:dangerous_key'));
  assert.equal({}.polluted, undefined);
});

test('transport failure in Research is fatal after exactly one call, with prior phase info attached', async () => {
  const client = sequenceClient([new OllamaError('network_error', 'down')]);
  const controller = createAiAssistantController({ client, storage: storage() });
  const phases = [];
  await assert.rejects(controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', context: CONTEXT,
    onPhase: event => phases.push(event),
  }), error => {
    assert.ok(error instanceof AiAssistantError);
    assert.equal(error.code, 'connection_failed');
    assert.equal(error.research, null);
    assert.equal(error.plan, null);
    return true;
  });
  assert.equal(client.calls.length, 1);
  assert.ok(phases.some(e => e.phase === 'researching'));
});

test('unusable plan degrades to compose without approvedPlan', async () => {
  const client = sequenceClient([researchResult(), { text: '{"bpm":"banana"}', doneReason: 'stop' }, composeResult(), auditResult()]);
  const controller = createAiAssistantController({ client, storage: storage() });
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', context: CONTEXT,
  });
  assert.equal(result.plan, null);
  assert.ok(result.warnings.some(w => w.startsWith('plan_invalid:')));
  assert.equal('approvedPlan' in JSON.parse(client.calls[2].user), false);
  assert.equal(result.research.grooveFeel, 'straight', 'research still exposed');
  assert.equal(client.calls.length, 4);
});

test('tolerant plan sanitization clamps/defaults and tracks explicit fields', () => {
  const { plan, warnings, explicitFields } = sanitizeExecutionPlan({
    bpm: 999, density: 'HIGH', targets: { kick: 6, hat: '4', bogus_role: 3 },
  });
  assert.equal(plan.bpm, 240);
  assert.equal(plan.density, 'high');
  assert.equal(plan.swing, 0, 'neutral default');
  assert.deepEqual(plan.targets, { kick: 6, hat_closed: 4 });
  assert.ok(explicitFields.has('bpm'));
  assert.ok(explicitFields.has('targets'));
  assert.ok(!explicitFields.has('swing'));
  assert.ok(warnings.includes('plan_defaulted:swing'));
  assert.ok(warnings.includes('plan_discarded:targets'));

  const empty = sanitizeExecutionPlan({ text: '{"nope":1}', doneReason: 'stop' });
  assert.equal(empty.plan, null);
  assert.ok(empty.warnings.includes('plan_invalid:no_usable_fields'));
});

test('abort between research and plan prevents the plan call', async () => {
  const abort = new AbortController();
  const calls = [];
  const client = {
    async listModels() { return ['gemma3:1b']; },
    async chat(args) {
      calls.push(args);
      abort.abort();
      return researchResult();
    },
  };
  const controller = createAiAssistantController({ client, storage: storage() });
  await assert.rejects(controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house', mode: 'new', context: CONTEXT, signal: abort.signal,
  }), error => error instanceof AiAssistantError && error.code === 'aborted');
  assert.equal(calls.length, 1, 'plan phase must never be called after abort');
});

test('plan divergence vs compose result yields warnings and still succeeds with a candidate', async () => {
  const divergentCompose = composeResult({
    bpm: 90, swing: 0, humanize: 0,
    tracks: { kick: [0], snare: [4, 12] },
  });
  const client = sequenceClient([researchResult(), planResult(), divergentCompose, auditResult()]);
  const controller = createAiAssistantController({ client, storage: storage() });
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', context: CONTEXT,
  });
  assert.equal(result.pattern.bpm, 90, 'composed pattern kept intact');
  assert.ok(result.warnings.includes('plan_divergence:bpm'));
  assert.ok(result.warnings.includes('plan_divergence:swing'));
  assert.ok(result.warnings.includes('plan_divergence:kick'));
  assert.ok(result.warnings.includes('plan_divergence:hat_closed'));
  assert.equal(result.plan.bpm, 124);
});

test('plan bpm outside the research range warns but keeps the plan', async () => {
  const client = sequenceClient([
    researchResult({ bpmRange: { min: 118, max: 128 } }),
    planResult({ bpm: 180 }),
    composeResult({ bpm: 180 }),
    auditResult({ bpm: 180 }),
  ]);
  const controller = createAiAssistantController({ client, storage: storage() });
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', context: CONTEXT,
  });
  assert.equal(result.plan.bpm, 180);
  assert.ok(result.warnings.includes('plan_outside_research_range'));
  assert.equal(JSON.parse(client.calls[2].user).approvedPlan.bpm, 180);
});

test('planned compose repair re-sends approvedPlan (and never rationale)', async () => {
  const badCompose = { text: '{"bpm":124,"swing":8,"humanize":6,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}', doneReason: 'stop' };
  const client = sequenceClient([researchResult(), planResult(), badCompose, composeResult(), auditResult()]);
  const controller = createAiAssistantController({ client, storage: storage() });
  const phases = [];
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', context: CONTEXT,
    onPhase: event => phases.push(event),
  });
  assert.equal(result.repaired, true);
  assert.equal(client.calls.length, 5, '+1 high-confidence audit after the repair');
  const repairPayload = JSON.parse(client.calls[3].user);
  assert.equal(repairPayload.approvedPlan.bpm, 124);
  assert.equal('rationale' in repairPayload.approvedPlan, false);
  assert.ok(phases.some(e => e.phase === 'repairing'));
  assert.equal(client.calls[3].temperature, 0.4);
});

test('planned compose incomplete (no backbeat) does not repair: next call is the self-audit, warnings kept', async () => {
  const incompleteCompose = composeResult({
    tracks: { kick: [0, 4, 8, 12], snare: [0, 8] },
  });
  const incompleteAudit = auditResult({
    tracks: { kick: [0, 4, 8, 12], snare: [0, 8] },
  });
  const client = sequenceClient([researchResult(), planResult(), incompleteCompose, incompleteAudit]);
  const controller = createAiAssistantController({ client, storage: storage() });
  const phases = [];
  const result = await controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'thrash metal', mode: 'new', context: CONTEXT,
    onPhase: event => phases.push(event),
  });
  // Completeness/density warnings never trigger a repair in planned mode:
  // the structurally valid compose goes straight to the self-audit.
  assert.equal(result.repaired, false);
  assert.equal(client.calls.length, 4, 'research + plan + compose + audit, no repair call');
  assert.equal(phases.some(e => e.phase === 'repairing'), false);
  assert.ok(client.calls.every(c => JSON.parse(c.user).repair !== true));
  // Call 4 is the audit (audit schema, focused sampling, candidate payload),
  // not a repair of the incomplete compose.
  assert.deepEqual(client.calls[3].format, buildAuditResponseSchema({
    timeSignature: '4/4', steps: 16, allowedTracks: CONTEXT.allowedTracks,
  }));
  assert.equal(client.calls[3].temperature, 0.3);
  const auditPayload = JSON.parse(client.calls[3].user);
  assert.equal(auditPayload.cycle, 1);
  assert.deepEqual(auditPayload.candidate.tracks, { kick: [0, 4, 8, 12], snare: [0, 8] });
  assert.ok(result.warnings.includes('missing_backbeat_snare'));
  assert.ok(result.warnings.includes('role_minimum_not_met'));
  assert.ok(result.warnings.includes('low_density_for_prompt'));
  assert.deepEqual(result.pattern.tracks, { kick: [0, 4, 8, 12], snare: [0, 8] });
});

test('hybrid models get think:false in all planned phases including the audit', async () => {
  const client = sequenceClient([researchResult(), planResult(), composeResult(), auditResult()]);
  const controller = createAiAssistantController({ client, storage: storage() });
  await controller.generate({
    config: { model: 'qwen3:4b' }, prompt: 'house beat', mode: 'new', context: CONTEXT,
  });
  assert.equal(client.calls.length, 4);
  assert.ok(client.calls.every(c => c.think === false));
});

test('evaluatePlanDivergences respects the max(2, 30%) hit tolerance', () => {
  const pattern = { bpm: 124, swing: 8, humanize: 6, tracks: { kick: [0, 4, 8, 12, 2] } };
  const plan = { bpm: 124, swing: 8, humanize: 6, targets: { kick: 6 } };
  // |5-6| = 1 <= max(2, 2) → no divergence.
  assert.deepEqual(evaluatePlanDivergences(pattern, plan), []);
  const far = { ...pattern, tracks: { kick: [0] } };
  assert.deepEqual(evaluatePlanDivergences(far, plan), ['plan_divergence:kick']);
});

test('research payload builder carries no current settings', () => {
  const payload = buildResearchPayload({
    request: 'x'.repeat(400), mode: 'variation', timeSignature: '4/4', steps: 16,
    beatMap: { bars: 1, beats: [[0, 1]], backbeatSteps: [4, 12], downbeatSteps: [0] },
    primaryRoles: { kick: 'kick' },
    currentSummary: { totalHits: 3 },
  });
  assert.equal(payload.request.length, 280);
  assert.equal('bpm' in payload, false);
  assert.equal('swing' in payload, false);
  assert.equal('humanize' in payload, false);
  assert.deepEqual(payload.beatMap.backbeatSteps, [4, 12]);
  assert.equal(payload.beatMap.beats, undefined, 'beatMap is a summary, not raw beats');
  assert.deepEqual(payload.currentSummary, { totalHits: 3 });
});

test('panel phase copy and read-only research/plan summaries', () => {
  assert.equal(formatPhaseStatus('researching', 3, 0), 'Researching style… (3s)');
  assert.equal(formatPhaseStatus('planning', 5, 120), 'Planning pattern… (5s · 120 characters received)');
  assert.equal(formatPhaseStatus('composing', 9, 0), 'Composing… (9s)');
  assert.equal(formatPhaseStatus('repairing', 2, 0), 'Repairing… (2s)');

  const researchText = formatResearchBriefText({
    genreInterpretation: 'House groove',
    bpmRange: { min: 118, max: 128 },
    grooveFeel: 'straight', density: 'medium', energy: 3,
    kickCharacter: 'four on the floor',
  });
  assert.match(researchText, /Interpretation: House groove/);
  assert.match(researchText, /Suggested BPM range: 118–128/);
  assert.match(researchText, /Kick: four on the floor/);

  const planText = formatExecutionPlanText({
    bpm: 124, swing: 8, humanize: 6, density: 'medium', energy: 3,
    kickStyle: 'four_floor', fill: 'none', accents: [],
    targets: { kick: 4, snare: 2 },
    rationale: 'Steady pulse',
  });
  assert.match(planText, /Proposed: BPM 124 · swing 8 · humanize 6/);
  assert.match(planText, /Kick style: four_floor/);
  assert.match(planText, /Targets: kick 4, snare 2/);

  const panel = readFileSync(new URL('../src/ui/ai-assistant-panel.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles/ai-assistant.css', import.meta.url), 'utf8');
  assert.match(panel, /createElement\('details'/);
  assert.match(panel, /text: 'Style research'/);
  assert.match(panel, /text: 'Execution plan'/);
  assert.match(panel, /id: 'aiResearchDetails'/);
  assert.match(panel, /id: 'aiPlanDetails'/);
  assert.match(panel, /this\.researchBody\.textContent = formatResearchBriefText/);
  assert.match(panel, /this\.planBody\.textContent = formatExecutionPlanText/);
  assert.match(panel, /onPhase: \(\{ phase, elapsedMs, research, plan, webSources, auditTrail \}/);
  assert.match(panel, /Researching style…/);
  assert.match(panel, /Planning pattern…/);
  assert.match(panel, /Composing…/);
  assert.match(css, /\.ai-phase-body \{[^}]*white-space: pre-line/);
  assert.match(css, /\.ai-phase-body \{[^}]*overflow-wrap: anywhere/);
  assert.match(css, /\.ai-phase-details\[hidden\]/);
});
