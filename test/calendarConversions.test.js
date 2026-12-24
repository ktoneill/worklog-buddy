const assert = require('node:assert/strict');
const test = require('node:test');

const conversions = require('../src/calendarConversions');

function localIso(year, month, day, hour, minute) {
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

test('calendar conversion records are durable, deduplicated, and bounded to safe ids', () => {
  const now = Date.UTC(2026, 6, 27);
  const recorded = conversions.record([], {
    sourceId: 'calendar-occurrence-1',
    worklogId: '279932',
    date: '2026-07-27'
  }, now);
  const replaced = conversions.record(recorded, {
    sourceId: 'calendar-occurrence-1',
    worklogId: '279933',
    date: '2026-07-27'
  }, now + 1);

  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].worklogId, '279933');
  assert.deepEqual(
    Array.from(conversions.convertedSourceIds(replaced, now + 1)),
    ['calendar-occurrence-1']
  );
  assert.deepEqual(
    conversions.record(replaced, {
      sourceId: 'unsafe source id',
      worklogId: '1'
    }, now + 2),
    replaced
  );
});

test('deleting a converted worklog restores its calendar source eligibility', () => {
  const now = Date.UTC(2026, 6, 27);
  const recorded = conversions.record([], {
    sourceId: 'calendar-occurrence-2',
    worklogId: '300001',
    date: '2026-07-27'
  }, now);
  const remaining = conversions.removeForWorklog(recorded, '300001', now);

  assert.deepEqual(remaining, []);
  assert.equal(
    conversions.convertedSourceIds(remaining, now).has('calendar-occurrence-2'),
    false
  );
});

test('legacy field similarity does not infer that calendar time was worked', () => {
  const activities = [{
    sourceId: 'legacy-calendar-occurrence',
    title: 'Implemented MCP adapter',
    start: localIso(2026, 7, 10, 9, 0),
    end: localIso(2026, 7, 10, 10, 30),
    allDay: false
  }];
  const worklogs = [{
    date: '2026-07-10',
    startTime: '09:00:00',
    seconds: 5400,
    description: 'Implemented MCP adapter'
  }];

  assert.deepEqual(
    conversions.filterLikelyConvertedActivities(activities, worklogs),
    activities
  );
});

test('calendar badges verify author and existence, only confirmed absence removes links', async () => {
  const entries = ['1', '2', '3', '4'].map((id) => ({ sourceId: id, worklogId: id }));
  const deleted = [];
  const links = await conversions.verifiedLinks(
    entries,
    entries,
    {
      getWorklog: async (id) => {
        if (id === '1') throw Object.assign(Error('missing'), { status: 404 });
        if (id === '2') throw Error('offline');
        return { id, author: { accountId: id === '3' ? 'other' : 'current' } };
      }
    },
    'current',
    () => {},
    (id) => deleted.push(id)
  );
  assert.deepEqual([...links.keys()], ['4']);
  assert.deepEqual(deleted, ['1']);
});
