'use strict';

const fs = require('fs');
const path = require('path');

const USER_DATA_DIRECTORY_NAME = 'worklog-buddy';

function resolveStableUserDataPath(appDataPath) {
  const root = String(appDataPath || '').trim();
  if (!root) throw new Error('appData path is required.');
  return path.join(root, USER_DATA_DIRECTORY_NAME);
}

function inspectUserDataMigration({ legacyDir, currentDir, fsImpl = fs } = {}) {
  const legacy = path.resolve(String(legacyDir || ''));
  const current = path.resolve(String(currentDir || ''));
  const samePath = legacy === current;
  const legacyExists = fsImpl.existsSync(legacy);
  const currentExists = fsImpl.existsSync(current);
  let action = 'fresh-install';
  if (samePath) action = 'use-existing-in-place';
  else if (legacyExists && !currentExists) action = 'backup-then-copy';
  else if (legacyExists && currentExists) action = 'manual-merge-do-not-overwrite';
  else if (currentExists) action = 'use-current';
  return {
    legacyDir: legacy,
    currentDir: current,
    samePath,
    legacyExists,
    currentExists,
    action,
    backupRequiredBeforeMutation: legacyExists || currentExists
  };
}

module.exports = {
  USER_DATA_DIRECTORY_NAME,
  resolveStableUserDataPath,
  inspectUserDataMigration
};
