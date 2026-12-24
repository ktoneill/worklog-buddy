const test = require('node:test');
const assert = require('node:assert/strict');
const { requestJson, parseRetryAfter, setFetchImplementation } = require('../src/apiClient');

test('requestJson retries 429 and returns JSON', async () => {
  let calls = 0;
  const originalFetch = global.fetch;
  global.fetch = async () => {
    calls++;
    if (calls === 1) {
      return new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };

  try {
    const data = await requestJson({ service: 'Test', url: 'https://example.test/x', retries: 1 });
    assert.deepEqual(data, { ok: true });
    assert.equal(calls, 2);
  } finally {
    global.fetch = originalFetch;
  }
});

test('requestJson uses a configured fetch implementation', async () => {
  let called = false;
  setFetchImplementation(async () => {
    called = true;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });

  try {
    const data = await requestJson({ service: 'Test', url: 'https://example.test/custom', retries: 0 });
    assert.deepEqual(data, { ok: true });
    assert.equal(called, true);
  } finally {
    setFetchImplementation(null);
  }
});

test('requestJson never blindly retries an unsafe mutation', async () => {
  let calls = 0;
  setFetchImplementation(async () => {
    calls += 1;
    return new Response('temporarily unavailable', { status: 503 });
  });

  try {
    await assert.rejects(
      requestJson({
        service: 'Test',
        url: 'https://example.test/worklogs',
        init: { method: 'POST', body: '{}' },
        retries: 3
      }),
      /503/
    );
    assert.equal(calls, 1);
  } finally {
    setFetchImplementation(null);
  }
});

test('requestJson may retry an unsafe mutation only with explicit opt-in', async () => {
  let calls = 0;
  setFetchImplementation(async () => {
    calls += 1;
    if (calls === 1) return new Response('temporarily unavailable', { status: 503 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });

  try {
    const result = await requestJson({
      service: 'Test',
      url: 'https://example.test/idempotent-write',
      init: { method: 'POST', body: '{}' },
      retries: 1,
      allowUnsafeRetries: true
    });
    assert.deepEqual(result, { ok: true });
    assert.equal(calls, 2);
  } finally {
    setFetchImplementation(null);
  }
});

test('requestJson times out with an ApiError', async () => {
  const originalFetch = global.fetch;
  global.fetch = (_url, init = {}) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      reject(err);
    });
  });
  try {
    await assert.rejects(
      requestJson({ service: 'Test', url: 'https://example.test/slow', timeoutMs: 20, retries: 0 }),
      /timed out/
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('parseRetryAfter supports seconds and dates', () => {
  assert.equal(parseRetryAfter('2'), 2000);
  assert.equal(parseRetryAfter('not-a-date'), 0);
  assert.ok(parseRetryAfter(new Date(Date.now() + 1000).toUTCString()) > 0);
});
