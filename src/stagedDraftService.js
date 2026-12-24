'use strict';

const timesheetDrafts = require('./timesheetDrafts');

function defaultDependencies() {
  return {
    store: require('./store'),
    jira: require('./jira'),
    demoData: require('./demoData')
  };
}

function publicDraft(draft) {
  return {
    id: String(draft?.id || ''),
    batchId: String(draft?.batchId || ''),
    clientDraftId: String(draft?.clientDraftId || ''),
    issueId: String(draft?.issueId || ''),
    issueKey: String(draft?.issueKey || ''),
    issueSummary: String(draft?.issueSummary || ''),
    projectKey: String(draft?.projectKey || ''),
    projectName: String(draft?.projectName || ''),
    startDate: String(draft?.startDate || ''),
    startTime: String(draft?.startTime || ''),
    timeSpentSeconds: Number(draft?.timeSpentSeconds) || 0,
    description: String(draft?.description || ''),
    calendarSourceId: String(draft?.calendarSourceId || ''),
    confirmedByUser: draft?.confirmedByUser === true,
    createdAt: String(draft?.createdAt || ''),
    updatedAt: String(draft?.updatedAt || ''),
    lastError: String(draft?.lastError || '')
  };
}

function getStagedTimesheetDrafts(dependencies = null) {
  const deps = dependencies || defaultDependencies();
  const drafts = deps.store.getStagedTimesheetDrafts();
  return {
    count: drafts.length,
    totalSeconds: drafts.reduce(
      (sum, draft) => sum + (Number(draft.timeSpentSeconds) || 0),
      0
    ),
    drafts: drafts.map(publicDraft)
  };
}

async function stageTimesheetDrafts(args = {}, dependencies = null) {
  const deps = dependencies || defaultDependencies();
  const batchId = timesheetDrafts.cleanBatchId(args.batchId);
  const incoming = Array.isArray(args.drafts) ? args.drafts : [];
  if (incoming.length < 1) throw new Error('At least one draft is required.');
  if (incoming.length > timesheetDrafts.MAX_BATCH_DRAFTS) {
    throw new Error(
      `A single batch cannot exceed ${timesheetDrafts.MAX_BATCH_DRAFTS} drafts.`
    );
  }

  // Run shape validation before Jira lookup so malformed proposals never
  // become an upstream query.
  const shapeChecked = incoming.map((draft) => timesheetDrafts.normalizeDraft({
    ...draft,
    batchId,
    issueKey: draft?.issueKey || '',
    issueSummary: draft?.issueSummary || '',
    projectKey: draft?.projectKey || '',
    projectName: draft?.projectName || ''
  }));
  const issueIds = Array.from(new Set(shapeChecked.map((draft) => draft.issueId)));
  const settings = deps.store.getSettings();
  const resolved = deps.demoData.isDemoMode(settings)
    ? deps.demoData.getIssuesFullByIds(issueIds)
    : await deps.jira.getIssuesFullByIds(issueIds);
  const issueMap = new Map(
    (resolved || []).map((issue) => [String(issue?.id || ''), issue])
  );
  const missing = issueIds.filter((id) => !issueMap.has(id));
  if (missing.length > 0) {
    throw new Error(
      `Jira did not return ${missing.length} proposed issue id(s); no drafts were staged.`
    );
  }

  const canonical = shapeChecked.map((draft) => {
    const issue = issueMap.get(draft.issueId);
    const canonicalKey = String(issue?.key || '').toUpperCase();
    if (draft.issueKey && draft.issueKey !== canonicalKey) {
      throw new Error(
        `Issue mismatch for ${draft.clientDraftId}: ${draft.issueKey} does not match Jira ${canonicalKey}.`
      );
    }
    return {
      ...draft,
      issueKey: canonicalKey,
      issueSummary: String(issue?.summary || ''),
      projectKey: String(issue?.projectKey || '').toUpperCase(),
      projectName: String(issue?.projectName || '')
    };
  });

  const result = deps.store.stageTimesheetDrafts({
    batchId,
    drafts: canonical
  });
  return {
    batchId,
    added: result.added,
    updated: result.updated,
    unchanged: result.unchanged,
    stagedCount: result.drafts.length,
    review: {
      location: 'Worklog Buddy Timesheet',
      deepLink: 'worklogbuddy://timesheet',
      submission: 'No Tempo worklogs were created. Review and log selected drafts in the app.'
    },
    drafts: result.batch.map(publicDraft)
  };
}

async function updateStagedTimesheetDraft(id, patch = {}, dependencies = null) {
  const deps = dependencies || defaultDependencies();
  const current = deps.store.getStagedTimesheetDrafts()
    .find((draft) => String(draft.id) === String(id));
  if (!current) throw new Error('Staged draft not found.');
  let canonicalPatch = { ...patch };
  if (patch.issueId !== undefined) {
    const issueId = timesheetDrafts.normalizeDraft({
      ...current,
      ...patch,
      issueKey: patch.issueKey || current.issueKey,
      confirmedByUser: true
    }).issueId;
    const settings = deps.store.getSettings();
    const resolved = deps.demoData.isDemoMode(settings)
      ? deps.demoData.getIssuesFullByIds([issueId])
      : await deps.jira.getIssuesFullByIds([issueId]);
    const issue = (resolved || []).find((item) => String(item?.id || '') === issueId);
    if (!issue) throw new Error('Jira did not return the selected issue; the draft was not changed.');
    const canonicalKey = String(issue.key || '').toUpperCase();
    if (patch.issueKey && String(patch.issueKey).toUpperCase() !== canonicalKey) {
      throw new Error(`Selected issue does not match Jira ${canonicalKey}.`);
    }
    canonicalPatch = {
      ...canonicalPatch,
      issueId,
      issueKey: canonicalKey,
      issueSummary: String(issue.summary || ''),
      projectKey: String(issue.projectKey || '').toUpperCase(),
      projectName: String(issue.projectName || '')
    };
  }
  return publicDraft(deps.store.updateStagedTimesheetDraft(id, canonicalPatch));
}

module.exports = {
  publicDraft,
  getStagedTimesheetDrafts,
  stageTimesheetDrafts,
  updateStagedTimesheetDraft
};
