const assert = require('node:assert/strict');
const test = require('node:test');

const drafts = require('../src/timesheetDrafts');

function proposal(overrides = {}) {
  return {
    clientDraftId: 'meeting-1',
    issueId: '1001',
    issueKey: 'APP-101',
    issueSummary: 'Calendar-assisted worklog',
    projectKey: 'APP',
    projectName: 'Worklog Buddy',
    startDate: '2026-07-27',
    startTime: '10:15',
    timeSpentSeconds: 1800,
    description: 'Reviewed calendar-assisted worklog flow.',
    confirmedByUser: true,
    ...overrides
  };
}

test('staged draft batches are idempotent and update by client identity', () => {
  let id = 0;
  const options = {
    now: '2026-07-27T12:00:00.000Z',
    idFactory: () => `fixed-${++id}`
  };
  const first = drafts.stageBatch([], {
    batchId: 'week-2026-07-27',
    drafts: [proposal()]
  }, options);
  assert.equal(first.added, 1);
  assert.equal(first.updated, 0);
  assert.equal(first.drafts[0].id, 'draft_fixed-1');

  const retried = drafts.stageBatch(first.drafts, {
    batchId: 'week-2026-07-27',
    drafts: [proposal()]
  }, options);
  assert.equal(retried.added, 0);
  assert.equal(retried.updated, 0);
  assert.equal(retried.unchanged, 1);
  assert.equal(retried.drafts.length, 1);

  const revised = drafts.stageBatch(retried.drafts, {
    batchId: 'week-2026-07-27',
    drafts: [proposal({ timeSpentSeconds: 2700 })]
  }, options);
  assert.equal(revised.updated, 1);
  assert.equal(revised.drafts[0].id, 'draft_fixed-1');
  assert.equal(revised.drafts[0].timeSpentSeconds, 2700);
});

test('draft validation enforces numeric Jira ids and quarter-hour boundaries', () => {
  assert.throws(
    () => drafts.normalizeDraft({
      ...proposal(),
      batchId: 'batch-1',
      issueId: '1001 OR 1=1'
    }),
    /numeric Jira issue id/
  );
  assert.throws(
    () => drafts.normalizeDraft({
      ...proposal(),
      batchId: 'batch-1',
      confirmedByUser: false
    }),
    /confirmedByUser/
  );
  assert.throws(
    () => drafts.normalizeDraft({
      ...proposal(),
      batchId: 'batch-1',
      startTime: '10:07'
    }),
    /15-minute boundary/
  );
  assert.throws(
    () => drafts.normalizeDraft({
      ...proposal(),
      batchId: 'batch-1',
      timeSpentSeconds: 1000
    }),
    /multiple of 900/
  );
});

test('review edits are bounded and selected drafts can be removed together', () => {
  const staged = drafts.stageBatch([], {
    batchId: 'batch-1',
    drafts: [
      proposal(),
      proposal({
        clientDraftId: 'meeting-2',
        startTime: '11:00',
        description: 'Second proposal.'
      })
    ]
  }, {
    idFactory: (() => {
      let id = 0;
      return () => `id-${++id}`;
    })()
  });
  const firstId = staged.drafts[0].id;
  const edited = drafts.updateDraft(staged.drafts, firstId, {
    startDate: '2026-07-28',
    startTime: '13:30',
    timeSpentSeconds: 3600,
    description: 'Updated during bulk review.'
  });
  assert.equal(edited.draft.startDate, '2026-07-28');
  assert.equal(edited.draft.issueId, '1001');

  const removed = drafts.removeDrafts(edited.drafts, [firstId]);
  assert.equal(removed.removed.length, 1);
  assert.equal(removed.drafts.length, 1);
});

test('staging accepts confirmed later-today and future-day allocations', () => {
  const laterToday = drafts.normalizeDraft({
    ...proposal(),
    batchId: 'batch-later-today',
    startDate: '2026-10-13',
    startTime: '16:00'
  }, { validationNow: new Date(2026, 9, 13, 12, 0) });
  assert.equal(laterToday.startDate, '2026-10-13');
  assert.equal(laterToday.startTime, '16:00:00');

  const futureDay = drafts.normalizeDraft({
    ...proposal(),
    batchId: 'batch-future',
    startDate: '2026-10-20',
    startTime: '09:00'
  }, { validationNow: new Date(2026, 9, 13, 12, 0) });
  assert.equal(futureDay.startDate, '2026-10-20');
  assert.equal(futureDay.startTime, '09:00:00');
});
