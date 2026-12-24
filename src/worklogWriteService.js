'use strict';

const {overlap} = require('./timeRules');
const {
  findExactDuplicate,
  isUncertainWriteError,
  validateWorklogTiming
} = require('./worklogSafety');

function reconciledResult(worklog, reason) {
  return {
    ...worklog,
    duplicatePrevented: true,
    reconciled: true,
    reconciliationReason: reason
  };
}

async function createWorklogSafely(params = {}, dependencies = {}) {
  const { listWorklogs, createRemote, checkPeriod } = dependencies;
  if (typeof listWorklogs !== 'function' || typeof createRemote !== 'function') {
    throw new Error('Safe worklog write dependencies are unavailable.');
  }

  const author = String(params.authorAccountId || '').trim();
  if (!author) throw new Error('Atlassian accountId missing. Test the Jira connection in Settings first.');
  const issueId = String(params.issueId || '').trim();
  if (!/^\d+$/.test(issueId)) throw new Error('issueId must be a numeric Jira issue id.');
  const timing = validateWorklogTiming(params, { now: dependencies.now });
  const candidate = {
    issueId: Number(issueId),
    timeSpentSeconds: timing.timeSpentSeconds,
    startDate: timing.startDate,
    startTime: timing.startTime,
    description: String(params.description || '').trim(),
    authorAccountId: author
  };

  const before = await listWorklogs({
    from: candidate.startDate,
    to: candidate.startDate,
    authorAccountId: author
  });
  const existing = findExactDuplicate(before, candidate);
  if (existing) return reconciledResult(existing, 'preflight-match');

  if (before.some(row => overlap(candidate, row))) {
    throw Object.assign(Error('Overlaps a Tempo worklog. Review the times before saving.'),{status:409});
  }

  const periodCheck = typeof checkPeriod === 'function'
    ? await checkPeriod({ date: candidate.startDate, authorAccountId: author })
    : { available: false, reason: 'not-configured' };

  try {
    const created = await createRemote(candidate);
    return { ...created, periodCheck };
  } catch (error) {
    if (!isUncertainWriteError(error)) throw error;
    try {
      const after = await listWorklogs({
        from: candidate.startDate,
        to: candidate.startDate,
        authorAccountId: author
      });
      const reconciled = findExactDuplicate(after, candidate);
      if (reconciled) return reconciledResult(reconciled, 'post-error-match');
    } catch (_) {
      // The mutation and reconciliation reads both had uncertain outcomes.
      // Preserve the original write error as the cause below.
    }
    const uncertain = new Error(
      'Tempo did not confirm whether the worklog was created. No automatic retry was attempted. Refresh the timesheet and reconcile this exact entry before trying again.'
    );
    uncertain.code = 'WORKLOG_OUTCOME_UNCERTAIN';
    uncertain.cause = error;
    throw uncertain;
  }
}

module.exports = { createWorklogSafely };
