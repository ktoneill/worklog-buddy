'use strict';
const { timingFor, overlap, reviewEnd } = require('./timeRules');
const { localYmd, findExactDuplicate } = require('./worklogSafety');
const QUARTER = 15 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const time = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function fixedEnd(row) {
  if (row.fixedEnd || row.verifiedAt) return true;
  if (!row.editedAt || row.editedFields) return false;
  // V2 stored one edit timestamp. Infer an end edit from its saved estimate.
  const stamp = row.observedEndAt || row.proposedThroughAt;
  if (!stamp) return !!row.endTime;
  const round = row.observedEndAt ? Math.round : Math.floor;
  const end = new Date(round(Date.parse(stamp) / QUARTER) * QUARTER);
  return row.endTime !== time(end) || row.endDate !== localYmd(end);
}

function editInterval(row, patch, now = new Date()) {
  const changed = Object.keys(patch).filter((k) => patch[k] !== row[k]);
  const fields = [...new Set([...(row.editedFields || []), ...changed])];
  const ended = changed.some((k) => k === 'endDate' || k === 'endTime' || k === 'endInstant');
  const edited = {
    ...row,
    ...patch,
    editedFields: fields,
    editedAt: now.toISOString(),
    revision: row.revision + 1,
    lastError: '',
    fixedEnd: fixedEnd(row) || ended
  };
  if (ended && !row.gapWarning) {
    edited.notes = (edited.notes || []).filter(
      (n) => !n.startsWith('Provisional') && !n.startsWith('Short interval')
    );
    edited.needsVerification = false;
    edited.proposedThroughAt = null;
  }
  return edited;
}

function proposeIntervals(captures, existing = [], options = {}) {
  const { reminderMinutes = 60, refreshCurrent = false } = options;
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const saved = new Map(existing.map((row) => [row.id, row]));
  const frozen = (row) => row && (fixedEnd(row) || row.state !== 'pending' || row.approvedPayload);
  const owners = new Map();
  for (const row of existing.filter((row) => row.sourceCaptureId && frozen(row))) {
    for (const id of row.sourceCaptureIds || [row.sourceCaptureId]) owners.set(id, row.id);
  }
  const points = [...captures]
    .filter((c) => c?.id && Number.isFinite(Date.parse(c.capturedAt)))
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const topic = (point) =>
    point.kind === 'project' || !point.issueId
      ? `project:${point.projectKey}`
      : `issue:${point.issueId}`;
  const processed = new Set(),
    active = new Set();
  for (let i = 0; i < points.length;) {
    const point = points[i],
      id = `checkpoint_${point.id}`,
      owner = owners.get(point.id);
    if (owner && owner !== id) {
      i++;
      continue;
    }
    const start = new Date(point.capturedAt),
      prior = saved.get(id);
    let j = i + 1;
    if (owner) {
      while (j < points.length && owners.get(points[j].id) === owner) j++;
    } else {
      while (
        j < points.length &&
        !points[j - 1].stopAt &&
        !points[j].newSession &&
        !owners.has(points[j].id) &&
        topic(points[j]) === topic(point) &&
        localYmd(new Date(points[j].capturedAt)) === localYmd(start)
      )
        j++;
    }
    const group = points.slice(i, j),
      next = points[j],
      sourceCaptureIds = group.map((c) => c.id);
    group.forEach((c) => processed.add(c.id));
    active.add(id);
    const last = group.at(-1);
    const boundary = last.stopAt ? new Date(last.stopAt) : next ? new Date(next.capturedAt) : null;
    const actualEnd = boundary && localYmd(boundary) === localYmd(start) ? boundary : null;
    if (frozen(prior)) {
      // Never change a reviewed payload. Surface uncovered time separately.
      const fixed = reviewEnd(prior);
      const limit = actualEnd ? Math.round(actualEnd.getTime() / QUARTER) * QUARTER : NaN;
      const preserved = (prior.notes || []).filter((n) => !n.startsWith('Uncovered:'));
      if (limit > fixed)
        preserved.push(
          'Uncovered: ' +
            Math.round((limit - fixed) / 60000) +
            ' min after the saved end. Review this gap.'
        );
      if (!prior.notes || prior.notes.length !== preserved.length ||
          preserved.some((note, index) => note !== prior.notes[index]))
        saved.set(id, { ...prior, notes: preserved });
      i = j;
      continue;
    }
    let proposedThroughAt = null;
    if (!boundary && !last.closed && localYmd(now) === localYmd(start)) {
      const keepSnapshot =
        !refreshCurrent &&
        prior?.proposalVersion >= 2 &&
        prior.proposedThroughAt &&
        JSON.stringify(prior.sourceCaptureIds) === JSON.stringify(sourceCaptureIds);
      proposedThroughAt = keepSnapshot ? prior.proposedThroughAt : now.toISOString();
    }
    const end = actualEnd || (proposedThroughAt ? new Date(proposedThroughAt) : null);
    const notes = [];
    if (group.length > 1) notes.push(`${group.length} consecutive checkpoints for this topic combined.`);
    if (proposedThroughAt)
      notes.push(
        'Provisional end based on the latest review. Check when work ended and exclude breaks.'
      );
    else if (!actualEnd)
      notes.push(
        'No same-day end checkpoint. Enter the actual end time; overnight work is not assumed.'
      );
    const evidence = [...group, ...(actualEnd ? [{ capturedAt: actualEnd.toISOString() }] : [])];
    for (const reason of new Set(group.flatMap((p) => p.warnings || []))) notes.push(reason);
    if (last.stopReason) notes.push(last.stopReason);
    if (
      evidence.some(
        (c, k) =>
          k &&
          Date.parse(c.capturedAt) - Date.parse(evidence[k - 1].capturedAt) >
            Math.max(30, reminderMinutes * 2) * 60000
      )
    ) {
      notes.push('Long gap between checkpoints: verify actual worked time and breaks.');
    }
    if (end && start.getTimezoneOffset() !== end.getTimezoneOffset())
      notes.push('Clock change. Check the elapsed duration.');
    const gapWarning =
      (end && start.getTimezoneOffset() !== end.getTimezoneOffset()) ||
      group.some((p) => p.warnings?.length) ||
      notes.some((n) => n.startsWith('Long gap')) ||
      !end;
    const observed = {
      observedStartAt: point.capturedAt,
      observedEndAt: actualEnd?.toISOString() || null
    };
    // Shared switch boundaries use nearest-quarter rounding. The active tail
    // rounds down so the proposal never extends beyond the review snapshot.
    const roundedStart = new Date(Math.round(start.getTime() / QUARTER) * QUARTER);
    const roundedEnd = end
      ? new Date((proposedThroughAt ? Math.floor : Math.round)(end.getTime() / QUARTER) * QUARTER)
      : null;
    let startTime = time(roundedStart),
      endTime = roundedEnd ? time(roundedEnd) : '';
    let startDate = localYmd(roundedStart),
      endDate = roundedEnd ? localYmd(roundedEnd) : localYmd(start);
    if ((!end && localYmd(roundedStart) !== localYmd(start)) || (end && roundedEnd <= roundedStart)) {
      startDate = localYmd(start);
      startTime = time(start);
      endDate = localYmd(end || start);
      endTime = end ? time(end) : '';
      notes.push(
        'Short interval shown at checkpoint precision. Adjust to 15-minute boundaries or discard before approving.'
      );
    }
    const candidate = {
      id,
      source: 'checkpoint',
      sourceCaptureId: point.id,
      sourceCaptureIds,
      proposalVersion: 3,
      timerStartedAt: point.timerStartedAt || null,
      gapWarning,
      runningTimer:
        !!point.timerStartedAt && !last.closed && !boundary && localYmd(start) === localYmd(now),
      needsVerification: !!proposedThroughAt || gapWarning || roundedEnd <= roundedStart,
      ...observed,
      proposedThroughAt,
      startDate,
      startTime,
      endDate,
      endTime,
      issueId: point.issueId || null,
      issueKey: point.issueKey || '',
      issueSummary: point.issueSummary || '',
      projectKey: point.projectKey,
      projectName: point.projectName || point.projectKey,
      description: point.issueSummary || `Work on ${point.projectName || point.projectKey}`,
      state: 'pending',
      revision: prior?.revision || 0,
      notes,
      lastError: '',
      editedAt: null
    };
    if (prior?.editedAt) {
      for (const field of prior.editedFields || [
        'description',
        'issueId',
        'issueKey',
        'issueSummary',
        'projectKey',
        'projectName'
      ])
        candidate[field] = prior[field];
      candidate.editedAt = prior.editedAt;
      candidate.editedFields = prior.editedFields;
    }
    if (
      prior &&
      ([
        'startDate',
        'startTime',
        'endDate',
        'endTime',
        'needsVerification',
        'runningTimer',
        'observedEndAt'
      ].some((key) => candidate[key] !== prior[key]) ||
        JSON.stringify(candidate.notes) !== JSON.stringify(prior.notes) ||
        JSON.stringify(prior.sourceCaptureIds) !== JSON.stringify(sourceCaptureIds))
    )
      candidate.revision++;
    saved.set(id, candidate);
    i = j;
  }
  // Only retire untouched rows absorbed by a combined proposal. Raw capture
  // evidence, edited rows, uncertain attempts and submitted history survive.
  for (const [id, row] of saved)
    if (row.sourceCaptureId && processed.has(row.sourceCaptureId) && !active.has(id) && !frozen(row))
      saved.delete(id);
  for (const row of saved.values()) {
    if (!row.sourceCaptureId || !row.editedFields?.some((k) => k === 'startTime' || k === 'startDate'))
      continue;
    const delta =
      Date.parse(row.startDate + 'T' + row.startTime) -
      Math.round(Date.parse(row.observedStartAt) / QUARTER) * QUARTER;
    const notes = (row.notes || []).filter((n) => !n.startsWith('Later start:'));
    if (delta > 0)
      notes.push(
        'Later start: ' + Math.round(delta / 60000) + ' min before the edited start. Check the gap.'
      );
    saved.set(row.id, { ...row, notes });
  }
  return [...saved.values()].sort((a, b) =>
    String(a.observedStartAt || '').localeCompare(String(b.observedStartAt || ''))
  );
}

async function prepareSubmission(rows, ids, deps) {
  if (!deps.accountId) throw new Error('Connect your Jira account before approving worklogs.');
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length)
    throw new Error('Select 1–100 distinct intervals.');
  const selected = ids.map((id) => {
    const row = rows.find((r) => r.id === id);
    if (row?.runningTimer) throw Error('Stop the timer before approving this interval.');
    if (row?.needsVerification)
      throw Error('Verify the worked time and any gaps in Details before approving.');
    if (row?.sourceConflict)
      throw new Error(
        'The MCP source changed after an attempted approval. Resolve that draft before submitting.'
      );
    if (!row || row.state !== 'pending') throw new Error('Only pending intervals can be approved.');
    if (!/^\d+$/.test(String(row.issueId || '')))
      throw new Error(`${row.projectName}: choose a Jira issue first.`);
    if (!String(row.description || '').trim()) throw new Error('A description is required.');
    return { row, timing: timingFor(row, deps.now || new Date()) };
  });
  const resolved = await deps.resolveIssues([...new Set(selected.map((x) => String(x.row.issueId)))]);
  const prepared = selected.map(({ row, timing }) => {
    const issue = resolved.find((i) => String(i.id) === String(row.issueId));
    if (!issue) throw new Error(`Jira could not resolve ${row.issueKey || row.issueId}.`);
    return {
      ...row,
      issueKey: issue.key,
      issueSummary: issue.summary,
      projectKey: issue.projectKey,
      projectName: issue.projectName,
      payload: {
        ...timing,
        issueId: String(issue.id),
        description: row.description.trim(),
        authorAccountId: deps.accountId,
        submissionId: row.submissionId || row.id,
        ...(row.calendarSourceId ? { calendarSourceId: row.calendarSourceId } : {}),
        confirmedByUser: true
      }
    };
  });
  for (let i = 0; i < prepared.length; i++) {
    for (let j = 0; j < i; j++)
      if (overlap(prepared[i].payload, prepared[j].payload))
        throw new Error('Selected intervals overlap. Adjust their times before approving.');
  }
  // Read the previous day too: a worklog starting there may run into the selection.
  const first = new Date(`${[...prepared].map((r) => r.startDate).sort()[0]}T12:00:00`);
  first.setDate(first.getDate() - 1);
  const to = prepared
    .map((r) => r.endDate || r.startDate)
    .sort()
    .at(-1);
  const logs = await deps.listWorklogs({ from: localYmd(first), to });
  for (const row of prepared) {
    if (findExactDuplicate(logs, row.payload)) continue;
    if (logs.some((log) => overlap(row.payload, log)))
      throw new Error(
        `${row.startDate} ${row.startTime}–${row.endTime} overlaps an existing Tempo worklog. Adjust the interval.`
      );
  }
  return prepared;
}

async function submitApproved(prepared, { approved = false, createWorklog, saveRow } = {}) {
  if (approved !== true) throw new Error('Explicit approval is required before Tempo submission.');
  const succeeded = [],
    failed = [];
  for (const row of prepared) {
    saveRow({ ...row, payload: undefined, state: 'submitting', approvedPayload: row.payload });
    try {
      const worklog = await createWorklog(row.payload);
      const worklogId = worklog?.tempoWorklogId || worklog?.worklogId || worklog?.id;
      if (!worklogId)
        throw new Error('Tempo returned no worklog identity; check Tempo before retrying.');
      saveRow({
        ...row,
        payload: undefined,
        state: 'submitted',
        worklogId: String(worklogId),
        submittedAt: new Date().toISOString(),
        lastError: '',
        approvedPayload: row.payload
      });
      succeeded.push(row.id);
    } catch (error) {
      const uncertain =
        error.code === 'WORKLOG_OUTCOME_UNCERTAIN' || (!error.beforeWrite && (!error.status || error.status >= 500));
      saveRow({
        ...row,
        payload: undefined,
        state: uncertain ? 'uncertain' : 'pending',
        lastError: error.message,
        approvedPayload: row.payload
      });
      failed.push({ id: row.id, error: error.message, uncertain });
      if (uncertain) break;
    }
  }
  return { succeeded, failed };
}
module.exports = {
  editInterval,
  fixedEnd,
  proposeIntervals,
  timingFor,
  overlap,
  prepareSubmission,
  submitApproved
};
