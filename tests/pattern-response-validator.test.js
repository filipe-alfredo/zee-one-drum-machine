import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PatternValidationError,
  validatePatternResponse,
} from '../src/ai/pattern-response-validator.js';

const CONTEXT = { timeSignature: '4/4', steps: 16, allowedTracks: ['kick', 'snare', 'close_hat'] };

function validResponse(overrides = {}) {
  return JSON.stringify({
    bpm: 124,
    swing: 10,
    humanize: 5,
    timeSignature: '4/4',
    steps: 16,
    tracks: { kick: [0, 4, 8, 12], snare: [4, 12] },
    ...overrides,
  });
}

function assertCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof PatternValidationError, `expected PatternValidationError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

test('valid sparse response passes, with dedupe + sort of indices', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({ tracks: { kick: [12, 0, 4, 4, 8], close_hat: [], snare: [12, 4] } }),
    CONTEXT,
  );
  assert.deepEqual(pattern, {
    bpm: 124,
    swing: 10,
    humanize: 5,
    timeSignature: '4/4',
    steps: 16,
    tracks: { kick: [0, 4, 8, 12], snare: [4, 12] },
  });
  assert.deepEqual(warnings, []);
});

test('Markdown-fenced response (gemma3:1b style) is accepted via the single fallback', () => {
  const inner = validResponse();
  for (const fenced of [`\`\`\`json\n${inner}\n\`\`\``, `\`\`\`\n${inner}\n\`\`\``, `  \`\`\`json\n${inner}\n\`\`\`  `]) {
    const { pattern } = validatePatternResponse(fenced, CONTEXT);
    assert.deepEqual(pattern.tracks.kick, [0, 4, 8, 12]);
  }
});

test('prose around the JSON is rejected — no regex extraction', () => {
  assertCode(() => validatePatternResponse(`Here is your pattern: ${validResponse()}`, CONTEXT), 'invalid_json');
  assertCode(() => validatePatternResponse(`${validResponse()} hope that helps`, CONTEXT), 'invalid_json');
  assertCode(() => validatePatternResponse(`\`\`\`json\n${validResponse()}\n\`\`\`\nDone!`, CONTEXT), 'invalid_json');
  assertCode(() => validatePatternResponse('not json at all', CONTEXT), 'invalid_json');
  assertCode(() => validatePatternResponse('[1,2,3]', CONTEXT), 'invalid_shape');
  assertCode(() => validatePatternResponse('null', CONTEXT), 'invalid_shape');
});

test('steps and timeSignature must echo the context exactly', () => {
  assertCode(() => validatePatternResponse(validResponse({ steps: 32 }), CONTEXT), 'steps_mismatch');
  assertCode(() => validatePatternResponse(validResponse({ steps: '16' }), CONTEXT), 'steps_mismatch');
  assertCode(() => validatePatternResponse(validResponse({ timeSignature: '3/4' }), CONTEXT), 'time_signature_mismatch');
});

test('numerically coercible out-of-range indices still reject the whole response', () => {
  assertCode(() => validatePatternResponse(validResponse({ tracks: { kick: [16] } }), CONTEXT), 'index_out_of_range');
  assertCode(() => validatePatternResponse(validResponse({ tracks: { kick: [-1] } }), CONTEXT), 'index_out_of_range');
  // Same rejection when the out-of-range value arrives in a coerced form.
  assertCode(() => validatePatternResponse(validResponse({ tracks: { kick: ['16'] } }), CONTEXT), 'index_out_of_range');
  assertCode(() => validatePatternResponse(validResponse({ tracks: { kick: '16' } }), CONTEXT), 'index_out_of_range');
  assertCode(() => validatePatternResponse(validResponse({ tracks: { kick: 16 } }), CONTEXT), 'index_out_of_range');
  assertCode(() => validatePatternResponse(validResponse({ tracks: { kick: { steps: [16] } } }), CONTEXT), 'index_out_of_range');
});

test('unrecoverable tracks containers still reject with invalid_tracks', () => {
  // Array of bare numbers carries no ids to map to tracks.
  assertCode(() => validatePatternResponse(validResponse({ tracks: [0, 4] }), CONTEXT), 'invalid_tracks');
  // A tracks string must be JSON of an object (trimmed, starting with `{`).
  assertCode(() => validatePatternResponse(validResponse({ tracks: 'kick:[0,4]' }), CONTEXT), 'invalid_tracks');
  assertCode(() => validatePatternResponse(validResponse({ tracks: '{"kick":[0,' }), CONTEXT), 'invalid_tracks');
  assertCode(() => validatePatternResponse(validResponse({ tracks: null }), CONTEXT), 'invalid_tracks');
});

test('tracks as an array of entries is converted to a map, merging duplicates', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({
      tracks: [
        { id: 'kick', steps: [0, 8] },
        { track: 'kick', hits: [4] },
        { instrument: 'snare', activeSteps: [12, 4] },
        { name: 'close_hat', indices: [2] },
      ],
    }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0, 4, 8], snare: [4, 12], close_hat: [2] });
  assert.deepEqual(warnings, ['coerced:tracks']);
});

test('tracks as a JSON-object string is parsed defensively', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({ tracks: '  {"kick":[0,4],"snare":[4]}  ' }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0, 4], snare: [4] });
  assert.deepEqual(warnings, ['coerced:tracks']);
});

test('non-array track values are coerced: separated string, single number, {steps} object', () => {
  const fromString = validatePatternResponse(
    validResponse({ tracks: { kick: '0, 4;8 12', snare: [4] } }),
    CONTEXT,
  );
  assert.deepEqual(fromString.pattern.tracks, { kick: [0, 4, 8, 12], snare: [4] });
  assert.deepEqual(fromString.warnings, ['coerced_track:kick']);

  const fromNumber = validatePatternResponse(
    validResponse({ tracks: { kick: 8, snare: [4] } }),
    CONTEXT,
  );
  assert.deepEqual(fromNumber.pattern.tracks, { kick: [8], snare: [4] });
  assert.deepEqual(fromNumber.warnings, ['coerced_track:kick']);

  const fromObject = validatePatternResponse(
    validResponse({ tracks: { kick: { steps: [12, 0, 0] }, snare: [4] } }),
    CONTEXT,
  );
  assert.deepEqual(fromObject.pattern.tracks, { kick: [0, 12], snare: [4] });
  assert.deepEqual(fromObject.warnings, ['coerced_track:kick']);
});

test('integer strings inside an array are coerced per track, not rejected', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({ tracks: { kick: ['12', '0', 4], snare: [4] } }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0, 4, 12], snare: [4] });
  assert.deepEqual(warnings, ['coerced_track:kick']);
});

test('a track with non-coercible values is discarded, not fatal to the pattern', () => {
  // Bool element inside the array: only that track is dropped.
  const boolElement = validatePatternResponse(
    validResponse({ tracks: { kick: [0, true], snare: [4, 12] } }),
    CONTEXT,
  );
  assert.deepEqual(boolElement.pattern.tracks, { snare: [4, 12] });
  assert.deepEqual(boolElement.warnings, ['discarded_track:kick']);

  // Non-integer float, embedded object, non-numeric tokens, bare bool/null
  // and an object without a recognised step list discard their track too.
  // (`{pattern:[…]}` is no longer bad: `pattern` is a recognised step alias.)
  for (const badValue of [1.5, [1.5], [{ step: 0 }], 'boom', '0, boom', true, null, { unknown: [0] }]) {
    const { pattern, warnings } = validatePatternResponse(
      validResponse({ tracks: { kick: badValue, snare: [4] } }),
      CONTEXT,
    );
    assert.deepEqual(pattern.tracks, { snare: [4] });
    assert.deepEqual(warnings, ['discarded_track:kick']);
  }

  // When every allowed track is discarded, no valid track remains.
  assertCode(
    () => validatePatternResponse(validResponse({ tracks: { kick: 'boom' } }), CONTEXT),
    'no_valid_tracks',
  );
  // Mixed number/bool arrays are NOT an all-boolean grid: still discarded.
  assertCode(
    () => validatePatternResponse(validResponse({ tracks: { kick: [0, true], snare: 1.5 } }), CONTEXT),
    'no_valid_tracks',
  );
});

test('dangerous keys inside a coerced tracks string are still rejected', () => {
  const inString = validResponse({ tracks: '{"__proto__":[0],"kick":[0]}' });
  assertCode(() => validatePatternResponse(inString, CONTEXT), 'dangerous_key');
  assert.equal({}.polluted, undefined);

  // An entry id of `__proto__` is just an unknown track, never a prototype write.
  const { pattern, warnings } = validatePatternResponse(
    validResponse({ tracks: [{ id: '__proto__', steps: [0] }, { id: 'kick', steps: [0] }] }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0] });
  assert.deepEqual(warnings, ['coerced:tracks', 'unknown_track:__proto__']);
  assert.equal({}.polluted, undefined);
});

test('unknown tracks are discarded with a warning; all-unknown is rejected', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({ tracks: { kick: [0], invented_drum: [1, 2] } }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0] });
  assert.deepEqual(warnings, ['unknown_track:invented_drum']);

  assertCode(
    () => validatePatternResponse(validResponse({ tracks: { invented_drum: [1] } }), CONTEXT),
    'no_valid_tracks',
  );
});

test('numeric fields are clamped with warnings', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({ bpm: 999, swing: 90, humanize: -5 }),
    CONTEXT,
  );
  assert.equal(pattern.bpm, 240);
  assert.equal(pattern.swing, 60);
  assert.equal(pattern.humanize, 0);
  assert.deepEqual(warnings, ['clamped:bpm', 'clamped:swing', 'clamped:humanize']);
});

test('numeric strings are coerced (with clamping when applicable), never rejected', () => {
  const coerced = validatePatternResponse(validResponse({ bpm: '124', swing: ' 10 ' }), CONTEXT);
  assert.equal(coerced.pattern.bpm, 124);
  assert.equal(coerced.pattern.swing, 10);
  assert.deepEqual(coerced.warnings, ['coerced:bpm', 'coerced:swing']);

  const clamped = validatePatternResponse(validResponse({ bpm: '999', swing: '90.4' }), CONTEXT);
  assert.equal(clamped.pattern.bpm, 240);
  assert.equal(clamped.pattern.swing, 60);
  assert.deepEqual(clamped.warnings, ['coerced:bpm', 'clamped:bpm', 'coerced:swing', 'clamped:swing']);
});

test('missing/null/non-numeric numerics fall back to the context defaults', () => {
  const contextWithDefaults = { ...CONTEXT, bpm: 140, swing: 15, humanize: 7 };

  // Acceptance shape from a 1B model: bpm as string, swing null, humanize absent.
  const missing = JSON.parse(validResponse({ bpm: '164', swing: null }));
  delete missing.humanize;
  const { pattern, warnings } = validatePatternResponse(JSON.stringify(missing), contextWithDefaults);
  assert.equal(pattern.bpm, 164);
  assert.equal(pattern.swing, 15);
  assert.equal(pattern.humanize, 7);
  assert.deepEqual(warnings, ['coerced:bpm', 'defaulted:swing', 'defaulted:humanize']);

  // Non-numeric string and other types also default instead of rejecting.
  const otherTypes = validatePatternResponse(
    validResponse({ bpm: 'fast', swing: true, humanize: [5] }),
    contextWithDefaults,
  );
  assert.deepEqual(
    [otherTypes.pattern.bpm, otherTypes.pattern.swing, otherTypes.pattern.humanize],
    [140, 15, 7],
  );
  assert.deepEqual(otherTypes.warnings, ['defaulted:bpm', 'defaulted:swing', 'defaulted:humanize']);
});

test('absent/invalid context numerics default to 120/0/0 and are normalized', () => {
  const invalidContext = { ...CONTEXT, bpm: 'fast', swing: null, humanize: undefined };
  const fromInvalid = validatePatternResponse(
    validResponse({ bpm: null, swing: 'fast' }),
    invalidContext,
  );
  assert.deepEqual(
    [fromInvalid.pattern.bpm, fromInvalid.pattern.swing, fromInvalid.pattern.humanize],
    [120, 0, 5],
  );
  assert.deepEqual(fromInvalid.warnings, ['defaulted:bpm', 'defaulted:swing']);

  // Default values are clamped/rounded on context read.
  const clampedContext = { ...CONTEXT, bpm: 999, swing: 90, humanize: -5 };
  const fromClamped = validatePatternResponse(
    validResponse({ bpm: null, swing: null, humanize: null }),
    clampedContext,
  );
  assert.deepEqual(
    [fromClamped.pattern.bpm, fromClamped.pattern.swing, fromClamped.pattern.humanize],
    [240, 60, 0],
  );
  assert.deepEqual(fromClamped.warnings, ['defaulted:bpm', 'defaulted:swing', 'defaulted:humanize']);
});

test('oversize, truncated and zero-hit responses are rejected', () => {
  const oversize = `${validResponse()}${' '.repeat(17 * 1024)}`;
  assertCode(() => validatePatternResponse(oversize, CONTEXT), 'response_too_large');

  assertCode(
    () => validatePatternResponse(validResponse(), CONTEXT, { doneReason: 'length' }),
    'response_truncated',
  );
  assertCode(
    () => validatePatternResponse({ text: validResponse(), done_reason: 'length' }, CONTEXT),
    'response_truncated',
  );
  // Truncation diagnostic: the error carries how many chars actually arrived.
  const truncatedText = validResponse();
  assert.throws(
    () => validatePatternResponse({ text: truncatedText, done_reason: 'length' }, CONTEXT),
    (error) => {
      assert.ok(error instanceof PatternValidationError);
      assert.equal(error.code, 'response_truncated');
      assert.equal(error.receivedChars, truncatedText.length);
      return true;
    },
  );

  assertCode(() => validatePatternResponse(validResponse({ tracks: {} }), CONTEXT), 'no_hits');
  assertCode(() => validatePatternResponse(validResponse({ tracks: { kick: [] } }), CONTEXT), 'no_hits');
});

test('dangerous keys are rejected anywhere and nothing is polluted', () => {
  const inTracks = '{"bpm":124,"swing":0,"humanize":0,"timeSignature":"4/4","steps":16,'
    + '"tracks":{"__proto__":[0],"kick":[0]}}';
  assertCode(() => validatePatternResponse(inTracks, CONTEXT), 'dangerous_key');

  const topLevel = '{"__proto__":{"polluted":true},"bpm":124,"swing":0,"humanize":0,'
    + '"timeSignature":"4/4","steps":16,"tracks":{"kick":[0]}}';
  assertCode(() => validatePatternResponse(topLevel, CONTEXT), 'dangerous_key');
  assert.equal({}.polluted, undefined);
});

test('extra fields are never applied and only warn; chat-result objects are accepted', () => {
  const { pattern, warnings } = validatePatternResponse(
    { text: validResponse({ name: 'My Cool Pattern', extra: '<b>x</b>' }), doneReason: 'stop' },
    CONTEXT,
  );
  assert.deepEqual(Object.keys(pattern), ['bpm', 'swing', 'humanize', 'timeSignature', 'steps', 'tracks']);
  assert.deepEqual(warnings, ['unexpected_field:name', 'unexpected_field:extra']);
});

test('tracks nested under a top-level pattern object are unwrapped, echo still exact', () => {
  const nested = (overrides = {}) => JSON.stringify({
    pattern: {
      bpm: 130, swing: 0, humanize: 0, timeSignature: '4/4', steps: 16,
      tracks: { kick: [0, 8], snare: [4] },
      ...overrides,
    },
  });
  const { pattern, warnings } = validatePatternResponse(nested(), CONTEXT);
  assert.equal(pattern.bpm, 130);
  assert.deepEqual(pattern.tracks, { kick: [0, 8], snare: [4] });
  assert.deepEqual(warnings, ['coerced:pattern']);

  // The unwrapped metadata must still echo the context exactly.
  assertCode(() => validatePatternResponse(nested({ steps: 32 }), CONTEXT), 'steps_mismatch');
  assertCode(() => validatePatternResponse(nested({ timeSignature: '3/4' }), CONTEXT), 'time_signature_mismatch');
});

test('missing tracks field is synthesized from top-level instrument keys', () => {
  const exact = JSON.stringify({
    bpm: 124, swing: 10, humanize: 5, timeSignature: '4/4', steps: 16, kick: [0, 8], snare: [4],
  });
  const exactResult = validatePatternResponse(exact, CONTEXT);
  assert.deepEqual(exactResult.pattern.tracks, { kick: [0, 8], snare: [4] });
  assert.deepEqual(exactResult.warnings, ['coerced:tracks']);

  const humanized = JSON.stringify({
    bpm: 124, swing: 10, humanize: 5, timeSignature: '4/4', steps: 16,
    kick: [0], 'Close Hat': [2, 6], 'kick drum': [8],
  });
  const humanizedResult = validatePatternResponse(humanized, CONTEXT);
  assert.deepEqual(humanizedResult.pattern.tracks, { kick: [0, 8], close_hat: [2, 6] });
  assert.deepEqual(humanizedResult.warnings, [
    'mapped_track:Close Hat->close_hat',
    'mapped_track:kick drum->kick',
    'coerced:tracks',
  ]);

  // No tracks and no instrument keys: still unrecoverable.
  const bare = JSON.stringify({ bpm: 124, swing: 10, humanize: 5, timeSignature: '4/4', steps: 16 });
  assertCode(() => validatePatternResponse(bare, CONTEXT), 'invalid_tracks');
});

test('humanized track keys map to catalog ids (case-insensitive) and merge', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({
      tracks: {
        Kick: [0], 'kick drum': [8], hihat: [2, 4], 'Closed Hat': [6], 'hi-hat': [10], SNARE: [4],
      },
    }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0, 8], close_hat: [2, 4, 6, 10], snare: [4] });
  assert.deepEqual(warnings, [
    'mapped_track:Kick->kick',
    'mapped_track:kick drum->kick',
    'mapped_track:hihat->close_hat',
    'mapped_track:Closed Hat->close_hat',
    'mapped_track:hi-hat->close_hat',
    'mapped_track:SNARE->snare',
  ]);
});

test('tracks as a JSON-array string is accepted; dangerous keys inside still reject', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({ tracks: '[{"id":"kick","steps":[0,4]},{"instrument":"snare","hits":[4]}]' }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0, 4], snare: [4] });
  assert.deepEqual(warnings, ['coerced:tracks']);

  assertCode(
    () => validatePatternResponse(validResponse({ tracks: '[{"__proto__":[0]}]' }), CONTEXT),
    'dangerous_key',
  );
  assert.equal({}.polluted, undefined);
});

test('string track entries "kick:0,4" / "kick=…" / "kick […]" are parsed', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({ tracks: ['kick:0,4,8', 'snare=4,12', 'close_hat [2,6]'] }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0, 4, 8], snare: [4, 12], close_hat: [2, 6] });
  assert.deepEqual(warnings, [
    'coerced:tracks', 'coerced_track:kick', 'coerced_track:snare', 'coerced_track:close_hat',
  ]);
});

test('expanded id/step aliases on array entries are recognized and merged', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({
      tracks: [
        { instrumentId: 'kick', notes: [0, 8] },
        { drum: 'snare', triggers: [4, 12] },
        { voice: 'close_hat', grid: [2] },
        { part: 'kick', positions: [4] },
        { trackId: 'snare', on: [8] },
        { label: 'close_hat', values: [6, 10] },
        { id: 'HiHat', stepsOn: [14] },
      ],
    }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0, 4, 8], snare: [4, 8, 12], close_hat: [2, 6, 10, 14] });
  assert.deepEqual(warnings, ['coerced:tracks', 'mapped_track:HiHat->close_hat']);
});

test('entries without recognizable id/steps are discarded, not fatal to the container', () => {
  const { pattern, warnings } = validatePatternResponse(
    validResponse({
      tracks: [
        { id: 'kick', steps: [0, 8] },
        { unknownField: [1] },
        'garbage string',
        { id: 'snare' },
        42,
        { snare: [4, 12] },
      ],
    }),
    CONTEXT,
  );
  assert.deepEqual(pattern.tracks, { kick: [0, 8], snare: [4, 12] });
  assert.deepEqual(warnings, [
    'coerced:tracks',
    'discarded_track_entry',
    'discarded_track_entry',
    'discarded_track_entry:snare',
    'discarded_track_entry',
  ]);

  // No usable entry at all keeps the invalid_tracks rejection; an empty
  // array is a recognizable form and falls through to no_hits.
  assertCode(() => validatePatternResponse(validResponse({ tracks: [{ foo: 1 }, 'junk'] }), CONTEXT), 'invalid_tracks');
  assertCode(() => validatePatternResponse(validResponse({ tracks: ['0,4'] }), CONTEXT), 'invalid_tracks');
  assertCode(() => validatePatternResponse(validResponse({ tracks: [] }), CONTEXT), 'no_hits');
});

test('boolean grids and step maps become indices; expanded flatten aliases apply', () => {
  const grid = validatePatternResponse(
    validResponse({ tracks: { kick: [true, false, true, false, true], snare: [4] } }),
    CONTEXT,
  );
  assert.deepEqual(grid.pattern.tracks, { kick: [0, 2, 4], snare: [4] });
  assert.deepEqual(grid.warnings, ['coerced_track:kick']);

  const stepMap = validatePatternResponse(
    validResponse({ tracks: { kick: { 0: true, 4: 1, 8: false, 12: true }, snare: [4] } }),
    CONTEXT,
  );
  assert.deepEqual(stepMap.pattern.tracks, { kick: [0, 4, 12], snare: [4] });
  assert.deepEqual(stepMap.warnings, ['coerced_track:kick']);

  const viaAliases = validatePatternResponse(
    validResponse({ tracks: { kick: { pattern: [0, 8] }, snare: { grid: '4,12' }, close_hat: { steps: [true, true] } } }),
    CONTEXT,
  );
  assert.deepEqual(viaAliases.pattern.tracks, { kick: [0, 8], snare: [4, 12], close_hat: [0, 1] });
  assert.deepEqual(viaAliases.warnings, ['coerced_track:kick', 'coerced_track:snare', 'coerced_track:close_hat']);

  // Out-of-range step-map keys still reject the whole response; an
  // all-false grid is a valid-but-silent track (zero hits overall).
  assertCode(
    () => validatePatternResponse(validResponse({ tracks: { kick: { 16: true } } }), CONTEXT),
    'index_out_of_range',
  );
  assertCode(
    () => validatePatternResponse(validResponse({ tracks: { kick: [false, false], snare: [] } }), CONTEXT),
    'no_hits',
  );
});

test('invalid context is a coded programmer error', () => {
  assertCode(() => validatePatternResponse(validResponse(), null), 'invalid_context');
  assertCode(() => validatePatternResponse(validResponse(), { timeSignature: '4/4', steps: 0 }), 'invalid_context');
  assertCode(
    () => validatePatternResponse(validResponse(), { timeSignature: '4/4', steps: 16, allowedTracks: [] }),
    'invalid_context',
  );
});
