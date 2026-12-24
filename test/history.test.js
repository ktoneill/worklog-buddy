'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { History, identity, migrate, keys } = require('../src/history');
const live = { jiraBaseUrl: 'https://example.test', accountId: 'u', jiraEmail: 'a@example.test' };
function fixture(t) {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'history-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
test('demo, account and site isolates every collection despite colliding ids', (t) => {
  const root = fixture(t);
  for (const settings of [
    live,
    { ...live, demoMode: true },
    { ...live, accountId: 'b' },
    { ...live, jiraBaseUrl: 'https://second.test' }
  ]) {
    const h = new History(root, identity(settings));
    for (const k of [...keys, 'attempts']) {
      assert.equal(fs.existsSync(path.join(h.dir, k + '.json')), false);
      h.set(k, [{ id: '1', state: 'uncertain', owner: identity(settings) }]);
    }
    assert.equal(h.pendingRow('1').owner, identity(settings));
  }
  assert.equal(new History(root, identity(live)).get('attempts')[0].owner, identity(live));
});
for (const step of ['backup', 'verified'])
  test('interrupt ' + step + ', resume, second run and restore', (t) => {
    const root = fixture(t);
    const data = {
      ...live,
      activityCaptures: [
        { id: '1', promptScope: JSON.stringify([false, live.jiraBaseUrl, 'u', live.jiraEmail]) },
        { id: '2' }
      ],
      checkpointReviewRows: [
        { id: '1', state: 'submitting' },
        { id: '2', state: 'submitted' }
      ],
      activeClock: { issueId: '5' },
      favoriteIssues: ['5']
    };
    const file = path.join(root, 'settings.json');
    const raw = JSON.stringify(data);
    fs.writeFileSync(file, raw);
    assert.throws(
      () =>
        migrate(root, (at) => {
          if (at === step) throw Error('stop');
        }),
      /stop/
    );
    assert.equal(fs.readFileSync(file, 'utf8'), raw);
    const backup = migrate(root);
    assert.equal(migrate(root), undefined);
    const h = new History(root, identity(live));
    assert.deepEqual(h.get('activityCaptures'), data.activityCaptures.slice(0, 1));
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), { ...live, historyVersion: 1 });
    for (const key of ['checkpointReviewRows', 'activeClock', 'favoriteIssues', 'activityCaptures']) {
      const value = JSON.parse(
        fs.readFileSync(path.join(root, 'history-v1', 'unassigned', key + '.json'))
      );
      assert.deepEqual(value, key === 'activityCaptures' ? data[key].slice(1) : data[key]);
    }
    fs.copyFileSync(backup, file);
    assert.equal(fs.readFileSync(file, 'utf8'), raw);
    migrate(root);
    assert.equal(new History(root, identity(live)).get('activityCaptures').length, 1);
  });
test('identity conflicts stop migration without touching source', (t) => {
  const root = fixture(t);
  const file = path.join(root, 'settings.json');
  const raw = JSON.stringify({ favoriteIssues: ['1'] });
  fs.writeFileSync(file, raw);
  assert.throws(() =>
    migrate(root, (s) => {
      if (s === 'verified') throw Error('stop');
    })
  );
  fs.writeFileSync(path.join(root, 'history-v1/unassigned/favoriteIssues.json'), '["2"]');
  assert.throws(() => migrate(root), /conflict/);
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
});

test('explicit ownership recovery is reviewed, idempotent and cannot be replayed into another account', (t) => {
  const assign = require('../scripts/assign-history.cjs');
  const root = fixture(t);
  const file = path.join(root, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ ...live, favoriteIssues: ['9', '10'] }));
  migrate(root);
  const selection = { collection: 'favoriteIssues', index: 1, owner: { ...live, demoMode: false } };
  const confirm = assign(root, selection);
  assert.throws(() => assign(root, selection, true), /confirm/);
  assert.equal(assign(root, { ...selection, confirm }, true), 'Assigned locally');
  assert.equal(assign(root, { ...selection, confirm }, true), 'Already present');
  assert.deepEqual(new History(root, identity(live)).get('favoriteIssues'), ['10']);
  const other = { ...selection.owner, accountId: 'other' };
  fs.writeFileSync(file, JSON.stringify({ ...other, historyVersion: 1 }));
  assert.throws(() => assign(root, { ...selection, owner: other, confirm }, true), /elsewhere/);
});

test('identity gate blocks provisional account writes and permits demo or resolved profiles', () => {
  const {requireIdentity} = require('../src/history');
  assert.throws(()=>requireIdentity({...live,accountId:''}),/identifying/);
  requireIdentity(live);
  requireIdentity({demoMode:true});
});

test('guided recovery only offers unclaimed records with a compatible author', t => {
  const {assign,unassigned} = require('../src/historyRecovery');
  const root = fixture(t);
  const owner = {...live,demoMode:false};
  fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({
    ...owner,favoriteProjects:['OPS'],checkpointReviewRows:[{id:'x',approvedPayload:{authorAccountId:'other'}}]
  }));
  migrate(root);
  const items = unassigned(root,owner);
  assert.deepEqual(items.map(i=>i.label),['OPS']);
  assert.equal(assign(root,{...items[0],owner},true),'Assigned locally');
  assert.deepEqual(unassigned(root,owner),[]);
  assert.deepEqual(new History(root,identity(owner)).get('favoriteProjects'),['OPS']);
});

function longHistory() {
  const records = Array.from({ length: 513 }, (_, i) => ({
    id: String(i),
    state: i === 0 ? 'uncertain' : 'submitted',
    capturedAt: '2020-01-01T09:00:00Z'
  }));
  return {
    activityCaptures: records,
    checkpointReviewRows: records,
    audit: records.map((r) => ({ id: r.id, type: 'capture' })),
    undo: { id: 'last' },
    activeClock: null
  };
}
test('inline timeline migrates on save, reuses blocks, and keeps old edits and unresolved rows', (t) => {
  const root = fixture(t),
    h = new History(root, 'A');
  const original = longHistory();
  const file = path.join(h.dir, 'timeline.json');
  fs.mkdirSync(h.dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(original));
  assert.deepEqual(h.get('timeline'), original);
  h.set('timeline', original);
  const first = JSON.parse(fs.readFileSync(file));
  assert.equal(first.tail.activityCaptures.length, 1);
  const fresh = new History(root, 'A');
  assert.deepEqual(fresh.get('timeline'), original);
  assert.equal(fresh.pendingRow('0').state, 'uncertain');
  const edited = fresh.get('timeline');
  edited.checkpointReviewRows[1].state = 'pending';
  fresh.set('timeline', edited);
  const second = JSON.parse(fs.readFileSync(file));
  assert.deepEqual(first.blocks.activityCaptures, second.blocks.activityCaptures);
  assert.notDeepEqual(first.blocks.checkpointReviewRows, second.blocks.checkpointReviewRows);
  assert.deepEqual(new History(root, 'A').get('timeline'), edited);
  assert.equal(new History(root, 'B').load('timeline', null), null);
});
test('failed manifest replacement leaves the last snapshot and indexes intact', (t) => {
  const root = fixture(t),
    h = new History(root, 'A');
  const original = longHistory();
  h.set('timeline', original);
  const edited = h.get('timeline');
  edited.checkpointReviewRows[0].state = 'submitted';
  const write = h.timeline.atomic;
  h.timeline.atomic = (file, data) => {
    if (file === h.timeline.file) throw Error('interrupted');
    write(file, data);
  };
  assert.throws(() => h.set('timeline', edited), /interrupted/);
  assert.equal(h.pendingRow('0').state, 'uncertain');
  assert.deepEqual(new History(root, 'A').get('timeline'), original);
});
test('corrupt partition fails closed instead of silently losing drafts', (t) => {
  const root = fixture(t),
    h = new History(root, 'A');
  h.set('timeline', longHistory());
  const [id] = JSON.parse(fs.readFileSync(h.timeline.file)).blocks.checkpointReviewRows;
  fs.writeFileSync(h.timeline.blockPath(id), '[]');
  assert.throws(() => new History(root, 'A').load('timeline'), /verification/);
});

test('a real check-in crossing the block boundary can be undone after restart', (t) => {
  const root = fixture(t);
  const { initialize, transition } = require('../src/timeline');
  const { createCapture } = require('../src/activityCaptures');
  const issue = { id: '1', key: 'JOB-1', project: { key: 'JOB' } };
  const points = Array.from({ length: 512 }, (_, i) =>
    createCapture(issue, new Date(2020, 0, i + 1, 9))
  );
  const now = new Date(2024, 0, 2, 9);
  const initial = initialize(points, [], null, {}, now);
  const h = new History(root, 'account');
  h.set('timeline', initial);
  const prior = h.load('timeline');
  const next = transition(prior, { type: 'capture', issue }, {}, now);
  assert.equal(prior.activityCaptures.length, 512);
  h.set('timeline', next);
  const fresh = new History(root, 'account');
  const loaded = fresh.load('timeline');
  assert.equal(loaded.activityCaptures.length, 513);
  fresh.set('timeline', transition(loaded, { type: 'undo', id: loaded.undo.id }, {}, now));
  const restored = new History(root, 'account').load('timeline');
  assert.deepEqual(restored.activityCaptures, prior.activityCaptures);
  assert.deepEqual(restored.checkpointReviewRows, prior.checkpointReviewRows);
  assert.equal(restored.audit.at(-1).reverses, next.undo.id);
});

test('cached verified blocks repair missing or damaged content before publishing', (t) => {
  const root = fixture(t),
    h = new History(root, 'A');
  h.set('timeline', longHistory());
  const data = JSON.parse(fs.readFileSync(h.timeline.file));
  fs.unlinkSync(h.timeline.blockPath(data.blocks.activityCaptures[0]));
  fs.writeFileSync(h.timeline.blockPath(data.blocks.audit[0]), '[]');
  const next = h.get('timeline');
  next.audit.push({ id: 'new' });
  h.set('timeline', next);
  assert.deepEqual(new History(root, 'A').get('timeline'), next);
  assert.deepEqual(
    h.timeline.decode(JSON.parse(fs.readFileSync(h.timeline.backup))),
    longHistory()
  );
});
test('lost references and changed tail fail closed and retain the previous generation', (t) => {
  const root = fixture(t),
    h = new History(root, 'A');
  h.set('timeline', longHistory());
  const next = h.get('timeline');
  next.checkpointReviewRows[0].state = 'submitted';
  h.set('timeline', next);
  const manifest = JSON.parse(fs.readFileSync(h.timeline.file));
  for (const damage of [
    (m) => m.blocks.audit.pop(),
    (m) => m.tail.audit.pop(),
    (m) => m.counts.audit++
  ]) {
    const altered = structuredClone(manifest);
    damage(altered);
    fs.writeFileSync(h.timeline.file, JSON.stringify(altered));
    assert.throws(() => new History(root, 'A').get('timeline'), /verification/);
  }
  fs.unlinkSync(h.timeline.file);
  assert.throws(() => new History(root, 'A').get('timeline'), /Missing timeline/);
  assert.deepEqual(
    h.timeline.decode(JSON.parse(fs.readFileSync(h.timeline.backup))),
    longHistory()
  );
});
test('interrupted backup preserves both generations until the next commit', (t) => {
  const root = fixture(t),
    h = new History(root, 'A');
  const first = longHistory();
  h.set('timeline', first);
  const second = h.get('timeline');
  second.audit[0].id = 'second';
  h.set('timeline', second);
  const oldFile = h.timeline.blockPath(
    JSON.parse(fs.readFileSync(h.timeline.backup)).blocks.audit[0]
  );
  const write = h.timeline.atomic;
  h.timeline.atomic = (file, data) => {
    if (file === h.timeline.backup) throw Error('disk full');
    write(file, data);
  };
  assert.throws(() => h.set('timeline', second), /disk full/);
  assert.deepEqual(new History(root, 'A').get('timeline'), second);
  assert.deepEqual(h.timeline.decode(JSON.parse(fs.readFileSync(h.timeline.backup))), first);
  h.timeline.atomic = write;
  h.set('timeline', second);
  assert.equal(fs.existsSync(oldFile), false);
});

test('single-row saves retain earlier pending entries, revision and rollback state', t => {
  const root = fixture(t), h = new History(root,'A');
  const original = longHistory();
  h.set('timeline',original);
  h.saveCheckpointRow({id:'512',state:'submitted',worklogId:'42'});
  const reloaded = new History(root,'A');
  const snapshot = reloaded.get('timeline');
  assert.equal(snapshot.undo,null);
  assert.equal(snapshot.checkpointReviewRows[512].revision,1);
  assert.equal(snapshot.checkpointReviewRows[512].worklogId,'42');
  assert.equal(reloaded.pendingRow('0').state,'uncertain');
  assert.deepEqual(h.timeline.decode(JSON.parse(fs.readFileSync(h.timeline.backup))),original);
});

test('version 2 partitions upgrade on save without changing the logical snapshot', t => {
  const root = fixture(t);
  const h = new History(root, 'A');
  h.set('timeline', longHistory());
  const { blocks, tail } = JSON.parse(fs.readFileSync(h.timeline.file));
  fs.writeFileSync(h.timeline.file, JSON.stringify({ timelineFormat: 2, blocks, tail }));
  const fresh = new History(root, 'A');
  assert.deepEqual(fresh.get('timeline'), longHistory());
  fresh.set('timeline', fresh.load('timeline'));
  assert.equal(JSON.parse(fs.readFileSync(h.timeline.file)).timelineFormat, 3);
  assert.deepEqual(new History(root, 'A').get('timeline'), longHistory());
});

test('inconsistent collection counts fail even with a matching checksum', t => {
  const h = new History(fixture(t), 'A');
  h.set('timeline', longHistory());
  const { checksum, ...manifest } = JSON.parse(fs.readFileSync(h.timeline.file));
  manifest.blocks.audit.pop();
  const digest = require('node:crypto').createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  assert.throws(() => h.timeline.decode({ ...manifest, checksum: digest }), /Incomplete timeline/);
});
