'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { initialize, transition, active, owner } = require('../src/timeline');
const {
  timingFor,
  editInterval,
  prepareSubmission,
  proposeIntervals
} = require('../src/checkpointReview');
const { choices } = require('../src/promptController');
const { History } = require('../src/history');
const fs = require('node:fs');
const path = require('node:path');
const date = '2026-12-16';
const at = (t) => new Date(date + 'T' + t + ':00');
const issue = (id) => ({ id, key: 'WORK-' + id, project: { key: 'WORK' }, summary: 'Issue ' + id });
function fixture(t) {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'trajectory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const read = () => new History(root, 'demo').get('timeline');
  const save = (state) => new History(root, 'demo').set('timeline', state);
  save(initialize([], [], null, {}, at('08:00')));
  const change = (time, type, id = '1', options = {}) => {
    const state = read();
    save(transition(state, { type, issue: issue(id), id: state.undo?.id, ...options }, {}, at(time)));
    return read();
  };
  const click = (time, id) => change(time, 'capture', id);
  return { change, click, read, save };
}
test('draft is durable without opening Review, text edits allow continuation', (t) => {
  const { click, save } = fixture(t);
  const first = click('09:00', '1');
  const row = owner(first);
  assert.equal(row.startTime, '09:00');
  first.checkpointReviewRows = [editInterval(row, { description: 'Notes' }, at('09:15'))];
  save(first);
  assert.equal(owner(click('09:30', '1')).endTime, '09:30');
  const state = click('10:00', '2');
  const [a, b] = state.checkpointReviewRows;
  assert.equal(a.description, 'Notes');
  assert.equal(timingFor(a, at('11:00')).timeSpentSeconds, 3600);
  assert.equal(a.endTime, b.startTime);
  assert.equal(a.needsVerification, false);
  assert.equal(state.checkpointReviewRows.length, 2);
});
test('A B A stay distinct and undo restores B with its original boundary', (t) => {
  const { click, change } = fixture(t);
  click('09:01', '1');
  click('10:08', '2');
  const rows = click('11:02', '1').checkpointReviewRows;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].endTime, '10:15');
  assert.equal(rows[1].startTime, '10:15');
  const state = change('11:04', 'undo');
  assert.equal(active(state, at('11:04')).id, '2');
  assert.equal(state.checkpointReviewRows.length, 2);
  assert.equal(state.audit.at(-1).reverses, state.audit.at(-2).id);
  assert.equal(owner(state).observedEndAt, null);
});
test('explicit end holds and flags uncovered minutes without reopening closed work', (t) => {
  const { click, save } = fixture(t);
  const first = click('09:00', '1');
  first.checkpointReviewRows = [editInterval(owner(first), { endTime: '09:15' }, at('09:20'))];
  save(first);
  assert.equal(active(first, at('09:21')), null);
  const [a, b] = click('10:00', '1').checkpointReviewRows;
  assert.equal(a.endTime, '09:15');
  assert.match(a.notes.join(' '), /Uncovered: 45/);
  assert.equal(b.startTime, '10:00');
});
test('unverified tails and missed, idle or locked periods block approval', async (t) => {
  const { click, change } = fixture(t);
  const first = click('09:00', '1');
  const rows = proposeIntervals(first.activityCaptures, first.checkpointReviewRows, {
    refreshCurrent: true,
    now: at('17:00')
  });
  assert.equal(rows[0].endTime, '17:00');
  await assert.rejects(prepareSubmission(rows, [rows[0].id], { accountId: 'a' }), /Verify/);
  for (const reason of ['missed', 'idle', 'locked']) change('09:15', 'warning', '1', { reason });
  const closed = click('10:00', '2').checkpointReviewRows[0];
  assert.ok(closed.needsVerification);
  assert.ok(closed.notes.some((note) => note.includes('locked')));
  assert.ok(editInterval(closed, { endTime: '09:45' }).needsVerification);
});
test('timer remains sole owner on acknowledgement, switch saves it once, undo restores exact start', (t) => {
  const { click, change } = fixture(t);
  const start = change('09:00', 'startClock');
  const same = click('09:30', '1');
  assert.equal(same.checkpointReviewRows.length, 1);
  assert.equal(owner(same).runningTimer, true);
  const switched = click('10:00', '2');
  assert.equal(switched.activeClock, null);
  assert.equal(switched.checkpointReviewRows.length, 2);
  assert.equal(switched.checkpointReviewRows[0].endTime, '10:00');
  assert.equal(switched.checkpointReviewRows[0].state, 'pending');
  const back = change('10:01', 'undo');
  assert.deepEqual(back.activeClock, start.activeClock);
  assert.equal(owner(back).runningTimer, true);
});
test('clock out saves a locked intent and closed timer before any remote request', (t) => {
  const { change, read } = fixture(t);
  const { activeClock } = change('09:00', 'startClock');
  change('10:01', 'clockOut', '1', {
    startedAt: activeClock.startedAt,
    payload: {
      issueId: '1',
      authorAccountId: 'u',
      description: 'Timer',
      startDate: date,
      endDate: date,
      startTime: '09:00',
      endTime: '10:00'
    }
  });
  const state = read();
  assert.equal(state.activeClock, null);
  assert.equal(owner(state).state, 'submitting');
  assert.equal(owner(state).approvedPayload.timeSpentSeconds, 3600);
  assert.throws(() => change('10:03', 'undo'), /no longer/);
});
test('pause excludes lunch, finish and rollover clear activity, no overnight backfill', (t) => {
  const { change, click } = fixture(t);
  click('10:30', '1');
  assert.equal(active(change('12:00', 'pause'), at('12:01')), null);
  change('13:00', 'resume');
  const done = change('17:00', 'finish');
  assert.deepEqual(
    done.checkpointReviewRows.map((r) => [r.startTime, r.endTime]),
    [
      ['10:30', '12:00'],
      ['13:00', '17:00']
    ]
  );
  assert.equal(active(done, at('17:10')), null);
  assert.ok(done.finishedUntil > at('23:59').getTime());
  const next = click('23:45', '2');
  const morning = new Date('2026-12-17T08:15:00');
  const rolled = transition(next, { type: 'rollover' }, {}, morning);
  assert.equal(owner(rolled).endTime, '');
  assert.equal(active(rolled, morning), null);
  assert.ok(owner(rolled).needsVerification);
});
test('explicit overnight spans respect elapsed time across both daylight transitions', () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    for (const [startDate, endDate, hours] of [
      ['2026-03-07', '2026-03-08', 4],
      ['2026-10-31', '2026-11-01', 6]
    ]) {
      assert.equal(
        timingFor({ startDate, endDate, startTime: '23:00', endTime: '04:00' }, at('12:00'))
          .timeSpentSeconds,
        hours * 3600
      );
    }
  } finally {
    if (zone) process.env.TZ = zone;
    else delete process.env.TZ;
  }
});
test('discarded, completed and excluded topics do not become active', (t) => {
  const { click } = fixture(t);
  const state = click('09:00', '1');
  owner(state).state = 'discarded';
  assert.equal(active(state, at('10:00')), null);
  for (const category of ['done', 'new']) {
    const result = choices(
      state.activityCaptures,
      [{ ...issue('1'), status: { category } }],
      null,
      at('10:00'),
      { filters: { statusCategories: ['indeterminate'] } }
    );
    assert.equal(result.currentId, null);
    assert.equal(result.issues.length, 0);
  }
});

test('ordinary check-in grows a live reservation without editing its review snapshot', t => {
  const {reservations} = require('../src/timeline');
  const {spans,conflict} = require('../renderer/availability');
  const {click,change} = fixture(t);
  const state = click('09:00');
  t.mock.method(Date,'now',()=>+at('09:30'));
  const busy = spans([],reservations(state,at('09:30')));
  assert.ok(conflict(busy,+at('09:15'),+at('09:30')));
  assert.equal(conflict(busy,+at('09:30'),+at('09:45')),undefined);
  assert.equal(owner(state).endTime,'09:00');
  assert.ok(owner(state).needsVerification);
  const paused = change('09:15','pause');
  assert.equal(spans([],reservations(paused,at('09:30')))[0].end,+at('09:15'));
});

test('day-limited capture replay agrees with full review after rollover and a topic switch', () => {
  const yesterday = new Date('2026-12-15T16:00:00');
  const first = transition(initialize([], [], null, {}, yesterday),
    {type:'capture',issue:issue('1')}, {}, yesterday);
  let state = transition(first, {type:'rollover'}, {}, at('08:00'));
  const previous = structuredClone(state.checkpointReviewRows[0]);
  for (const [time, id] of [['09:00','1'], ['09:30','1'], ['10:00','2']]) {
    const now = at(time);
    state = transition(state, {type:'capture',issue:issue(id)}, {}, now);
    const full = proposeIntervals(state.activityCaptures, state.checkpointReviewRows, {now});
    assert.deepEqual(state.checkpointReviewRows, full);
    assert.deepEqual(state.checkpointReviewRows[0], previous);
  }
});

test('a gap discovered at clock-out leaves the timer untouched until local review', (t) => {
  const { change, read } = fixture(t);
  const initial = change('09:00', 'startClock');
  assert.equal(owner(initial).gapWarning, false);
  const input = {
    startedAt: initial.activeClock.startedAt,
    payload: {
      issueId: '1', authorAccountId: 'u', description: 'Morning',
      startDate: date, startTime: '09:00', endDate: date, endTime: '12:00'
    }
  };
  assert.throws(() => change('12:09', 'clockOut', '1', input), { code: 'CLOCK_REVIEW_REQUIRED' });
  assert.deepEqual(read(), initial);
  change('12:09', 'clockOut', '1', { ...input, reviewOnly: true });
  const saved = read();
  assert.equal(saved.activeClock, null);
  assert.equal(owner(saved).gapWarning, true);
  assert.equal(owner(saved).needsVerification, true);
  assert.equal(owner(saved).state, 'pending');
  assert.equal(owner(saved).approvedPayload, undefined);
});
