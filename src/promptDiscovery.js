'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const discovery = new AsyncLocalStorage();
function signal() {
  return discovery.getStore();
}

// Bound the entire multi-source discovery, including retries and response bodies.
async function discover(load, closed, ms = 8000) {
  const limit = AbortSignal.any([closed, AbortSignal.timeout(ms)]);
  limit.throwIfAborted();
  let cancel;
  const aborted = new Promise((_, reject) => {
    cancel = () => reject(limit.reason);
    limit.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([discovery.run(limit, load), aborted]);
  } finally {
    limit.removeEventListener('abort', cancel);
  }
}
module.exports = { discover, signal };
