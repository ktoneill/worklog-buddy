'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const {
  resolveStableUserDataPath,
  inspectUserDataMigration
} = require('../src/userDataMigration');

test('packaged and development builds resolve the same stable user-data directory', () => {
  const appData = path.join(path.sep, 'Users', 'test', 'Library', 'Application Support');
  assert.equal(
    resolveStableUserDataPath(appData),
    path.join(appData, 'worklog-buddy')
  );
});

test('synthetic migration plans never overwrite an existing destination', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'worklog-buddy-migration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const legacy = path.join(root, 'legacy');
  const current = path.join(root, 'current');
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy, 'settings.json'), '{"synthetic":true}');

  assert.equal(inspectUserDataMigration({ legacyDir: legacy, currentDir: current }).action, 'backup-then-copy');
  fs.mkdirSync(current);
  fs.writeFileSync(path.join(current, 'settings.json'), '{"keep":true}');
  const plan = inspectUserDataMigration({ legacyDir: legacy, currentDir: current });
  assert.equal(plan.action, 'manual-merge-do-not-overwrite');
  assert.equal(plan.backupRequiredBeforeMutation, true);
  assert.equal(fs.readFileSync(path.join(current, 'settings.json'), 'utf8'), '{"keep":true}');
});

test('an identical legacy/current path uses the existing data in place', () => {
  const fakeFs = { existsSync: () => true };
  const plan = inspectUserDataMigration({
    legacyDir: '/tmp/worklog-buddy-fixture',
    currentDir: '/tmp/worklog-buddy-fixture',
    fsImpl: fakeFs
  });
  assert.equal(plan.samePath, true);
  assert.equal(plan.action, 'use-existing-in-place');
});
