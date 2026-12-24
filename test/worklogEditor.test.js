const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculate, proposal } = require('../renderer/worklogEditor');
const base = { date: '2026-12-16', start: '09:00', hours: 1.25 };
test('end or decimal duration produce identical normalized worklogs', () => {
  const value = calculate(base);
  assert.deepEqual(value.payload, {
    startDate: base.date,
    startTime: '09:00:00',
    timeSpentSeconds: 4500
  });
  assert.deepEqual(value, calculate({ ...base, mode: 'end', end: '10:15' }));
  assert.equal(calculate({ ...base, hours: 0.4 }).minutes, 30);
});
test('incomplete, short, zero and backwards intervals cannot submit', () => {
  for (const changes of [
    { date: '' },
    { start: '' },
    { hours: '' },
    { hours: 0 },
    { hours: 0.08 },
    { hours: 25 },
    { mode: 'end', end: '08:00' },
    { mode: 'end', end: '' }
  ])
    assert.throws(() => calculate({ ...base, ...changes }));
});
test('midnight proposals and rounding carry the actual date', () => {
  assert.deepEqual(proposal(1, new Date(2026, 11, 17, 0, 6)), {
    date: base.date,
    start: '23:00',
    hours: 1,
    proposed: true
  });
  const result = calculate({ ...base, start: '23:54', hours: 0.25 });
  assert.deepEqual(result.payload, {
    startDate: '2026-12-17',
    startTime: '00:00:00',
    timeSpentSeconds: 900
  });
  const overnight = calculate({ ...base, mode: 'end', start: '23:30', end: '00:30', overnight: true });
  assert.equal(overnight.minutes, 60);
  assert.equal(overnight.endDate, '2026-12-17');
});
