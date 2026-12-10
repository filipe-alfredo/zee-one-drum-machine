/**
 * Minimal Ollama client for the local (loopback-only) AI assistant — Slice 0.
 *
 * Scope / trust boundary (docs/ROADMAP-V2.md §3.1–§3.2):
 * - Talks directly to a user-configured Ollama on loopback only
 *   (`127.0.0.1`, `localhost`, `::1`) over http/https. Any other host,
 *   embedded credentials, query/hash, or a non-root path is rejected.
 * - No API key and no auth headers: the local Ollama endpoint is unauthenticated.
 * - `chat()` returns the raw model text plus `done_reason`; it applies nothing.
 *   Callers must run the response through `pattern-response-validator.js`.
 * - `chatStream()` posts the same payload with `stream:true`, reads NDJSON
 *   incrementally, concatenates `message.content` and reports each piece via
 *   `onChunk({chunk, text, textSoFar, chars})`. It imposes no total deadline:
 *   only an idle (no-output) timeout — reset on every chunk and including the
 *   wait for the first chunk — or external cancellation ends the request. A
 *   slow CPU model load therefore never hits a rigid total cap as long as
 *   output keeps flowing.
 * - Mutex of one in-flight request per client instance: starting a new
 *   request cancels (aborts) the previous one, whose promise rejects with
 *   code `busy`. A late response arriving after timeout/cancel/supersede
 *   is discarded.
 * - Errors are `OllamaError`s with stable `code`s and never embed response
 *   bodies or other sensitive data in the message:
 *     invalid_base_url | invalid_request | busy | aborted | timeout |
 *     stalled (`idle_timeout` alias reason; streaming idle/no-output only) |
 *     network_error (network failure and CORS rejection are indistinguishable
 *     from the browser, so they share this code) | http_error (see `.status`)
 *     | invalid_response (`verbose_output` alias reason/`detail` when the
 *     streaming guard aborts an over-long, verbose reply)
 * - `think` (boolean only) is forwarded as a top-level `/api/chat` field
 *   when supplied — hybrid models (e.g. Qwen3) can then run with thinking
 *   off (`think:false`); when omitted the field is not sent at all.
 */

export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_TAGS_TIMEOUT_MS = 5000;
export const DEFAULT_CHAT_TIMEOUT_MS = 30000;
/** Idle (no-output) timeout for `chatStream`: reset on every chunk, no total cap. */
export const DEFAULT_CHAT_IDLE_TIMEOUT_MS = 120000;
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = DEFAULT_CHAT_IDLE_TIMEOUT_MS;
export const DEFAULT_IDLE_TIMEOUT_MS = DEFAULT_CHAT_IDLE_TIMEOUT_MS;
export const DEFAULT_NUM_PREDICT = 1024;
/** Upper bound for a JSON Schema object passed as `format` (serialized). */
export const MAX_FORMAT_SCHEMA_BYTES = 64 * 1024;
/**
 * Hard guard for `chatStream`: accumulated model text past 8 KB is
 * rejected as `invalid_response` (reason/detail `verbose_output`)
 * without consuming the rest of the stream or forwarding the
 * over-limit chunk. A valid pattern JSON is compact (well under this
 * once thinking is off), so anything larger is a verbose/thinking
 * reply burning tokens — aborting early avoids minutes of output that
 * could never close into a valid pattern.
 */
export const MAX_STREAM_RESPONSE_BYTES = 8 * 1024;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

export class OllamaError extends Error {
  constructor(code, message, { status } = {}) {
    super(message);
    this.name = 'OllamaError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/**
 * Validate/normalize a base URL to its origin string.
 * Only loopback http/https origins with no credentials, no query/hash and
 * no path beyond "/" are accepted.
 */
export function validateBaseUrl(baseUrl) {
  const raw = baseUrl === undefined || baseUrl === null ? DEFAULT_OLLAMA_BASE_URL : baseUrl;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new OllamaError('invalid_base_url', 'Ollama base URL must be a non-empty string.');
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new OllamaError('invalid_base_url', 'Ollama base URL is not a valid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OllamaError('invalid_base_url', 'Ollama base URL must use http or https.');
  }
  if (url.username || url.password) {
    throw new OllamaError('invalid_base_url', 'Ollama base URL must not contain credentials.');
  }
  if (url.search || url.hash) {
    throw new OllamaError('invalid_base_url', 'Ollama base URL must not contain a query or fragment.');
  }
  if (url.pathname !== '/' && url.pathname !== '') {
    throw new OllamaError('invalid_base_url', 'Ollama base URL must be an origin without a path.');
  }
  // URL normalizes hosts: lowercased, and IPv6 hosts may keep their brackets.
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new OllamaError('invalid_base_url', 'Ollama base URL must point to loopback (127.0.0.1, localhost or ::1).');
  }
  return url.origin;
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function byteLength(text) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return text.length;
}

// A format schema must be strictly JSON-serializable data (plain objects,
// arrays, strings, finite numbers, booleans, null): functions, bigint,
// symbols, undefined, class instances and circular references are rejected
// instead of being silently dropped/coerced by JSON.stringify.
function assertJsonValue(value, seen) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new OllamaError('invalid_request', 'format schema must contain only finite numbers.');
    }
    return;
  }
  if (Array.isArray(value) || isPlainObject(value)) {
    if (seen.has(value)) {
      throw new OllamaError('invalid_request', 'format schema must be serializable (circular reference).');
    }
    seen.add(value);
    const entries = Array.isArray(value) ? value.values() : Object.values(value);
    for (const entry of entries) assertJsonValue(entry, seen);
    seen.delete(value);
    return;
  }
  throw new OllamaError('invalid_request', 'format must be the string "json" or a plain JSON Schema object.');
}

function resolveFormat(format) {
  if (format === undefined) return 'json';
  if (format === 'json') return 'json';
  if (!isPlainObject(format)) {
    throw new OllamaError('invalid_request', 'format must be the string "json" or a plain JSON Schema object.');
  }
  assertJsonValue(format, new Set());
  let serialized;
  try {
    serialized = JSON.stringify(format);
  } catch {
    throw new OllamaError('invalid_request', 'format schema must be JSON-serializable.');
  }
  if (typeof serialized !== 'string' || byteLength(serialized) > MAX_FORMAT_SCHEMA_BYTES) {
    throw new OllamaError('invalid_request', 'format schema is too large.');
  }
  return format;
}

function resolveTimeout(timeoutMs, fallback) {
  if (timeoutMs === undefined || timeoutMs === null) return fallback;
  const value = Number(timeoutMs);
  if (!Number.isFinite(value) || value <= 0) {
    throw new OllamaError('invalid_request', 'timeoutMs must be a positive number.');
  }
  return value;
}

function isAbortRejection(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.code === 'ABORT_ERR' || error.code === 20);
}

/**
 * Validate chat inputs (shared by `chat`/`chatStream`) and build the Ollama
 * `/api/chat` payload. Only `stream` differs between the two transports.
 */
function buildChatPayload({
  model, system = '', user = '', numPredict = DEFAULT_NUM_PREDICT, keepAlive, think,
  format, temperature = 0, topP, top_p, topK, top_k, repeatPenalty, repeat_penalty, seed,
} = {}, stream = false) {
  if (typeof model !== 'string' || !model.trim()) {
    throw new OllamaError('invalid_request', 'A model name is required.');
  }
  if (typeof system !== 'string' || typeof user !== 'string') {
    throw new OllamaError('invalid_request', 'system and user prompts must be strings.');
  }
  const formatValue = resolveFormat(format);
  const predict = Number(numPredict);
  if (!Number.isInteger(predict) || predict <= 0) {
    throw new OllamaError('invalid_request', 'numPredict must be a positive integer.');
  }
  if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new OllamaError('invalid_request', 'temperature must be a number between 0 and 2.');
  }
  // Optional creative-sampling fields: `undefined` means "omit from
  // options"; any supplied value (including null) must be in range/type
  // or the request is rejected before fetch.
  const resolvedTopP = topP !== undefined ? topP : top_p;
  if (resolvedTopP !== undefined
    && (typeof resolvedTopP !== 'number' || !Number.isFinite(resolvedTopP) || resolvedTopP <= 0 || resolvedTopP > 1)) {
    throw new OllamaError('invalid_request', 'topP must be a number greater than 0 and at most 1.');
  }
  const resolvedTopK = topK !== undefined ? topK : top_k;
  if (resolvedTopK !== undefined && (!Number.isSafeInteger(resolvedTopK) || resolvedTopK < 1)) {
    throw new OllamaError('invalid_request', 'topK must be a positive integer.');
  }
  const resolvedRepeatPenalty = repeatPenalty !== undefined ? repeatPenalty : repeat_penalty;
  if (resolvedRepeatPenalty !== undefined
    && (typeof resolvedRepeatPenalty !== 'number' || !Number.isFinite(resolvedRepeatPenalty)
      || resolvedRepeatPenalty <= 0 || resolvedRepeatPenalty > 2)) {
    throw new OllamaError('invalid_request', 'repeatPenalty must be a number greater than 0 and at most 2.');
  }
  if (seed !== undefined && !Number.isSafeInteger(seed)) {
    throw new OllamaError('invalid_request', 'seed must be a safe integer.');
  }
  // Ollama's top-level `think` toggle (hybrid/thinking models only):
  // boolean only — levels/strings/null are rejected before fetch.
  if (think !== undefined && typeof think !== 'boolean') {
    throw new OllamaError('invalid_request', 'think must be a boolean when supplied.');
  }
  // `keep_alive` is only sent when explicitly supplied (preload path):
  // Ollama is stateless per request, so keeping the model loaded never
  // replaces the full system prompt + payload each generation sends.
  let keepAliveValue;
  if (keepAlive !== undefined && keepAlive !== null && keepAlive !== '') {
    if (typeof keepAlive === 'string' && keepAlive.trim()) keepAliveValue = keepAlive.trim();
    else if (typeof keepAlive === 'number' && Number.isFinite(keepAlive)) keepAliveValue = keepAlive;
    else throw new OllamaError('invalid_request', 'keepAlive must be a non-empty string or a finite number.');
  }
  const payload = {
    model: model.trim(),
    stream: Boolean(stream),
    format: formatValue,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    options: { temperature, num_predict: predict },
  };
  if (resolvedTopP !== undefined) payload.options.top_p = resolvedTopP;
  if (resolvedTopK !== undefined) payload.options.top_k = resolvedTopK;
  if (resolvedRepeatPenalty !== undefined) payload.options.repeat_penalty = resolvedRepeatPenalty;
  if (seed !== undefined) payload.options.seed = seed;
  if (keepAliveValue !== undefined) payload.keep_alive = keepAliveValue;
  // Top-level (not `options`): sent only when explicitly supplied, so
  // non-hybrid models never see a field they do not understand.
  if (think !== undefined) payload.think = think;
  return payload;
}

function stalledError() {
  const error = new OllamaError('stalled', 'The model stopped responding (no output received).');
  // Alias reason so callers may branch on either name for the same stall.
  error.reason = 'idle_timeout';
  error.idleTimeout = true;
  return error;
}

function verboseOutputError(receivedBytes) {
  const error = new OllamaError(
    'invalid_response',
    'The Ollama response was too large (verbose output exceeded the stream limit).',
  );
  // Distinguishable detail so callers/panel can branch on verbosity
  // without mistaking it for a generic malformed response.
  error.reason = 'verbose_output';
  error.detail = 'verbose_output';
  error.verboseOutput = true;
  if (Number.isFinite(receivedBytes)) {
    error.receivedBytes = receivedBytes;
    error.receivedChars = receivedBytes;
  }
  return error;
}

function resolveEvalCount(data) {
  const value = data && typeof data === 'object'
    ? (data.eval_count !== undefined ? data.eval_count : data.evalCount)
    : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function createOllamaClient({ fetchImpl } = {}) {
  const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args));
  if (typeof doFetch !== 'function') {
    throw new OllamaError('invalid_request', 'A fetch implementation is required.');
  }

  // The single in-flight request token for this client (mutex of 1).
  let inFlight = null;

  async function request(path, init, { timeoutMs, signal } = {}) {
    if (signal && signal.aborted) {
      throw new OllamaError('aborted', 'The request was cancelled.');
    }
    // New request cancels/substitutes the previous one (roadmap §3.1).
    if (inFlight) {
      inFlight.superseded = true;
      inFlight.controller.abort();
    }
    const token = { controller: new AbortController(), superseded: false, timedOut: false };
    inFlight = token;

    const onExternalAbort = () => token.controller.abort();
    if (signal) signal.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => {
      token.timedOut = true;
      token.controller.abort();
    }, timeoutMs);

    const aborted = new Promise((_, reject) => {
      token.controller.signal.addEventListener('abort', () => {
        if (token.superseded) reject(new OllamaError('busy', 'Superseded by a newer Ollama request.'));
        else if (token.timedOut) reject(new OllamaError('timeout', 'The Ollama request timed out.'));
        else reject(new OllamaError('aborted', 'The request was cancelled.'));
      }, { once: true });
    });

    try {
      const fetchPromise = Promise.resolve().then(() =>
        doFetch(path, { ...init, signal: token.controller.signal }));
      // Promise.race also discards any response arriving after abort.
      const response = await Promise.race([fetchPromise, aborted]);
      return response;
    } catch (error) {
      if (error instanceof OllamaError) throw error;
      if (token.superseded) throw new OllamaError('busy', 'Superseded by a newer Ollama request.');
      if (token.timedOut) throw new OllamaError('timeout', 'The Ollama request timed out.');
      if ((signal && signal.aborted) || isAbortRejection(error)) {
        throw new OllamaError('aborted', 'The request was cancelled.');
      }
      // Network failure and CORS rejection look identical from the browser.
      throw new OllamaError('network_error', 'Could not reach the Ollama endpoint. Check that Ollama is running and the URL is correct.');
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      if (inFlight === token) inFlight = null;
    }
  }

  async function parseJson(response) {
    if (!response || typeof response !== 'object') {
      throw new OllamaError('invalid_response', 'The Ollama response was malformed.');
    }
    const ok = typeof response.ok === 'boolean'
      ? response.ok
      : typeof response.status === 'number' && response.status >= 200 && response.status < 300;
    if (!ok) {
      throw new OllamaError('http_error', 'The Ollama endpoint returned an HTTP error.', {
        status: typeof response.status === 'number' ? response.status : undefined,
      });
    }
    try {
      return await response.json();
    } catch {
      throw new OllamaError('invalid_response', 'The Ollama response was not valid JSON.');
    }
  }

  async function listModels({ baseUrl, timeoutMs, signal } = {}) {
    const origin = validateBaseUrl(baseUrl);
    const timeout = resolveTimeout(timeoutMs, DEFAULT_TAGS_TIMEOUT_MS);
    const response = await request(`${origin}/api/tags`, { method: 'GET' }, { timeoutMs: timeout, signal });
    const data = await parseJson(response);
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.models)) {
      throw new OllamaError('invalid_response', 'The Ollama response was malformed.');
    }
    const names = [];
    const seen = new Set();
    for (const entry of data.models) {
      const name = entry && typeof entry.name === 'string' ? entry.name.trim() : '';
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }

  async function chat({
    baseUrl, timeoutMs, signal,
    ...payloadOptions
  } = {}) {
    const origin = validateBaseUrl(baseUrl);
    const payload = buildChatPayload(payloadOptions, false);
    const timeout = resolveTimeout(timeoutMs, DEFAULT_CHAT_TIMEOUT_MS);
    const body = JSON.stringify(payload);
    const response = await request(`${origin}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }, { timeoutMs: timeout, signal });
    const data = await parseJson(response);
    const content = data && typeof data === 'object' && data.message && typeof data.message.content === 'string'
      ? data.message.content
      : null;
    if (content === null) {
      throw new OllamaError('invalid_response', 'The Ollama response was malformed.');
    }
    const doneReason = typeof data.done_reason === 'string' ? data.done_reason : null;
    const evalCount = resolveEvalCount(data);
    return { text: content, content, doneReason, done_reason: doneReason, evalCount, eval_count: evalCount };
  }

  /**
   * Streaming chat: same payload/validation as `chat` but `stream:true`.
   * Reads NDJSON incrementally, concatenates `message.content`, calls
   * `onChunk({chunk, text, textSoFar, chars})` per piece and returns the
   * final `{text, content, doneReason, done_reason}`. No total deadline:
   * the idle timer (default DEFAULT_CHAT_IDLE_TIMEOUT_MS) starts at request
   * time, resets on every raw chunk, and fires `stalled` on inactivity;
   * external abort / supersession (`busy`) end it immediately. Accumulated
   * text past MAX_STREAM_RESPONSE_BYTES aborts as `invalid_response` with
   * reason/detail `verbose_output`, without forwarding the excess chunk.
   */
  async function chatStream({
    baseUrl, signal, onChunk,
    idleTimeoutMs, idle_timeout_ms, timeoutMs,
    ...payloadOptions
  } = {}) {
    const origin = validateBaseUrl(baseUrl);
    if (onChunk !== undefined && onChunk !== null && typeof onChunk !== 'function') {
      throw new OllamaError('invalid_request', 'onChunk must be a function when supplied.');
    }
    const idleMs = resolveTimeout(
      idleTimeoutMs !== undefined ? idleTimeoutMs
        : (idle_timeout_ms !== undefined ? idle_timeout_ms : timeoutMs),
      DEFAULT_CHAT_IDLE_TIMEOUT_MS,
    );
    const payload = buildChatPayload(payloadOptions, true);
    const body = JSON.stringify(payload);

    if (signal && signal.aborted) {
      throw new OllamaError('aborted', 'The request was cancelled.');
    }
    // Mutex of one (shared with chat/listModels): supersede any previous.
    if (inFlight) {
      inFlight.superseded = true;
      inFlight.controller.abort();
    }
    const token = { controller: new AbortController(), superseded: false, stalled: false };
    inFlight = token;
    const onExternalAbort = () => token.controller.abort();
    if (signal) signal.addEventListener('abort', onExternalAbort, { once: true });

    let idleTimer = null;
    const armIdle = () => {
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        token.stalled = true;
        token.controller.abort();
      }, idleMs);
    };
    armIdle();

    const aborted = new Promise((_, reject) => {
      token.controller.signal.addEventListener('abort', () => {
        if (token.superseded) reject(new OllamaError('busy', 'Superseded by a newer Ollama request.'));
        else if (token.stalled) reject(stalledError());
        else reject(new OllamaError('aborted', 'The request was cancelled.'));
      }, { once: true });
    });
    aborted.catch(() => {});

    const classify = (error) => {
      if (error instanceof OllamaError) return error;
      if (token.superseded) return new OllamaError('busy', 'Superseded by a newer Ollama request.');
      if (token.stalled) return stalledError();
      if ((signal && signal.aborted) || isAbortRejection(error)) {
        return new OllamaError('aborted', 'The request was cancelled.');
      }
      return new OllamaError('network_error', 'Could not reach the Ollama endpoint. Check that Ollama is running and the URL is correct.');
    };

    let reader = null;
    try {
      const fetchPromise = Promise.resolve().then(() => doFetch(`${origin}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: token.controller.signal,
      }));
      const response = await Promise.race([fetchPromise, aborted]);
      if (!response || typeof response !== 'object') {
        throw new OllamaError('invalid_response', 'The Ollama response was malformed.');
      }
      const ok = typeof response.ok === 'boolean'
        ? response.ok
        : typeof response.status === 'number' && response.status >= 200 && response.status < 300;
      if (!ok) {
        throw new OllamaError('http_error', 'The Ollama endpoint returned an HTTP error.', {
          status: typeof response.status === 'number' ? response.status : undefined,
        });
      }
      armIdle();

      let text = '';
      let accumulatedBytes = 0;
      let doneReason = null;
      let evalCount = null;
      let sawChunk = false;
      const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
      const decode = (value) => {
        if (typeof value === 'string') return value;
        if (decoder && value instanceof Uint8Array) return decoder.decode(value, { stream: true });
        if (value instanceof Uint8Array) return new TextDecoder().decode(value);
        if (value && typeof value === 'object' && typeof value.toString === 'function') return String(value);
        return '';
      };
      const handleLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let data;
        try { data = JSON.parse(trimmed); } catch {
          throw new OllamaError('invalid_response', 'The Ollama response was not valid JSON.');
        }
        if (!data || typeof data !== 'object' || Array.isArray(data)
          || !data.message || typeof data.message.content !== 'string') {
          throw new OllamaError('invalid_response', 'The Ollama response was malformed.');
        }
        sawChunk = true;
        const piece = data.message.content;
        accumulatedBytes += byteLength(piece);
        if (accumulatedBytes > MAX_STREAM_RESPONSE_BYTES) {
          throw verboseOutputError(accumulatedBytes);
        }
        text += piece;
        if (typeof data.done_reason === 'string') doneReason = data.done_reason;
        const chunkEvalCount = resolveEvalCount(data);
        if (chunkEvalCount !== null) evalCount = chunkEvalCount;
        if (typeof onChunk === 'function') {
          onChunk({ chunk: piece, text, textSoFar: text, chars: text.length });
        }
      };

      let buffer = '';
      const consume = (raw) => {
        buffer += decode(raw);
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          handleLine(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
      };

      const responseBody = response.body;
      if (responseBody && typeof responseBody.getReader === 'function') {
        reader = responseBody.getReader();
        for (;;) {
          const step = await Promise.race([reader.read(), aborted]);
          if (step.done) break;
          if (step.value !== undefined) { armIdle(); consume(step.value); }
        }
        if (decoder) { const tail = decoder.decode(); if (tail) buffer += tail; }
      } else if (responseBody && typeof responseBody[Symbol.asyncIterator] === 'function') {
        const iterator = responseBody[Symbol.asyncIterator]();
        for (;;) {
          const step = await Promise.race([iterator.next(), aborted]);
          if (step.done) break;
          armIdle();
          consume(step.value);
        }
        if (decoder) { const tail = decoder.decode(); if (tail) buffer += tail; }
      } else if (typeof responseBody === 'string') {
        consume(responseBody);
      } else if (typeof response.text === 'function') {
        const rawText = await Promise.race([Promise.resolve().then(() => response.text()), aborted]);
        if (typeof rawText !== 'string') {
          throw new OllamaError('invalid_response', 'The Ollama response was malformed.');
        }
        consume(rawText);
      } else {
        throw new OllamaError('invalid_response', 'The Ollama response was malformed.');
      }
      if (buffer.trim()) handleLine(buffer);
      if (!sawChunk) {
        throw new OllamaError('invalid_response', 'The Ollama response was malformed.');
      }
      return { text, content: text, doneReason, done_reason: doneReason, evalCount, eval_count: evalCount };
    } catch (error) {
      throw classify(error);
    } finally {
      if (idleTimer !== null) clearTimeout(idleTimer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      if (reader && typeof reader.cancel === 'function') {
        try {
          const cancelled = reader.cancel();
          if (cancelled && typeof cancelled.catch === 'function') cancelled.catch(() => {});
        } catch (_) { /* ignore */ }
      }
      if (inFlight === token) inFlight = null;
    }
  }

  return { listModels, chat, chatStream, validateBaseUrl };
}

/** Shared default client backing the standalone helpers. */
const defaultClient = createOllamaClient();

export function listModels(options) {
  return defaultClient.listModels(options);
}

export function chat(options) {
  return defaultClient.chat(options);
}

export function chatStream(options) {
  return defaultClient.chatStream(options);
}
