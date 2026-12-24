'use strict';

const stagedDraftService = require('./stagedDraftService');
const { MAX_STAGED_DRAFTS } = require('./timesheetDrafts');

async function acceptStagedTimesheetDrafts(input = {}, dependencies = {}) {
  const { store, createWorklog } = dependencies;
  if (!store || typeof createWorklog !== 'function') {
    throw new Error('Draft acceptance dependencies are unavailable.');
  }
  const edits = Array.isArray(input.drafts) ? input.drafts : [];
  if (edits.length < 1) throw new Error('Select at least one staged draft.');
  if (edits.length > MAX_STAGED_DRAFTS) {
    throw new Error(
      `A single bulk action cannot exceed ${MAX_STAGED_DRAFTS} drafts.`
    );
  }
  const ids = edits.map((draft) => String(draft?.id || ''));
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    throw new Error('Each selected staged draft must have a unique id.');
  }

  // Validate and persist every inline edit before the first Tempo mutation so
  // a malformed row cannot create a partially-valid external batch.
  const updated = edits.map((draft) => store.updateStagedTimesheetDraft(
    draft.id,
    {
      startDate: draft.startDate,
      startTime: draft.startTime,
      timeSpentSeconds: draft.timeSpentSeconds,
      description: draft.description
    }
  ));
  const succeeded = [];
  const failed = [];
  const onProgress = typeof dependencies.onProgress === 'function'
    ? dependencies.onProgress
    : null;

  async function reportProgress(currentDraft) {
    if (!onProgress) return;
    try {
      await onProgress({
        completed: succeeded.length + failed.length,
        total: updated.length,
        succeeded: succeeded.length,
        failed: failed.length,
        currentDraftId: String(currentDraft?.id || ''),
        currentIssueKey: String(currentDraft?.issueKey || '')
      });
    } catch (_) {
      // UI progress is best-effort and must never change submission results.
    }
  }

  // Sequential submission deliberately favors an understandable partial
  // failure boundary over maximum throughput. Each success is removed
  // immediately; each failure remains reviewable and retryable.
  for (const draft of updated) {
    try {
      const worklog = await createWorklog({
        issueId: draft.issueId,
        timeSpentSeconds: draft.timeSpentSeconds,
        description: draft.description,
        startDate: draft.startDate,
        startTime: draft.startTime,
        ...(draft.calendarSourceId
          ? { calendarSourceId: draft.calendarSourceId }
          : {}),
        confirmedByUser: true,
        submissionId: `mcp:${draft.batchId}:${draft.clientDraftId}`
      });
      store.removeStagedTimesheetDrafts([draft.id]);
      succeeded.push({
        draftId: draft.id,
        draft: stagedDraftService.publicDraft(draft),
        worklog
      });
      await reportProgress(draft);
    } catch (error) {
      const message = error?.message || String(error);
      store.updateStagedTimesheetDraft(draft.id, {}, { lastError: message });
      failed.push({ draftId: draft.id, error: message });
      await reportProgress(draft);
    }
  }

  return {
    requested: updated.length,
    succeeded,
    failed,
    remaining: store.getStagedTimesheetDrafts().length
  };
}

module.exports = {
  acceptStagedTimesheetDrafts
};
