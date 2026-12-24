'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createWorklogSafely } = require('../src/worklogWriteService');

const params = {
  issueId: '1001',
  authorAccountId: 'acct-1',
  startDate: '2026-10-10',
  startTime: '09:00',
  timeSpentSeconds: 1800,
  description: 'Implemented the safety guard.'
};

function matchingWorklog() {
  return {
    tempoWorklogId: '9001',
    issue: { id: 1001 },
    author: { accountId: 'acct-1' },
    startDate: '2026-10-10',
    startTime: '09:00:00',
    timeSpentSeconds: 1800,
    description: 'Implemented the safety guard.'
  };
}

test('an exact existing worklog prevents a duplicate remote write', async () => {
  let writes = 0;
  const result = await createWorklogSafely(params, {
    now: new Date(2026, 9, 13, 12, 0),
    listWorklogs: async () => [matchingWorklog()],
    createRemote: async () => { writes += 1; },
    checkPeriod: async () => ({ available: true, status: 'OPEN' })
  });
  assert.equal(writes, 0);
  assert.equal(result.tempoWorklogId, '9001');
  assert.equal(result.duplicatePrevented, true);
});

test('an uncertain write is reconciled once instead of being retried', async () => {
  let reads = 0;
  let writes = 0;
  const result = await createWorklogSafely(params, {
    now: new Date(2026, 9, 13, 12, 0),
    listWorklogs: async () => (++reads === 1 ? [] : [matchingWorklog()]),
    createRemote: async () => {
      writes += 1;
      const error = new Error('network reset');
      error.status = 0;
      throw error;
    },
    checkPeriod: async () => ({ available: true, status: 'OPEN' })
  });
  assert.equal(writes, 1);
  assert.equal(reads, 2);
  assert.equal(result.reconciliationReason, 'post-error-match');
});

test('an unresolved uncertain write requires human reconciliation', async () => {
  let writes = 0;
  await assert.rejects(
    createWorklogSafely(params, {
      now: new Date(2026, 9, 13, 12, 0),
      listWorklogs: async () => [],
      createRemote: async () => {
        writes += 1;
        const error = new Error('gateway timeout');
        error.status = 504;
        throw error;
      },
      checkPeriod: async () => ({ available: false })
    }),
    (error) => error.code === 'WORKLOG_OUTCOME_UNCERTAIN'
  );
  assert.equal(writes, 1);
});

test('later-today and future-day writes reach duplicate and period preflight', async () => {
  const candidates = [
    { startDate: '2026-10-13', startTime: '16:00' },
    { startDate: '2026-10-20', startTime: '09:00' }
  ];
  const reads = [];
  const periods = [];
  const writes = [];
  for (const timing of candidates) {
    await createWorklogSafely({ ...params, ...timing }, {
      now: new Date(2026, 9, 13, 12, 0),
      listWorklogs: async (range) => { reads.push(range); return []; },
      checkPeriod: async (range) => { periods.push(range); return { available: true, status: 'OPEN' }; },
      createRemote: async (candidate) => { writes.push(candidate); return { tempoWorklogId: `w-${writes.length}` }; }
    });
  }
  assert.deepEqual(reads.map(({ from, to }) => [from, to]), [
    ['2026-10-13', '2026-10-13'],
    ['2026-10-20', '2026-10-20']
  ]);
  assert.deepEqual(periods.map(({ date }) => date), ['2026-10-13', '2026-10-20']);
  assert.deepEqual(writes.map(({ startDate }) => startDate), ['2026-10-13', '2026-10-20']);
});

test('known locked periods and definite Tempo rejections remain blocking', async () => {
  let writes = 0;
  await assert.rejects(
    createWorklogSafely(params, {
      now: new Date(2026, 9, 13, 12, 0),
      listWorklogs: async () => [],
      checkPeriod: async () => { throw new Error('Tempo period is APPROVED.'); },
      createRemote: async () => { writes += 1; }
    }),
    /APPROVED/
  );
  assert.equal(writes, 0);

  const serverError = new Error('Tempo rejected this future allocation.');
  serverError.status = 400;
  await assert.rejects(
    createWorklogSafely({ ...params, startDate: '2026-10-20' }, {
      now: new Date(2026, 9, 13, 12, 0),
      listWorklogs: async () => [],
      checkPeriod: async () => ({ available: false, reason: 'period-api-unavailable' }),
      createRemote: async () => { writes += 1; throw serverError; }
    }),
    (error) => error === serverError
  );
  assert.equal(writes, 1);
});
