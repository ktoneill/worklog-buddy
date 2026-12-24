'use strict';
const { createHash } = require('node:crypto');
const { localYmd } = require('./worklogSafety');
const pad = n => String(n).padStart(2, '0');
const time = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
function identity(draft) { return JSON.stringify([draft.batchId, draft.clientDraftId]); }
function reviewId(draft) { return `mcp_${createHash('sha256').update(identity(draft)).digest('hex').slice(0,32)}`; }
function fingerprint(draft) {
  return JSON.stringify([String(draft.issueId), draft.startDate, String(draft.startTime).slice(0,5),
    Number(draft.timeSpentSeconds), draft.description, draft.calendarSourceId || '']);
}
function mergeMcpDrafts(rows, drafts) {
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const draft of drafts) {
    const id = reviewId(draft), prior = byId.get(id), signature = fingerprint(draft);
    if (prior && prior.sourceFingerprint === signature) continue;
    if (prior && (prior.state !== 'pending' || prior.approvedPayload)) {
      byId.set(id, { ...prior, sourceConflict: true,
        notes: ['MCP changed an already attempted proposal. Its saved approval is retained. Stage changed work under a new draft identity.'] });
      continue;
    }
    const start = new Date(`${draft.startDate}T${draft.startTime}`);
    const end = new Date(start.getTime() + draft.timeSpentSeconds * 1000);
    const source = { source: 'mcp', sourceDraftId: draft.id, sourceIdentity: identity(draft),
      sourceFingerprint: signature, batchId: draft.batchId, clientDraftId: draft.clientDraftId,
      sourceStartDate: draft.startDate, sourceStartTime: draft.startTime, sourceDuration: draft.timeSpentSeconds,
      calendarSourceId: draft.calendarSourceId || '', observedStartAt: start.toISOString(), observedEndAt: end.toISOString() };
    if (prior?.editedAt) {
      byId.set(id, { ...prior, ...source, needsVerification: true, gapWarning: true, revision: prior.revision + 1,
        notes: ['The MCP proposal changed; your local edits were preserved. Review them before approving.'] });
    } else {
      byId.set(id, { ...source, id, submissionId: id, startDate: draft.startDate,
        startTime: time(start), endDate: localYmd(end), endTime: time(end),
        issueId: draft.issueId, issueKey: draft.issueKey, issueSummary: draft.issueSummary,
        projectKey: draft.projectKey, projectName: draft.projectName, description: draft.description,
        state: 'pending', revision: prior ? prior.revision + 1 : 0, editedAt: null, notes: [], lastError: draft.lastError || '' });
    }
  }
  return [...byId.values()].sort((a,b) => `${a.startDate}T${a.startTime}`.localeCompare(`${b.startDate}T${b.startTime}`));
}
function assertCanStage(rows, input) {
  for (const draft of input.drafts || []) {
    const row = rows.find(r => r.id === reviewId({ ...draft, batchId: input.batchId }));
    if (row && (row.state !== 'pending' || row.approvedPayload)) {
      throw new Error('This MCP draft has already been attempted or reviewed. Use a new clientDraftId for changed work.');
    }
  }
}
function removableDraftIds(rows, drafts) {
  return drafts.filter(draft => rows.some(row => row.id === reviewId(draft)
    && ['submitted','discarded'].includes(row.state) && row.sourceFingerprint === fingerprint(draft))).map(d => d.id);
}
module.exports = { reviewId, fingerprint, mergeMcpDrafts, assertCanStage, removableDraftIds };
