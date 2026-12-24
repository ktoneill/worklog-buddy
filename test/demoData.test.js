const assert = require('node:assert/strict');
const test = require('node:test');

const demo = require('../src/demoData');

test('demo settings replace real account details', () => {
  const settings = demo.withDemoSettings({
    demoMode: true,
    jiraBaseUrl: 'https://real.example.atlassian.net',
    jiraEmail: 'real@example.com',
    kanbanBoardId: '123',
    accountId: 'real-account',
    lastDisplayName: 'Real User'
  });

  assert.equal(settings.jiraBaseUrl, 'https://demo.atlassian.net');
  assert.equal(settings.jiraEmail, 'avery.demo@example.com');
  assert.equal(settings.kanbanBoardId, '4242');
  assert.equal(settings.accountId, demo.DEMO_ACCOUNT_ID);
  assert.equal(settings.lastDisplayName, 'Avery Demo');
});

test('demo mode can create and update worklogs without external APIs', () => {
  const issue = demo.allIssues()[0];
  const created = demo.createWorklog({
    issueId: issue.id,
    timeSpentSeconds: 900,
    description: 'Demo test entry',
    startDate: '2026-05-29',
    startTime: '13:00:00'
  });

  assert.ok(created.tempoWorklogId);
  assert.equal(created.timeSpentSeconds, 900);

  const updated = demo.updateWorklog({
    worklogId: created.tempoWorklogId,
    timeSpentSeconds: 1800,
    description: 'Updated demo test entry'
  });
  assert.equal(updated.timeSpentSeconds, 1800);
  assert.equal(updated.description, 'Updated demo test entry');

  const deleted = demo.deleteWorklog(created.tempoWorklogId);
  assert.deepEqual(deleted, { deleted: true, worklogId: created.tempoWorklogId });
});

test('demo mode provides private-free calendar hints for UI validation', () => {
  const today = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const date = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const activities = demo.calendarActivities({ from: date, to: date });

  assert.equal(activities.length, 2);
  assert.ok(activities.every((activity) => activity.source === 'demo-calendar'));
  assert.ok(activities.some((activity) => activity.title.includes('APP-101')));
  assert.equal(JSON.stringify(activities).includes('@'), false);
});
