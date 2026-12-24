const { test } = require('node:test');
const assert = require('node:assert/strict');
const { model } = require('../renderer/timeGrid');
const { midnight, gaps } = require('../renderer/availability');
const date = '2026-12-16';
const dayStart = midnight(date),
  tomorrow = midnight(date, 1);
const at = (h) => dayStart + h * 3600000;
const windows = gaps(date, [
  { start: at(9), end: at(12) },
  { start: at(25), end: at(26) }
]);
const grid = model({ dayStart, tomorrow, windows });
test('two boundary clicks cannot span a reservation', () => {
  assert.ok(grid.valid(at(8.5), at(9)));
  assert.ok(grid.valid(at(12), at(12.25)));
  assert.ok(!grid.valid(at(8), at(13)));
  assert.ok(!grid.valid(at(9), at(9.25)));
  assert.ok(!grid.valid(at(8), at(8)));
  assert.ok(!grid.valid(at(8), at(8.1)));
});
test('dragging in either direction stops at the first block', () => {
  assert.deepEqual(grid.clamp(at(8), at(13)), [at(8), at(9)]);
  assert.deepEqual(grid.clamp(at(13), at(8)), [at(12), at(13)]);
  assert.equal(grid.clamp(at(10), at(13)), null);
});
test('overnight end may reach the next booking but start must be today', () => {
  assert.ok(grid.valid(at(23), at(25)));
  assert.ok(!grid.valid(at(23), at(25.25)));
  assert.ok(!grid.startable(at(26)));
  const empty = model({ dayStart, tomorrow, windows: gaps(date, []) });
  assert.ok(empty.valid(at(10), at(34)));
  assert.ok(!empty.valid(at(10), at(34.25)));
});
test('Timesheet drag and the picker stop at the same reservation boundaries',()=>{
  assert.deepEqual(grid.dragRange(at(8),at(13)),grid.clamp(at(8),at(13)));
  assert.deepEqual(grid.dragRange(at(13),at(8)),grid.clamp(at(13),at(8)));
  assert.equal(grid.dragRange(at(11),at(13)),null);
  assert.deepEqual(grid.dragRange(at(12.01),at(12.02)),[at(12),at(12.25)]);
  assert.deepEqual(grid.dragRange(at(13),at(19),at(8),at(17)),[at(13),at(17)]);
});
test('Review and Clock Out never offer a quarter beyond the current time',()=>{
  const past=model({dayStart,tomorrow,windows:gaps(date,[],at(15.2))});
  assert.ok(past.valid(at(14.75),at(15)));
  assert.equal(past.startable(at(15)),false);
  assert.deepEqual(past.dragRange(at(14.75),at(18)),[at(14.75),at(15)]);
});

test('Fill gap respects both limits and stops at midnight or the next entry', () => {
  const { fillRange } = require('../renderer/timeGrid');
  const { capacity } = require('../renderer/availability');
  const hour = 3600000;
  const gap = {start: at(8), end: at(25)};
  const busy = [
    {start: at(-50), end: at(-47)}, // only Monday onwards
    {start: at(-1), end: at(2)},
    {start: at(1), end: at(3)}, // overlapping pending and logged time
    {start: at(119), end: at(122)} // only through Sunday
  ];
  assert.deepEqual(capacity(date, []), {remaining: 8*hour, period:'daily'});
  assert.equal(capacity(date, busy).remaining, 5*hour);
  assert.deepEqual(capacity(date, busy, {maxWeeklyHours:8.5}), {remaining: 2.5*hour, period:'weekly'});
  assert.equal(capacity(date, busy, {maxWeeklyHours:6}).remaining, 0);
  assert.deepEqual(fillRange(gap, at(9), tomorrow, 5*hour), [at(9), at(14)]);
  assert.deepEqual(fillRange(gap, at(21), tomorrow, 5*hour), [at(19), tomorrow]);
  assert.deepEqual(fillRange({...gap,end:at(10)}, at(9), tomorrow, 5*hour), [at(8), at(10)]);
  assert.equal(fillRange(gap, at(9), tomorrow, 0), null);
});

test('reserved blocks separate adjacent issues and keep overlapping details', () => {
  const { reservedBlocks } = require('../renderer/timeGrid');
  const { spans } = require('../renderer/availability');
  const logs = [
    { issueKey: 'APP-1', startDate: date, startTime: '09:08', timeSpentSeconds: 52 * 60, description: 'Notes' },
    { issueKey: 'APP-2', startDate: date, startTime: '10:00', timeSpentSeconds: 1800 }
  ];
  const pending = [{ issueKey: 'DOC-3', startDate: date, startTime: '10:15', endDate: date, endTime: '10:30' }];
  const blocks = reservedBlocks(at(9), at(11), spans(logs, pending));
  assert.deepEqual(blocks.map(b => b.hits.map(r => r.row.issueKey)), [
    ['APP-1'], ['APP-2'], ['APP-2', 'DOC-3'], []
  ]);
  assert.equal(blocks[0].hits[0].row.description, 'Notes');
  assert.equal(blocks[0].hits[0].start, at(9) + 8 * 60000);
  assert.equal(blocks[2].hits[1].pending, true);
});

test('reservation hover uses actual overnight times, billable duration and notes', () => {
  const { reservationInfo } = require('../renderer/timeGrid');
  const { spans } = require('../renderer/availability');
  const [hit] = spans([{
    issueKey: 'DOC-4', issueSummary: 'Write guide', projectName: 'Docs',
    startDate: date, startTime: '23:50', timeSpentSeconds: 1200,
    description: 'Finish examples', billableSeconds: 600, tempoWorklogId: 1234
  }]);
  const info = reservationInfo(hit, require('../renderer/worklogEditor'));
  assert.equal(info.key, 'DOC-4');
  assert.match(info.details, /2026-12-16 23:50 – 2026-12-17 00:10 · 20m/);
  assert.match(info.details, /Billable · 10m/);
  assert.match(info.details, /Finish examples/);
  assert.match(info.details, /Tempo #1234/);
});

test('a blocked proposal previews only the first free part inside its original bounds', () => {
  assert.deepEqual(grid.firstFreePart(at(8), at(13)), [at(8), at(9)]);
  assert.deepEqual(grid.firstFreePart(at(10), at(13)), [at(12), at(13)]);
  assert.equal(grid.firstFreePart(at(9), at(12)), null);
  assert.equal(grid.firstFreePart(at(12), NaN), null);
  const past = model({ dayStart, tomorrow, windows: gaps(date, [], at(14.15)) });
  assert.deepEqual(past.firstFreePart(at(12.5), at(14.25)), [at(12.5), at(14)]);
});
