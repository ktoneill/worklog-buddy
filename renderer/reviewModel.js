'use strict';
const reviewRules = typeof module !== 'undefined' ? require('../src/timeRules') : window.TimeRules;
class ReviewEdits {
  drafts = new Map();
  rows = [];
  snapshot() {
    // Keep enough of the displayed version to detect conflicts even after relaunch.
    const fields = [
      'id',
      'revision',
      'startDate',
      'endDate',
      'startTime',
      'endTime',
      'endInstant',
      'issueId',
      'issueKey',
      'issueSummary',
      'projectName',
      'projectKey',
      'source',
      'description',
      'state'
    ];
    return [...this.drafts.values()].map(({ base, patch, conflicts }) => ({
      base: Object.fromEntries(fields.map((k) => [k, base[k]])),
      patch: { ...patch },
      conflicts: [...conflicts]
    }));
  }
  restore(entries) {
    for (const { base, patch, conflicts } of entries) {
      this.drafts.set(base.id, { base, patch, conflicts: new Set(conflicts) });
    }
  }
  change(row, field, value) {
    const item = this.drafts.get(row.id) || { base: row, patch: {}, conflicts: new Set() };
    if (value === (item.base[field] ?? '')) {
      delete item.patch[field];
      item.conflicts.delete(field);
    } else item.patch[field] = value;
    if (Object.keys(item.patch).length) this.drafts.set(row.id, item);
    else this.drafts.delete(row.id);
  }
  merge(incoming) {
    const latest = new Map(incoming.map((row) => [row.id, row]));
    for (const [id, item] of this.drafts) {
      const row = latest.get(id);
      item.locked = !row || row.state !== 'pending' || !!row.runningTimer || !!row.retryLocked;
      if (item.locked) {
        if (!row) latest.set(id, { ...item.base, state: 'removed' });
        continue;
      }
      for (const key of Object.keys(item.patch)) {
        if (row[key] === item.patch[key]) {
          delete item.patch[key];
          item.conflicts.delete(key);
        } else if (row[key] !== item.base[key]) item.conflicts.add(key);
      }
      item.base = row;
      if (!Object.keys(item.patch).length) this.drafts.delete(id);
    }
    this.rows = [...latest.values()];
  }
  conflict(id) {
    const item = this.drafts.get(id);
    return !!(item?.locked || item?.conflicts.size);
  }
  display(row) {
    return { ...row, ...this.drafts.get(row.id)?.patch };
  }
  patches(ids) {
    return [...this.drafts]
      .filter(([id]) => !ids || ids.includes(id))
      .map(([id, item]) => {
        if (this.conflict(id)) throw Error('Resolve the conflicting changes first.');
        return { id, revision: item.base.revision, ...item.patch };
      });
  }
}
function minutesOf(row) {
  return (
    (reviewRules.reviewEnd(row) - Date.parse(row.startDate + 'T' + row.startTime)) /
    60000
  );
}
function timeProblem(row) {
  if (!row.startDate || !row.endDate || !row.startTime || !row.endTime)
    return 'Enter both dates and times.';
  if (!(minutesOf(row) > 0)) return 'Set the end after the start.';
  if (minutesOf(row) > 1440) return 'Use an interval of 24 hours or less.';
  try {
    reviewRules.timingFor(row);
    return '';
  } catch (error) {
    return error.message;
  }
}
function reviewState(row, overlap) {
  const result = (kind, label, reason = '') => ({ kind, label, reason });
  if (row.state === 'submitted') return result('history', 'Logged');
  if (row.state === 'discarded') return result('history', 'Discarded');
  if (row.state === 'uncertain')
    return result(
      'recheck',
      'Check Tempo',
      'Submission was interrupted. Look for the worklog before retrying.'
    );
  if (row.state !== 'pending') return result('locked', 'Submitting');
  if (row.runningTimer) return result('locked', 'Timer running', 'Stop the timer to review this entry.');
  if (row.sourceConflict)
    return result('locked', 'Import changed', 'Resolve the changed import before submitting.');
  if (!row.issueId)
    return result('issue', 'Choose issue', 'You picked a project. Which issue did you work on?');
  const problem = timeProblem(row);
  if (problem) return result('adjust', 'Adjust time', problem);
  if (overlap) return result('overlap', 'Conflict', overlap);
  if (!row.description?.trim())
    return result('description', 'Add description', 'Describe the work before submitting.');
  if (row.needsVerification) {
    const note = row.notes?.find((n) =>
      /missed|idle|sleep|long gap|clock change|proposal changed|paused|break between|saved locally/i.test(n)
    );
    return result(
      'confirm',
      'Confirm time',
      (note ||
        (row.gapWarning ? 'There was a gap between check-ins.' : 'Tempo estimated the end time.')) +
        ' Did you work this entire interval without a break?'
    );
  }
  if (row.lastError) return result('retry', 'Submission failed', row.lastError);
  return result('ready', 'Ready');
}
function guidance(row) {
  return reviewState(row).reason;
}
function findOverlaps(rows, ledger) {
  const problems = new Map();
  const spans = reviewRules.spans(ledger, rows).map(({ row, start, end, pending }) => ({
    start, end,
    id: pending ? row.id : undefined,
    name: pending
      ? row.issueKey || row.projectKey || 'another entry'
      : 'logged time' + (row.issueKey ? ' on ' + row.issueKey : '')
  }));
  function mark(a, b) {
    if (a.id)
      problems.set(
        a.id,
        'Overlaps ' +
          b.name +
          ' at ' +
          new Date(Math.max(a.start, b.start)).toLocaleTimeString([], {
            hour: 'numeric',
            minute: '2-digit'
          }) +
          '. Adjust the time or discard this entry.'
      );
  }
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length && spans[j].start < spans[i].end; j++) {
      mark(spans[i], spans[j]);
      mark(spans[j], spans[i]);
    }
  }
  return problems;
}
if (typeof module !== 'undefined')
  module.exports = { ReviewEdits, minutesOf, guidance, reviewState, timeProblem, findOverlaps };
