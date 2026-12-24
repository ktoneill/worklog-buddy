'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const safety = require('../src/worklogSafety');

test('timing guard accepts later-today and future-day allocations', () => {
  const now = new Date(2026, 9, 13, 12, 7, 0);
  assert.deepEqual(safety.validateWorklogTiming({
    startDate: '2026-10-13',
    startTime: '16:00',
    timeSpentSeconds: 3600
  }, { now }), {
    startDate: '2026-10-13',
    startTime: '16:00:00',
    timeSpentSeconds: 3600
  });
  assert.deepEqual(safety.validateWorklogTiming({
    startDate: '2026-10-20',
    startTime: '09:00',
    timeSpentSeconds: 8 * 3600
  }, { now }), {
    startDate: '2026-10-20',
    startTime: '09:00:00',
    timeSpentSeconds: 8 * 3600
  });
});

test('today without a start time gets a completed quarter-hour interval', () => {
  const now = new Date(2026, 9, 13, 12, 7, 0);
  assert.deepEqual(safety.validateWorklogTiming({
    startDate: '2026-10-13',
    timeSpentSeconds: 1800
  }, { now }), {
    startDate: '2026-10-13',
    startTime: '11:30:00',
    timeSpentSeconds: 1800
  });
});

test('early-day default does not reject an allocation that ends later today', () => {
  const now = new Date(2026, 9, 13, 7, 0, 0);
  assert.deepEqual(safety.validateWorklogTiming({
    startDate: '2026-10-13',
    timeSpentSeconds: 8 * 3600
  }, { now }), {
    startDate: '2026-10-13',
    startTime: '09:00:00',
    timeSpentSeconds: 8 * 3600
  });
});

test('timing guard retains real-date, quarter-hour, and positive-duration checks', () => {
  const now = new Date(2026, 9, 13, 12, 7, 0);
  assert.throws(() => safety.validateWorklogTiming({
    startDate: '2026-02-30', startTime: '09:00', timeSpentSeconds: 900
  }, { now }), /not a real date/);
  assert.throws(() => safety.validateWorklogTiming({
    startDate: '2026-10-20', startTime: '09:07', timeSpentSeconds: 900
  }, { now }), /15-minute boundary/);
  assert.throws(() => safety.validateWorklogTiming({
    startDate: '2026-10-20', startTime: '09:00', timeSpentSeconds: 0
  }, { now }), /at least 900 seconds/);
});

test('exact duplicate detection includes issue, author, date, time, duration, and description', () => {
  const candidate = {
    issueId: '1001',
    authorAccountId: 'acct-1',
    startDate: '2026-10-10',
    startTime: '09:00:00',
    timeSpentSeconds: 1800,
    description: ' Reviewed   implementation '
  };
  const existing = {
    tempoWorklogId: '9001',
    issue: { id: 1001 },
    author: { accountId: 'acct-1' },
    startDate: '2026-10-10',
    startTime: '09:00:00',
    timeSpentSeconds: 1800,
    description: 'Reviewed implementation'
  };
  assert.equal(safety.findExactDuplicate([existing], candidate), existing);
  assert.equal(
    safety.findExactDuplicate([{ ...existing, timeSpentSeconds: 2700 }], candidate),
    null
  );
});

test('known submitted and approved period statuses are locked', () => {
  assert.equal(safety.isLockedApprovalStatus({ status: { key: 'APPROVED' } }), true);
  assert.equal(safety.isLockedApprovalStatus({ status: 'IN_REVIEW' }), true);
  assert.equal(safety.isLockedApprovalStatus({ status: { key: 'OPEN' } }), false);
});
