const { test } = require('node:test');
const assert = require('node:assert/strict');
const { gaps, spans, nextFree, midnight, conflict } = require('../renderer/availability');
const date = '2024-01-02';
const at = (time) => Date.parse(date + 'T' + time);
const log = (time, minutes, id = 1, startDate = date) => ({
  startDate,
  startTime: time,
  timeSpentSeconds: minutes * 60,
  tempoWorklogId: id
});
const pending = {
  id: 'a',
  state: 'pending',
  startDate: date,
  endDate: date,
  startTime: '10:00',
  endTime: '11:00'
};
test('carry-in, overlapping reservations, and partial quarters produce safe start choices', () => {
  const busy = spans([log('23:45', 30, 2, '2024-01-01'), log('09:08', 63)], [pending]);
  const free = gaps(date, busy, at('12:07'));
  assert.deepEqual(free, [
    { start: at('00:15'), end: at('09:00') },
    { start: at('11:00'), end: at('12:00') }
  ]);
  const grid = require('../renderer/timeGrid').model({
    dayStart: midnight(date),
    tomorrow: midnight(date, 1),
    windows: free
  });
  assert.deepEqual(
    ['08:45', '09:00', '10:45', '11:00', '11:15'].filter((t) => grid.startable(at(t))),
    ['08:45', '11:00', '11:15']
  );
  assert.equal(conflict(busy, at('08:45'), at('09:08')), undefined);
  assert.equal(conflict(busy, at('09:07'), at('09:09')).label, 'logged time');
});
test('ignore only the edited worklog, review row or own active timer', () => {
  const logs = [log('09:00', 60), log('14:00', 30, 2)];
  const rows = [
    pending,
    { ...pending, id: 'b', state: 'submitted' },
    { ...pending, id: 'c', runningTimer: true }
  ];
  assert.equal(spans(logs, rows, { worklogId: '1', rowId: 'a' }).length, 2);
  assert.equal(spans(logs, rows, { timer: true }).length, 3);
  assert.equal(
    spans(
      [],
      ['pending', 'uncertain', 'submitting', 'discarded'].map((state) => ({ ...pending, state }))
    ).length,
    3
  );
});
test('next slot keeps the duration, skips narrow gaps, and respects next-day bookings', () => {
  const busy = spans([log('10:15', 45), log('00:00', 30, 2, '2024-01-03')]);
  const free = gaps(date, busy);
  const move = (t) => nextFree(free, at(t), 30 * 60000, midnight(date, 1));
  assert.equal(move('10:00'), at('11:00'));
  assert.equal(move('23:30'), at('23:30'));
  assert.equal(move('23:45'), null);
});
