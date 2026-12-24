const assert = require('node:assert/strict');
const test = require('node:test');

const configViews = require('../src/configViews');

test('editable settings retain stored account values while operational demo settings are overlaid', () => {
  const stored = {
    demoMode: true,
    jiraBaseUrl: 'https://real.example.atlassian.net',
    jiraEmail: 'real@example.com',
    tempoBaseUrl: 'https://tempo.example.test'
  };

  const editable = configViews.editableSettings(stored);
  const operational = configViews.operationalSettings(stored);

  assert.deepEqual(editable, stored);
  assert.notStrictEqual(editable, stored);
  assert.equal(operational.jiraBaseUrl, 'https://demo.atlassian.net');
  assert.equal(operational.jiraEmail, 'avery.demo@example.com');
});

test('Settings connection tests can explicitly bypass demo mode', () => {
  const settings = { demoMode: true };

  assert.equal(configViews.shouldUseDemoConnection(settings), true);
  assert.equal(configViews.shouldUseDemoConnection(settings, { real: true }), false);
});

test('renderer projections keep work history and unrelated settings out of view', () => {
  const s = {
    demoMode: true,
    jiraBaseUrl: 'test',
    jiraEmail: 'email',
    accountId: 'u',
    activityCaptures: [{ id: 1 }],
    shortcuts: {}
  };
  assert.deepEqual(configViews.forView(s, 'pet.html'), { demoMode: true });
  assert.deepEqual(configViews.forView(s, 'nag.html'), {});
  assert.equal(configViews.forView(s, 'timesheet.html').jiraEmail, undefined);
  assert.equal(configViews.forView(s, 'index.html').activityCaptures, undefined);
  assert.equal(configViews.editableSettings(s).activityCaptures, undefined);
});
