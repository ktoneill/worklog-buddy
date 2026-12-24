const test = require('node:test');
const assert = require('node:assert/strict');
const { isAllowedExternalUrl } = require('../src/safeOpenExternal');

test('allows configured Jira and Tempo HTTPS hosts', () => {
  const settings = {
    jiraBaseUrl: 'https://example.atlassian.net',
    tempoBaseUrl: 'https://api.eu.tempo.io'
  };

  assert.equal(isAllowedExternalUrl('https://example.atlassian.net/browse/ABC-1', settings), true);
  assert.equal(isAllowedExternalUrl('https://api.eu.tempo.io/4/worklogs', settings), true);
});

test('blocks unsafe schemes and unrelated hosts', () => {
  const settings = { jiraBaseUrl: 'https://example.atlassian.net' };

  assert.equal(isAllowedExternalUrl('javascript:alert(1)', settings), false);
  assert.equal(isAllowedExternalUrl('file:///etc/passwd', settings), false);
  assert.equal(isAllowedExternalUrl('https://evil.example/phish', settings), false);
});
