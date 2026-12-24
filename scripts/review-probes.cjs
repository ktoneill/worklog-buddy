// Diagnostic only. Replace each known failure with a regression assertion in its owning phase.
const assert = require('node:assert/strict');
const { proposeIntervals, prepareSubmission } = require('../src/checkpointReview');
const { coordinator } = require('../src/worklogCoordinator');
const at = (time) => new Date('2026-12-16T' + time + ':00');
const point = (time, issueId) => ({
  id: time,
  issueId,
  issueSummary: 'Demo',
  capturedAt: at(time).toISOString()
});
async function probe() {
  const input = {
    issueId: '1',
    startDate: '2026-12-16',
    startTime: '09:00',
    timeSpentSeconds: 900,
    authorAccountId: 'demo'
  };
  const ledger = [];
  const fake = { listWorklogs: async () => ledger };
  const writer = coordinator({
    store: {
      context: () => 1,
      assertContext() {},
      getAttempts: () => [],
      saveAttempts() {},
      getWorklogSubmissionReceipt() {},
      recordWorklogSubmissionReceipt() {}
    },
    account: () => 'demo',
    remote: () => ({
      listWorklogsForUser: fake.listWorklogs,
      createWorklog: async (body, hooks) => {
        hooks.beforeMutation();
        const row = { ...body, id: '1' };
        ledger.push(row);
        return row;
      }
    })
  });
  await Promise.all([1, 2].map(() => writer.run('create', input)));
  assert.equal(ledger.length, 1);
  console.log('PASS #3 one write for simultaneous submissions');
  ledger.length = 0;
  const a = point('09:00', '1'),
    b = point('10:00', '2'),
    now = at('17:00');
  const edited = {
    ...proposeIntervals([a], [], { now: at('09:15') })[0],
    editedAt: at('09:15').toISOString(),
    description: 'edited'
  };
  const rows = proposeIntervals([a, point('09:30', '1'), b], [edited], { now });
  assert.equal(rows[1].startTime, '10:00');
  assert.equal(rows[0].endTime, '10:00');
  assert.equal(rows[0].description, 'edited');
  console.log('PASS #4 description edit preserved across continuation');
  const single = proposeIntervals([a], [], { now });
  const deps = {
    ...fake,
    now,
    accountId: 'demo',
    resolveIssues: async () => [{ id: '1' }]
  };
  await assert.rejects(prepareSubmission(single, [single[0].id], deps), /Verify/);
  const prepared = await prepareSubmission(rows, [rows[0].id], deps);
  assert.equal(prepared[0].payload.timeSpentSeconds, 3600);
  console.log('PASS #5 unsupported eight-hour tail blocked');
  await writer.run('create', prepared[0].payload);
  await assert.rejects(
    writer.run('create', { ...input, issueId: '2', submissionId: 'clock:123' }),
    /Overlaps/
  );
  assert.equal(ledger.length, 1);
  console.log('PASS #6 clock-out respects reviewed worklogs');
}
probe().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
