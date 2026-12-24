const assert = require('node:assert/strict');
const test = require('node:test');

const acceptance = require('../src/stagedDraftAcceptanceService');
const timesheetDrafts = require('../src/timesheetDrafts');

function proposals() {
  return timesheetDrafts.stageBatch([], {
    batchId: 'acceptance-test',
    drafts: [
      {
        clientDraftId: 'success',
        issueId: '1001',
        issueKey: 'APP-101',
        startDate: '2026-07-27',
        startTime: '09:00',
        timeSpentSeconds: 1800,
        description: 'Successful proposal.',
        confirmedByUser: true
      },
      {
        clientDraftId: 'failure',
        issueId: '1002',
        issueKey: 'APP-102',
        startDate: '2026-07-27',
        startTime: '10:00',
        timeSpentSeconds: 1800,
        description: 'Failed proposal.',
        confirmedByUser: true
      }
    ]
  }).drafts;
}

test('bulk acceptance removes successes and preserves failures for retry', async () => {
  let stored = proposals();
  const calls = [];
  const progress = [];
  const store = {
    getStagedTimesheetDrafts: () => stored,
    updateStagedTimesheetDraft: (id, patch, options) => {
      const result = timesheetDrafts.updateDraft(stored, id, patch, options);
      stored = result.drafts;
      return result.draft;
    },
    removeStagedTimesheetDrafts: (ids) => {
      const result = timesheetDrafts.removeDrafts(stored, ids);
      stored = result.drafts;
      return result;
    }
  };
  const result = await acceptance.acceptStagedTimesheetDrafts({
    drafts: stored.map((draft) => ({
      id: draft.id,
      startDate: draft.startDate,
      startTime: draft.startTime,
      timeSpentSeconds: draft.timeSpentSeconds,
      description: draft.description
    }))
  }, {
    store,
    createWorklog: async (payload) => {
      calls.push(payload.issueId);
      if (payload.issueId === '1002') throw new Error('Tempo rejected test row.');
      return { tempoWorklogId: '9001', ...payload };
    },
    onProgress: (snapshot) => progress.push(snapshot)
  });

  assert.deepEqual(calls, ['1001', '1002']);
  assert.deepEqual(progress.map((snapshot) => snapshot.completed), [1, 2]);
  assert.equal(result.succeeded.length, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(result.remaining, 1);
  assert.equal(stored[0].issueId, '1002');
  assert.match(stored[0].lastError, /Tempo rejected test row/);
});

test('one UI action may accept more than the 31-draft MCP staging-call cap', async () => {
  let stored = Array.from({ length: 41 }, (_, index) => (
    timesheetDrafts.normalizeDraft({
      batchId: index < 31 ? 'batch-a' : 'batch-b',
      clientDraftId: `draft-${index + 1}`,
      issueId: String(2000 + index),
      issueKey: `APP-${index + 1}`,
      startDate: '2026-07-27',
      startTime: '09:00',
      timeSpentSeconds: 900,
      description: `Proposal ${index + 1}.`,
      confirmedByUser: true
    })
  ));
  const store = {
    getStagedTimesheetDrafts: () => stored,
    updateStagedTimesheetDraft: (id, patch, options) => {
      const result = timesheetDrafts.updateDraft(stored, id, patch, options);
      stored = result.drafts;
      return result.draft;
    },
    removeStagedTimesheetDrafts: (ids) => {
      const result = timesheetDrafts.removeDrafts(stored, ids);
      stored = result.drafts;
      return result;
    }
  };
  const result = await acceptance.acceptStagedTimesheetDrafts({
    drafts: stored.map((draft) => ({
      id: draft.id,
      startDate: draft.startDate,
      startTime: draft.startTime,
      timeSpentSeconds: draft.timeSpentSeconds,
      description: draft.description
    }))
  }, {
    store,
    createWorklog: async (payload) => ({
      tempoWorklogId: `worklog-${payload.issueId}`
    })
  });

  assert.equal(result.requested, 41);
  assert.equal(result.succeeded.length, 41);
  assert.equal(result.remaining, 0);
});
