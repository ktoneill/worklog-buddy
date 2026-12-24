(function initCalendarHints(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (root) {
    root.CalendarHints = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function calendarHintsFactory() {
  const STOP_WORDS = new Set([
    'and', 'the', 'for', 'with', 'from', 'this', 'that', 'your', 'our',
    'meeting', 'call', 'sync', 'review', 'weekly', 'daily', 'project'
  ]);

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function localYmd(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function localHm(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function snapQuarterHours(value) {
    const number = Number(value) || 0;
    return Math.max(0.25, Math.round(number * 4) / 4);
  }

  function activityReferenceHours(activity, defaultHours = 1) {
    const start = new Date(activity?.start);
    const end = new Date(activity?.end);
    const timed = !activity?.allDay
      && Number.isFinite(start.getTime())
      && Number.isFinite(end.getTime())
      && end > start;
    const rawHours = timed ? (end - start) / 3600000 : defaultHours;
    return snapQuarterHours(Math.min(12, rawHours || defaultHours));
  }

  function activityToDraft(activity) {
    const start = new Date(activity?.start);
    const end = new Date(activity?.end);
    const timed = !activity?.allDay
      && Number.isFinite(start.getTime())
      && Number.isFinite(end.getTime())
      && end > start;
    return {
      date: localYmd(activity?.start),
      startTime: timed ? localHm(activity.start) : '',
      // Calendar duration is reference context only. The user must enter the
      // time actually worked before a worklog action becomes available.
      hours: null,
      description: String(activity?.title || '').trim()
    };
  }

  function activityTimeLabel(activity) {
    if (activity?.allDay) return 'All day';
    const start = localHm(activity?.start);
    const end = localHm(activity?.end);
    return start && end ? `${start}–${end}` : start || 'Time unavailable';
  }

  function normalizedDescription(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function isLikelyConvertedActivity(activity, worklog) {
    // Calendar duration/title similarity is not proof that work occurred.
    // Reconciliation requires the persisted source-to-worklog link below.
    return false;
  }

  function worklogId(worklog) {
    return String(worklog?.tempoWorklogId || worklog?.worklogId || worklog?.id || '');
  }

  function activityReconciliation(activity, worklogs) {
    const logs = Array.isArray(worklogs) ? worklogs : [];
    const linkedId = String(activity?.calendarConversion?.worklogId || '');
    if (linkedId) {
      const linked = logs.find((worklog) => worklogId(worklog) === linkedId);
      return {
        logged: true,
        match: 'source',
        worklogId: linkedId,
        timeSpentSeconds: linked
          ? Number(linked.timeSpentSeconds ?? linked.seconds) || 0
          : null,
        worklog: linked || null
      };
    }

    const matched = logs.find((worklog) => isLikelyConvertedActivity(activity, worklog));
    if (!matched) return { logged: false };
    return {
      logged: true,
      match: 'fields',
      worklogId: worklogId(matched),
      timeSpentSeconds: Number(matched.timeSpentSeconds ?? matched.seconds) || 0,
      worklog: matched
    };
  }

  function filterConvertedActivities(activities, worklogs) {
    return (Array.isArray(activities) ? activities : []).filter(
      (activity) => !activityReconciliation(activity, worklogs).logged
    );
  }

  function tokens(value) {
    return Array.from(new Set(
      String(value || '')
        .toLowerCase()
        .match(/[a-z0-9][a-z0-9-]{1,}/g) || []
    )).filter((token) => token.length > 2 && !STOP_WORDS.has(token));
  }

  function rankIssues(activity, issues, limit = 3) {
    const text = `${activity?.title || ''} ${activity?.body || ''}`.toLowerCase();
    const activityTokens = tokens(text);
    return (Array.isArray(issues) ? issues : [])
      .map((issue) => {
        const key = String(issue?.key || '').toLowerCase();
        const projectKey = String(issue?.projectKey || issue?.project?.key || '').toLowerCase();
        const issueTokens = new Set(tokens(
          `${issue?.summary || ''} ${issue?.projectName || issue?.project?.name || ''} ${projectKey}`
        ));
        let score = 0;
        if (key && new RegExp(`(^|[^a-z0-9])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(text)) {
          score += 100;
        }
        if (projectKey && activityTokens.includes(projectKey)) score += 20;
        for (const token of activityTokens) {
          if (issueTokens.has(token)) score += token.length >= 7 ? 4 : 2;
        }
        return { issue, score };
      })
      .filter((entry) => entry.score >= 6)
      .sort((a, b) => b.score - a.score
        || String(a.issue?.key || '').localeCompare(String(b.issue?.key || '')))
      .slice(0, Math.max(0, Number(limit) || 0))
      .map((entry) => entry.issue);
  }

  return {
    localYmd,
    localHm,
    activityToDraft,
    activityReferenceHours,
    activityTimeLabel,
    isLikelyConvertedActivity,
    activityReconciliation,
    filterConvertedActivities,
    rankIssues
  };
});
