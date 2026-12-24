const DEMO_ACCOUNT_ID = 'demo-account-001';

function pad(n) {
  return String(n).padStart(2, '0');
}

function ymd(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function hms(hour, minute = 0) {
  return `${pad(hour)}:${pad(minute)}:00`;
}

function localIso(offsetDays, hour, minute = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

function issue({
  id,
  key,
  summary,
  projectKey,
  projectName,
  statusId,
  statusName,
  statusCategory,
  issueType = 'Story',
  priority = 'Medium',
  timeSpentSeconds = 0,
  sources = ['jql']
}) {
  return {
    id: String(id),
    key,
    summary,
    statusId: String(statusId),
    statusName,
    statusCategory,
    issueType,
    issueTypeIcon: '',
    priority,
    priorityIcon: '',
    projectKey,
    projectName,
    assigneeAccountId: DEMO_ACCOUNT_ID,
    assigneeName: 'Avery Demo',
    assigneeAvatarUrl: '',
    timeSpentSeconds,
    sources: sources.slice()
  };
}

const issues = [
  issue({
    id: 10001,
    key: 'APP-101',
    summary: 'Design onboarding checklist for new workspace users',
    projectKey: 'APP',
    projectName: 'Worklog Buddy App',
    statusId: 11,
    statusName: 'In Progress',
    statusCategory: 'indeterminate',
    priority: 'High',
    timeSpentSeconds: 5400
  }),
  issue({
    id: 10002,
    key: 'APP-114',
    summary: 'Add keyboard shortcut help to settings',
    projectKey: 'APP',
    projectName: 'Worklog Buddy App',
    statusId: 1,
    statusName: 'To Do',
    statusCategory: 'new',
    priority: 'Medium',
    timeSpentSeconds: 1800
  }),
  issue({
    id: 10003,
    key: 'APP-129',
    summary: 'Review reminder copy for full-screen prompt',
    projectKey: 'APP',
    projectName: 'Worklog Buddy App',
    statusId: 31,
    statusName: 'Done',
    statusCategory: 'done',
    priority: 'Low',
    timeSpentSeconds: 7200
  }),
  issue({
    id: 10004,
    key: 'API-42',
    summary: 'Document Tempo token permission requirements',
    projectKey: 'API',
    projectName: 'Jira + Tempo Integration',
    statusId: 11,
    statusName: 'In Progress',
    statusCategory: 'indeterminate',
    issueType: 'Task',
    priority: 'High',
    timeSpentSeconds: 3600,
    sources: ['jql', 'activity']
  }),
  issue({
    id: 10005,
    key: 'API-57',
    summary: 'Validate worklog date rounding in quarter-hour steps',
    projectKey: 'API',
    projectName: 'Jira + Tempo Integration',
    statusId: 1,
    statusName: 'To Do',
    statusCategory: 'new',
    issueType: 'Bug',
    priority: 'Highest',
    timeSpentSeconds: 0
  }),
  issue({
    id: 10006,
    key: 'DOC-18',
    summary: 'Capture screenshots for the user guide',
    projectKey: 'DOC',
    projectName: 'Documentation',
    statusId: 11,
    statusName: 'In Progress',
    statusCategory: 'indeterminate',
    issueType: 'Task',
    priority: 'Medium',
    timeSpentSeconds: 2700,
    sources: ['jql', 'timesheet']
  }),
  issue({
    id: 10007,
    key: 'DOC-21',
    summary: 'Write troubleshooting notes for missing board IDs',
    projectKey: 'DOC',
    projectName: 'Documentation',
    statusId: 1,
    statusName: 'To Do',
    statusCategory: 'new',
    issueType: 'Story',
    priority: 'Low',
    timeSpentSeconds: 0
  }),
  issue({
    id: 10008,
    key: 'OPS-9',
    summary: 'Prepare release checklist for desktop installers',
    projectKey: 'OPS',
    projectName: 'Operations',
    statusId: 1,
    statusName: 'Selected for Development',
    statusCategory: 'new',
    issueType: 'Task',
    priority: 'Medium',
    timeSpentSeconds: 900,
    sources: ['activity']
  })
];

let nextIssueId = 20000;
let nextWorklogId = 90000;

let worklogs = [
  {
    tempoWorklogId: '80001',
    issue: { id: 10001 },
    timeSpentSeconds: 5400,
    billableSeconds: 5400,
    startDate: ymd(0),
    startTime: hms(9, 0),
    description: 'Mapped onboarding tasks and captured open questions.',
    author: { accountId: DEMO_ACCOUNT_ID }
  },
  {
    tempoWorklogId: '80002',
    issue: { id: 10004 },
    timeSpentSeconds: 3600,
    billableSeconds: 3600,
    startDate: ymd(0),
    startTime: hms(11, 0),
    description: 'Verified token scope wording against Tempo settings.',
    author: { accountId: DEMO_ACCOUNT_ID }
  },
  {
    tempoWorklogId: '80003',
    issue: { id: 10006 },
    timeSpentSeconds: 2700,
    billableSeconds: 2700,
    startDate: ymd(-1),
    startTime: hms(14, 15),
    description: 'Drafted the screenshot list for the guide.',
    author: { accountId: DEMO_ACCOUNT_ID }
  },
  {
    tempoWorklogId: '80004',
    issue: { id: 10003 },
    timeSpentSeconds: 7200,
    billableSeconds: 7200,
    startDate: ymd(-3),
    startTime: hms(10, 30),
    description: 'Tightened reminder and snooze copy.',
    author: { accountId: DEMO_ACCOUNT_ID }
  },
  {
    tempoWorklogId: '80005',
    issue: { id: 10001 },
    timeSpentSeconds: 2700,
    billableSeconds: 2700,
    startDate: ymd(0),
    startTime: hms(10, 30),
    description: 'APP-101 onboarding checklist review',
    author: { accountId: DEMO_ACCOUNT_ID }
  }
];

function isDemoMode(settings = {}) {
  return settings.demoMode === true || process.env.WORKLOG_BUDDY_DEMO === '1';
}

function withDemoSettings(settings = {}) {
  if (!isDemoMode(settings)) return settings;
  const demoJql = 'assignee = currentUser() AND sprint in openSprints() ORDER BY updated DESC';
  return {
    ...settings,
    demoMode: true,
    jiraBaseUrl: 'https://demo.atlassian.net',
    jiraEmail: 'avery.demo@example.com',
    tempoBaseUrl: 'https://api.tempo.io',
    kanbanBoardId: '4242',
    accountId: DEMO_ACCOUNT_ID,
    lastDisplayName: 'Avery Demo',
    jql: demoJql,
    jqlQueries: [{
      id: 'demo-current-work',
      name: 'Demo current work',
      jql: demoJql,
      enabled: true
    }]
  };
}

function credentials() {
  return {
    hasJiraToken: true,
    hasTempoToken: true,
    hasCalendarIcsUrl: false
  };
}

function calendarActivities({ from, to } = {}) {
  const activities = [
    {
      source: 'demo-calendar',
      sourceId: 'demo-calendar-app-101',
      title: 'APP-101 onboarding checklist review',
      start: localIso(0, 10, 30),
      end: localIso(0, 11, 15),
      allDay: false
    },
    {
      source: 'demo-calendar',
      sourceId: 'demo-calendar-api-42',
      title: 'Tempo token permission requirements',
      start: localIso(0, 13, 0),
      end: localIso(0, 14, 0),
      allDay: false
    },
    {
      source: 'demo-calendar',
      sourceId: 'demo-calendar-doc-18',
      title: 'DOC-18 user guide screenshot planning',
      start: localIso(-1, 15, 0),
      end: localIso(-1, 15, 45),
      allDay: false
    },
    {
      source: 'demo-calendar',
      sourceId: 'demo-calendar-app-114',
      title: 'APP-114 keyboard shortcut walkthrough',
      start: localIso(1, 9, 30),
      end: localIso(1, 10, 0),
      allDay: false
    },
    {
      source: 'demo-calendar',
      sourceId: 'demo-calendar-api-57',
      title: 'API-57 worklog rounding review',
      start: localIso(1, 11, 0),
      end: localIso(1, 12, 0),
      allDay: false
    }
  ];
  return clone(activities.filter((activity) => {
    const date = ymdForDate(new Date(activity.start));
    return (!from || date >= from) && (!to || date <= to);
  }));
}

function ymdForDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function testCalendar() {
  const activities = calendarActivities({ from: ymd(-7), to: ymd(30) });
  return { ok: true, count: activities.length, demo: true };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function allIssues() {
  return clone(issues);
}

function issueById(id) {
  return issues.find((i) => String(i.id) === String(id));
}

function issueMatchesText(i, q) {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return true;
  return [i.key, i.summary, i.projectKey, i.projectName, i.statusName]
    .some((s) => String(s || '').toLowerCase().includes(needle));
}

function searchProjectIssues({ projectKey, query, maxResults } = {}) {
  const cap = Math.max(1, Number(maxResults) || 200);
  return allIssues()
    .filter((i) => String(i.projectKey) === String(projectKey || '').toUpperCase())
    .filter((i) => issueMatchesText(i, query))
    .slice(0, cap);
}

function searchProjects({ query, maxResults = 20 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const seen = new Map();
  for (const i of issues) {
    if (!q || i.projectKey.toLowerCase().includes(q) || i.projectName.toLowerCase().includes(q)) {
      seen.set(i.projectKey, {
        id: i.projectKey,
        key: i.projectKey,
        name: i.projectName
      });
    }
  }
  return Array.from(seen.values()).slice(0, maxResults);
}

function getIssuesByIds(ids = []) {
  const wanted = new Set((ids || []).map(String));
  return allIssues().filter((i) => wanted.has(String(i.id)));
}

function createIssue({ projectKey, summary, description, issueTypeId } = {}) {
  if (!projectKey) throw new Error('projectKey is required.');
  if (!summary || !summary.trim()) throw new Error('Summary is required.');
  if (!issueTypeId) throw new Error('issueTypeId is required.');

  const existing = issues.find((i) => i.projectKey === projectKey);
  const numeric = issues
    .filter((i) => i.projectKey === projectKey)
    .map((i) => Number(String(i.key).split('-')[1]) || 0);
  const nextNo = Math.max(0, ...numeric) + 1;
  const created = issue({
    id: nextIssueId++,
    key: `${projectKey}-${nextNo}`,
    summary: summary.trim(),
    projectKey,
    projectName: existing?.projectName || projectKey,
    statusId: 1,
    statusName: 'To Do',
    statusCategory: 'new',
    issueType: issueTypeId === '10002' ? 'Bug' : issueTypeId === '10003' ? 'Task' : 'Story',
    priority: 'Medium',
    sources: ['created']
  });
  if (description) created.demoDescription = String(description);
  issues.push(created);
  return clone(created);
}

function getCreateIssueTypes() {
  return [
    { id: '10001', name: 'Story', iconUrl: '', description: 'User-facing work' },
    { id: '10002', name: 'Bug', iconUrl: '', description: 'Defect or regression' },
    { id: '10003', name: 'Task', iconUrl: '', description: 'Implementation or operations task' }
  ];
}

function getMyFilters() {
  return [
    {
      id: '501',
      name: 'Demo sprint work',
      description: 'Assigned demo issues in the current sprint.',
      jql: 'assignee = currentUser() AND sprint in openSprints() ORDER BY updated DESC',
      favourite: true,
      owner: 'Avery Demo',
      viewUrl: 'https://demo.atlassian.net/issues/?filter=501'
    },
    {
      id: '502',
      name: 'Documentation demo',
      description: 'Demo documentation project work.',
      jql: 'project = DOC ORDER BY updated DESC',
      favourite: false,
      owner: 'Avery Demo',
      viewUrl: 'https://demo.atlassian.net/issues/?filter=502'
    }
  ];
}

function getFilterById(id) {
  const f = getMyFilters().find((x) => String(x.id) === String(id));
  if (!f) throw new Error('Demo filter not found.');
  return clone(f);
}

function getBoardConfiguration(boardId = '4242') {
  return {
    id: String(boardId || '4242'),
    name: 'Demo Delivery Board',
    columns: [
      { name: 'To Do', statuses: [{ id: '1', name: 'To Do' }, { id: '2', name: 'Selected for Development' }] },
      { name: 'In Progress', statuses: [{ id: '11', name: 'In Progress' }] },
      { name: 'Done', statuses: [{ id: '31', name: 'Done' }] }
    ]
  };
}

function getBoardIssues() {
  return allIssues();
}

function testJira() {
  return {
    accountId: DEMO_ACCOUNT_ID,
    displayName: 'Avery Demo',
    emailAddress: 'avery.demo@example.com'
  };
}

function testTempo() {
  return { ok: true, sampleCount: 1, demo: true };
}

function listWorklogsForUser({ from, to } = {}) {
  return clone(worklogs.filter((w) => (!from || w.startDate >= from) && (!to || w.startDate <= to)));
}

function listRecentIssueIds() {
  return Array.from(new Set(worklogs.map((w) => String(w.issue?.id)).filter(Boolean)));
}

function createWorklog({
  issueId,
  timeSpentSeconds,
  description,
  startDate,
  startTime,
  authorAccountId
}) {
  if (!issueId) throw new Error('Missing issueId.');
  if (!timeSpentSeconds || timeSpentSeconds <= 0) throw new Error('timeSpentSeconds must be > 0.');
  const entry = {
    tempoWorklogId: String(nextWorklogId++),
    issue: { id: Number(issueId) },
    timeSpentSeconds: Math.round(timeSpentSeconds),
    billableSeconds: Math.round(timeSpentSeconds),
    startDate: startDate || ymd(0),
    startTime: startTime || hms(new Date().getHours(), new Date().getMinutes()),
    description: description || '',
    author: { accountId: authorAccountId || DEMO_ACCOUNT_ID }
  };
  worklogs.push(entry);

  const i = issueById(issueId);
  if (i) i.timeSpentSeconds = (Number(i.timeSpentSeconds) || 0) + entry.timeSpentSeconds;

  return clone(entry);
}

function updateWorklog({ worklogId, issueId, timeSpentSeconds, description, startDate, startTime } = {}) {
  const entry = worklogs.find((w) => String(w.tempoWorklogId) === String(worklogId));
  if (!entry) throw new Error('Demo worklog not found.');
  const oldSeconds = Number(entry.timeSpentSeconds) || 0;
  const oldIssue = issueById(entry.issue?.id);
  if (oldIssue) {
    oldIssue.timeSpentSeconds = Math.max(
      0,
      (Number(oldIssue.timeSpentSeconds) || 0) - oldSeconds
    );
  }
  if (issueId != null) entry.issue = { id: Number(issueId) };
  if (timeSpentSeconds != null) entry.timeSpentSeconds = Math.round(timeSpentSeconds);
  entry.billableSeconds = entry.timeSpentSeconds;
  if (description != null) entry.description = description;
  if (startDate) entry.startDate = startDate;
  if (startTime) entry.startTime = startTime;

  const i = issueById(entry.issue?.id);
  if (i) i.timeSpentSeconds = (Number(i.timeSpentSeconds) || 0) + entry.timeSpentSeconds;
  return clone(entry);
}

function deleteWorklog(worklogId) {
  const idx = worklogs.findIndex((w) => String(w.tempoWorklogId) === String(worklogId));
  if (idx < 0) throw new Error('Demo worklog not found.');
  const [entry] = worklogs.splice(idx, 1);
  const i = issueById(entry.issue?.id);
  if (i) i.timeSpentSeconds = Math.max(0, (Number(i.timeSpentSeconds) || 0) - (Number(entry.timeSpentSeconds) || 0));
  return { deleted: true, worklogId: String(worklogId) };
}

function testJql(jql) {
  const text = String(jql || '').toLowerCase();
  const filtered = text.includes('project = doc')
    ? allIssues().filter((i) => i.projectKey === 'DOC')
    : allIssues().filter((i) => i.sources.includes('jql'));
  return {
    count: filtered.length,
    sample: filtered.slice(0, 5).map((i) => ({ key: i.key, summary: i.summary }))
  };
}

module.exports = {
  DEMO_ACCOUNT_ID,
  isDemoMode,
  withDemoSettings,
  credentials,
  allIssues,
  searchProjectIssues,
  searchProjects,
  getIssuesByIds,
  getIssuesFullByIds: getIssuesByIds,
  getCreateIssueTypes,
  createIssue,
  getMyFilters,
  getFilterById,
  getBoardConfiguration,
  getBoardIssues,
  testJira,
  testTempo,
  testCalendar,
  calendarActivities,
  listWorklogsForUser,
  listRecentIssueIds,
  createWorklog,
  updateWorklog,
  deleteWorklog,
  testJql
};
