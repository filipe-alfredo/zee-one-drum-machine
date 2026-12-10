import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  AiAssistantError,
  AUDIT_MAX_CYCLES,
  AUDIT_TEMPERATURE,
  AUDIT_TOP_P,
  buildPatternAuditMetrics,
  createAiAssistantController,
  sanitizeAuditResponse,
  scorePatternForAudit,
} from '../src/app/ai-assistant-controller.js';
import { OllamaError } from '../src/ai/ollama-client.js';
import { buildAuditResponseSchema } from '../src/ai/pattern-response-schema.js';
import {
  formatAuditTrailText,
  formatPhaseStatus,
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

function researchResult() {
  return {
    text: JSON.stringify({
      genreInterpretation: 'Driving house groove with a steady pulse',
      bpmRange: { min: 118, max: 128 },
      grooveFeel: 'straight', density: 'medium', energy: 3,
      kickCharacter: 'four on the floor', snareCharacter: 'dry backbeat', hatsCharacter: 'offbeat open hats',
    }),
    doneReason: 'stop',
  };
}

function planResult() {
  return {
    text: JSON.stringify({
      bpm: 124, swing: 8, humanize: 6,
      density: 'medium', energy: 3, grooveFeel: 'straight',
      kickStyle: 'four_floor', snareStyle: 'backbeat',
      hatStyle: 'eighths', openHatStyle: 'offbeat',
      accents: ['open_hat_offbeat'], fill: 'none',
      targets: { kick: 4, snare: 2, hat_closed: 8, hat_open: 2 },
      rationale: 'Steady house pulse for the request',
    }),
    doneReason: 'stop',
  };
}

const BASE_TRACKS = {
  kick: [0, 4, 8, 12], snare: [4, 12],
  close_hat: [0, 2, 4, 6, 8, 10, 12, 14], open_hat: [2, 6],
};

function composeResult(overrides = {}) {
  return {
    text: JSON.stringify({
      bpm: 124, swing: 8, humanize: 6, timeSignature: '4/4', steps: 16,
      tracks: BASE_TRACKS,
      ...overrides,
    }),
    doneReason: 'stop',
  };
}

function auditResult(confidence, { issues = [], tracks = BASE_TRACKS, patternOverrides = {} } = {}) {
  return {
    text: JSON.stringify({
      confidence, issues,
      bpm: 124, swing: 8, humanize: 6, timeSignature: '4/4', steps: 16,
      tracks,
      ...patternOverrides,
    }),
    doneReason: 'stop',
  };
}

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

async function generateWith(client, extra = {}) {
  const controller = createAiAssistantController({ client, storage: storage() });
  return controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new', context: CONTEXT, ...extra,
  });
}

test('self-audit schema: confidence/issues plus the full pattern fields, exact echo', () => {
  const schema = buildAuditResponseSchema({
    timeSignature: '4/4', steps: 16, allowedTracks: CONTEXT.allowedTracks,
  });
  assert.deepEqual(schema.required, [
    'confidence', 'issues', 'bpm', 'swing', 'humanize', 'timeSignature', 'steps', 'tracks',
  ]);
  assert.deepEqual(schema.properties.confidence, { type: 'integer', minimum: 0, maximum: 100 });
  assert.equal(schema.properties.issues.maxItems, 5);
  assert.equal(schema.properties.issues.items.maxLength, 120);
  assert.deepEqual(schema.properties.timeSignature, { type: 'string', enum: ['4/4'] });
  assert.deepEqual(schema.properties.steps, { type: 'integer', enum: [16] });
  assert.deepEqual(Object.keys(schema.properties.tracks.properties), CONTEXT.allowedTracks);
});

test('sanitizeAuditResponse coerces/clamps confidence and sanitizes issues; envelope failures throw invalid_audit', () => {
  const ctx = { timeSignature: '4/4', steps: 16, allowedTracks: CONTEXT.allowedTracks };
  const ok = sanitizeAuditResponse({
    text: JSON.stringify({
      confidence: '150', issues: ['  a   b  ', 'x'.repeat(200), 7, '', 'c', 'd', 'e', 'f'],
      bpm: 124, swing: 8, humanize: 6, timeSignature: '4/4', steps: 16, tracks: BASE_TRACKS,
    }),
    doneReason: 'stop',
  }, ctx);
  assert.equal(ok.confidence, 100, 'confidence clamped to 100');
  assert.equal(ok.issues.length, 5, 'non-strings/empties dropped, capped at 5');
  assert.equal(ok.issues[0], 'a b');
  assert.equal(ok.issues[1].length, 120, 'issue truncated to 120 chars');
  assert.deepEqual(ok.revisedPattern.tracks, BASE_TRACKS);

  assert.throws(
    () => sanitizeAuditResponse({ text: '{"issues":[]}', doneReason: 'stop' }, ctx),
    error => error.code === 'invalid_audit',
  );
  assert.throws(
    () => sanitizeAuditResponse({ text: 'not json', doneReason: 'stop' }, ctx),
    error => error.code === 'invalid_audit',
  );

  const badRevision = sanitizeAuditResponse({
    text: JSON.stringify({
      confidence: 10, issues: ['out of range'],
      bpm: 124, swing: 8, humanize: 6, timeSignature: '4/4', steps: 16, tracks: { kick: [99] },
    }),
    doneReason: 'stop',
  }, ctx);
  assert.equal(badRevision.revised, null);
  assert.equal(badRevision.revisedErrorCode, 'index_out_of_range');
});

test('local score: empty beats, missing backbeat and plan divergences are deterministic penalties', () => {
  const plan = { bpm: 124, swing: 8, humanize: 6, targets: { kick: 4, snare: 2, hat_closed: 8, hat_open: 2 } };
  const ctx = { steps: 16, timeSignature: '4/4', allowedTracks: CONTEXT.allowedTracks, plan };
  const full = { bpm: 124, swing: 8, humanize: 6, tracks: BASE_TRACKS };
  const metrics = buildPatternAuditMetrics(full, ctx);
  assert.equal(metrics.totalHits, 16);
  assert.equal(metrics.emptyBeats, 0);
  assert.equal(metrics.hasBackbeatSnare, true);
  assert.deepEqual(metrics.planDivergences, []);
  assert.equal(scorePatternForAudit(full, ctx), 100);

  const sparseNoBackbeat = { bpm: 90, swing: 8, humanize: 6, tracks: { kick: [0] } };
  const sparseMetrics = buildPatternAuditMetrics(sparseNoBackbeat, ctx);
  assert.equal(sparseMetrics.emptyBeats, 3);
  assert.equal(sparseMetrics.backbeatPresent, false);
  // Divergences: bpm, kick (|1-4|>2), hat_closed (|0-8|>2); snare/hat_open within slack.
  assert.deepEqual(sparseMetrics.planDivergences, [
    'plan_divergence:bpm', 'plan_divergence:kick', 'plan_divergence:hat_closed',
  ]);
  // 100 - 3*15 (empty beats) - 20 (no backbeat) - 3*10 (divergences) = 5
  assert.equal(scorePatternForAudit(sparseNoBackbeat, ctx), 5);
});

test('high confidence on cycle 1: exactly one audit cycle, composed candidate intact, revision ignored', async () => {
  const differentRevision = { ...BASE_TRACKS, kick: [0, 8] };
  const client = sequenceClient([
    researchResult(), planResult(), composeResult(),
    auditResult(90, { issues: ['minor'], tracks: differentRevision }),
  ]);
  const phases = [];
  const result = await generateWith(client, { onPhase: event => phases.push(event) });

  assert.equal(client.calls.length, 4, 'research + plan + compose + 1 audit');
  assert.deepEqual(result.pattern.tracks, BASE_TRACKS, 'high confidence keeps the current candidate');
  assert.equal(result.auditTrail.length, 1);
  assert.deepEqual(result.auditTrail[0], {
    cycle: 1, confidence: 90, issues: ['minor'], accepted: false, reason: 'confidence_high',
  });

  const auditCall = client.calls[3];
  assert.equal(auditCall.temperature, AUDIT_TEMPERATURE);
  assert.equal(auditCall.topP, AUDIT_TOP_P);
  assert.equal(AUDIT_TEMPERATURE, 0.3);
  assert.equal(AUDIT_TOP_P, 0.9);
  assert.deepEqual(auditCall.format, buildAuditResponseSchema({
    timeSignature: '4/4', steps: 16, allowedTracks: CONTEXT.allowedTracks,
  }));
  assert.match(auditCall.system, /auditor/i);
  assert.match(auditCall.system, /confidence/i);
  assert.equal(new Set(client.calls.map(c => c.seed)).size, 4, 'fresh seed for the audit call too');

  const auditPayload = JSON.parse(auditCall.user);
  assert.equal(auditPayload.request, 'house beat');
  assert.equal(auditPayload.cycle, 1);
  assert.deepEqual(auditPayload.candidate.tracks, BASE_TRACKS);
  assert.equal(auditPayload.localMetrics.hasBackbeatSnare, true);
  assert.equal(auditPayload.localMetrics.emptyBeats, 0);
  assert.deepEqual(auditPayload.localMetrics.hitsByRole, { kick: 4, snare: 2, hat_closed: 8, hat_open: 2 });
  assert.equal(auditPayload.localMetrics.localScore, 100);
  assert.deepEqual(auditPayload.approvedPlan.targets, { kick: 4, snare: 2, hat_closed: 8, hat_open: 2 });
  assert.ok(phases.some(e => e.phase === 'auditing' && e.auditTrail.length === 1));
});

test('low confidence: valid revision accepted, second audit high stops (2 cycles total)', async () => {
  const revisedTracks = { ...BASE_TRACKS, open_hat: [6, 14] };
  const client = sequenceClient([
    researchResult(), planResult(), composeResult(),
    auditResult(40, { issues: ['open hat placement'], tracks: revisedTracks }),
    auditResult(85, { tracks: BASE_TRACKS }),
  ]);
  const phases = [];
  const result = await generateWith(client, { onPhase: event => phases.push(event) });

  assert.equal(client.calls.length, 5, 'research + plan + compose + 2 audits');
  assert.deepEqual(result.pattern.tracks, revisedTracks, 'accepted revision becomes the candidate');
  assert.equal(result.auditTrail.length, 2);
  assert.deepEqual(result.auditTrail[0], {
    cycle: 1, confidence: 40, issues: ['open hat placement'], accepted: true, reason: 'revised_accepted',
  });
  assert.equal(result.auditTrail[1].cycle, 2);
  assert.equal(result.auditTrail[1].accepted, false);
  assert.equal(result.auditTrail[1].reason, 'confidence_high');
  // The second audit received the revised candidate.
  assert.deepEqual(JSON.parse(client.calls[4].user).candidate.tracks, revisedTracks);
  assert.ok(phases.some(e => e.phase === 'auditing'));
  assert.ok(phases.some(e => e.phase === 'revising'));
});

test('always low confidence: exactly 3 audit cycles (hard cap), best candidate kept with exhausted warning', async () => {
  assert.equal(AUDIT_MAX_CYCLES, 3);
  const rev1 = { ...BASE_TRACKS, open_hat: [6, 14] };
  const rev2 = { ...BASE_TRACKS, open_hat: [14] };
  const rev3 = { ...BASE_TRACKS, open_hat: [14], close_hat: [0, 2, 4, 6, 8, 10, 12, 14, 15] };
  const client = sequenceClient([
    researchResult(), planResult(), composeResult(),
    auditResult(30, { issues: ['a'], tracks: rev1 }),
    auditResult(50, { issues: ['b'], tracks: rev2 }),
    auditResult(60, { issues: ['c'], tracks: rev3 }),
    // No 7th reply: a 4th audit cycle would read undefined and fail this test.
  ]);
  const result = await generateWith(client);

  assert.equal(client.calls.length, 6, '3 pipeline calls + exactly 3 audit cycles, never more');
  assert.equal(result.auditTrail.length, 3);
  assert.deepEqual(result.auditTrail.map(e => e.accepted), [true, true, true]);
  assert.equal(result.auditTrail[2].reason, 'audit_cycles_exhausted');
  assert.ok(result.warnings.includes('audit_cycles_exhausted'));
  assert.deepEqual(result.pattern.tracks, rev3, 'the last accepted revision is the best candidate');
});

test('low confidence with invalid revision: current candidate kept, one cycle, audit_invalid warning', async () => {
  const client = sequenceClient([
    researchResult(), planResult(), composeResult(),
    auditResult(20, { issues: ['broken'], tracks: { kick: [99] } }),
  ]);
  const result = await generateWith(client);

  assert.equal(client.calls.length, 4, 'stops after the invalid revision, no extra cycles');
  assert.deepEqual(result.pattern.tracks, BASE_TRACKS);
  assert.equal(result.auditTrail.length, 1);
  assert.equal(result.auditTrail[0].accepted, false);
  assert.equal(result.auditTrail[0].reason, 'revised_invalid');
  assert.ok(result.warnings.includes('audit_invalid'));
});

test('low confidence with worse revision (local score): current candidate kept and stops', async () => {
  const client = sequenceClient([
    researchResult(), planResult(), composeResult(),
    auditResult(20, { issues: ['sparser'], tracks: { kick: [0] } }),
  ]);
  const result = await generateWith(client);

  assert.equal(client.calls.length, 4);
  assert.deepEqual(result.pattern.tracks, BASE_TRACKS);
  assert.equal(result.auditTrail[0].reason, 'revised_worse');
  assert.equal(result.auditTrail[0].accepted, false);
  assert.ok(result.warnings.includes('audit_revised_worse'));
});

test('audit transport failure keeps the candidate with audit_unavailable:<code>', async () => {
  const client = sequenceClient([
    researchResult(), planResult(), composeResult(),
    new OllamaError('network_error', 'down'),
  ]);
  const result = await generateWith(client);

  assert.equal(client.calls.length, 4);
  assert.deepEqual(result.pattern.tracks, BASE_TRACKS);
  assert.ok(result.warnings.includes('audit_unavailable:connection_failed'));
  assert.equal(result.auditTrail.length, 1);
  assert.equal(result.auditTrail[0].confidence, null);
  assert.equal(result.auditTrail[0].reason, 'audit_unavailable:connection_failed');
});

test('invalid audit JSON keeps the candidate with audit_invalid and stops', async () => {
  const client = sequenceClient([
    researchResult(), planResult(), composeResult(),
    { text: 'not json at all', doneReason: 'stop' },
  ]);
  const result = await generateWith(client);

  assert.equal(client.calls.length, 4);
  assert.deepEqual(result.pattern.tracks, BASE_TRACKS);
  assert.ok(result.warnings.includes('audit_invalid'));
  assert.equal(result.auditTrail[0].reason, 'audit_invalid');
  assert.equal(result.auditTrail[0].accepted, false);
});

test('abort during the audit propagates as aborted with no new preview candidate', async () => {
  const abort = new AbortController();
  const calls = [];
  const replies = [researchResult(), planResult(), composeResult()];
  const client = {
    async listModels() { return ['gemma3:1b']; },
    async chat(args) {
      calls.push(args);
      if (calls.length <= replies.length) return replies[calls.length - 1];
      abort.abort();
      throw new OllamaError('aborted', 'cancelled');
    },
  };
  const controller = createAiAssistantController({ client, storage: storage() });
  await assert.rejects(controller.generate({
    config: { model: 'gemma3:1b' }, prompt: 'house beat', mode: 'new',
    context: CONTEXT, signal: abort.signal,
  }), error => {
    assert.ok(error instanceof AiAssistantError);
    assert.equal(error.code, 'aborted');
    return true;
  });
  assert.equal(calls.length, 4, 'pipeline + the aborted audit call, nothing after');
});

test('audit runs after the structural compose repair and the repair does not consume audit cycles', async () => {
  const badCompose = { text: '{"bpm":124,"swing":8,"humanize":6,"timeSignature":"4/4","steps":32,"tracks":{"kick":[0]}}', doneReason: 'stop' };
  const client = sequenceClient([
    researchResult(), planResult(), badCompose, composeResult(), auditResult(95),
  ]);
  const phases = [];
  const result = await generateWith(client, { onPhase: event => phases.push(event) });

  assert.equal(result.repaired, true, 'structural repair still flagged');
  assert.equal(client.calls.length, 5, 'research + plan + compose + repair + 1 audit');
  assert.equal(result.auditTrail.length, 1);
  assert.equal(result.auditTrail[0].reason, 'confidence_high');
  assert.ok(phases.some(e => e.phase === 'repairing'));
  assert.deepEqual(result.pattern.tracks, BASE_TRACKS);
});

test('hybrid models get think:false on the audit call too', async () => {
  const client = sequenceClient([
    researchResult(), planResult(), composeResult(), auditResult(90),
  ]);
  const controller = createAiAssistantController({ client, storage: storage() });
  await controller.generate({
    config: { model: 'qwen3:4b' }, prompt: 'house beat', mode: 'new', context: CONTEXT,
  });
  assert.equal(client.calls.length, 4);
  assert.ok(client.calls.every(c => c.think === false));
});

test('panel: Self-audit section, phase texts and trail formatting', () => {
  assert.equal(formatPhaseStatus('auditing', 4, 0), 'Auditing pattern… (4s)');
  assert.equal(formatPhaseStatus('revising', 6, 120), 'Revising pattern… (6s · 120 characters received)');

  const text = formatAuditTrailText([
    { cycle: 1, confidence: 40, issues: ['weak groove', 'missing backbeat'], accepted: true, reason: 'revised_accepted' },
    { cycle: 2, confidence: 85, issues: [], accepted: false, reason: 'confidence_high' },
    { cycle: 3, confidence: 55, issues: ['still thin'], accepted: true, reason: 'audit_cycles_exhausted' },
  ]);
  assert.match(text, /Cycle 1: confidence 40 · revised accepted/);
  assert.match(text, /Issues: weak groove; missing backbeat/);
  assert.match(text, /Cycle 2: confidence 85 · kept current/);
  assert.match(text, /Cycle 3: confidence 55 · stopped at cycle cap/);
  assert.equal(formatAuditTrailText([]), 'No self-audit recorded.');
  assert.equal(formatAuditTrailText(null), 'No self-audit recorded.');

  const panel = readFileSync(new URL('../src/ui/ai-assistant-panel.js', import.meta.url), 'utf8');
  assert.match(panel, /text: 'Self-audit'/);
  assert.match(panel, /id: 'aiAuditDetails'/);
  assert.match(panel, /id: 'aiAuditBody'/);
  assert.match(panel, /this\.auditBody\.textContent = formatAuditTrailText/);
  assert.match(panel, /this\.auditDetails\.open = Boolean\(this\.auditTrail\)/);
  assert.match(panel, /onPhase: \(\{ phase, elapsedMs, research, plan, webSources, auditTrail \}/);
  assert.match(panel, /Auditing pattern…/);
  assert.match(panel, /Revising pattern…/);
  assert.match(panel, /if \(result\.auditTrail !== undefined\) this\.setAuditTrail\(result\.auditTrail\)/);
});
