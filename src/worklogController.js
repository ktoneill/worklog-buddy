'use strict';
function registerWorklog({
  changeAccount,
  createWorklogAndTrack,
  demoData,
  dismissNag,
  getReviewView,
  invalidateIssueListCache,
  isDemoMode,
  jira,
  listCheckpointWorklogs,
  operations,
  prompts,
  refreshTodayLogged,
  requireAccountIdle,
  scoped,
  sendToAppWindow,
  store,
  tempo,
  topicAllowed,
  unifiedReview,
  writes,
  ymd
}) {
  const { validateWorklogTiming, reviewEnd } = require('./timeRules');
  function reviewReservations() {
    return unifiedReview.mergeMcpDrafts(store.reservations(), store.getStagedTimesheetDrafts());
  }
  // Local check-ins can arrive while an editor is open. The coordinator
  // separately checks remote worklogs and reconciles ambiguous submissions.
  function checkReservations(input, timer = false) {
    if (!input?.startDate || !input.startTime) return;
    const { spans, conflict } = require('./timeRules');
    const start = Date.parse(input.startDate + 'T' + input.startTime);
    const end = timer
      ? reviewEnd(input)
      : start + Number(input.timeSpentSeconds) * 1000;
    const hit = conflict(spans([], reviewReservations(), { timer }), start, end);
    if (hit) throw Error('Overlaps ' + hit.label + '. Choose another time or open Review.');
  }
  function draftTime(input) {
    if (!input?.startTime || !input.startDate) throw Error('Choose a date and start time.');
    return {
      ...require('./worklogSafety').validateWorklogTiming(input),
      description: String(input.description || '').trim()
    };
  }
  scoped('jira:createIssue', async (_e, payload) => {
    requireAccountIdle();
    require('./history').requireIdentity(store.getSettings());
    const { worklog, ...fields } = payload || {};
    const time = worklog && draftTime(worklog);
    if (time) checkReservations(time);
    operations.creatingIssue = true;
    try {
      const issue = isDemoMode() ? demoData.createIssue(fields) : await jira.createIssue(fields);
      invalidateIssueListCache();
      if (time) {
        const draft = { issue, time, id: 'new-issue:' + issue.id };
        try {
          store.saveIssueTimeDrafts([...store.issueTimeDrafts(), draft]);
        } catch {
          return { ...issue, recoveryFailed: true };
        }
      }
      return issue;
    } finally {
      operations.creatingIssue = false;
    }
  });
  scoped('issueTime:list', () =>
    store.issueTimeDrafts().map((draft) => ({
      ...draft,
      uncertain: store.getAttempts().some((a) => a.intent === draft.id)
    }))
  );
  scoped('issueTime:log', async (_e, id, input) => {
    requireAccountIdle();
    const drafts = store.issueTimeDrafts();
    const draft = drafts.find((d) => d.id === id);
    // A local draft save can fail after Jira has already created the issue.
    const attempt = store.getAttempts().find((a) => a.intent === id);
    if (!draft && attempt && /^new-issue:\d+$/.test(id)) {
      const verified = await writes.recover(attempt);
      if (verified.unlocked) throw Error('Unlocked. Review the original time before retrying.');
      refreshTodayLogged();
      return verified;
    }
    if (!draft) throw Error('This entry has already been resolved.');
    // Recheck the exact original request after an interrupted or ambiguous write.
    const uncertain = !!attempt;
    if (!uncertain) {
      draft.time = draftTime(input);
      checkReservations(draft.time);
      store.saveIssueTimeDrafts(drafts);
    }
    const saved = uncertain
      ? await writes.recover(attempt)
      : await createWorklogAndTrack({ ...draft.time, issueId: draft.issue.id, submissionId: id });
    if (saved.unlocked) throw Error('Unlocked. Review the original time before retrying.');
    if (uncertain) refreshTodayLogged();
    store.saveIssueTimeDrafts(store.issueTimeDrafts().filter((d) => d.id !== id));
    return saved;
  });

  scoped('worklog:create', async (event, payload, promptId) => {
    const prompt = promptId == null ? null : prompts.require(event, promptId);
    if (prompt) {
      const issue = prompt.candidates.get(payload.issueId);
      if (
        !issue ||
        issue.kind === 'project' ||
        !topicAllowed(issue, store.getSettings().issueFilters)
      )
        throw Error('This issue is unavailable. Choose another issue.');
    }
    payload = { ...payload, ...validateWorklogTiming(payload || {}) };
    checkReservations(payload);
    const created = await createWorklogAndTrack(payload || {});
    if (prompt) {
      sendToAppWindow('prompt-worklog');
      getReviewView()?.webContents.send('review-sources-changed');
      setTimeout(() => {
        if (prompts.active === prompt) dismissNag();
      }, 420);
    }
    return created;
  });

  scoped('worklog:update', async (_e, payload) => {
    payload = { ...payload, ...validateWorklogTiming(payload || {}) };
    checkReservations(payload);
    const res = await writes.run('update', payload || {});
    store.invalidateUndo();
    refreshTodayLogged();
    return res;
  });

  scoped('worklog:delete', async (_e, worklogId) => {
    const res = await writes.run('delete', { worklogId });
    store.invalidateUndo();
    refreshTodayLogged();
    return res;
  });

  // Include display details for the picker, timing only for weekly capacity. Include carry-in
  // and the following day for overnight work. Calendar events never block time.
  scoped('worklog:busyTime', async (_event, date, count = 1, clockOut = false) => {
    if (!Number.isInteger(count) || count < 1 || count > 7) throw Error('Invalid date range.');
    const day = new Date(date + 'T12:00');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+day) || ymd(day) !== date)
      throw Error('Enter a valid date.');
    const shift = (n) => ymd(new Date(day.getFullYear(), day.getMonth(), day.getDate() + n));
    // Fetch the full selected week for Fill gap, plus overnight carry-in.
    const weekday = (day.getDay() + 6) % 7;
    const from = shift(-weekday - 1),
      to = shift(Math.max(6 - weekday, count + 1));
    const { maxDailyHours = 8, maxWeeklyHours = 40 } = store.getSettings();
    let logs, localOnly = false;
    try {
      logs = await listCheckpointWorklogs({ from, to });
    } catch (error) {
      if (clockOut !== true || !store.getActiveClock()) throw error;
      localOnly = true;
      logs = [];
    }
    const pending = reviewReservations().filter(
      (row) =>
        ['pending', 'uncertain', 'submitting'].includes(row.state) &&
        row.startDate >= from &&
        row.startDate <= to
    );
    const visible = (row) => row.startDate >= shift(-1) && row.startDate <= shift(count);
    const ids = new Set(
      logs
        .filter(visible)
        .map((w) => w.issue?.id)
        .filter(Boolean)
        .map(String)
    );
    const issues = new Map();
    for (const issue of store.readPromptCache(prompts.context())) {
      if (ids.delete(String(issue.id))) issues.set(String(issue.id), issue);
    }
    if (ids.size) {
      try {
        const found = isDemoMode()
          ? demoData.getIssuesByIds([...ids])
          : await jira.getIssuesByIds([...ids]);
        for (const issue of found) issues.set(String(issue.id), issue);
      } catch {
        // Jira can be unavailable while Tempo still supplies valid reservations.
      }
    }
    return {
      ...(localOnly ? { localOnly } : {}),
      maxDailyHours,
      maxWeeklyHours,
      logs: logs.map((row) => {
        const { tempoWorklogId, id, startDate, startTime, timeSpentSeconds } = row;
        const timing = {
          tempoWorklogId: tempoWorklogId ?? id,
          startDate,
          startTime,
          timeSpentSeconds
        };
        if (!visible(row)) return timing;
        const issue = issues.get(String(row.issue?.id)) || row.issue;
        return {
          ...timing,
          issueId: row.issue?.id,
          issueKey: issue?.key,
          issueSummary: issue?.summary,
          projectName: issue?.projectName || issue?.project?.name,
          description: row.description,
          billableSeconds: row.billableSeconds
        };
      }),
      pending: pending.map((row) => {
        const { id, startDate, startTime, endDate, endTime, runningTimer, issueKey } = row;
        const end = reviewEnd(row);
        const timing = {
          id,
          startDate,
          startTime,
          endDate,
          endTime,
          runningTimer,
          issueKey,
          liveSince: row.liveSince,
          endInstant: Number.isFinite(end) ? new Date(end).toISOString() : undefined
        };
        if (!visible(row)) return timing;
        const { issueId, issueSummary, projectName, description, state } = row;
        return { ...timing, issueId, issueSummary, projectName, description, state };
      })
    };
  });
  scoped('worklog:list', async (_e, { from, to } = {}) => {
    if (isDemoMode()) {
      const worklogs = demoData.listWorklogsForUser({ from, to });
      const issueMap = Object.fromEntries(demoData.allIssues().map((i) => [String(i.id), i]));
      return worklogs.map((w) => {
        const issueId = w?.issue?.id ? String(w.issue.id) : '';
        const meta = issueMap[issueId] || {};
        return {
          tempoWorklogId: w.tempoWorklogId,
          issueId,
          issueKey: meta.key || '',
          issueSummary: meta.summary || '',
          timeSpentSeconds: Number(w.timeSpentSeconds) || 0,
          billableSeconds: Number(w.billableSeconds) || 0,
          startDate: w.startDate || '',
          startTime: w.startTime || '',
          description: w.description || '',
          authorAccountId: w.author?.accountId || ''
        };
      });
    }
    // Ensure we have accountId before hitting Tempo.
    const s = store.getSettings();
    if (!s.accountId) {
      const version = store.context();
      const me = await jira.getMyself();
      store.assertContext(version);
      changeAccount({ accountId: me.accountId, lastDisplayName: me.displayName });
    }
    const worklogs = await tempo.listWorklogsForUser({ from, to });

    // Resolve Jira keys/summaries for the referenced issue ids.
    const ids = worklogs.map((w) => w?.issue?.id).filter(Boolean);
    let issueMap = {};
    try {
      const issues = await jira.getIssuesByIds(ids);
      issueMap = Object.fromEntries(issues.map((i) => [String(i.id), i]));
    } catch (err) {
      // Non-fatal: we can still render by id if Jira fails here.
      console.warn('[timesheet] issue key lookup failed:', err.message);
    }

    return worklogs.map((w) => {
      const issueId = w?.issue?.id ? String(w.issue.id) : '';
      const meta = issueMap[issueId] || {};
      return {
        tempoWorklogId: w.tempoWorklogId,
        issueId,
        issueKey: meta.key || '',
        issueSummary: meta.summary || '',
        timeSpentSeconds: Number(w.timeSpentSeconds) || 0,
        billableSeconds: Number(w.billableSeconds) || 0,
        startDate: w.startDate || '',
        startTime: w.startTime || '',
        description: w.description || '',
        authorAccountId: w.author?.accountId || ''
      };
    });
  });

  return { reviewReservations, checkReservations };
}
module.exports = { registerWorklog };
