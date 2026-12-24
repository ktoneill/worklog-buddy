'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, selectionIds, shouldOffer } = require('../src/dailyReview');
const { ReviewEdits, guidance, minutesOf } = require('../renderer/reviewModel');
const day = '2024-01-02';
const row = {
  id: 'a',
  revision: 0,
  state: 'pending',
  startDate: day,
  endDate: day,
  startTime: '09:00',
  endTime: '10:00',
  description: 'Work',
  issueId: '1'
};
test('draft survives rejected saves, changed projections and recheck of another row', () => {
  const m = new ReviewEdits();
  m.merge([row]);
  m.change(row, 'startTime', '10:15');
  assert.deepEqual(m.patches(), [{ id: 'a', revision: 0, startTime: '10:15' }]);
  assert.match(guidance(m.display(row)), /after/);
  m.merge([
    { ...row, revision: 1, endTime: '11:00' },
    { ...row, id: 'b', state: 'submitted' }
  ]);
  assert.equal(minutesOf(m.display(m.rows[0])), 45);
  assert.deepEqual(m.patches(), [{ id: 'a', revision: 1, startTime: '10:15' }]);
  m.merge([{ ...row, revision: 2, startTime: '09:15' }]);
  assert.throws(() => m.patches(), /conflicting/);
  assert.deepEqual(m.patches(['b']), []);
  m.merge([]);
  assert.ok(m.conflict('a'));
  assert.equal(m.display(m.rows[0]).startTime, '10:15');
});
test('only the displayed pending revision may be acted on', () => {
  assert.deepEqual(selectionIds([row], [row]), ['a']);
  for (const r of [
    { ...row, revision: 1 },
    { ...row, state: 'submitted' }
  ])
    assert.throws(() => selectionIds([r], [row]), /changed/);
  assert.throws(() => selectionIds([row], ['a']), /changed/);
});
test('mixed day clips overnight, removes overlapping minutes, excludes planned and historical entries', () => {
  const p = summarize(
    [
      row,
      { ...row, id: 'draft', source: 'mcp', startTime: '09:15', endTime: '10:30', issueId: null },
      { ...row, id: 'old', startDate: '2024-01-01', startTime: '23:45', endTime: '00:15' },
      { ...row, state: 'submitted' },
      { ...row, state: 'planned' },
      { ...row, state: 'discarded' }
    ],
    [{ startDate: day, startTime: '09:15:00', timeSpentSeconds: 1800 }],
    day
  );
  assert.deepEqual(p, {
    day,
    count: 3,
    today: 2,
    older: 1,
    imported: 1,
    loggedSeconds: 1800,
    pendingSeconds: 4500,
    gaps: 1
  });
});
test('review offer is once per local day with remaining work, respecting reminder settings', () => {
  const s = {
    remindersEnabled: true,
    workingHoursEnabled: true,
    workingHoursStart: 9,
    workingHoursEnd: 18
  };
  const now = new Date(day + 'T18:05');
  assert.ok(shouldOffer(s, { count: 1 }, '', now));
  assert.ok(!shouldOffer(s, { count: 1 }, day, now, true));
  assert.ok(!shouldOffer(s, { count: 0 }, '', now));
  assert.ok(!shouldOffer({ ...s, remindersEnabled: false }, { count: 1 }, '', now, true));
  assert.ok(!shouldOffer(s, { count: 1 }, '', new Date(day + 'T16:05')));
});

test('only clean intervals are ready, with one direct next action for each exception', () => {
  const { reviewState } = require('../renderer/reviewModel');
  for (const [patch, expected] of [
    [{}, 'ready'],
    [{ needsVerification: true }, 'confirm'],
    [{ issueId: null }, 'issue'],
    [{ description: ' ' }, 'description'],
    [{ runningTimer: true }, 'locked'],
    [{ state: 'uncertain' }, 'recheck'],
    [{ lastError: 'Rejected' }, 'retry'],
    [{ endTime: '09:02' }, 'adjust'],
    [{ state: 'submitted' }, 'history']
  ])
    assert.equal(reviewState({ ...row, ...patch }).kind, expected);
});
test('overlap checks include hidden dates and other pending work, with adjacent edges allowed', () => {
  const { findOverlaps } = require('../renderer/reviewModel');
  const adjacent = { ...row, id: 'b', startTime: '10:00', endTime: '10:45' };
  assert.equal(findOverlaps([row, adjacent], []).size, 0);
  assert.equal(findOverlaps([row, { ...adjacent, startTime: '09:45' }], []).size, 2);
  const midnight = { ...row, startTime: '00:00', endTime: '00:30' };
  const logged = [
    { startDate: '2024-01-01', startTime: '23:45:00', timeSpentSeconds: 1800, issueKey: 'JOB-2' }
  ];
  assert.match(findOverlaps([midnight], logged).get('a'), /JOB-2/);
});

test('preview totals validated worklogs per project without descriptions or issue lists', () => {
  const { submissionSummary } = require('../src/dailyReview');
  const entry = (minutes, projectKey = 'APP', startDate = '2026-12-16', endDate = startDate) => ({
    payload: { startDate, timeSpentSeconds: minutes * 60, description: 'Private notes' },
    endDate,
    projectKey,
    projectName: 'Product',
    issueKey: projectKey + '-3'
  });
  const summary = submissionSummary([
    entry(60),
    entry(30, 'OPS'),
    entry(30),
    entry(30),
    entry(30, 'OPS')
  ]);
  assert.equal(summary.total, '3h');
  assert.match(summary.context, /^5 entries · Wednesday, December 16/);
  assert.deepEqual(summary.projects, [
    { name: 'APP · Product', duration: '2h' },
    { name: 'OPS · Product', duration: '1h' }
  ]);
  const overnight = submissionSummary([entry(75, 'APP', '2025-12-31', '2026-01-01')]);
  assert.equal(overnight.total, '1h 15m');
  assert.match(overnight.context, /1 entry · Dec 31, 2025.*Jan 1, 2026/);
});
test('three-second countdown preserves fractions while paused and ignores sleep', () => {
  const tick = require('../src/submissionPreview').countdown();
  for (let t = 0; t <= 1250; t += 250) tick(t, false);
  assert.equal(tick(1300, true), 2);
  assert.equal(tick(8000, true), 2);
  assert.equal(tick(8100, false), 2);
  assert.equal(tick(18100, false), 2);
  for (let t = 18350; t < 19850; t += 250) assert.ok(tick(t, false) > 0);
  assert.equal(tick(19850, false), 0);
});

test('leaving the preview starts a fresh three seconds even after a late hover', () => {
  const tick = require('../src/submissionPreview').countdown();
  for (let t = 0; t <= 2750; t += 250) tick(t, false);
  assert.equal(tick(2800, true, true), 3);
  assert.equal(tick(7200, true, true), 3);
  assert.equal(tick(7300, false), 3);
  for (let t = 7550; t < 10300; t += 250) assert.ok(tick(t, false) > 0);
  assert.equal(tick(10300, false), 0);
});
