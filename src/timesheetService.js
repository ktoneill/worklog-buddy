'use strict';

const calendarConversions = require('./calendarConversions');

const MAX_RANGE_DAYS = 93;

function defaultDependencies() {
  // Keep Electron settings/keychain initialization on the real app path.
  // Pure service tests inject dependencies and should not touch OS state.
  return {
    store: require('./store'),
    jira: require('./jira'),
    tempo: require('./tempo'),
    calendar: require('./calendar'),
    demoData: require('./demoData')
  };
}

function parseDate(value, name) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) throw new Error(`${name} must use YYYY-MM-DD.`);
  const [, year, month, day] = match.map(Number);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
  ) {
    throw new Error(`${name} is not a valid date.`);
  }
  return date;
}

function validateRange({ from, to } = {}) {
  const fromDate = parseDate(from, 'from');
  const toDate = parseDate(to, 'to');
  if (toDate < fromDate) throw new Error('to must be on or after from.');
  const inclusiveDays = Math.round((toDate - fromDate) / 86400000) + 1;
  if (inclusiveDays > MAX_RANGE_DAYS) {
    throw new Error(`Timesheet range cannot exceed ${MAX_RANGE_DAYS} days.`);
  }
  return { from, to };
}

function localYmd(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function normalizeWorklog(worklog, issueMap) {
  const issueId = worklog?.issue?.id ? String(worklog.issue.id) : '';
  const issue = issueMap[issueId] || {};
  return {
    id: String(worklog?.tempoWorklogId || worklog?.id || ''),
    date: worklog?.startDate || '',
    startTime: worklog?.startTime || '',
    seconds: Number(worklog?.timeSpentSeconds) || 0,
    hours: Math.round(((Number(worklog?.timeSpentSeconds) || 0) / 3600) * 100) / 100,
    description: worklog?.description || '',
    issue: {
      id: issueId,
      key: issue.key || '',
      summary: issue.summary || ''
    }
  };
}

async function listWorklogs({ from, to }, dependencies) {
  if (dependencies.demoData.isDemoMode(dependencies.store.getSettings())) {
    const issueMap = Object.fromEntries(
      dependencies.demoData.allIssues().map((issue) => [String(issue.id), issue])
    );
    return dependencies.demoData
      .listWorklogsForUser({ from, to })
      .map((worklog) => normalizeWorklog(worklog, issueMap));
  }

  // Read-only MCP requests may resolve an author, never switch the desktop profile.
  const authorAccountId = dependencies.store.getSettings().accountId
    || (await dependencies.jira.getMyself()).accountId;
  const worklogs = await dependencies.tempo.listWorklogsForUser({ from, to, authorAccountId });
  const ids = worklogs.map((worklog) => worklog?.issue?.id).filter(Boolean);
  let issueMap = {};
  try {
    const issues = await dependencies.jira.getIssuesByIds(ids);
    issueMap = Object.fromEntries(issues.map((issue) => [String(issue.id), issue]));
  } catch (error) {
    console.warn('[timesheet] issue key lookup failed:', error.message);
  }
  return worklogs.map((worklog) => normalizeWorklog(worklog, issueMap));
}

async function listCalendarHints({ from, to }, dependencies) {
  const currentSettings = dependencies.store.getSettings();
  const activities = dependencies.demoData.isDemoMode(currentSettings)
    ? dependencies.demoData.calendarActivities({ from, to })
    : await dependencies.calendar.listActivities(
      { from, to },
      {
        includePeople: currentSettings.calendarIncludePeople === true,
        includeBody: currentSettings.calendarIncludeBody === true,
        declinedAttendeeEmails: [currentSettings.jiraEmail]
      }
    );
  const converted = typeof dependencies.store.getConvertedCalendarSourceIds === 'function'
    ? dependencies.store.getConvertedCalendarSourceIds()
    : new Set();
  return activities.filter(
    (activity) => !converted.has(String(activity?.sourceId || ''))
  );
}

function summarize({ from, to }, worklogs, calendarHints, warnings) {
  const days = new Map();
  const ensureDay = (date) => {
    if (!date) return null;
    if (!days.has(date)) {
      days.set(date, {
        date,
        loggedSeconds: 0,
        loggedHours: 0,
        worklogs: [],
        calendarHints: []
      });
    }
    return days.get(date);
  };

  for (const worklog of worklogs) {
    const day = ensureDay(worklog.date);
    if (!day) continue;
    day.worklogs.push(worklog);
    day.loggedSeconds += worklog.seconds;
  }
  for (const hint of calendarHints) {
    const startDate = localYmd(hint.start);
    // Overlapping events can begin before the requested range. Keep every
    // returned day within the caller's explicit bounds while retaining the
    // original event timestamps on the hint itself.
    const date = startDate < from ? from : (startDate > to ? to : startDate);
    const day = ensureDay(date);
    if (day) day.calendarHints.push(hint);
  }
  for (const day of days.values()) {
    day.loggedHours = Math.round((day.loggedSeconds / 3600) * 100) / 100;
  }

  const totalSeconds = worklogs.reduce((sum, worklog) => sum + worklog.seconds, 0);
  return {
    range: { from, to },
    totals: {
      worklogs: worklogs.length,
      loggedSeconds: totalSeconds,
      loggedHours: Math.round((totalSeconds / 3600) * 100) / 100,
      calendarHints: calendarHints.length
    },
    days: Array.from(days.values()).sort((a, b) => a.date.localeCompare(b.date)),
    warnings
  };
}

async function getTimesheet(
  range,
  options = {},
  dependencies = null
) {
  const resolvedDependencies = dependencies || defaultDependencies();
  const normalizedRange = validateRange(range);
  const includeCalendar = options.includeCalendar !== false;
  const warnings = [];

  const [worklogsResult, calendarResult] = await Promise.allSettled([
    listWorklogs(normalizedRange, resolvedDependencies),
    includeCalendar
      ? listCalendarHints(normalizedRange, resolvedDependencies)
      : Promise.resolve([])
  ]);

  if (worklogsResult.status === 'rejected') throw worklogsResult.reason;
  const worklogs = worklogsResult.value;
  let calendarHints = [];
  if (calendarResult.status === 'fulfilled') {
    calendarHints = calendarConversions.filterLikelyConvertedActivities(
      calendarResult.value,
      worklogs
    );
  } else {
    warnings.push(`Calendar unavailable: ${calendarResult.reason?.message || 'unknown error'}`);
  }

  return summarize(normalizedRange, worklogs, calendarHints, warnings);
}

module.exports = {
  MAX_RANGE_DAYS,
  validateRange,
  normalizeWorklog,
  summarize,
  getTimesheet
};
