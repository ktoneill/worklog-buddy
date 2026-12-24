'use strict';
const { randomUUID } = require('node:crypto');

function createCapture(issue, now = new Date(), previous = null) {
  const projectOnly = issue?.kind === 'project';
  if (
    !issue?.project?.key ||
    (projectOnly && !issue.project.name) ||
    (!projectOnly && (!/^\d+$/.test(String(issue?.id || '')) || !issue?.key))
  ) {
    throw new Error('A resolved Jira issue or project is required.');
  }
  const issueId = projectOnly ? null : String(issue.id);
  const same =
    previous &&
    (previous.kind || 'issue') === (projectOnly ? 'project' : 'issue') &&
    (projectOnly ? previous.projectKey === issue.project.key : previous.issueId === issueId);
  return {
    id: randomUUID(),
    kind: projectOnly ? 'project' : 'issue',
    issueId,
    issueKey: projectOnly ? null : issue.key,
    issueSummary: projectOnly ? null : issue.summary,
    statusCategory: issue.status?.category || issue.statusCategory,
    projectKey: issue.project.key,
    projectName: issue.project.name || issue.project.key,
    needsIssue: projectOnly,
    action: same ? 'continue' : 'switch',
    previousCaptureId: previous?.id || null,
    capturedAt: now.toISOString(),
    source: 'nag',
    state: 'unreviewed'
  };
}

// Times are local worklog starts, not creation times or Jira edits.
function latestWorklogTimes(rows, now = new Date()) {
  const latest = new Map();
  for (const row of rows) {
    const id = String(row.issue?.id ?? row.issueId ?? '');
    const at = Date.parse(row.startDate + 'T' + (row.startTime || '00:00:00'));
    if (!id || !Number.isFinite(at) || at > now.getTime()) continue;
    if (!latest.has(id) || latest.get(id) < at) latest.set(id, at);
  }
  return latest;
}

function allowed(issue, filters) {
  const category = issue.status?.category || issue.statusCategory;
  if (category === 'done') return false;
  return (
    !category || !Array.isArray(filters?.statusCategories) || filters.statusCategories.includes(category)
  );
}

function rankCaptureIssues(issues, currentId = null, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 30);
  cutoff.setHours(0, 0, 0, 0);
  function recent(value) {
    const ms = Date.parse(value);
    return ms >= cutoff.getTime() && ms <= now.getTime() ? ms : 0;
  }
  return issues
    .filter((i) => i.timer || i.status?.category !== 'done')
    .map((item) => ({
      item,
      current: item.id === currentId,
      worked: Math.max(recent(item.capturedAt), recent(item.lastWorkedAt)),
      pinned: !!item.favoriteIssue,
      assigned: !!item.assignee?.isCurrentUser,
      active: item.status?.category === 'indeterminate'
    }))
    .sort(
      (a, b) =>
        b.current - a.current ||
        b.worked - a.worked ||
        b.pinned - a.pinned ||
        b.assigned - a.assigned ||
        b.active - a.active ||
        a.item.key.localeCompare(b.item.key, undefined, { numeric: true })
    )
    .map(({ item }) => item);
}

function currentTopic(captures = []) {
  const last = captures.at(-1);
  if (!last) return null;
  const projectOnly = last.kind === 'project';
  return {
    kind: projectOnly ? 'project' : 'issue',
    id: projectOnly ? `project:${last.projectKey}` : last.issueId,
    key: projectOnly ? last.projectKey : last.issueKey,
    summary: projectOnly ? last.projectName || last.projectKey : last.issueSummary,
    project: { key: last.projectKey, name: last.projectName || last.projectKey },
    statusCategory: last.statusCategory,
    capturedAt: last.capturedAt
  };
}
module.exports = { allowed, latestWorklogTimes, createCapture, rankCaptureIssues, currentTopic };
