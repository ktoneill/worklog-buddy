const { test } = require('node:test');
const assert = require('node:assert/strict');
const { testDraft } = require('../src/connectionTest');
const saved = Object.freeze({
  jiraBaseUrl: 'https://saved.invalid',
  jiraEmail: 'a@example.com',
  tempoBaseUrl: 'https://tempo.invalid'
});
const store = {
  getSettings: () => saved,
  getJiraToken: async () => 'stored',
  getTempoToken: async () => 'stored'
};
test('a rejected test uses the candidate and leaves inputs and saved values intact', async () => {
  const draft = Object.freeze({ email: saved.jiraEmail, base: 'https://draft.invalid', token: 'new' });
  let call;
  await assert.rejects(
    testDraft('jira', draft, {
      store,
      request: async (url, opts) => {
        call = { url, ...opts };
        return { ok: false, status: 401 };
      }
    }),
    /HTTP 401/
  );
  assert.equal(call.url, 'https://draft.invalid/rest/api/3/myself');
  assert.equal(
    call.headers.Authorization,
    'Basic ' + Buffer.from(draft.email + ':new').toString('base64')
  );
  assert.equal(call.redirect, 'error');
  assert.equal(await store.getJiraToken(), 'stored');
  assert.equal(draft.token, 'new');
});
test('saved token cannot follow a changed endpoint, email or insecure URL', async () => {
  let calls = 0;
  const request = async () => {
    calls++;
    return { ok: true, json: async () => ({ results: [] }) };
  };
  for (const base of [
    'http://tempo.invalid',
    'https://user@tempo.invalid',
    'https://tempo.invalid/path',
    'https://other.invalid',
    'https://tempo.invalid?query'
  ])
    await assert.rejects(testDraft('tempo', { base }, { store, request }));
  await assert.rejects(
    testDraft('jira', { base: saved.jiraBaseUrl, email: 'b@example.com' }, { store, request })
  );
  assert.equal(calls, 0);
  assert.ok((await testDraft('tempo', { base: saved.tempoBaseUrl + '/' }, { store, request })).ok);
  assert.equal(calls, 1);
});
test('calendar tests use the pending private URL without keychain writes', async () => {
  const url = 'https://calendar.invalid/private';
  const calendar = { testConnection: async (options) => ({ count: Number(options.url === url) }) };
  assert.equal((await testDraft('calendar', { url }, { calendar, store })).count, 1);
});
