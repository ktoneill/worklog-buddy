const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_RETRIES = 2;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

let fetchImplementation = null;

class ApiError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ApiError';
    this.service = details.service || '';
    this.status = details.status || 0;
    this.statusText = details.statusText || '';
    this.url = details.url || '';
    this.body = details.body || '';
    this.retryAfterMs = details.retryAfterMs || 0;
    this.cause = details.cause;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfter(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, ts - Date.now());
}

function retryDelay(attempt, retryAfterMs) {
  if (retryAfterMs > 0) return Math.min(retryAfterMs, 30000);
  return Math.min(30000, 400 * Math.pow(2, attempt));
}

async function readJsonOrNull(res) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    return text;
  }
}

async function requestJson({
  service,
  url,
  init = {},
  headers = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retries = DEFAULT_RETRIES,
  allowUnsafeRetries = false,
  hintForStatus
}) {
  const method = (init.method || 'GET').toUpperCase();
  // A timed-out POST/PUT/DELETE may already have reached the server. Retrying
  // it automatically can duplicate or repeat a mutation, so callers must
  // explicitly opt into unsafe-method retries only when they have a server-
  // enforced idempotency key. Tempo worklog writes deliberately do not opt in.
  const retryLimit = IDEMPOTENT_METHODS.has(method) || allowUnsafeRetries
    ? Math.max(0, Number(retries) || 0)
    : 0;
  const fetchImpl = fetchImplementation || global.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new ApiError(
      `${service} request failed @ ${url}: fetch is not available`,
      { service, url }
    );
  }
  const discovery = require('./promptDiscovery').signal();
  const mergedHeaders = {
    Accept: 'application/json',
    ...headers,
    ...(init.headers || {})
  };
  if (init.body && !mergedHeaders['Content-Type']) mergedHeaders['Content-Type'] = 'application/json';

  let lastError = null;
  for (let attempt = 0; attempt <= retryLimit; attempt++) {
    discovery?.throwIfAborted();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      console.log(`[${service}] ${method} ${url}`);
      const res = await fetchImpl(url, { ...init, headers: mergedHeaders, signal: discovery ? AbortSignal.any([discovery, controller.signal]) : controller.signal });
      if (res.ok) return await readJsonOrNull(res);

      const body = await res.text().catch(() => '');
      const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
      const retryable = RETRYABLE_STATUS.has(res.status);
      if (retryable && attempt < retryLimit) {
        await sleep(retryDelay(attempt, retryAfterMs));
        continue;
      }

      const hint = typeof hintForStatus === 'function' ? (hintForStatus(res.status) || '') : '';
      throw new ApiError(
        `${service} ${res.status} ${res.statusText} @ ${url}: ${body.slice(0, 300)}${hint}`,
        {
          service,
          status: res.status,
          statusText: res.statusText,
          url,
          body,
          retryAfterMs
        }
      );
    } catch (err) {
      discovery?.throwIfAborted();
      lastError = err;
      const aborted = err && err.name === 'AbortError';
      if ((aborted || err instanceof TypeError) && attempt < retryLimit) {
        await sleep(retryDelay(attempt, 0));
        continue;
      }
      if (err instanceof ApiError) throw err;
      throw new ApiError(
        `${service} request failed @ ${url}: ${aborted ? `timed out after ${timeoutMs}ms` : (err.message || String(err))}`,
        { service, url, cause: err }
      );
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

function setFetchImplementation(fetchImpl) {
  if (fetchImpl != null && typeof fetchImpl !== 'function') {
    throw new TypeError('fetch implementation must be a function.');
  }
  fetchImplementation = fetchImpl || null;
}

module.exports = {
  ApiError,
  requestJson,
  parseRetryAfter,
  setFetchImplementation
};
