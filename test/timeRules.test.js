'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const rules = require('../src/timeRules');
const browser = vm.createContext({ window: {} });
for (const file of [
  'src/timeRules',
  'renderer/availability',
  'renderer/worklogEditor',
  'renderer/reviewModel'
]) {
  vm.runInContext(fs.readFileSync(require.resolve('../' + file), 'utf8'), browser);
}
test('sandboxed entry and review agree with write validation across clock changes', (t) => {
  const tz = process.env.TZ;
  t.after(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });
  process.env.TZ = 'America/New_York';
  for (const [date, seconds] of [
    ['2024-03-10', 3600],
    ['2024-11-03', 10800]
  ]) {
    const row = { startDate: date, endDate: date, startTime: '01:00', endTime: '03:00' };
    const result = browser.window.WorklogEditor.calculate({
      date,
      start: '01:00',
      end: '03:00',
      mode: 'end'
    });
    assert.equal(result.payload.timeSpentSeconds, seconds);
    assert.deepEqual({ ...result.payload }, rules.timingFor(row));
    assert.equal(browser.timeProblem(row), '');
  }
  const missing = {
    startDate: '2024-03-10',
    endDate: '2024-03-10',
    startTime: '02:15',
    endTime: '03:45'
  };
  assert.match(browser.timeProblem(missing), /does not exist/);
  assert.throws(
    () => rules.validateWorklogTiming({ ...missing, timeSpentSeconds: 900 }),
    /does not exist/
  );
  assert.throws(
    () =>
      browser.window.WorklogEditor.calculate({
        date: missing.startDate,
        start: missing.startTime,
        hours: 1
      }),
    /valid local/
  );
});
test('planned manual work can be in the future while review requires completed quarters', () => {
  const row = {
    startDate: '2099-05-07',
    endDate: '2099-05-07',
    startTime: '13:00',
    endTime: '14:00'
  };
  assert.match(browser.timeProblem(row), /future/);
  assert.throws(() => rules.timingFor({ ...row, endTime: '14:02' }), /15-minute/);
  const manual = browser.window.WorklogEditor.calculate({
    date: row.startDate,
    start: row.startTime,
    hours: 1
  });
  assert.deepEqual({ ...manual.payload }, rules.validateWorklogTiming(manual.payload));
});

test('repeated-hour end survives staging, preview, reservations and explicit edits', async (t) => {
  const tz = process.env.TZ;
  t.after(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });
  process.env.TZ = 'America/New_York';
  const { normalizeDraft } = require('../src/timesheetDrafts');
  const { mergeMcpDrafts } = require('../src/unifiedReview');
  const { prepareSubmission } = require('../src/checkpointReview');
  const draft = normalizeDraft({
    issueId: '42',
    issueKey: 'ISS-42',
    batchId: 'batch',
    clientDraftId: 'draft',
    description: 'test',
    confirmedByUser: true,
    startDate: '2024-11-03',
    startTime: '00:00',
    timeSpentSeconds: 9000
  });
  const [row] = mergeMcpDrafts([], [draft]);
  const [prepared] = await prepareSubmission([row], [row.id], {
    resolveIssues: async () => [{ id: '42' }],
    listWorklogs: async () => [],
    accountId: 'user'
  });
  assert.equal(prepared.payload.timeSpentSeconds, 9000);
  assert.equal(browser.minutesOf(row), 150);
  assert.equal(rules.spans([], [row])[0].end, Date.parse('2024-11-03T06:30Z'));
  const first = { ...row, endInstant: '2024-11-03T05:30:00.000Z' };
  assert.equal(rules.timingFor(first).timeSpentSeconds, 5400);
  assert.throws(() => rules.timingFor({ ...first, endTime: '01:45' }), /end again/);
  assert.throws(
    () => rules.timingFor({ ...row, startTime: '01:00', observedStartAt: '2024-11-03T06:00Z' }),
    /ambiguous/
  );
});

test('changed system zone cannot silently shorten an unedited confirmed draft', () => {
  const row = { source: 'mcp', sourceDuration: 9000, startDate: '2024-02-01',
    endDate: '2024-02-01', startTime: '00:00', endTime: '01:30' };
  assert.throws(() => rules.timingFor(row), /original duration/);
});

test('clock out proposes a draggable range ending on the last completed quarter', () => {
  const start = new Date('2026-12-18T12:30:24');
  const at = time => rules.clockProposal(start, new Date('2026-12-18T' + time));
  assert.deepEqual(at('14:09:15'), { date: '2026-12-18', start: '12:30', hours: 1.5 });
  assert.equal(at('14:15:00').hours, 1.75);
  assert.equal(at('12:44:59').hours, '');
  assert.equal(rules.clockProposal(start, new Date('2026-12-19T00:03:00')).hours, 11.5);
});
