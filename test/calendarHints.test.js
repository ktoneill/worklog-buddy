const test = require('node:test');
const assert = require('node:assert/strict');

const {
  activityToDraft,
  activityReferenceHours,
  activityTimeLabel,
  isLikelyConvertedActivity,
  activityReconciliation,
  filterConvertedActivities,
  rankIssues
} = require('../renderer/calendarHints');

function localIso(year, month, day, hour, minute) {
  return new Date(year, month - 1, day, hour, minute, 0, 0).toISOString();
}

test('calendar activity becomes a reference-only draft without inferring worked hours', () => {
  const activity = {
    title: 'Customer migration review',
    start: localIso(2026, 7, 27, 10, 10),
    end: localIso(2026, 7, 27, 11, 5),
    allDay: false
  };

  assert.deepEqual(activityToDraft(activity, 1), {
    date: '2026-07-27',
    startTime: '10:10',
    hours: null,
    description: 'Customer migration review'
  });
  assert.equal(activityReferenceHours(activity, 1), 1);
  assert.equal(activityTimeLabel(activity), '10:10–11:05');
});

test('calendar issue ranking prioritizes explicit issue keys and meaningful title overlap', () => {
  const issues = [
    {
      id: '1',
      key: 'APP-101',
      projectKey: 'APP',
      projectName: 'Worklog Buddy App',
      summary: 'Design onboarding checklist for workspace users'
    },
    {
      id: '2',
      key: 'API-42',
      projectKey: 'API',
      projectName: 'Integration',
      summary: 'Document Tempo token permission requirements'
    },
    {
      id: '3',
      key: 'OPS-9',
      projectKey: 'OPS',
      projectName: 'Operations',
      summary: 'Prepare desktop release checklist'
    }
  ];

  const ranked = rankIssues({
    title: 'API-42 Tempo token permission review'
  }, issues, 3);
  assert.deepEqual(ranked.map((issue) => issue.key), ['API-42']);

  const overlap = rankIssues({
    title: 'Onboarding checklist workshop'
  }, issues, 3);
  assert.equal(overlap[0].key, 'APP-101');
});

test('generic meetings do not produce low-confidence Jira suggestions', () => {
  const ranked = rankIssues(
    { title: 'Weekly team sync' },
    [{ id: '1', key: 'APP-1', projectKey: 'APP', summary: 'Build settings page' }],
    3
  );
  assert.deepEqual(ranked, []);
});

test('calendar similarity alone never claims that time was logged', () => {
  const activity = {
    sourceId: 'calendar-before-reconciliation',
    title: 'Customer migration review',
    start: localIso(2026, 7, 27, 10, 0),
    end: localIso(2026, 7, 27, 11, 0),
    allDay: false
  };
  const convertedWorklog = {
    startDate: '2026-07-27',
    startTime: '10:00:00',
    timeSpentSeconds: 3600,
    description: 'Customer migration review'
  };
  const unrelatedWorklog = {
    ...convertedWorklog,
    description: 'Different work performed at the same time'
  };

  assert.equal(isLikelyConvertedActivity(activity, convertedWorklog), false);
  assert.equal(isLikelyConvertedActivity(activity, unrelatedWorklog), false);
  assert.deepEqual(
    filterConvertedActivities([activity], [convertedWorklog]),
    [activity]
  );
});

test('source-linked calendar hints reconcile even when the logged description changed', () => {
  const activity = {
    sourceId: 'calendar-source-linked',
    title: 'Customer migration review',
    start: localIso(2026, 7, 27, 10, 0),
    end: localIso(2026, 7, 27, 11, 0),
    allDay: false,
    calendarConversion: {
      worklogId: '300100',
      date: '2026-07-27'
    }
  };
  const worklog = {
    tempoWorklogId: '300100',
    startDate: '2026-07-27',
    startTime: '10:00:00',
    timeSpentSeconds: 2700,
    description: 'Edited after choosing the calendar hint'
  };

  assert.deepEqual(activityReconciliation(activity, [worklog]), {
    logged: true,
    match: 'source',
    worklogId: '300100',
    timeSpentSeconds: 2700,
    worklog
  });
});

test('matching calendar fields are not treated as proof of logged work', () => {
  const activity = {
    title: 'Customer migration review',
    start: localIso(2026, 7, 27, 10, 0),
    end: localIso(2026, 7, 27, 11, 0),
    allDay: false
  };
  const worklog = {
    tempoWorklogId: '300101',
    startDate: '2026-07-27',
    startTime: '10:00:00',
    timeSpentSeconds: 3600,
    description: 'Customer migration review'
  };

  const result = activityReconciliation(activity, [worklog]);
  assert.deepEqual(result, { logged: false });
});

test('popup issues use the same calendar ranking as Log Work and ignore unrelated issues', () => {
  const event = { title: 'APP-101 onboarding checklist' };
  const issues = [
    { key: 'APP-102', summary: 'Onboarding checklist', projectKey: 'APP', projectName: 'Product' },
    { key: 'DOC-20', summary: 'Release guide', projectKey: 'DOC', projectName: 'Documentation' },
    { key: 'APP-101', summary: 'User workflow', projectKey: 'APP', projectName: 'Product' }
  ];
  const topics = issues.map(({key,summary,projectKey,projectName}) =>
    ({key,summary,project:{key:projectKey,name:projectName}}));
  for (const title of [event.title, 'Documentation planning', 'APP planning', 'Lunch']) {
    const keys = rows => rankIssues({title}, rows).map(i => i.key);
    assert.deepEqual(keys(topics), keys(issues));
  }
  assert.deepEqual(rankIssues(event, topics).map(i=>i.key), ['APP-101', 'APP-102']);
});
