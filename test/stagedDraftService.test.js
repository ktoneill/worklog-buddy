const assert = require('node:assert/strict');
const test = require('node:test');

const stagedDraftService = require('../src/stagedDraftService');
const timesheetDrafts = require('../src/timesheetDrafts');

function fixture() {
  let stored = [];
  const store = {
    getSettings: () => ({ demoMode: false }),
    getStagedTimesheetDrafts: () => stored,
    stageTimesheetDrafts: (input) => {
      const result = timesheetDrafts.stageBatch(stored, input);
      stored = result.drafts;
      return result;
    }
  };
  return {
    store,
    jira: {
      getIssuesFullByIds: async () => [{
        id: '1001',
        key: 'APP-101',
        summary: 'Canonical Jira summary',
        projectKey: 'APP',
        projectName: 'Worklog Buddy'
      }]
    },
    demoData: { isDemoMode: () => false }
  };
}

function args(overrides = {}) {
  return {
    batchId: 'calendar-2026-07-27',
    drafts: [{
      clientDraftId: 'event-1',
      issueId: '1001',
      issueKey: 'APP-101',
      startDate: '2026-07-27',
      startTime: '09:30',
      timeSpentSeconds: 2700,
      description: 'Reviewed the proposal.',
      confirmedByUser: true,
      ...overrides
    }]
  };
}

test('staging resolves canonical Jira details and never creates a worklog', async () => {
  const deps = fixture();
  const result = await stagedDraftService.stageTimesheetDrafts(args(), deps);
  assert.equal(result.added, 1);
  assert.equal(result.stagedCount, 1);
  assert.equal(result.drafts[0].issueSummary, 'Canonical Jira summary');
  assert.match(result.review.submission, /No Tempo worklogs were created/);

  const listed = stagedDraftService.getStagedTimesheetDrafts(deps);
  assert.equal(listed.count, 1);
  assert.equal(listed.totalSeconds, 2700);
});

test('staging rejects mismatched issue keys atomically', async () => {
  const deps = fixture();
  await assert.rejects(
    stagedDraftService.stageTimesheetDrafts(
      args({ issueKey: 'OTHER-9' }),
      deps
    ),
    /does not match Jira APP-101/
  );
  assert.equal(deps.store.getStagedTimesheetDrafts().length, 0);
});

test('MCP staging service preserves a confirmed future-day allocation for review', async () => {
  const deps = fixture();
  const result = await stagedDraftService.stageTimesheetDrafts(args({
    startDate: '2026-10-20',
    startTime: '16:00',
    timeSpentSeconds: 8 * 3600
  }), deps);
  assert.equal(result.drafts[0].startDate, '2026-10-20');
  assert.equal(result.drafts[0].startTime, '16:00:00');
  assert.equal(result.drafts[0].timeSpentSeconds, 8 * 3600);
  assert.equal(result.drafts[0].confirmedByUser, true);
  assert.match(result.review.submission, /No Tempo worklogs were created/);
});
