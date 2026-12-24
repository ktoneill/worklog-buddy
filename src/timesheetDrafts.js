'use strict';

const crypto = require('crypto');

const MAX_BATCH_DRAFTS = 31;
const MAX_STAGED_DRAFTS = 100;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_DURATION_SECONDS = 24 * 60 * 60;
const QUARTER_HOUR_SECONDS = 15 * 60;
const { validateWorklogTiming } = require('./worklogSafety');

function boundedText(value, maxLength, name, { required = false } = {}) {
  const text = String(value || '').trim();
  if (required && !text) throw new Error(`${name} is required.`);
  if (text.length > maxLength) {
    throw new Error(`${name} cannot exceed ${maxLength} characters.`);
  }
  return text;
}

function cleanBatchId(value) {
  const batchId = boundedText(value, 80, 'batchId', { required: true });
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(batchId)) {
    throw new Error('batchId may contain only letters, numbers, dot, underscore, colon, and dash.');
  }
  return batchId;
}

function cleanClientDraftId(value) {
  const id = boundedText(value, 80, 'clientDraftId', { required: true });
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) {
    throw new Error('clientDraftId may contain only letters, numbers, dot, underscore, colon, and dash.');
  }
  return id;
}

function cleanIssueId(value) {
  const issueId = String(value || '').trim();
  if (!/^[0-9]+$/.test(issueId)) {
    throw new Error('issueId must be a numeric Jira issue id.');
  }
  return issueId;
}

function cleanIssueKey(value) {
  const key = boundedText(value, 32, 'issueKey');
  if (!key) return '';
  if (!/^[A-Za-z][A-Za-z0-9_]*-[0-9]+$/.test(key)) {
    throw new Error('issueKey must be a Jira issue key such as APP-123.');
  }
  return key.toUpperCase();
}

function cleanDate(value) {
  const date = boundedText(value, 10, 'startDate', { required: true });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('startDate must use YYYY-MM-DD.');
  }
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    throw new Error(`startDate is not a real date: ${date}.`);
  }
  if (year < 2000 || year > 2100) {
    throw new Error('startDate must be between 2000-01-01 and 2100-12-31.');
  }
  return date;
}

function cleanStartTime(value) {
  const raw = boundedText(value || '09:00:00', 8, 'startTime');
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(raw);
  if (!match) throw new Error('startTime must use HH:MM or HH:MM:SS.');
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] || 0);
  if (minute % 15 !== 0 || second !== 0) {
    throw new Error('startTime must be aligned to a 15-minute boundary.');
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

function cleanDuration(value) {
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < QUARTER_HOUR_SECONDS) {
    throw new Error('timeSpentSeconds must be an integer of at least 900 seconds.');
  }
  if (seconds > MAX_DURATION_SECONDS) {
    throw new Error('timeSpentSeconds cannot exceed 24 hours.');
  }
  if (seconds % QUARTER_HOUR_SECONDS !== 0) {
    throw new Error('timeSpentSeconds must be a multiple of 900 seconds.');
  }
  return seconds;
}

function cleanCalendarSourceId(value) {
  const sourceId = boundedText(value, 160, 'calendarSourceId');
  if (!sourceId) return '';
  if (!/^[A-Za-z0-9._:-]+$/.test(sourceId)) {
    throw new Error('calendarSourceId contains unsupported characters.');
  }
  return sourceId;
}

function normalizeDraft(input, options = {}) {
  const existing = options.existing || null;
  const now = options.now || new Date().toISOString();
  const idFactory = options.idFactory || (() => crypto.randomUUID());
  const batchId = cleanBatchId(input?.batchId || existing?.batchId);
  const clientDraftId = cleanClientDraftId(
    input?.clientDraftId || existing?.clientDraftId
  );
  const confirmedByUser = input?.confirmedByUser ?? existing?.confirmedByUser;
  if (confirmedByUser !== true) {
    throw new Error(
      'confirmedByUser must be true after the actual issue, date, start time, and worked duration were explicitly confirmed.'
    );
  }
  const timing = validateWorklogTiming({
    startDate: cleanDate(input?.startDate ?? existing?.startDate),
    startTime: cleanStartTime(input?.startTime ?? existing?.startTime),
    timeSpentSeconds: cleanDuration(
      input?.timeSpentSeconds ?? existing?.timeSpentSeconds
    )
  }, { now: new Date(options.validationNow || Date.now()) });
  return {
    id: String(existing?.id || `draft_${idFactory()}`),
    batchId,
    clientDraftId,
    issueId: cleanIssueId(input?.issueId ?? existing?.issueId),
    issueKey: cleanIssueKey(input?.issueKey ?? existing?.issueKey),
    issueSummary: boundedText(
      input?.issueSummary ?? existing?.issueSummary,
      240,
      'issueSummary'
    ),
    projectKey: boundedText(
      input?.projectKey ?? existing?.projectKey,
      32,
      'projectKey'
    ).toUpperCase(),
    projectName: boundedText(
      input?.projectName ?? existing?.projectName,
      160,
      'projectName'
    ),
    startDate: timing.startDate,
    startTime: timing.startTime,
    timeSpentSeconds: timing.timeSpentSeconds,
    description: boundedText(
      input?.description ?? existing?.description,
      MAX_DESCRIPTION_LENGTH,
      'description',
      { required: true }
    ),
    calendarSourceId: cleanCalendarSourceId(
      input?.calendarSourceId ?? existing?.calendarSourceId
    ),
    confirmedByUser: true,
    source: 'mcp',
    createdAt: String(existing?.createdAt || input?.createdAt || now),
    updatedAt: String(now),
    lastError: boundedText(
      options.lastError ?? input?.lastError ?? existing?.lastError,
      500,
      'lastError'
    )
  };
}

function normalizeStoredDrafts(value, options = {}) {
  if (!Array.isArray(value)) return [];
  const normalized = [];
  const seenIds = new Set();
  const seenIdentities = new Set();
  for (const candidate of value.slice(-MAX_STAGED_DRAFTS)) {
    try {
      const draft = normalizeDraft(candidate, {
        existing: candidate,
        now: candidate?.updatedAt || candidate?.createdAt || new Date().toISOString(),
        idFactory: options.idFactory
      });
      const identity = `${draft.batchId}\u0000${draft.clientDraftId}`;
      if (seenIds.has(draft.id) || seenIdentities.has(identity)) continue;
      seenIds.add(draft.id);
      seenIdentities.add(identity);
      normalized.push(draft);
    } catch (_) {
      // Invalid legacy or partially-written proposals are dropped rather than
      // reaching the review UI or Tempo acceptance path.
    }
  }
  return normalized;
}

function comparableDraft(draft) {
  const {
    id: _id,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    lastError: _lastError,
    ...comparable
  } = draft;
  return comparable;
}

function stageBatch(current, input, options = {}) {
  const batchId = cleanBatchId(input?.batchId);
  const incoming = Array.isArray(input?.drafts) ? input.drafts : [];
  if (incoming.length < 1) throw new Error('At least one draft is required.');
  if (incoming.length > MAX_BATCH_DRAFTS) {
    throw new Error(`A single batch cannot exceed ${MAX_BATCH_DRAFTS} drafts.`);
  }

  const now = options.now || new Date().toISOString();
  const next = normalizeStoredDrafts(current, options);
  const byIdentity = new Map(
    next.map((draft, index) => [
      `${draft.batchId}\u0000${draft.clientDraftId}`,
      index
    ])
  );
  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const candidate of incoming) {
    const clientDraftId = cleanClientDraftId(candidate?.clientDraftId);
    const identity = `${batchId}\u0000${clientDraftId}`;
    const existingIndex = byIdentity.get(identity);
    const existing = existingIndex == null ? null : next[existingIndex];
    const normalized = normalizeDraft(
      { ...candidate, batchId, clientDraftId },
      { existing, now, idFactory: options.idFactory, lastError: '' }
    );
    if (!existing) {
      if (next.length >= MAX_STAGED_DRAFTS) {
        throw new Error(`Worklog Buddy cannot hold more than ${MAX_STAGED_DRAFTS} staged drafts.`);
      }
      byIdentity.set(identity, next.length);
      next.push(normalized);
      added += 1;
    } else if (
      JSON.stringify(comparableDraft(existing))
      === JSON.stringify(comparableDraft(normalized))
    ) {
      unchanged += 1;
    } else {
      next[existingIndex] = normalized;
      updated += 1;
    }
  }

  return {
    drafts: next,
    added,
    updated,
    unchanged,
    batch: next.filter((draft) => draft.batchId === batchId)
  };
}

function updateDraft(current, id, patch, options = {}) {
  const drafts = normalizeStoredDrafts(current, options);
  const targetId = String(id || '');
  const index = drafts.findIndex((draft) => draft.id === targetId);
  if (index < 0) throw new Error('Staged draft not found.');
  const existing = drafts[index];
  const allowedPatch = {
    issueId: patch?.issueId,
    issueKey: patch?.issueKey,
    issueSummary: patch?.issueSummary,
    projectKey: patch?.projectKey,
    projectName: patch?.projectName,
    startDate: patch?.startDate,
    startTime: patch?.startTime,
    timeSpentSeconds: patch?.timeSpentSeconds,
    description: patch?.description
  };
  for (const key of Object.keys(allowedPatch)) {
    if (allowedPatch[key] === undefined) delete allowedPatch[key];
  }
  const updated = normalizeDraft(
    { ...existing, ...allowedPatch },
    {
      existing,
      now: options.now || new Date().toISOString(),
      idFactory: options.idFactory,
      lastError: options.lastError ?? ''
    }
  );
  drafts[index] = updated;
  return { drafts, draft: updated };
}

function removeDrafts(current, ids, options = {}) {
  const targets = new Set((Array.isArray(ids) ? ids : []).map(String));
  if (targets.size > MAX_STAGED_DRAFTS) {
    throw new Error(`A single action cannot exceed ${MAX_STAGED_DRAFTS} drafts.`);
  }
  const drafts = normalizeStoredDrafts(current, options);
  const removed = drafts.filter((draft) => targets.has(draft.id));
  return {
    drafts: drafts.filter((draft) => !targets.has(draft.id)),
    removed
  };
}

module.exports = {
  MAX_BATCH_DRAFTS,
  MAX_STAGED_DRAFTS,
  MAX_DESCRIPTION_LENGTH,
  QUARTER_HOUR_SECONDS,
  cleanBatchId,
  cleanDate,
  cleanStartTime,
  normalizeDraft,
  normalizeStoredDrafts,
  stageBatch,
  updateDraft,
  removeDrafts
};
