'use strict';

process.env.TZ = 'America/New_York';

const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../src/reminderPolicy');

const SETTINGS = {
  dailyTargetHours: 8,
  workingHoursStart: 9,
  workingDays: [1, 2, 3, 4, 5]
};

test('today target uses confirmed live seconds only and ignores staged or running time', () => {
  const now = new Date(2026, 9, 13, 16, 0, 0).getTime();
  const state = policy.evaluateTodayTarget({
    nowMs: now,
    cacheDate: '2026-10-13',
    confirmedSeconds: 7 * 3600,
    stagedSeconds: 3600,
    activeClockSeconds: 3600,
    settings: SETTINGS
  });
  assert.equal(state.complete, false);
  assert.equal(state.confirmedSeconds, 7 * 3600);
});

test('a complete current working day suppresses its nag until the next configured day', () => {
  const now = new Date(2026, 9, 13, 16, 0, 0).getTime();
  const state = policy.evaluateTodayTarget({
    nowMs: now,
    cacheDate: '2026-10-13',
    confirmedSeconds: 8 * 3600,
    settings: SETTINGS
  });
  assert.equal(state.complete, true);
  assert.equal(state.shouldSuppressNag, true);
  assert.equal(new Date(state.nextWorkingStartMs).toString(), new Date(2026, 9, 14, 9, 0, 0).toString());
});

test('Friday completion skips the weekend and honors the configured start hour', () => {
  const now = new Date(2026, 9, 16, 17, 30, 0).getTime();
  const next = policy.nextWorkingStartMs(now, {
    workingHoursStart: 8,
    workingDays: [1, 2, 3, 4, 5]
  });
  assert.equal(new Date(next).toString(), new Date(2026, 9, 19, 8, 0, 0).toString());
});

test('custom working days are honored instead of assuming calendar tomorrow', () => {
  const now = new Date(2026, 9, 14, 15, 0, 0).getTime();
  const next = policy.nextWorkingStartMs(now, {
    workingHoursStart: 10,
    workingDays: [1, 3, 5]
  });
  assert.equal(new Date(next).toString(), new Date(2026, 9, 16, 10, 0, 0).toString());
});

test('configured quarter-hour daily targets are used for confirmed leave or work totals', () => {
  const now = new Date(2026, 9, 13, 16, 0, 0).getTime();
  const state = policy.evaluateTodayTarget({
    nowMs: now,
    cacheDate: '2026-10-13',
    confirmedSeconds: Math.round(7.5 * 3600),
    settings: { ...SETTINGS, dailyTargetHours: 7.5 }
  });
  assert.equal(state.targetSeconds, Math.round(7.5 * 3600));
  assert.equal(state.complete, true);
});

test('a prior-day total never suppresses today or hides a current deficit', () => {
  const now = new Date(2026, 9, 13, 16, 0, 0).getTime();
  const state = policy.evaluateTodayTarget({
    nowMs: now,
    cacheDate: '2026-10-12',
    confirmedSeconds: 8 * 3600,
    settings: SETTINGS
  });
  assert.equal(state.cacheIsCurrent, false);
  assert.equal(state.complete, false);
  assert.equal(state.shouldSuppressNag, false);
});

test('a non-working day is not mislabeled as a completed target day', () => {
  const now = new Date(2026, 9, 17, 12, 0, 0).getTime();
  const state = policy.evaluateTodayTarget({
    nowMs: now,
    cacheDate: '2026-10-17',
    confirmedSeconds: 8 * 3600,
    settings: SETTINGS
  });
  assert.equal(state.workingDay, false);
  assert.equal(state.complete, false);
});
