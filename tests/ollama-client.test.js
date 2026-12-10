import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_STREAM_RESPONSE_BYTES,
  OllamaError,
  createOllamaClient,
  validateBaseUrl,
} from '../src/ai/ollama-client.js';

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

const encoder = new TextEncoder();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Response whose body yields the given raw fragments (strings) via getReader. */
function streamResponse(fragments, { ok = true, status = 200, gapMs = 0 } = {}) {
  let index = 0;
  return {
    ok,
    status,
    body: {
      getReader() {
        return {
          async read() {
            if (index >= fragments.length) return { done: true, value: undefined };
            if (gapMs) await delay(gapMs);
            const value = encoder.encode(fragments[index]);
            index += 1;
            return { done: false, value };
          },
          async cancel() {},
        };
      },
    },
  };
}

function ndjsonLine(content, extra = {}) {
  return `${JSON.stringify({ message: { role: 'assistant', content }, done: false, ...extra })}\n`;
}

async function assertOllamaCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof OllamaError, `expected OllamaError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

test('validateBaseUrl accepts only loopback origins without credentials or path', () => {
  assert.equal(validateBaseUrl(undefined), 'http://127.0.0.1:11434');
  assert.equal(validateBaseUrl('http://127.0.0.1:11434/'), 'http://127.0.0.1:11434');
  assert.equal(validateBaseUrl('http://localhost:11434'), 'http://localhost:11434');
  assert.equal(validateBaseUrl('http://[::1]:11434'), 'http://[::1]:11434');
  assert.equal(validateBaseUrl('https://127.0.0.1:8443'), 'https://127.0.0.1:8443');

  for (const bad of [
    'http://example.com:11434',
    'http://192.168.1.10:11434',
    'http://0.0.0.0:11434',
    'http://127.0.0.2:11434',
    'http://user:pass@127.0.0.1:11434',
    'http://127.0.0.1:11434/api',
    'http://127.0.0.1:11434?x=1',
    'ftp://127.0.0.1:11434',
    'not-a-url',
    '',
    42,
  ]) {
    assert.throws(
      () => validateBaseUrl(bad),
      (error) => error instanceof OllamaError && error.code === 'invalid_base_url',
      `expected invalid_base_url for ${String(bad)}`,
    );
  }
});

test('listModels parses model names defensively', async () => {
  const calls = [];
  const client = createOllamaClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({
        models: [
          { name: 'gemma3:1b' },
          { name: 'gemma3:1b' },
          { name: '  llama3.2:3b ' },
          { name: '' },
          { name: 7 },
          {},
          null,
        ],
      });
    },
  });
  const models = await client.listModels({ baseUrl: 'http://127.0.0.1:11434/' });
  assert.deepEqual(models, ['gemma3:1b', 'llama3.2:3b']);
  assert.equal(calls[0].url, 'http://127.0.0.1:11434/api/tags');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers, undefined);
});

test('listModels surfaces HTTP errors by status without leaking the body', async () => {
  const client = createOllamaClient({
    fetchImpl: async () => jsonResponse({ error: 'secret-detail' }, { ok: false, status: 503 }),
  });
  await assert.rejects(client.listModels({ baseUrl: 'http://localhost:11434' }), (error) => {
    assert.equal(error.code, 'http_error');
    assert.equal(error.status, 503);
    assert.ok(!error.message.includes('secret-detail'));
    return true;
  });
});

test('chat sends stream:false, format json, temperature 0 and returns raw text', async () => {
  const calls = [];
  const client = createOllamaClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({ message: { role: 'assistant', content: '{"bpm":124}' }, done: true, done_reason: 'stop' });
    },
  });
  const result = await client.chat({
    baseUrl: 'http://127.0.0.1:11434',
    model: 'gemma3:1b',
    system: 'sys',
    user: 'usr',
  });
  assert.equal(result.text, '{"bpm":124}');
  assert.equal(result.doneReason, 'stop');
  assert.equal(result.done_reason, 'stop');

  assert.equal(calls[0].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(calls[0].init.headers, { 'Content-Type': 'application/json' });
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'gemma3:1b');
  assert.equal(body.stream, false);
  assert.equal(body.format, 'json');
  assert.deepEqual(body.options, { temperature: 0, num_predict: 1024 });
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'usr' },
  ]);

  await client.chat({ baseUrl: 'http://127.0.0.1:9', model: 'm', user: 'u', numPredict: 2048 });
  assert.equal(JSON.parse(calls[1].init.body).options.num_predict, 2048);
  // keep_alive is absent unless explicitly requested (preload only).
  assert.equal('keep_alive' in JSON.parse(calls[1].init.body), false);
});

test('chat accepts a temperature in 0–2 (default 0) and rejects out-of-range values before fetch', async () => {
  const calls = [];
  const client = createOllamaClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({ message: { role: 'assistant', content: '{}' }, done: true, done_reason: 'stop' });
    },
  });
  await client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b', user: 'u', temperature: 0.7 });
  assert.equal(JSON.parse(calls[0].init.body).options.temperature, 0.7);
  await client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b', user: 'u', temperature: 2 });
  assert.equal(JSON.parse(calls[1].init.body).options.temperature, 2);
  await client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b', user: 'u' });
  assert.equal(JSON.parse(calls[2].init.body).options.temperature, 0);

  for (const bad of [-0.1, 2.1, Number.NaN, Number.POSITIVE_INFINITY, '0.7', null, {}]) {
    await assertOllamaCode(
      client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', temperature: bad }),
      'invalid_request',
    );
  }
  assert.equal(calls.length, 3);
});

test('chat forwards creative sampling (top_p/top_k/repeat_penalty/seed) in options only when supplied', async () => {
  const calls = [];
  const client = createOllamaClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({ message: { content: '{}' }, done_reason: 'stop' });
    },
  });
  const optionsOf = (index) => JSON.parse(calls[index].init.body).options;

  await client.chat({
    baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u',
    temperature: 0.9, topP: 0.95, topK: 40, repeatPenalty: 1.1, seed: 12345,
  });
  assert.deepEqual(optionsOf(0), {
    temperature: 0.9, num_predict: 1024, top_p: 0.95, top_k: 40, repeat_penalty: 1.1, seed: 12345,
  });

  // Snake_case aliases are accepted at the JS boundary too.
  await client.chat({
    baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u',
    top_p: 0.9, top_k: 20, repeat_penalty: 1.2, seed: 0,
  });
  assert.deepEqual(optionsOf(1), {
    temperature: 0, num_predict: 1024, top_p: 0.9, top_k: 20, repeat_penalty: 1.2, seed: 0,
  });

  // Omitted sampling fields stay out of `options` entirely.
  await client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u' });
  assert.deepEqual(optionsOf(2), { temperature: 0, num_predict: 1024 });
});

test('chat rejects invalid sampling values before any fetch', async () => {
  let fetchCalls = 0;
  const client = createOllamaClient({
    fetchImpl: async () => {
      fetchCalls += 1;
      return jsonResponse({ message: { content: '{}' }, done_reason: 'stop' });
    },
  });
  const base = { baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u' };
  const invalid = [
    { topP: 0 }, { topP: -0.1 }, { topP: 1.1 }, { topP: Number.NaN }, { topP: '0.9' }, { topP: null },
    { top_p: 2 },
    { topK: 0 }, { topK: -1 }, { topK: 2.5 }, { topK: Number.NaN }, { topK: '40' }, { topK: null },
    { repeatPenalty: 0 }, { repeatPenalty: -1 }, { repeatPenalty: 2.1 },
    { repeatPenalty: Number.POSITIVE_INFINITY }, { repeatPenalty: '1.1' }, { repeat_penalty: null },
    { seed: 1.5 }, { seed: Number.NaN }, { seed: '42' }, { seed: 2 ** 53 }, { seed: null }, { seed: {} },
  ];
  for (const patch of invalid) {
    await assertOllamaCode(client.chat({ ...base, ...patch }), 'invalid_request');
  }
  assert.equal(fetchCalls, 0);
});

test('chat sends top-level keep_alive only when supplied, and validates it', async () => {
  const calls = [];
  const client = createOllamaClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({ message: { role: 'assistant', content: '{}' }, done: true, done_reason: 'stop' });
    },
  });
  await client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b', user: 'u', keepAlive: '30m' });
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.keep_alive, '30m');
  assert.equal(body.model, 'gemma3:1b');

  await assertOllamaCode(
    client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', keepAlive: {} }),
    'invalid_request',
  );
});

test('chat/chatStream send top-level think only when supplied as a boolean, and reject invalid think before fetch', async () => {
  const calls = [];
  const client = createOllamaClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (init.body && JSON.parse(init.body).stream) {
        return streamResponse([ndjsonLine('{}', { done: true, done_reason: 'stop', eval_count: 42 })]);
      }
      return jsonResponse({ message: { content: '{}' }, done: true, done_reason: 'stop', eval_count: 7 });
    },
  });
  const base = { baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:4b', user: 'u' };

  const chatResult = await client.chat({ ...base, think: false });
  let body = JSON.parse(calls.at(-1).init.body);
  assert.equal(body.think, false);
  assert.equal('think' in body.options, false);
  assert.equal(chatResult.evalCount, 7);

  await client.chat({ ...base, think: true });
  assert.equal(JSON.parse(calls.at(-1).init.body).think, true);

  await client.chat({ ...base });
  assert.equal('think' in JSON.parse(calls.at(-1).init.body), false);

  const streamResult = await client.chatStream({ ...base, think: false, idleTimeoutMs: 5000 });
  body = JSON.parse(calls.at(-1).init.body);
  assert.equal(body.think, false);
  assert.equal(body.stream, true);
  assert.equal(streamResult.evalCount, 42);
  assert.equal(streamResult.doneReason, 'stop');

  await client.chatStream({ ...base, idleTimeoutMs: 5000 });
  assert.equal('think' in JSON.parse(calls.at(-1).init.body), false);

  const fetchCallsBefore = calls.length;
  for (const bad of ['false', 'low', 0, 1, null, {}, []]) {
    await assertOllamaCode(client.chat({ ...base, think: bad }), 'invalid_request');
    await assertOllamaCode(
      client.chatStream({ ...base, think: bad, idleTimeoutMs: 5000 }),
      'invalid_request',
    );
  }
  assert.equal(calls.length, fetchCallsBefore, 'invalid think must be rejected before any fetch');
});

test('chat sends a schema object format verbatim in the request body', async () => {
  const calls = [];
  const client = createOllamaClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({ message: { role: 'assistant', content: '{}' }, done: true, done_reason: 'stop' });
    },
  });
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['bpm', 'steps', 'tracks'],
    properties: {
      bpm: { type: 'integer', minimum: 40, maximum: 240 },
      steps: { type: 'integer', enum: [16] },
      tracks: {
        type: 'object',
        additionalProperties: false,
        properties: { kick: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 15 } } },
      },
    },
  };
  await client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b', user: 'u', format: schema });
  assert.deepEqual(JSON.parse(calls[0].init.body).format, schema);

  // Explicit 'json' stays the string; omitting format defaults to it too.
  await client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', format: 'json' });
  assert.equal(JSON.parse(calls[1].init.body).format, 'json');
  await client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u' });
  assert.equal(JSON.parse(calls[2].init.body).format, 'json');
});

test('chat rejects invalid format values with invalid_request before any fetch', async () => {
  let fetchCalls = 0;
  const client = createOllamaClient({
    fetchImpl: async () => {
      fetchCalls += 1;
      return jsonResponse({ message: { content: '{}' }, done_reason: 'stop' });
    },
  });
  const circular = { type: 'object' };
  circular.self = circular;
  class SchemaLike {}
  const invalidFormats = [
    'xml',
    '',
    42,
    true,
    null,
    [],
    [{ type: 'object' }],
    new SchemaLike(),
    new Date(),
    circular,
    { type: 'object', bad: () => {} },
    { type: 'object', bad: 10n },
    { type: 'object', bad: undefined },
    { type: 'object', bad: Number.POSITIVE_INFINITY },
    { type: 'object', nested: [new Date()] },
    { padding: 'x'.repeat(70 * 1024) },
  ];
  for (const format of invalidFormats) {
    await assertOllamaCode(
      client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', format }),
      'invalid_request',
    );
  }
  assert.equal(fetchCalls, 0);
});

test('chat rejects malformed success payloads and missing model names', async () => {
  const client = createOllamaClient({
    fetchImpl: async () => jsonResponse({ done: true }),
  });
  await assertOllamaCode(
    client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u' }),
    'invalid_response',
  );
  await assertOllamaCode(
    client.chat({ baseUrl: 'http://127.0.0.1:11434', model: ' ', user: 'u' }),
    'invalid_request',
  );
  await assertOllamaCode(
    client.listModels({ baseUrl: 'http://example.com:11434' }),
    'invalid_base_url',
  );
});

test('network failure and CORS-style rejection share the network_error code', async () => {
  const client = createOllamaClient({
    fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
  });
  await assertOllamaCode(client.listModels({ baseUrl: 'http://127.0.0.1:11434' }), 'network_error');
});

test('a request that never settles times out and later responses are discarded', async () => {
  const client = createOllamaClient({
    fetchImpl: () => new Promise(() => {}), // ignores the abort signal entirely
  });
  await assertOllamaCode(
    client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', timeoutMs: 20 }),
    'timeout',
  );
});

test('external AbortSignal cancels the in-flight request', async () => {
  const client = createOllamaClient({
    fetchImpl: () => new Promise(() => {}),
  });
  const controller = new AbortController();
  const pending = client.chat({
    baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', signal: controller.signal,
  });
  controller.abort();
  await assertOllamaCode(pending, 'aborted');

  const preAborted = new AbortController();
  preAborted.abort();
  await assertOllamaCode(
    client.listModels({ baseUrl: 'http://127.0.0.1:11434', signal: preAborted.signal }),
    'aborted',
  );
});

test('chatStream posts stream:true with sampling, concatenates NDJSON (split lines) and reports progress + done_reason', async () => {
  const calls = [];
  const fragments = [
    ndjsonLine('{"bpm":124').slice(0, 12), // split mid-line, must be buffered
    `${ndjsonLine('{"bpm":124').slice(12)}${ndjsonLine(',"steps":16')}`,
    ndjsonLine('', { done: true, done_reason: 'stop' }),
  ];
  const client = createOllamaClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return streamResponse(fragments);
    },
  });
  const progressed = [];
  const result = await client.chatStream({
    baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:4b', system: 'sys', user: 'usr',
    temperature: 0.9, topP: 0.95, topK: 40, repeatPenalty: 1.1, seed: 7, numPredict: 768,
    idleTimeoutMs: 5000,
    onChunk: info => progressed.push(info),
  });
  assert.equal(result.text, '{"bpm":124,"steps":16');
  assert.equal(result.content, result.text);
  assert.equal(result.doneReason, 'stop');
  assert.equal(result.done_reason, 'stop');
  assert.deepEqual(progressed.map(p => p.chunk), ['{"bpm":124', ',"steps":16', '']);
  assert.deepEqual(progressed.map(p => p.chars), [10, 21, 21]);
  assert.equal(progressed[1].text, '{"bpm":124,"steps":16');
  assert.equal(progressed[1].textSoFar, progressed[1].text);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.stream, true);
  assert.equal(body.format, 'json');
  assert.deepEqual(body.options, {
    temperature: 0.9, num_predict: 768, top_p: 0.95, top_k: 40, repeat_penalty: 1.1, seed: 7,
  });
});

test('chatStream idle timeout fires stalled when no output arrives', async () => {
  const client = createOllamaClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) },
    }),
  });
  await assert.rejects(
    client.chatStream({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', idleTimeoutMs: 30 }),
    (error) => {
      assert.ok(error instanceof OllamaError);
      assert.equal(error.code, 'stalled');
      assert.equal(error.reason, 'idle_timeout');
      return true;
    },
  );
});

test('chatStream idle timeout does not fire while chunks keep arriving (no total cap)', async () => {
  // Each gap (25ms) is below the idle limit (60ms) but the total (~100ms) exceeds it.
  const fragments = [
    ndjsonLine('a'), ndjsonLine('b'), ndjsonLine('c'),
    ndjsonLine('', { done: true, done_reason: 'length' }),
  ];
  const client = createOllamaClient({
    fetchImpl: async () => streamResponse(fragments, { gapMs: 25 }),
  });
  const result = await client.chatStream({
    baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', idleTimeoutMs: 60,
  });
  assert.equal(result.text, 'abc');
  assert.equal(result.doneReason, 'length');
});

test('chatStream aborts as invalid_response (verbose_output) past 8 KB accumulated without consuming the rest', async () => {
  assert.equal(MAX_STREAM_RESPONSE_BYTES, 8192);
  const fragments = [
    ndjsonLine('a'.repeat(5000)),
    ndjsonLine('b'.repeat(5000)), // accumulated 10000 bytes > 8192: abort here
    ndjsonLine('c'.repeat(5000)),
  ];
  let reads = 0;
  let cancelled = false;
  let index = 0;
  const client = createOllamaClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          async read() {
            reads += 1;
            if (index >= fragments.length) return { done: true, value: undefined };
            const value = encoder.encode(fragments[index]);
            index += 1;
            return { done: false, value };
          },
          async cancel() { cancelled = true; },
        }),
      },
    }),
  });
  const progressed = [];
  await assert.rejects(
    client.chatStream({
      baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', idleTimeoutMs: 5000,
      onChunk: info => progressed.push(info),
    }),
    (error) => {
      assert.ok(error instanceof OllamaError);
      assert.equal(error.code, 'invalid_response');
      assert.equal(error.reason, 'verbose_output');
      assert.equal(error.detail, 'verbose_output');
      assert.equal(error.verboseOutput, true);
      assert.ok(error.receivedChars > MAX_STREAM_RESPONSE_BYTES);
      return true;
    },
  );
  assert.equal(reads, 2, 'must stop reading once the accumulated text passes 8 KB');
  assert.equal(cancelled, true);
  assert.deepEqual(progressed.map(p => p.chars), [5000], 'the over-limit piece is not forwarded');

  // Exactly at the limit still streams through (validator rejects only above it).
  const exactClient = createOllamaClient({
    fetchImpl: async () => streamResponse([
      ndjsonLine('a'.repeat(MAX_STREAM_RESPONSE_BYTES), { done: true, done_reason: 'stop' }),
    ]),
  });
  const exact = await exactClient.chatStream({
    baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u', idleTimeoutMs: 5000,
  });
  assert.equal(exact.text.length, MAX_STREAM_RESPONSE_BYTES);
});

test('chatStream external abort cancels mid-stream as aborted', async () => {
  const client = createOllamaClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) },
    }),
  });
  const controller = new AbortController();
  const pending = client.chatStream({
    baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u',
    idleTimeoutMs: 5000, signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 10);
  await assertOllamaCode(pending, 'aborted');
});

test('chatStream surfaces http_error by status and invalid NDJSON as invalid_response, without leaking bodies', async () => {
  const httpClient = createOllamaClient({
    fetchImpl: async () => streamResponse(['{"error":"secret-detail"}'], { ok: false, status: 503 }),
  });
  await assert.rejects(
    httpClient.chatStream({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u' }),
    (error) => {
      assert.equal(error.code, 'http_error');
      assert.equal(error.status, 503);
      assert.ok(!error.message.includes('secret-detail'));
      return true;
    },
  );
  const badClient = createOllamaClient({
    fetchImpl: async () => streamResponse(['not-json\n']),
  });
  await assertOllamaCode(
    badClient.chatStream({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'u' }),
    'invalid_response',
  );
});

test('mutex: a new request cancels the previous one with the busy code', async () => {
  let call = 0;
  const client = createOllamaClient({
    fetchImpl: async () => {
      call += 1;
      if (call === 1) return new Promise(() => {}); // first request hangs
      return jsonResponse({ message: { content: '{"ok":true}' }, done_reason: 'stop' });
    },
  });
  const first = client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'first' });
  const second = client.chat({ baseUrl: 'http://127.0.0.1:11434', model: 'm', user: 'second' });
  await assertOllamaCode(first, 'busy');
  const result = await second;
  assert.equal(result.text, '{"ok":true}');
});
