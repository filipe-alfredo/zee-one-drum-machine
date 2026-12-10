import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildIntentResponseSchema,
  buildPatternIntentSchema,
  buildPatternResponseSchema,
  INTENT_GENRES,
  PatternResponseSchemaError,
} from '../src/ai/pattern-response-schema.js';
import {
  PatternValidationError,
  validateIntentResponse,
} from '../src/ai/pattern-response-validator.js';
import { ALL_INSTRUMENT_IDS } from '../src/kits/instruments.js';

const CTX = { timeSignature: '4/4', steps: 16, allowedTracks: ['kick', 'snare', 'close_hat'] };

test('schema locks steps/timeSignature and bounds bpm/swing/humanize', () => {
  const schema = buildPatternResponseSchema(CTX);
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['bpm', 'swing', 'humanize', 'timeSignature', 'steps', 'tracks']);
  assert.deepEqual(schema.properties.bpm, { type: 'integer', minimum: 40, maximum: 240 });
  assert.deepEqual(schema.properties.swing, { type: 'integer', minimum: 0, maximum: 60 });
  assert.deepEqual(schema.properties.humanize, { type: 'integer', minimum: 0, maximum: 100 });
  assert.deepEqual(schema.properties.timeSignature, { type: 'string', enum: ['4/4'] });
  assert.deepEqual(schema.properties.steps, { type: 'integer', enum: [16] });
  assert.deepEqual(Object.keys(schema.properties).sort(),
    ['bpm', 'humanize', 'steps', 'swing', 'timeSignature', 'tracks']);
});

test('schema only allows the permitted tracks, with indices capped at steps-1', () => {
  const schema = buildPatternResponseSchema(CTX);
  assert.equal(schema.properties.tracks.type, 'object');
  assert.equal(schema.properties.tracks.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties.tracks.properties), ['kick', 'snare', 'close_hat']);
  for (const id of CTX.allowedTracks) {
    assert.deepEqual(schema.properties.tracks.properties[id], {
      type: 'array',
      items: { type: 'integer', minimum: 0, maximum: 15 },
      uniqueItems: true,
      maxItems: 16,
    });
  }
  // A different context moves every lock together.
  const other = buildPatternResponseSchema({ timeSignature: '3/4', steps: 12, allowedTracks: ['kick'] });
  assert.deepEqual(other.properties.timeSignature.enum, ['3/4']);
  assert.deepEqual(other.properties.steps.enum, [12]);
  assert.deepEqual(Object.keys(other.properties.tracks.properties), ['kick']);
  assert.equal(other.properties.tracks.properties.kick.items.maximum, 11);
  assert.equal(other.properties.tracks.properties.kick.maxItems, 12);
});

test('schema defaults allowedTracks to the full catalog and dedupes ids', () => {
  const schema = buildPatternResponseSchema({ timeSignature: '6/8', steps: 24 });
  assert.deepEqual(Object.keys(schema.properties.tracks.properties), [...ALL_INSTRUMENT_IDS]);
  const dup = buildPatternResponseSchema({ ...CTX, allowedTracks: ['kick', 'kick', 'snare'] });
  assert.deepEqual(Object.keys(dup.properties.tracks.properties), ['kick', 'snare']);
});

test('intent schema locks the closed intent enums and energy range', () => {
  const schema = buildPatternIntentSchema();
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['bpm', 'swing', 'humanize', 'intent']);
  assert.deepEqual(schema.properties.intent.required, [
    'genre', 'density', 'kickStyle', 'hatStyle', 'snareStyle', 'accents', 'fill', 'energy',
  ]);
  const props = schema.properties.intent.properties;
  assert.deepEqual(props.genre.enum, [...INTENT_GENRES]);
  assert.deepEqual(props.density.enum, ['low', 'medium', 'high']);
  assert.deepEqual(props.kickStyle.enum, ['four_floor', 'double_eighths', 'gallop', 'sparse', 'syncopated', 'blast']);
  assert.deepEqual(props.hatStyle.enum, ['eighths', 'sixteenths', 'offbeat', 'sparse']);
  assert.deepEqual(props.snareStyle.enum, ['backbeat', 'half_time', 'blast', 'none']);
  assert.deepEqual(props.accents.items.enum, ['crash_downbeat', 'tom_fill_last_beat', 'open_hat_offbeat']);
  assert.deepEqual(props.fill.enum, ['none', 'last_beat_pickup', 'tom_fill', 'blast']);
  assert.deepEqual(props.energy, { type: 'integer', minimum: 1, maximum: 5 });
  assert.deepEqual(buildIntentResponseSchema(), schema);
  assert.deepEqual(JSON.parse(JSON.stringify(schema)), schema);
});

test('intent validator accepts a valid intent and rejects out-of-list enums repairably', () => {
  const valid = validateIntentResponse(JSON.stringify({
    bpm: 180, swing: 0, humanize: 5,
    intent: {
      genre: 'metal', density: 'high', kickStyle: 'gallop', hatStyle: 'sixteenths',
      snareStyle: 'backbeat', accents: ['crash_downbeat'], fill: 'blast', energy: 5,
    },
  }), { bpm: 120, swing: 0, humanize: 0 });
  assert.equal(valid.intent.genre, 'metal');
  assert.equal(valid.bpm, 180);

  const badIntents = [
    { genre: 'jazz' },
    { density: 'extreme' },
    { kickStyle: 'banana' },
    { hatStyle: 'swung' },
    { snareStyle: 'loud' },
    { fill: 'everything' },
    { accents: ['sparkle'] },
    { energy: 9 },
    { energy: 0 },
  ];
  for (const patch of badIntents) {
    const intent = {
      genre: 'metal', density: 'high', kickStyle: 'gallop', hatStyle: 'sixteenths',
      snareStyle: 'backbeat', accents: [], fill: 'none', energy: 3,
      ...patch,
    };
    assert.throws(
      () => validateIntentResponse(JSON.stringify({ bpm: 180, swing: 0, humanize: 0, intent })),
      error => error instanceof PatternValidationError && error.code === 'invalid_intent',
      `expected invalid_intent for ${JSON.stringify(patch)}`,
    );
  }
});

test('schema is JSON-serializable plain data', () => {
  const schema = buildPatternResponseSchema(CTX);
  assert.deepEqual(JSON.parse(JSON.stringify(schema)), schema);
});

test('invalid context throws a typed invalid_context error', () => {
  const badContexts = [
    undefined,
    null,
    'ctx',
    [],
    {},
    { steps: 16, allowedTracks: ['kick'] },
    { timeSignature: '', steps: 16, allowedTracks: ['kick'] },
    { timeSignature: '   ', steps: 16, allowedTracks: ['kick'] },
    { timeSignature: 44, steps: 16, allowedTracks: ['kick'] },
    { timeSignature: '4/4', allowedTracks: ['kick'] },
    { timeSignature: '4/4', steps: 0, allowedTracks: ['kick'] },
    { timeSignature: '4/4', steps: -4, allowedTracks: ['kick'] },
    { timeSignature: '4/4', steps: 1.5, allowedTracks: ['kick'] },
    { timeSignature: '4/4', steps: '16', allowedTracks: ['kick'] },
    { timeSignature: '4/4', steps: 129, allowedTracks: ['kick'] },
    { timeSignature: '4/4', steps: 16, allowedTracks: [] },
    { timeSignature: '4/4', steps: 16, allowedTracks: null },
    { timeSignature: '4/4', steps: 16, allowedTracks: 'kick' },
    { timeSignature: '4/4', steps: 16, allowedTracks: [''] },
    { timeSignature: '4/4', steps: 16, allowedTracks: [42] },
    { timeSignature: '4/4', steps: 16, allowedTracks: ['__proto__'] },
    { timeSignature: '4/4', steps: 16, allowedTracks: ['kick', 'constructor'] },
  ];
  for (const ctx of badContexts) {
    assert.throws(
      () => buildPatternResponseSchema(ctx),
      (error) => error instanceof PatternResponseSchemaError
        && error instanceof PatternValidationError
        && error.code === 'invalid_context',
      `expected invalid_context for ${JSON.stringify(ctx)}`,
    );
  }
});
