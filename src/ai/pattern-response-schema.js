/**
 * Formal JSON Schema for pattern-generation responses (Ollama `format`).
 *
 * This is the machine-enforced twin of the textual contract in the
 * system prompt: steps/timeSignature are locked to the context, only
 * allowed tracks may appear, and indices are bounded to `0..steps-1`.
 * It is a model-side restriction only — `pattern-response-validator.js`
 * remains the final enforcement after the response comes back.
 *
 * Context validation mirrors the validator's `normalizeContext` rules
 * (steps integer 1..128, non-empty timeSignature, safe non-empty allowed
 * track ids defaulting to the full instrument catalog) and failures
 * throw `PatternResponseSchemaError` (a `PatternValidationError` with
 * code `invalid_context`, so existing error handling keeps working).
 */
import { ALL_INSTRUMENT_IDS } from '../kits/instruments.js';
import {
  GROOVE_FEELS,
  INTENT_ACCENTS,
  INTENT_DENSITIES,
  INTENT_ENERGY_MAX,
  INTENT_ENERGY_MIN,
  INTENT_FILLS,
  INTENT_GENRES,
  INTENT_HAT_STYLES,
  INTENT_KICK_STYLES,
  INTENT_SNARE_STYLES,
  PLAN_MAX_RATIONALE,
  PatternValidationError,
  RESEARCH_MAX_CHARACTER,
  RESEARCH_MAX_GENRE_INTERPRETATION,
} from './pattern-response-validator.js';

export {
  GROOVE_FEELS,
  INTENT_ACCENTS,
  INTENT_DENSITIES,
  INTENT_ENERGY_MAX,
  INTENT_ENERGY_MIN,
  INTENT_FILLS,
  INTENT_GENRES,
  INTENT_HAT_STYLES,
  INTENT_KICK_STYLES,
  INTENT_SNARE_STYLES,
  PLAN_MAX_RATIONALE,
  RESEARCH_MAX_CHARACTER,
  RESEARCH_MAX_GENRE_INTERPRETATION,
};

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export class PatternResponseSchemaError extends PatternValidationError {
  constructor(message) {
    super('invalid_context', message);
    this.name = 'PatternResponseSchemaError';
  }
}

function fail(message) {
  throw new PatternResponseSchemaError(message);
}

function isPlainContext(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeContext(context) {
  if (!isPlainContext(context)) {
    fail('A pattern response schema context is required.');
  }
  const { timeSignature, steps } = context;
  if (typeof timeSignature !== 'string' || !timeSignature.trim()) {
    fail('Context timeSignature must be a non-empty string.');
  }
  if (!Number.isInteger(steps) || steps < 1 || steps > 128) {
    fail('Context steps must be an integer between 1 and 128.');
  }
  const rawAllowed = context.allowedTracks === undefined ? ALL_INSTRUMENT_IDS : context.allowedTracks;
  if (!Array.isArray(rawAllowed) || rawAllowed.length === 0) {
    fail('Context allowedTracks must be a non-empty array.');
  }
  const allowedTracks = [];
  const seen = new Set();
  for (const id of rawAllowed) {
    if (typeof id !== 'string' || !id.trim() || DANGEROUS_KEYS.has(id)) {
      fail('Context allowedTracks must contain safe non-empty string ids.');
    }
    if (!seen.has(id)) {
      seen.add(id);
      allowedTracks.push(id);
    }
  }
  return { timeSignature, steps, allowedTracks };
}

/**
 * Build the JSON Schema object to send as Ollama's `format` field for a
 * pattern-generation (or repair) chat call in the given context.
 */
export function buildPatternResponseSchema(context) {
  const { timeSignature, steps, allowedTracks } = sanitizeContext(context);
  const trackSchema = () => ({
    type: 'array',
    items: { type: 'integer', minimum: 0, maximum: steps - 1 },
    uniqueItems: true,
    maxItems: steps,
  });
  const tracksProperties = {};
  for (const id of allowedTracks) {
    tracksProperties[id] = trackSchema();
  }
  return {
    type: 'object',
    additionalProperties: false,
    required: ['bpm', 'swing', 'humanize', 'timeSignature', 'steps', 'tracks'],
    properties: {
      bpm: { type: 'integer', minimum: 40, maximum: 240 },
      swing: { type: 'integer', minimum: 0, maximum: 60 },
      humanize: { type: 'integer', minimum: 0, maximum: 100 },
      timeSignature: { type: 'string', enum: [timeSignature] },
      steps: { type: 'integer', enum: [steps] },
      tracks: {
        type: 'object',
        additionalProperties: false,
        properties: tracksProperties,
      },
    },
  };
}

/**
 * Build the formal JSON Schema for intent-mode responses (explicit
 * `intent` override only; auto mode composes indices directly):
 * the model proposes only `{bpm, swing, humanize, intent}` with closed
 * enums; the local generator expands the intent into a validated pattern.
 * `validateIntentResponse` (pattern-response-validator.js) remains the
 * final enforcement. The optional context argument is accepted for call
 * symmetry with `buildPatternResponseSchema` and ignored (intent does not
 * depend on steps/allowed tracks).
 */
export function buildPatternIntentSchema() {
  const enumSchema = values => ({ type: 'string', enum: [...values] });
  return {
    type: 'object',
    additionalProperties: false,
    required: ['bpm', 'swing', 'humanize', 'intent'],
    properties: {
      bpm: { type: 'integer', minimum: 40, maximum: 240 },
      swing: { type: 'integer', minimum: 0, maximum: 60 },
      humanize: { type: 'integer', minimum: 0, maximum: 100 },
      intent: {
        type: 'object',
        additionalProperties: false,
        required: [
          'genre', 'density', 'kickStyle', 'hatStyle', 'snareStyle', 'accents', 'fill', 'energy',
        ],
        properties: {
          genre: enumSchema(INTENT_GENRES),
          density: enumSchema(INTENT_DENSITIES),
          kickStyle: enumSchema(INTENT_KICK_STYLES),
          hatStyle: enumSchema(INTENT_HAT_STYLES),
          snareStyle: enumSchema(INTENT_SNARE_STYLES),
          accents: {
            type: 'array',
            items: { type: 'string', enum: [...INTENT_ACCENTS] },
            uniqueItems: true,
            maxItems: INTENT_ACCENTS.length,
          },
          fill: enumSchema(INTENT_FILLS),
          energy: { type: 'integer', minimum: INTENT_ENERGY_MIN, maximum: INTENT_ENERGY_MAX },
        },
      },
    },
  };
}
export const buildIntentResponseSchema = buildPatternIntentSchema;
export const buildIntentSchema = buildPatternIntentSchema;

function stringEnumSchema(values) {
  return { type: 'string', enum: [...values] };
}

/**
 * Formal JSON Schema for the Research phase of planned mode: a short style
 * brief recalled from the model's own knowledge (no web research). The
 * sanitizer in pattern-response-validator.js (lengths, URL discard, enums)
 * remains the final enforcement.
 */
export function buildResearchBriefSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'genreInterpretation', 'bpmRange', 'grooveFeel', 'density', 'energy',
      'kickCharacter', 'snareCharacter', 'hatsCharacter',
    ],
    properties: {
      genreInterpretation: { type: 'string', maxLength: RESEARCH_MAX_GENRE_INTERPRETATION },
      bpmRange: {
        type: 'object',
        additionalProperties: false,
        required: ['min', 'max'],
        properties: {
          min: { type: 'integer', minimum: 40, maximum: 240 },
          max: { type: 'integer', minimum: 40, maximum: 240 },
        },
      },
      grooveFeel: stringEnumSchema(GROOVE_FEELS),
      density: stringEnumSchema(INTENT_DENSITIES),
      energy: { type: 'integer', minimum: INTENT_ENERGY_MIN, maximum: INTENT_ENERGY_MAX },
      kickCharacter: { type: 'string', maxLength: RESEARCH_MAX_CHARACTER },
      snareCharacter: { type: 'string', maxLength: RESEARCH_MAX_CHARACTER },
      hatsCharacter: { type: 'string', maxLength: RESEARCH_MAX_CHARACTER },
    },
  };
}
export const buildStyleResearchSchema = buildResearchBriefSchema;
export const buildResearchSchema = buildResearchBriefSchema;

/**
 * Formal JSON Schema for the Plan phase of planned mode: a structured
 * execution plan (settings proposal, per-role styles, accents/fill, hit
 * targets, short UI-only rationale). `sanitizeExecutionPlan` stays the
 * tolerant final enforcement; only the structured fields (never the
 * rationale) are forwarded to Compose as `approvedPlan`.
 */
export function buildExecutionPlanSchema() {
  const targetInteger = { type: 'integer', minimum: 0, maximum: 128 };
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'bpm', 'swing', 'humanize', 'density', 'energy', 'grooveFeel',
      'kickStyle', 'snareStyle', 'hatStyle', 'openHatStyle', 'accents', 'fill', 'targets', 'rationale',
    ],
    properties: {
      bpm: { type: 'integer', minimum: 40, maximum: 240 },
      swing: { type: 'integer', minimum: 0, maximum: 60 },
      humanize: { type: 'integer', minimum: 0, maximum: 100 },
      density: stringEnumSchema(INTENT_DENSITIES),
      energy: { type: 'integer', minimum: INTENT_ENERGY_MIN, maximum: INTENT_ENERGY_MAX },
      grooveFeel: stringEnumSchema(GROOVE_FEELS),
      kickStyle: stringEnumSchema(INTENT_KICK_STYLES),
      snareStyle: stringEnumSchema(INTENT_SNARE_STYLES),
      hatStyle: stringEnumSchema(INTENT_HAT_STYLES),
      openHatStyle: stringEnumSchema(INTENT_HAT_STYLES),
      accents: {
        type: 'array',
        items: { type: 'string', enum: [...INTENT_ACCENTS] },
        uniqueItems: true,
        maxItems: INTENT_ACCENTS.length,
      },
      fill: stringEnumSchema(INTENT_FILLS),
      targets: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kick: targetInteger,
          snare: targetInteger,
          hat_closed: targetInteger,
          hat_open: targetInteger,
          tom: targetInteger,
          crash: targetInteger,
          ride: targetInteger,
          perc: targetInteger,
          clap: targetInteger,
        },
      },
      rationale: { type: 'string', maxLength: PLAN_MAX_RATIONALE },
    },
  };
}
export const buildPatternPlanSchema = buildExecutionPlanSchema;
export const buildPlanSchema = buildExecutionPlanSchema;

/**
 * Formal JSON Schema for one self-audit cycle (planned mode): the auditor
 * returns `{confidence, issues}` plus the complete revised pattern fields.
 * `sanitizeAuditResponse` + `validatePatternResponse` remain the final
 * enforcement; this schema only restricts the model-side shape (exact
 * timeSignature/steps echo, allowed track keys, bounded indices).
 */
export function buildAuditResponseSchema(context) {
  const { timeSignature, steps, allowedTracks } = sanitizeContext(context);
  const patternSchema = buildPatternResponseSchema({ timeSignature, steps, allowedTracks });
  return {
    type: 'object',
    additionalProperties: false,
    required: ['confidence', 'issues', 'bpm', 'swing', 'humanize', 'timeSignature', 'steps', 'tracks'],
    properties: {
      confidence: { type: 'integer', minimum: 0, maximum: 100 },
      issues: {
        type: 'array',
        items: { type: 'string', maxLength: 120 },
        maxItems: 5,
      },
      bpm: patternSchema.properties.bpm,
      swing: patternSchema.properties.swing,
      humanize: patternSchema.properties.humanize,
      timeSignature: patternSchema.properties.timeSignature,
      steps: patternSchema.properties.steps,
      tracks: patternSchema.properties.tracks,
    },
  };
}
export const buildPatternAuditSchema = buildAuditResponseSchema;
export const buildSelfAuditSchema = buildAuditResponseSchema;
