'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PromptController, scope, choices, registerChoices } = require('../src/promptController');
const { discover } = require('../src/promptDiscovery');
const api = require('../src/apiClient');
const issue = (id) => ({
  id: String(id),
  key: 'APP-' + id,
  project: { key: 'APP', name: 'Tempo' },
  summary: 'Task ' + id
});
const stamp = new Date('2026-12-16T11:00:00');
const capture = (n) => ({
  issueId: String(n),
  issueKey: 'APP-' + n,
  projectKey: 'APP',
  projectName: 'Tempo',
  capturedAt: stamp.toISOString()
});
function fixture() {
  let deferrals = 0;
  const controller = new PromptController({
    context: () => 'one',
    timeout: () => 0,
    defer: () => {
      deferrals++;
      controller.close();
    },
    create: () =>
      Object.assign(new EventEmitter(), {
        webContents: new EventEmitter(),
        loadFile: async () => {},
        isDestroyed: () => false,
        destroy() {
          this.emit('closed');
        },
        showInactive() {
          this.inactive = true;
        },
        focus() {
          this.focused = true;
        }
      })
  });
  return { controller, count: () => deferrals };
}
test('one automatic non-activating window, explicit focus, one deferral, no late callback', () => {
  const { controller: c, count } = fixture();
  const p = c.open();
  p.win.emit('ready-to-show');
  assert.equal(p.win.inactive, true);
  assert.equal(c.open(true), p);
  assert.equal(p.win.focused, true);
  p.win.emit('close', { preventDefault() {} });
  assert.ok(p.abort.signal.aborted);
  const next = c.open();
  p.win.emit('unresponsive');
  assert.equal(count(), 1);
  assert.equal(c.active, next);
  c.close();
  assert.equal(count(), 1);
});
test('action requires the right window, prompt and context', () => {
  const { controller: c } = fixture();
  const p = c.open(),
    event = { sender: p.win.webContents };
  assert.equal(c.require(event, p.id), p);
  assert.throws(() => c.require({}, p.id));
  assert.throws(() => c.require(event, 'old'));
  c.context = () => 'two';
  assert.throws(() => c.require(event, p.id));
  c.close();
  assert.throws(() => c.require(event, p.id));
  assert.notEqual(scope({ accountId: 'one' }), scope({ accountId: 'two' }));
  assert.notEqual(scope({ demoMode: true }), scope({ demoMode: false }));
});
test('current then recent then pinned, unique, yesterday is not active, project can be refined', () => {
  const cached = [
    ...Array.from({ length: 110 }, (_, n) => issue(n + 1)),
    { ...issue(3), favoriteIssue: true }
  ];
  const points = [capture(5), capture(2)];
  const result = choices(points, cached, null, stamp);
  assert.deepEqual(
    result.issues.slice(0, 4).map((i) => i.id),
    ['2', '5', '3', '1']
  );
  assert.equal(result.issues.length, 110);
  assert.equal(choices(points, cached, null, new Date('2026-12-17T08:00:00')).currentId, null);
  assert.equal(
    choices(points, cached, { issueId: '1', issueKey: 'APP-1', projectKey: 'APP' }, stamp).currentId,
    '1'
  );
  const p = { candidates: new Map() };
  registerChoices(p, result.issues);
  assert.equal(p.candidates.get('project:APP').kind, 'project');
});
test('closing or exceeding discovery deadline cancels stalled body reads', async () => {
  const keep = setTimeout(() => {}, 2000);
  try {
    for (const close of [true, false]) {
      const controller = new AbortController();
      let cancelled = false;
      api.setFetchImplementation(async (_url, { signal }) => ({
        ok: true,
        text: () =>
          new Promise((_, reject) => {
            signal.addEventListener(
              'abort',
              () => {
                cancelled = true;
                reject(signal.reason);
              },
              { once: true }
            );
            if (close) queueMicrotask(() => controller.abort());
          })
      }));
      await assert.rejects(
        discover(
          () => api.requestJson({ service: 'fake', url: 'https://example.invalid', retries: 0 }),
          controller.signal,
          40
        )
      );
      assert.equal(cancelled, true);
    }
  } finally {
    clearTimeout(keep);
    api.setFetchImplementation(null);
  }
});

test('active topic wins, then newest worklog or check-in per issue, before a pin', () => {
  const points = [capture(4), capture(3), capture(1)];
  points[0].capturedAt = new Date('2026-12-15T07:00:00').toISOString();
  points[1].capturedAt = new Date('2026-12-15T09:00:00').toISOString();
  const cached = [
    { ...issue(5), favoriteIssue: true },
    { ...issue(2), lastWorkedAt: '2026-12-15T08:00:00' },
    { ...issue(4), lastWorkedAt: '2026-12-16T10:00:00' },
    issue(1)
  ];
  assert.deepEqual(
    choices(points, cached, null, stamp).issues.map((x) => x.id),
    ['1', '4', '3', '2', '5']
  );
  assert.deepEqual(
    choices([], cached, null, stamp).issues.map((x) => x.id),
    ['4', '2', '5', '1']
  );
});
test('hover and pinned check-ins only snooze after promotion to a scheduled reminder', () => {
  const { controller: c, count } = fixture();
  c.open(false, 'peek').win.emit('close', { preventDefault() {} });
  assert.equal(c.active, null);
  assert.equal(count(), 0);
  const peek = c.open(false, 'peek');
  const modes = [];
  peek.win.webContents.send = (channel, kind) => modes.push(kind);
  peek.win.emit('presence', false);
  assert.equal(c.open(true, 'manual'), peek);
  assert.equal(peek.kind, 'manual');
  assert.equal(c.open(false), peek);
  assert.equal(c.open(true, 'manual'), peek);
  assert.deepEqual(modes, ['manual', 'reminder']);
  peek.win.emit('close', { preventDefault() {} });
  assert.equal(count(), 1);
});

test('elapsed time follows uninterrupted selections and respects timer starts', () => {
  const { createCapture } = require('../src/activityCaptures');
  const points = [];
  function select(id, minutes, previous = points.at(-1)) {
    const date = new Date(stamp.getTime() + minutes * 60000);
    points.push(createCapture(issue(id), date, previous));
    return choices(points, [], null, date).currentSince;
  }
  assert.equal(select(1, 0), stamp.getTime());
  assert.equal(select(1, 12), stamp.getTime());
  assert.equal(select(1, 27), stamp.getTime());
  assert.equal(select(2, 30), stamp.getTime() + 30 * 60000);
  assert.equal(select(1, 40), stamp.getTime() + 40 * 60000);
  assert.equal(select(1, 50, null), stamp.getTime() + 50 * 60000);
  const now = new Date(stamp.getTime() + 60 * 60000);
  assert.equal(choices(points, [], null, now, { active: null }).currentSince, null);
  const clock = { issueId: '1', issueKey: 'APP-1', projectKey: 'APP', startedAt: now.getTime() };
  assert.equal(choices(points, [], clock, now).currentSince, clock.startedAt);
});
