const assert = require('node:assert/strict');
const test = require('node:test');

const service = require('../src/timesheetService');

function localIso(year, month, day, hour, minute) {
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

function dependencies(overrides = {}) {
  const settings = {
    demoMode: false,
    accountId: 'account-1',
    calendarIncludePeople: false,
    calendarIncludeBody: false
  };
  return {
    store: {
      getSettings: () => settings,
      setSettings: () => settings
    },
    jira: {
      getMyself: async () => ({ accountId: 'account-1', displayName: 'User' }),
      getIssuesByIds: async () => [{
        id: '1001',
        key: 'APP-101',
        summary: 'Calendar-assisted time entry'
      }]
    },
    tempo: {
      listWorklogsForUser: async () => [{
        tempoWorklogId: 42,
        issue: { id: '1001' },
        timeSpentSeconds: 5400,
        startDate: '2026-07-10',
        startTime: '09:00:00',
        description: 'Implemented MCP adapter'
      }]
    },
    calendar: {
      listActivities: async () => [{
        source: 'published-ics',
        sourceId: 'calendar-1',
        title: 'APP-101 review',
        start: '2026-07-10T15:00:00.000Z',
        end: '2026-07-10T15:30:00.000Z',
        allDay: false
      }]
    },
    demoData: {
      isDemoMode: () => false
    },
    ...overrides
  };
}

test('getTimesheet combines normalized worklogs and calendar hints without secrets', async () => {
  const result = await service.getTimesheet(
    { from: '2026-07-01', to: '2026-07-31' },
    { includeCalendar: true },
    dependencies()
  );

  assert.equal(result.totals.worklogs, 1);
  assert.equal(result.totals.loggedHours, 1.5);
  assert.equal(result.totals.calendarHints, 1);
  assert.equal(result.days[0].worklogs[0].issue.key, 'APP-101');
  assert.equal(JSON.stringify(result).includes('token'), false);
  assert.equal(JSON.stringify(result).includes('.ics'), false);
});

test('getTimesheet keeps Tempo useful when the calendar feed is unavailable', async () => {
  const deps = dependencies();
  deps.calendar.listActivities = async () => {
    throw new Error('Calendar request failed.');
  };

  const result = await service.getTimesheet(
    { from: '2026-07-01', to: '2026-07-31' },
    {},
    deps
  );

  assert.equal(result.totals.worklogs, 1);
  assert.equal(result.totals.calendarHints, 0);
  assert.deepEqual(result.warnings, ['Calendar unavailable: Calendar request failed.']);
});

test('getTimesheet keeps an unlinked calendar hint even when fields resemble a worklog', async () => {
  const deps = dependencies();
  deps.calendar.listActivities = async () => [{
    source: 'published-ics',
    sourceId: 'calendar-before-conversion-ledger',
    title: 'Implemented MCP adapter',
    start: localIso(2026, 7, 10, 9, 0),
    end: localIso(2026, 7, 10, 10, 30),
    allDay: false
  }];

  const result = await service.getTimesheet(
    { from: '2026-07-01', to: '2026-07-31' },
    { includeCalendar: true },
    deps
  );

  assert.equal(result.totals.worklogs, 1);
  assert.equal(result.totals.calendarHints, 1);
});

test('timesheet ranges are valid dates and capped at 93 days', () => {
  assert.throws(
    () => service.validateRange({ from: '2026-07-31', to: '2026-07-01' }),
    /on or after/
  );
  assert.throws(
    () => service.validateRange({ from: '2026-01-01', to: '2026-07-31' }),
    /cannot exceed 93 days/
  );
});

test('calendar events overlapping the range never create out-of-range days', () => {
  const result = service.summarize(
    { from: '2026-07-01', to: '2026-07-31' },
    [],
    [{
      sourceId: 'spanning',
      title: 'Spanning event',
      start: '2026-06-30T13:30:00.000Z',
      end: '2026-07-01T13:00:00.000Z'
    }],
    []
  );

  assert.deepEqual(result.days.map((day) => day.date), ['2026-07-01']);
});

test('MCP lookup resolves a missing author without changing desktop accounts', async () => {
  const d = dependencies();
  d.store.getSettings = () => ({ accountId: '' });
  d.store.setSettings = () => assert.fail('Read must not change the active account');
  d.tempo.listWorklogsForUser = async ({ authorAccountId }) => {
    assert.equal(authorAccountId, 'account-1');
    return [];
  };
  await service.getTimesheet({ from: '2026-07-10', to: '2026-07-10' }, { includeCalendar: false }, d);
});
