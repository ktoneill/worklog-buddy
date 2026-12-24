'use strict';
function registerReview({
  broadcastTick,
  checkReservations,
  checkpointReview,
  clearCheckIn,
  closeReview,
  createWorklogAndTrack,
  dailyReview,
  dialog,
  getAppWindow,
  getReviewView,
  getSettingsForRenderer,
  ipcMain,
  isSuspended,
  listCheckpointWorklogs,
  makeWindow,
  notifyStagedDraftsChanged,
  operations,
  prompts,
  rebuildContextMenu,
  resolveCheckpointIssues,
  reviewReservations,
  scoped,
  screen,
  showCheckpointReview,
  store,
  timelineChanged,
  unifiedReview,
  writes
}) {
  ipcMain.handle('review:close', (event) => {
    requireCheckpointWindow(event);
    if (!operations.checkpointReviewBusy)
      setImmediate(() => {
        if (!operations.checkpointReviewBusy && event.sender === getReviewView()?.webContents)
          closeReview();
      });
  });
  function requireCheckpointWindow(event) {
    if (event.sender !== getReviewView()?.webContents) throw new Error('Open Review time first.');
  }
  function requireReviewIdle() {
    if (
      operations.updatingCredentials ||
      writes.busy ||
      operations.checkpointReviewBusy ||
      operations.mcpStagingBusy
    )
      throw new Error('A save or review is in progress. Try again shortly.');
  }
  function saveCheckpointRow(row) {
    store.saveCheckpointRow(row);
    cleanupReviewedMcpDrafts();
  }
  function cleanupReviewedMcpDrafts() {
    const drafts = store.getStagedTimesheetDrafts();
    if (!drafts.length) return;
    const ids = unifiedReview.removableDraftIds(store.getCheckpointReviewRows(), drafts);
    if (ids.length) {
      store.removeStagedTimesheetDrafts(ids);
      notifyStagedDraftsChanged();
    }
  }
  function syncReviewRows(options = {}) {
    const recovered = store.getCheckpointReviewRows().map((row) =>
      row.state === 'submitting'
        ? {
            ...row,
            state: 'uncertain',
            lastError: 'Submission was interrupted. Recheck Tempo before retrying.'
          }
        : row
    );
    const intervals = checkpointReview.proposeIntervals(store.getActivityCaptures(), recovered, {
      ...store.getSettings(),
      refreshCurrent: options.refreshCurrent === true
    });
    const result = store.setCheckpointReviewRows(
      unifiedReview.mergeMcpDrafts(intervals, store.getStagedTimesheetDrafts()),
      true
    );
    cleanupReviewedMcpDrafts();
    return result;
  }
  scoped('checkpoint:open', () => showCheckpointReview());
  scoped('checkpoint:buffer', (event, entries) => {
    requireCheckpointWindow(event);
    if (entries === undefined) return store.reviewBuffer();
    if (
      !Array.isArray(entries) ||
      entries.length > 1000 ||
      JSON.stringify(entries).length > 2000000
    )
      throw Error('Too many unsaved entries. Save a smaller batch locally.');
    store.saveReviewBuffer(entries);
  });
  scoped('checkpoint:list', (event, options = {}) => {
    requireCheckpointWindow(event);
    if (operations.checkpointReviewBusy) return store.reservations();
    syncReviewRows(options);
    const rows = store.reservations();
    rebuildContextMenu();
    broadcastTick();
    return rows;
  });
  scoped('checkpoint:update', async (event, edits) => {
    requireCheckpointWindow(event);
    requireReviewIdle();
    if (
      !Array.isArray(edits) ||
      edits.length > 1000 ||
      new Set(edits.map((e) => e.id)).size !== edits.length
    )
      throw new Error('Invalid interval edits.');
    const context = store.context();
    const patches = [];
    for (const edit of edits) {
      const row = store.pendingRow(edit.id);
      if (!row || row.state !== 'pending' || row.retryLocked)
        throw new Error('Only pending, unlocked intervals can be edited.');
      if (row.runningTimer) throw Error('Stop the timer before editing this interval.');
      if (!Number.isInteger(edit.revision) || edit.revision !== row.revision)
        throw Error('Interval changed. Refresh and review the new times.');
      const patch = {};
      for (const key of ['startDate', 'startTime', 'endDate', 'endTime', 'description']) {
        if (edit[key] !== undefined) {
          if (
            typeof edit[key] !== 'string' ||
            edit[key].length > (key === 'description' ? 500 : 10)
          )
            throw new Error('Invalid interval field.');
          patch[key] = edit[key];
        }
      }
      if (edit.endInstant !== undefined) {
        if (typeof edit.endInstant !== 'string' || edit.endInstant.length > 24)
          throw Error('Invalid end instant.');
        patch.endInstant = edit.endInstant;
      }
      if (edit.issueId !== undefined) {
        if (!/^\d+$/.test(String(edit.issueId))) throw new Error('Choose a resolved Jira issue.');
        const issue = (await resolveCheckpointIssues([String(edit.issueId)])).find(
          (i) => String(i.id) === String(edit.issueId)
        );
        if (!issue) throw new Error('Jira could not resolve the chosen issue.');
        Object.assign(patch, {
          issueId: String(issue.id),
          issueKey: issue.key,
          issueSummary: issue.summary,
          projectKey: issue.projectKey,
          projectName: issue.projectName
        });
      }
      if (edit.verify === true || Object.keys(patch).some((key) => patch[key] !== row[key])) {
        const updated = checkpointReview.editInterval(row, patch);
        if (['startDate', 'startTime', 'endDate', 'endTime', 'endInstant'].some((k) => k in patch))
          checkpointReview.timingFor(updated);
        if (edit.verify === true) {
          if (edit.revision !== row.revision) throw Error('Review the current interval first.');
          checkpointReview.timingFor(updated);
          updated.notes = (updated.notes || []).filter(
            (n) => !n.startsWith('Provisional') && !n.startsWith('Short interval')
          );
          Object.assign(updated, {
            needsVerification: false,
            verifiedAt: new Date().toISOString(),
            fixedEnd: true,
            proposedThroughAt: null
          });
        }
        patches.push(updated);
      }
    }
    store.assertContext(context);
    // No store mutation before all patches and Jira identities are validated.
    requireReviewIdle();
    const current = syncReviewRows();
    if (patches.some((row) => current.find((r) => r.id === row.id)?.revision !== row.revision - 1))
      throw new Error('Intervals changed. Reload before saving.');
    if (!patches.length) return current;
    const result = store.setCheckpointReviewRows(
      current.map((row) => patches.find((p) => p.id === row.id) || row)
    );
    rebuildContextMenu();
    broadcastTick();
    return result;
  });
  scoped('checkpoint:discard', (event, selection) => {
    requireCheckpointWindow(event);
    requireReviewIdle();
    const rows = syncReviewRows();
    const ids = dailyReview.selectionIds(rows, selection);
    if (rows.some((row) => ids.includes(row.id) && row.runningTimer))
      throw Error('Stop the timer first.');
    if (ids.some((id) => rows.find((row) => row.id === id)?.state !== 'pending'))
      throw new Error('Only pending intervals may be discarded.');
    const next = store.setCheckpointReviewRows(
      rows.map((row) =>
        ids.includes(row.id) ? { ...row, state: 'discarded', revision: row.revision + 1 } : row
      )
    );
    cleanupReviewedMcpDrafts();
    rebuildContextMenu();
    broadcastTick();
    return next;
  });

  scoped('checkpoint:approve', async (event, selection) => {
    requireCheckpointWindow(event);
    requireReviewIdle();
    operations.checkpointReviewBusy = true;
    try {
      const context = store.context();
      const snapshot = syncReviewRows();
      const ids = dailyReview.selectionIds(snapshot, selection);
      const prepared = await checkpointReview.prepareSubmission(snapshot, ids, {
        resolveIssues: resolveCheckpointIssues,
        listWorklogs: listCheckpointWorklogs,
        accountId: getSettingsForRenderer().accountId
      });
      store.assertContext(context);
      const approved = await require('./submissionPreview').showSubmissionPreview(
        getAppWindow(),
        dailyReview.submissionSummary(prepared),
        { makeWindow, screen, suspended: () => isSuspended() }
      );
      store.assertContext(context);
      if (!approved) return { cancelled: true, succeeded: [], failed: [] };
      const rows = store.getCheckpointReviewRows();
      if (prepared.some((row) => rows.find((r) => r.id === row.id)?.revision !== row.revision))
        throw new Error('Intervals changed during approval. Review again.');
      const { spans, conflict } = require('./timeRules');
      const busy = spans(
        [],
        reviewReservations().filter((row) => !ids.includes(row.id))
      );
      for (const { payload } of prepared) {
        const start = Date.parse(payload.startDate + 'T' + payload.startTime);
        if (conflict(busy, start, start + payload.timeSpentSeconds * 1000))
          throw Error('Overlaps pending work. Review the times before submitting.');
      }
      return await checkpointReview.submitApproved(prepared, {
        approved: true,
        createWorklog: createWorklogAndTrack,
        saveRow: saveCheckpointRow
      });
    } finally {
      operations.checkpointReviewBusy = false;
      rebuildContextMenu();
      broadcastTick();
    }
  });
  scoped('checkpoint:reconcile', async (event, id) => {
    requireCheckpointWindow(event);
    requireReviewIdle();
    operations.checkpointReviewBusy = true;
    try {
      const row = store.pendingRow(id);
      if (!row || row.state !== 'uncertain' || !row.approvedPayload)
        throw new Error('This interval does not need reconciliation.');
      const payload = row.approvedPayload;
      if (payload.authorAccountId !== getSettingsForRenderer().accountId)
        throw Error('Account mismatch.');
      const unlock = () =>
        store.saveAttempts(
          store.getAttempts().filter((a) => a.intent !== (row.submissionId || row.id))
        );
      const match = require('./worklogSafety').findExactDuplicate(
        await listCheckpointWorklogs({
          from: payload.startDate,
          to: row.endDate || payload.startDate
        }),
        payload
      );
      if (match && (match.worklogId || match.tempoWorklogId || match.id)) {
        const verified = await writes.run('create', payload, { verifyOnly: true });
        saveCheckpointRow({
          ...row,
          state: 'submitted',
          worklogId: String(verified.worklogId || verified.tempoWorklogId || verified.id),
          lastError: ''
        });
        return { message: 'Existing worklog found. Marked submitted; no new worklog created.' };
      }
      const answer = await dialog.showMessageBox(getAppWindow(), {
        type: 'warning',
        message:
          'No exact worklog was found. Have you checked Tempo and confirmed this entry is missing?',
        detail:
          'Unlocking permits another separately approved attempt with the same issue and times. The interval stays locked against edits.',
        buttons: ['Keep locked', 'I checked Tempo — allow retry'],
        defaultId: 0,
        cancelId: 0
      });
      if (answer.response === 1) unlock();
      if (answer.response === 1)
        saveCheckpointRow({
          ...row,
          state: 'pending',
          retryLocked: true,
          lastError: 'Retry unlocked; approve the original entry again.'
        });
      return {
        message:
          answer.response === 1
            ? 'Original entry is ready for approval again.'
            : 'Entry remains locked.'
      };
    } finally {
      operations.checkpointReviewBusy = false;
      rebuildContextMenu();
      broadcastTick();
    }
  });
  scoped('clock:get', async () => store.getActiveClock());
  scoped('clock:start', (_e, payload = {}) => {
    requireReviewIdle();
    const issue = require('./timeline').clockIssue(payload);
    const state = store.changeTimeline({ type: 'startClock', issue, scope: prompts.context() });
    clearCheckIn();
    timelineChanged();
    return state.activeClock;
  });
  scoped('clock:stop', (_e, startedAt) => {
    requireReviewIdle();
    store.changeTimeline({ type: 'discardClock', startedAt });
    clearCheckIn();
    timelineChanged();
  });
  scoped('clock:out', async (_e, input) => {
    requireReviewIdle();
    const version = store.context();
    const clock = store.getActiveClock();
    if (!clock || clock.startedAt !== input.startedAt)
      throw Error('The timer changed. Reopen Clock Out.');
    const original = String(input.issueId) === String(clock.issueId);
    let issue;
    if (input.reviewOnly === true && original) {
      // Only trust the persisted timer for offline saves. Approval resolves Jira again.
      issue = {
        id: clock.issueId, key: clock.issueKey, summary: clock.issueSummary,
        projectKey: clock.projectKey, projectName: clock.projectName || clock.projectKey
      };
    } else {
      try {
        issue = (await resolveCheckpointIssues([String(input.issueId)])).find(
          (i) => String(i.id) === String(input.issueId)
        );
      } catch {
        store.assertContext(version);
        if (original) return { jiraUnavailable: true };
        throw Error('Could not verify the new issue. Choose the original issue or retry when connected.');
      }
    }
    store.assertContext(version);
    requireReviewIdle();
    if (!issue) throw Error('Choose a resolved Jira issue.');
    checkReservations(input, true);
    const action = {
      type: 'clockOut',
      reviewOnly: input.reviewOnly === true,
      startedAt: input.startedAt,
      payload: {
        ...input,
        issueId: String(issue.id),
        authorAccountId: getSettingsForRenderer().accountId
      },
      metadata: {
        issueKey: issue.key,
        issueSummary: issue.summary,
        projectKey: issue.projectKey,
        projectName: issue.projectName
      }
    };
    let state;
    try {
      state = store.changeTimeline(action);
    } catch (error) {
      if (error.code === 'CLOCK_REVIEW_REQUIRED') return { needsBreakReview: true };
      throw error;
    }
    if (action.reviewOnly) {
      clearCheckIn();
      timelineChanged();
      return { savedForReview: true };
    }
    const row = require('./timeline').owner(state);
    operations.checkpointReviewBusy = true;
    try {
      const result = await createWorklogAndTrack(row.approvedPayload);
      saveCheckpointRow({
        ...row,
        state: 'submitted',
        submittedAt: new Date().toISOString(),
        worklogId: String(result.tempoWorklogId || result.worklogId || result.id)
      });
      return row.approvedPayload.timeSpentSeconds;
    } catch (error) {
      const uncertain =
        error.code === 'WORKLOG_OUTCOME_UNCERTAIN' ||
        (!error.beforeWrite && (!error.status || error.status >= 500));
      saveCheckpointRow({
        ...row,
        state: uncertain ? 'uncertain' : 'pending',
        lastError: error.message
      });
      throw Error('Timer saved locally. Open Review time. ' + error.message);
    } finally {
      operations.checkpointReviewBusy = false;
      clearCheckIn();
      timelineChanged();
    }
  });
}
module.exports = { registerReview };
