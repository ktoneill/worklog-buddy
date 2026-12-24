'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { coordinator } = require('../src/worklogCoordinator');
const body = {
  issueId: '42',
  description: ' Work ',
  startDate: '2026-06-11',
  startTime: '00:00',
  timeSpentSeconds: 900
};
function fixture() {
  let attempts = [],
    version = 1,
    next = 0;
  const logs = new Map(),
    receipts = new Map(),
    links = new Map();
  const store = {
    context: () => version,
    assertContext: (v) => {
      if (v !== version) throw Error('changed');
    },
    getAttempts: () => attempts,
    saveAttempts: (rows) => {
      attempts = rows;
    },
    getCalendarConversions: () => [...links.values()],
    recordCalendarConversion: (c) => links.set(c.sourceId, c),
    recordWorklogSubmissionReceipt: (r) => receipts.set(r.id, r),
    getWorklogSubmissionReceipt: (id) => receipts.get(id),
    invalidateWorklog(id, deleted) {
      for (const [k, r] of receipts) if (r.worklogId === id) receipts.delete(k);
      if (deleted) for (const [k, r] of links) if (r.worklogId === id) links.delete(k);
    }
  };
  const api = {
    listWorklogsForUser: async ({ from, to }) =>
      [...logs.values()].filter((w) => w.startDate >= from && w.startDate <= to),
    getWorklog: async (id) => {
      if (!logs.has(id)) throw Object.assign(Error('missing'), { status: 404 });
      return logs.get(id);
    },
    createWorklog: async (b, h) => {
      h.beforeMutation();
      const id = String(++next);
      logs.set(id, { ...b, id });
      return logs.get(id);
    },
    deleteWorklog: async (id, h) => {
      h.beforeMutation();
      logs.delete(id);
      return { worklogId: id, deleted: true };
    },
    updateWorklog: async (b, h) => {
      h.beforeMutation();
      logs.set(b.worklogId, b);
      return b;
    }
  };
  const restart = () => coordinator({ store, account: () => 'u', remote: () => api });
  return {
    api,
    store,
    logs,
    receipts,
    links,
    restart,
    change: () => version++,
    count: () => next,
    ...restart()
  };
}
test('Enter + click coalesce, normalized replay and queued overlap recheck', async () => {
  const f = fixture();
  const first = f.run('create', body);
  assert.equal(first, f.run('create', { ...body, description: 'Work', startTime: '00:00:00' }));
  const other = f.run('create', { ...body, issueId: '3' });
  await first;
  await assert.rejects(other, /Overlaps/);
  assert.ok((await f.run('create', { ...body, submissionId: 'batch' })).reconciled);
  assert.equal(f.count(), 1);
});
test('calendar receipts, changed payload, delete/recreate, external deletion and failed verification', async () => {
  const f = fixture();
  const payload = { ...body, calendarSourceId: 'event', confirmedByUser: true };
  await f.run('create', payload);
  assert.equal(f.links.size, 1);
  await assert.rejects(f.run('create', { ...payload, startTime: '03:00' }), /different/);
  await f.run('delete', { worklogId: '1' });
  assert.equal(f.links.size + f.receipts.size, 0);
  await f.run('create', payload);
  f.logs.clear();
  await f.run('create', payload);
  assert.equal(f.count(), 3);
  f.api.getWorklog = () => {
    throw Error('offline');
  };
  await assert.rejects(f.run('create', payload), /offline/);
  assert.equal(f.count(), 3);
});
test('restart after timeout following remote success only reconciles exact match', async () => {
  const f = fixture();
  const create = f.api.createWorklog;
  f.api.createWorklog = async (...args) => {
    await create(...args);
    throw Error('timeout');
  };
  await assert.rejects(f.run('create', body), /Unconfirmed/);
  assert.equal(f.store.getAttempts().length, 1);
  const restarted = f.restart();
  await assert.rejects(restarted.run('create', { ...body, description: 'changed' }), /Unconfirmed/);
  assert.ok((await restarted.run('create', body)).reconciled);
  assert.equal(f.store.getAttempts().length, 0);
  assert.equal(f.count(), 1);
});
test('crash or missing write identity stays locked even with an empty ledger', async () => {
  const f = fixture();
  let calls = 0;
  f.api.createWorklog = async (b, h) => {
    h.beforeMutation();
    calls++;
    return {};
  };
  await assert.rejects(f.run('create', body), /Unconfirmed/);
  await assert.rejects(f.restart().run('create', body), /Unconfirmed/);
  assert.equal(calls, 1);
});
test('prior day overlap is blocked, edit excludes itself but respects other entries', async () => {
  const f = fixture();
  await f.run('create', {
    ...body,
    startDate: '2026-06-10',
    startTime: '23:45',
    timeSpentSeconds: 1800
  });
  await assert.rejects(f.run('create', body), /Overlaps/);
  await f.run('update', { ...body, worklogId: '1', startDate: '2026-06-10', startTime: '23:45' });
  await f.run('create', body);
  await assert.rejects(f.run('update', { ...body, worklogId: '1' }), /Overlaps/);
});
test('account changes during queued decision cannot write', async () => {
  const f = fixture();
  f.api.listWorklogsForUser = async () => {
    f.change();
    return [];
  };
  await assert.rejects(f.run('create', body), /changed/);
  assert.equal(f.count(), 0);
});

test('read-only recheck never sends a mutation when an earlier match disappears', async () => {
  const f = fixture();
  await assert.rejects(f.run('create', body, { verifyOnly: true }), /Unconfirmed/);
  assert.equal(f.count(), 0);
});
test('both approval orders protect clock and reviewed time, even across a queued write', async () => {
  for (const [first, second] of [
    ['clock:1', 'review'],
    ['review', 'clock:1']
  ]) {
    const f = fixture();
    const a = f.run('create', { ...body, submissionId: first });
    const b = f.run('create', { ...body, submissionId: second, issueId: '77' });
    await a;
    await assert.rejects(b, /Overlaps/);
    assert.equal(f.count(), 1);
  }
});
test('edit and delete interrupted after success verify by worklog id before retry', async () => {
  const f = fixture();
  await f.run('create', body);
  for (const kind of ['update', 'delete']) {
    const method = kind + 'Worklog',
      original = f.api[method];
    let calls = 0;
    f.api[method] = async (...args) => {
      calls++;
      await original(...args);
      throw Error('reset');
    };
    const input = { ...body, worklogId: '1', description: 'changed' };
    await assert.rejects(f.run(kind, input), /Unconfirmed/);
    await f.restart().run(kind, input);
    assert.equal(calls, 1);
    assert.equal(f.store.getAttempts().length, 0);
  }
});

test('a fresh store and coordinator recover an interrupted mutation from disk', async (t) => {
  const fs = require('node:fs'),
    path = require('node:path');
  const { History } = require('../src/history');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'write-restart-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const f = fixture();
  function boot() {
    const history = new History(root, 'test');
    return coordinator({
      account: () => 'u',
      remote: () => f.api,
      store: {
        ...f.store,
        getAttempts: () => history.get('attempts', []),
        saveAttempts: (rows) => history.set('attempts', rows)
      }
    });
  }
  const original = f.api.createWorklog;
  f.api.createWorklog = async (input, hooks) => {
    await original(input, hooks);
    throw Error('interrupted');
  };
  await assert.rejects(boot().run('create', body), /Unconfirmed/);
  const read = f.api.listWorklogsForUser;
  f.api.listWorklogsForUser = async () => {
    throw Error('Cannot verify');
  };
  await assert.rejects(boot().run('create', body), /Cannot verify/);
  assert.equal(new History(root, 'test').get('attempts').length, 1);
  f.api.listWorklogsForUser = read;
  assert.ok((await boot().run('create', body)).reconciled);
  assert.equal(new History(root, 'test').get('attempts').length, 0);
  assert.equal(f.count(), 1);
});

test('lost response followed by deletion requires confirmed unlock and never replays the create', async () => {
  const f = fixture();
  const original = f.api.createWorklog;
  f.api.createWorklog = async (...args) => { await original(...args); throw Error('timeout'); };
  await assert.rejects(f.run('create', body), /Unconfirmed/);
  await f.run('delete', {worklogId:'1'});
  const [attempt] = f.store.getAttempts();
  let approve = false;
  const recovery = coordinator({store:f.store, account:()=> 'u', remote:()=>f.api, confirmMissing:async()=>approve});
  await assert.rejects(recovery.recover(attempt), /Unconfirmed/);
  assert.equal(f.store.getAttempts().length,1);
  approve = true;
  assert.deepEqual(await recovery.recover(attempt), {unlocked:true});
  assert.equal(f.count(),1);
  await assert.rejects(recovery.recover(attempt), /resolved/);
  f.api.createWorklog = original;
  await recovery.run('create', {...body, description:'replacement'});
  assert.equal(f.count(),2);
});

test('recovery verifies the original calendar link after restart without rewriting', async () => {
  const f = fixture();
  const create = f.api.createWorklog;
  f.api.createWorklog = async (...args) => { await create(...args); throw Error('timeout'); };
  await assert.rejects(f.run('create', {...body,calendarSourceId:'evt',confirmedByUser:true}),/Unconfirmed/);
  const [attempt] = f.store.getAttempts();
  assert.ok((await f.restart().recover(attempt)).reconciled);
  assert.equal(f.links.get('evt').worklogId,'1');
  assert.equal(f.count(),1);
});

test('preflight rejection stays editable and does not stop the remaining batch', async () => {
  const f = fixture();
  const create = f.api.createWorklog;
  f.api.createWorklog = (b,hooks) => {
    if (b.issueId === '42') throw Error('Period locked');
    return create(b,hooks);
  };
  const saved = [];
  const result = await require('../src/checkpointReview').submitApproved(
    [{id:'a',payload:body},{id:'b',payload:{...body,issueId:'43'}}],
    {approved:true,createWorklog:b=>f.run('create',b),saveRow:r=>saved.push(r)}
  );
  assert.equal(saved[1].state,'pending');
  assert.equal(result.failed[0].uncertain,false);
  assert.deepEqual(result.succeeded,['b']);
  assert.equal(f.count(),1);
});

test('read-only recovery preserves a previously valid attempt when the current zone skips that time', async (t) => {
  const tz = process.env.TZ;
  t.after(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });
  process.env.TZ = 'UTC';
  const f = fixture();
  const create = f.api.createWorklog;
  f.api.createWorklog = async (...args) => {
    await create(...args);
    throw Error('timeout');
  };
  const original = { ...body, startDate: '2024-03-10', startTime: '02:15' };
  await assert.rejects(f.run('create', original), /Unconfirmed/);
  const [attempt] = f.store.getAttempts();
  process.env.TZ = 'America/New_York';
  assert.throws(() => f.run('create', original), /does not exist/);
  assert.ok((await f.restart().recover(attempt)).reconciled);
  assert.equal(f.count(), 1);
  assert.equal(f.store.getAttempts().length, 0);
});
