'use strict';
const { randomUUID } = require('node:crypto');
const { createCapture, currentTopic } = require('./activityCaptures');
const { proposeIntervals, fixedEnd, timingFor } = require('./checkpointReview');
const { localYmd } = require('./worklogSafety');
const { nextWorkingStartMs } = require('./reminderPolicy');

function owner(state) {
  const last = state.activityCaptures.at(-1);
  return (
    last &&
    state.checkpointReviewRows.find(
      (r) => r.sourceCaptureIds?.includes(last.id) || r.sourceCaptureId === last.id
    )
  );
}
function active(state, now = new Date()) {
  const last = state.activityCaptures.at(-1);
  if (!last || last.closed || last.stopAt || localYmd(new Date(last.capturedAt)) !== localYmd(now))
    return null;
  const row = owner(state);
  if (row && (row.state !== 'pending' || fixedEnd(row) || row.approvedPayload)) return null;
  return currentTopic([last]);
}
function clockIssue(clock) {
  if (!clock?.issueId || !clock.issueKey) throw Error('Select an issue before starting a timer.');
  return {
    id: clock.issueId,
    key: clock.issueKey,
    summary: clock.issueSummary,
    project: { key: clock.projectKey || clock.issueKey.split('-')[0] }
  };
}
function initialize(activityCaptures, checkpointReviewRows, activeClock, settings, now = new Date()) {
  const state = {
    activityCaptures,
    checkpointReviewRows,
    activeClock,
    audit: [],
    paused: null,
    finishedUntil: 0
  };
  if (activeClock) {
    const point = createCapture(clockIssue(activeClock), new Date(activeClock.startedAt));
    state.activityCaptures = [
      ...activityCaptures,
      { ...point, newSession: true, timerStartedAt: activeClock.startedAt }
    ];
  }
  rebuild(state, settings, now);
  return state;
}
function rebuild(state, settings, now, append = false) {
  // Proposals only combine captures inside a local day. Earlier days keep their
  // saved rows on check-in. Initialization, Review and undo still replay all days.
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const points = append
    ? state.activityCaptures.filter(point => Date.parse(point?.capturedAt) >= midnight)
    : state.activityCaptures;
  state.checkpointReviewRows = proposeIntervals(points, state.checkpointReviewRows, {
    ...settings,
    now
  });
  state.checkpointReviewRows = state.checkpointReviewRows.map(row => {
    if (!row.timerStartedAt) return row;
    const runningTimer = row.timerStartedAt === state.activeClock?.startedAt;
    return runningTimer === row.runningTimer ? row : { ...row, runningTimer };
  });
}
function transition(previous, action, settings = {}, now = new Date()) {
  if (action.type === 'warning' && !previous.activeClock && !active(previous, now)) return previous;
  // Only the last capture can be closed or annotated by a transition.
  const state = { ...previous, activityCaptures: previous.activityCaptures.slice(), audit: previous.audit.slice() };
  if (state.activityCaptures.length)
    state.activityCaptures[state.activityCaptures.length - 1] = { ...state.activityCaptures.at(-1) };
  const points = state.activityCaptures;
  const last = points.at(-1);
  const current = active(state, now);
  const before = owner(state);
  const at = now.toISOString();
  const event = { id: randomUUID(), type: action.type, at };
  const clock = state.activeClock;
  if (action.type === 'undo') {
    const prior = state.undo;
    if (!prior || action.id !== prior.id || localYmd(new Date(prior.at)) !== localYmd(now))
      throw Error('This change can no longer be undone. Open Review time to correct it.');
    points.length = prior.length;
    if (prior.last) points[points.length - 1] = prior.last;
    state.checkpointReviewRows = state.checkpointReviewRows.filter(
      (r) => r.id !== prior.addedId && r.id !== prior.row?.id
    );
    if (prior.row) state.checkpointReviewRows.push(prior.row);
    state.activeClock = prior.clock;
    state.paused = prior.paused;
    state.finishedUntil = prior.finishedUntil;
    state.undo = null;
    event.reverses = prior.id;
  } else {
    state.undo = {
      id: event.id,
      at,
      length: points.length,
      last: structuredClone(last),
      row: structuredClone(before),
      clock,
      paused: state.paused,
      finishedUntil: state.finishedUntil
    };
    if (action.type === 'warning') {
      if (!current && !clock) return previous;
      const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      last.warnings = [...new Set([...(last.warnings || []), time + ' · ' + action.reason])];
      event.reason = action.reason;
      event.captureId = last.id;
      state.undo = null;
    } else if (action.type === 'rollover') {
      if (last && !last.closed && !last.stopAt) {
        last.closed = true;
        last.warnings = [...(last.warnings || []), 'Day changed. Enter the actual end.'];
      }
      state.activeClock = null;
      state.paused = null;
      state.undo = null;
    } else if (['pause', 'finish', 'discardClock', 'clockOut'].includes(action.type)) {
      if (action.type === 'pause' && !current && !clock) throw Error('No active session to pause.');
      if (action.type === 'discardClock' || action.type === 'clockOut') {
        if (!clock || action.startedAt !== clock.startedAt || !before?.runningTimer)
          throw Error('The timer changed. Reopen Clock Out.');
      }
      if (current || clock) {
        last.stopAt = at;
        last.stopReason =
          action.type === 'pause'
            ? 'Paused. Break excluded.'
            : action.type === 'finish'
              ? 'Finished for today.'
              : 'Timer stopped.';
      }
      state.activeClock = null;
      state.paused = action.type === 'pause' ? { point: last, clock, at } : null;
      if (action.type === 'finish') state.finishedUntil = nextWorkingStartMs(now.getTime(), settings);
    } else {
      let issue = action.issue;
      const resume = action.type === 'resume';
      if (resume) {
        if (!state.paused || localYmd(new Date(state.paused.at)) !== localYmd(now))
          throw Error('Choose a topic to start a new session.');
        issue = currentTopic([state.paused.point]);
      }
      const startTimer = action.type === 'startClock' || (resume && state.paused.clock);
      if (startTimer && clock) throw Error('A timer is already running.');
      const keepTimer = clock && String(issue.id) === String(clock.issueId);
      const point = createCapture(issue, now, current && !startTimer ? last : null);
      point.id = event.id;
      point.promptScope = action.scope;
      point.newSession = !current || !!startTimer;
      if (startTimer) {
        point.timerStartedAt = now.getTime();
        state.activeClock = {
          issueId: point.issueId,
          issueKey: point.issueKey,
          issueSummary: point.issueSummary,
          projectKey: point.projectKey,
          startedAt: now.getTime()
        };
      } else if (!keepTimer) state.activeClock = null;
      if (resume) point.source = 'resume';
      if (startTimer) point.source = 'clock';
      points.push(point);
      event.capture = point;
      state.undo.addedId = 'checkpoint_' + point.id;
      state.paused = null;
      state.finishedUntil = 0;
    }
  }
  rebuild(state, settings, now, action.type === 'capture');
  if (action.type === 'discardClock' || action.type === 'clockOut') {
    const index = state.checkpointReviewRows.indexOf(owner(state));
    if (index < 0) throw Error('Timer interval not found.');
    const row = { ...state.checkpointReviewRows[index] };
    state.checkpointReviewRows[index] = row;
    if (action.type === 'discardClock') {
      row.state = 'discarded';
      row.needsVerification = false;
    } else {
      // The stop boundary can reveal a long gap that wasn't in the running snapshot.
      // Reject before committing the transition so the timer remains active.
      if ((before.gapWarning || row.gapWarning) && action.reviewOnly !== true)
        throw Object.assign(Error('Check possible breaks before logging this session.'), {
          code: 'CLOCK_REVIEW_REQUIRED'
        });
      const { issueId, description, startDate, startTime, endDate, endTime, authorAccountId } =
        action.payload;
      if (!authorAccountId || !/^\d+$/.test(issueId))
        throw Error('Connect Jira and select an issue first.');
      Object.assign(row, {
        issueId,
        description,
        startDate,
        startTime,
        endDate,
        endTime,
        endInstant: action.payload.endInstant || '',
        submissionId: 'clock:' + clock.startedAt,
        state: 'submitting',
        fixedEnd: true,
        needsVerification: false,
        ...action.metadata
      });
      const timing = timingFor(row, now);
      if (action.reviewOnly === true) {
        row.state = 'pending';
        row.description = description?.trim() || row.issueSummary || '';
        row.needsVerification = true;
        row.gapWarning = Boolean(before.gapWarning || row.gapWarning);
        if (!row.gapWarning) row.notes.push('Saved locally. Confirm time before submitting.');
        row.revision = (row.revision || 0) + 1;
      } else {
        row.approvedPayload = {
          ...timing, issueId, description, authorAccountId, submissionId: row.submissionId
        };
      }
      state.undo = null;
    }
  }
  state.audit.push(event);
  return state;
}
// A check-in reserves elapsed time without changing its saved approval snapshot.
function reservations(state, now = new Date()) {
  const current = active(state, now) && owner(state);
  return state.checkpointReviewRows.map(row =>
    row === current ? { ...row, liveSince: row.observedStartAt } : row
  );
}
module.exports = { reservations, initialize, transition, active, owner, clockIssue };
