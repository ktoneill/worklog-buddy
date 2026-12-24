'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { registerAccount } = require('../src/accountController');
const { registerReview } = require('../src/reviewController');
const { registerWorklog } = require('../src/worklogController');

function controllers(store) {
  const handlers = new Map();
  function scoped(name, handler) {
    assert.ok(!handlers.has(name), name);
    handlers.set(name, handler);
  }
  const view = { webContents: {} };
  const common = {
    store,
    operations: {},
    writes: {},
    scoped,
    ipcMain: { handle: scoped },
    getReviewView: () => view
  };
  const account = registerAccount({ ...common, getAppWindow: () => view });
  account.registerHandlers();
  const worklog = registerWorklog({
    ...common,
    ...account,
    unifiedReview: require('../src/unifiedReview'),
    createWorklogAndTrack: store.write
  });
  registerReview({ ...common, ...worklog });
  return { ...account, view, call: (name, ...args) => handlers.get(name)(...args) };
}

test('credential save excludes review and account changes, releasing both on rejection', async () => {
  const save = Promise.withResolvers();
  const { saveSettings, call, view, requireAccountIdle } = controllers({
    context: () => 1,
    getSettings: () => ({}),
    saveConnections: () => save.promise
  });
  const job = saveSettings({}, {});
  assert.throws(requireAccountIdle, /before changing accounts/);
  await assert.rejects(call('checkpoint:update', { sender: view.webContents }, []), /in progress/);
  save.reject(Error('connection failed'));
  await assert.rejects(job, /connection failed/);
  assert.doesNotThrow(requireAccountIdle);
});

test('handlers check the current view even after a renderer replacement', () => {
  const { call, view } = controllers({ reviewBuffer: () => ['draft'] });
  const old = { sender: view.webContents, senderFrame: { url: 'file:///settings.html' } };
  view.webContents = {};
  assert.throws(() => call('recovery:list', old), /Open Settings/);
  assert.throws(() => call('checkpoint:buffer', old), /Open Review/);
  assert.deepEqual(call('checkpoint:buffer', { sender: view.webContents }), ['draft']);
});

test('worklog handlers block reserved time across midnight before writing', async () => {
  const sent = [];
  const { call } = controllers({
    reservations: () => [
      {
        state: 'uncertain',
        issueKey: 'OPS-1',
        startDate: '2024-01-01',
        startTime: '23:45',
        endDate: '2024-01-02',
        endTime: '00:15'
      }
    ],
    getStagedTimesheetDrafts: () => [],
    write: (payload) => sent.push(payload)
  });
  const candidate = { startDate: '2024-01-02', startTime: '00:00', timeSpentSeconds: 900 };
  for (const channel of ['worklog:create', 'worklog:update'])
    await assert.rejects(call(channel, {}, candidate), /Overlaps pending OPS-1/);
  const adjacent = { ...candidate, startTime: '00:15' };
  await call('worklog:create', {}, adjacent);
  assert.deepEqual(sent, [{ ...adjacent, startTime: '00:15:00' }]);
});

test('default times are checked against reservations before create and update', async () => {
  const { call } = controllers({
    reservations: () => [
      {
        startDate: '2020-01-01',
        endDate: '2020-01-01',
        startTime: '09:00',
        endTime: '10:00',
        state: 'pending'
      }
    ],
    getStagedTimesheetDrafts: () => [],
    write: () => assert.fail('overlap reached write')
  });
  for (const channel of ['worklog:create', 'worklog:update'])
    await assert.rejects(
      call(channel, {}, { startDate: '2020-01-01', timeSpentSeconds: 3600 }),
      /Overlaps/
    );
});

test('clock-out after a possible break keeps the timer until explicit local review', async () => {
  const { initialize, transition, owner } = require('../src/timeline');
  const at = time => new Date('2024-01-02T' + time);
  const issue = { id: '1', key: 'APP-1', project: { key: 'APP' } };
  let state = transition(initialize([], [], null, {}, at('12:30')),
    { type: 'startClock', issue }, {}, at('12:30'));
  state = transition(state, { type: 'warning', reason: 'Idle' }, {}, at('13:32'));
  const input = { issueId: '2', startedAt: state.activeClock.startedAt, startDate: '2024-01-02',
    endDate: '2024-01-02', startTime: '12:30', endTime: '13:30', description: 'Selected hour' };
  let clockOut;
  const store = {
    context: () => 1, assertContext: version => assert.equal(version, 1),
    getActiveClock: () => state.activeClock,
    changeTimeline(action) {
      state = transition(state, action, {}, at('14:09'));
      return state;
    }
  };
  registerReview({
    store, operations: {}, writes: {}, ipcMain: { handle() {} },
    scoped: (channel, handler) => { if (channel === 'clock:out') clockOut = handler; },
    resolveCheckpointIssues: async () => [{id:'2', key:'APP-2', summary:'Updated issue'}],
    getSettingsForRenderer: () => ({accountId:'user'}),
    checkReservations() {}, clearCheckIn() {}, timelineChanged() {},
    createWorklogAndTrack: () => assert.fail('No remote write during local review')
  });
  assert.deepEqual(await clockOut({}, input), {needsBreakReview:true});
  assert.equal(state.activeClock.startedAt, input.startedAt);
  assert.deepEqual(await clockOut({}, {...input, reviewOnly:true}), {savedForReview:true});
  assert.equal(state.activeClock, null);
  const row = owner(state);
  assert.equal(row.issueKey, 'APP-2');
  assert.equal(row.description, input.description);
  assert.equal(row.startTime, '12:30');
  assert.equal(row.endTime, '13:30');
  assert.equal(row.runningTimer, false);
  assert.equal(row.state, 'pending');
  assert.equal(row.needsVerification, true);
  assert.equal(row.approvedPayload, undefined);
  await assert.rejects(clockOut({}, {...input, reviewOnly:true}), /timer changed/);
});

test('offline review saves only the known timer issue and checks local conflicts', async () => {
  const { initialize, transition, owner } = require('../src/timeline');
  const at = time => new Date('2024-01-02T' + time);
  const issue = { id: '1', key: 'APP-1', summary: 'Original', project: { key: 'APP' } };
  let state = transition(initialize([], [], null, {}, at('12:30')),
    { type: 'startClock', issue }, {}, at('12:30'));
  const input = { issueId: '1', startedAt: state.activeClock.startedAt, startDate: '2024-01-02',
    endDate: '2024-01-02', startTime: '12:30', endTime: '13:30', description: 'Local draft' };
  const handlers = {};
  let requests = 0;
  const pending = [{id: 'other', state: 'pending', startDate: input.startDate,
    startTime: '13:30', endTime: '14:00', endDate: input.endDate}];
  const store = {
    getActiveClock: () => state.activeClock, context: () => 1, assertContext() {},
    reservations: () => pending, getStagedTimesheetDrafts: () => [], readPromptCache: () => [],
    getSettings: () => ({}),
    changeTimeline(action) { return state = transition(state, action, {}, at('13:40')); }
  };
  const common = { store, operations: {}, writes: {}, ipcMain: { handle() {} },
    scoped: (name, handler) => { handlers[name] = handler; },
    ymd: require('../src/timeRules').ymd, prompts: { context() {} },
    unifiedReview: require('../src/unifiedReview'),
    listCheckpointWorklogs: async () => { throw Error('Tempo offline'); },
    resolveCheckpointIssues: async () => { requests++; throw Error('Jira offline'); },
    getSettingsForRenderer: () => ({accountId:'user'}), clearCheckIn() {}, timelineChanged() {},
    createWorklogAndTrack: () => assert.fail('No submission when offline')
  };
  registerReview({ ...common, ...registerWorklog(common) });
  const busy = handlers['worklog:busyTime'];
  await assert.rejects(busy({}, input.startDate), /Tempo offline/);
  const local = await busy({}, input.startDate, 1, true);
  assert.equal(local.localOnly, true);
  assert.equal(local.pending[0].id, 'other');
  const stop = fields => handlers['clock:out']({}, { ...input, ...fields });
  assert.deepEqual(await stop({}), { jiraUnavailable: true });
  await assert.rejects(stop({reviewOnly:true, issueId:'2'}), /original issue/);
  await assert.rejects(stop({reviewOnly:true, endTime:'13:45'}), /Overlaps/);
  assert.ok(state.activeClock);
  assert.deepEqual(await stop({reviewOnly:true}), {savedForReview:true});
  assert.equal(requests, 2);
  assert.equal(state.activeClock, null);
  assert.equal(owner(state).issueKey, 'APP-1');
  assert.equal(owner(state).needsVerification, true);
  assert.equal(owner(state).gapWarning, false);
  assert.equal(owner(state).description, input.description);
  const { prepareSubmission } = require('../src/checkpointReview');
  const row = owner(state);
  const prepare = (entry, deps) => prepareSubmission([entry], [entry.id], {
    accountId: 'user', now: at('14:00'), ...deps
  });
  await assert.rejects(prepare(row), /Verify/);
  const confirmed = { ...row, needsVerification: false };
  await assert.rejects(prepare(confirmed, { resolveIssues: async () => [] }), /could not resolve/);
  await assert.rejects(prepare(confirmed, {
    resolveIssues: async () => [issue],
    listWorklogs: async () => [{ startDate: input.startDate, startTime: '13:00:00', timeSpentSeconds: 900 }]
  }), /overlaps an existing Tempo worklog/);
  const [ready] = await prepare(confirmed, {
    resolveIssues: async () => [issue], listWorklogs: async () => []
  });
  assert.equal(ready.payload.timeSpentSeconds, 3600);
  await assert.rejects(busy({}, input.startDate, 1, true), /Tempo offline/);
});
