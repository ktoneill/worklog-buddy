'use strict';

const { QUARTER_HOUR_SECONDS, localYmd, validateWorklogTiming } = require('./timeRules');
const LOCKED_APPROVAL_STATUSES = new Set([
  'APPROVED',
  'CLOSED',
  'IN_REVIEW',
  'SUBMITTED'
]);

function cleanDescription(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

function worklogFingerprint(value = {}) {
  return JSON.stringify({
    authorAccountId: String(value.authorAccountId || value.author?.accountId || ''),
    issueId: String(value.issueId || value.issue?.id || ''),
    startDate: String(value.startDate || ''),
    startTime: String(value.startTime || '').slice(0, 8),
    timeSpentSeconds: Number(value.timeSpentSeconds) || 0,
    description: cleanDescription(value.description)
  });
}

function findExactDuplicate(worklogs, candidate) {
  const expected = worklogFingerprint(candidate);
  return (Array.isArray(worklogs) ? worklogs : []).find(
    (worklog) => worklogFingerprint(worklog) === expected
  ) || null;
}

function approvalStatusKey(value) {
  return String(
    value?.status?.key
    || value?.status
    || value?.approvalStatus?.key
    || value?.approvalStatus
    || ''
  ).trim().toUpperCase();
}

function isLockedApprovalStatus(value) {
  return LOCKED_APPROVAL_STATUSES.has(approvalStatusKey(value));
}

function isUncertainWriteError(error) {
  const status = Number(error?.status) || 0;
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

module.exports = {
  QUARTER_HOUR_SECONDS,
  LOCKED_APPROVAL_STATUSES,
  localYmd,
  cleanDescription,
  validateWorklogTiming,
  worklogFingerprint,
  findExactDuplicate,
  approvalStatusKey,
  isLockedApprovalStatus,
  isUncertainWriteError
};
