'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { withDemoSettings } = require('./demoData');
const { currentTopic } = require('./activityCaptures');

const { TimelineStorage } = require('./timelineStorage');

const keys = [
  'activityCaptures',
  'checkpointReviewRows',
  'activeClock',
  'stagedTimesheetDrafts',
  'favoriteProjects',
  'favoriteIssues',
  'calendarConversions',
  'worklogSubmissionReceipts',
  'promptCache'
];
function requireIdentity(settings) {
  if (!withDemoSettings(settings).accountId)
    throw Error('Jira is still identifying your account. Check the connection in Settings and try again.');
}
function identity(settings) {
  const s = withDemoSettings(settings);
  return JSON.stringify([
    !!s.demoMode,
    String(s.jiraBaseUrl || '')
      .trim()
      .replace(/\/+$/, ''),
    s.accountId || '',
    s.accountId
      ? ''
      : String(s.jiraEmail || '')
          .trim()
          .toLowerCase()
  ]);
}
const hash = (value) => createHash('sha256').update(value).digest('hex');
function atomic(file, data) {
  const tmp = file + '.' + randomUUID();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600, flush: true });
  fs.renameSync(tmp, file);
}
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const home = (root, key) => path.join(root, 'history-v1', hash(key));

// Only prompt records carried a trustworthy account key before v1. Never infer
// the ownership of drafts or approvals from the last signed-in account.
function legacyOwner(scope) {
  try {
    const [demoMode, jiraBaseUrl, accountId, jiraEmail] = JSON.parse(scope);
    if (
      typeof demoMode !== 'boolean' ||
      typeof accountId !== 'string' ||
      !accountId.trim() ||
      typeof jiraBaseUrl !== 'string' ||
      !jiraBaseUrl.trim()
    )
      return null;
    const settings = { demoMode, jiraBaseUrl, accountId, jiraEmail };
    const projected = withDemoSettings(settings);
    if (
      projected.demoMode !== demoMode ||
      projected.accountId !== accountId ||
      projected.jiraBaseUrl !== jiraBaseUrl
    )
      return null;
    return identity(settings);
  } catch {
    return null;
  }
}
function migrate(root, checkpoint = () => {}) {
  const file = path.join(root, 'settings.json');
  if (!fs.existsSync(file)) return;
  const raw = fs.readFileSync(file, 'utf8');
  const settings = JSON.parse(raw);
  if (settings.historyVersion === 1) return;
  if (settings.historyVersion != null) throw Error('Unsupported history version');
  const backup = path.join(root, 'settings-before-history-' + hash(raw) + '.json');
  if (!fs.existsSync(backup)) atomic(backup, raw);
  if (fs.readFileSync(backup, 'utf8') !== raw) throw Error('Profile backup mismatch');
  checkpoint('backup');
  const groups = new Map();
  function group(owner) {
    if (!groups.has(owner)) groups.set(owner, {});
    return groups.get(owner);
  }
  for (const key of keys) {
    if (!(key in settings)) continue;
    const value = settings[key];
    if (key === 'activityCaptures' && Array.isArray(value)) {
      for (const row of value) (group(legacyOwner(row?.promptScope))[key] ??= []).push(row);
    } else group(key === 'promptCache' ? legacyOwner(value?.key) : null)[key] = value;
    delete settings[key];
  }
  let count = 0;
  for (const [owner, entries] of groups) {
    const dir = owner ? home(root, owner) : path.join(root, 'history-v1', 'unassigned');
    for (const [key, value] of Object.entries(entries)) {
      const dest = path.join(dir, key + '.json');
      const data = JSON.stringify(value);
      if (!fs.existsSync(dest)) atomic(dest, data);
      // Compare the entire record, including order, identity and unresolved state.
      if (JSON.stringify(read(dest)) !== data) throw Error('History migration conflict: ' + key);
      if (key === 'activityCaptures' && Array.isArray(value)) count += value.length;
    }
  }
  const original = read(backup);
  if (Array.isArray(original.activityCaptures) && original.activityCaptures.length !== count)
    throw Error('Capture count mismatch');
  checkpoint('verified');
  if (fs.readFileSync(file, 'utf8') !== raw) throw Error('Profile changed during migration');
  atomic(file, JSON.stringify({ ...settings, historyVersion: 1 }));
  return backup;
}

// Settings stay independent of history. A timeline commit replaces the clock,
// raw events and drafts together, then refreshes the pending and active indexes.
class History {
  constructor(root, key) {
    this.dir = home(root, key);
    this.timeline = new TimelineStorage(this.dir, atomic);
    this.cache = new Map();
    this.pending = new Map();
  }
  index(key, value) {
    if (key === 'timeline' || key === 'stagedTimesheetDrafts')
      this.reviewVersion = (this.reviewVersion || 0) + 1;
    this.cache.set(key, value);
    if (key === 'timeline' && value) {
      this.index('checkpointReviewRows', value.checkpointReviewRows);
      const timeline = require('./timeline');
      this.topic = timeline.active(value);
      this.clockNeedsReview = Boolean(value.activeClock && timeline.owner(value)?.gapWarning);
    }
    if (key === 'activityCaptures') this.topic = currentTopic(value);
    if (key === 'checkpointReviewRows')
      this.pending = new Map(
        value
          .filter((r) => ['pending', 'submitting', 'uncertain'].includes(r.state))
          .map((r) => [r.id, r])
      );
  }
  load(key, fallback) {
    if (!this.cache.has(key)) {
      const file = path.join(this.dir, key + '.json');
      this.index(key, key === 'timeline' ? this.timeline.load(fallback)
        : fs.existsSync(file) ? read(file) : fallback);
    }
    return this.cache.get(key);
  }
  get(key, fallback) {
    return structuredClone(this.load(key, fallback));
  }
  set(key, value) {
    if (key === 'timeline' && value) return this.index(key, this.timeline.write(value));
    const json = JSON.stringify(value);
    atomic(path.join(this.dir, key + '.json'), json);
    this.index(key, JSON.parse(json));
  }
  delete(key) {
    this.set(key, null);
  }
  latest() {
    this.load('activityCaptures', []);
    return structuredClone(this.topic);
  }
  // Preserve frozen block identities when one approval changes a single row.
  saveCheckpointRow(row) {
    const current = this.load('timeline');
    const rows = current.checkpointReviewRows.slice();
    const index = rows.findIndex(item => item.id === row.id);
    if (index < 0) throw Error('Checkpoint interval not found.');
    rows[index] = { ...row, revision: (rows[index].revision || 0) + 1 };
    this.set('timeline', { ...current, checkpointReviewRows: rows, undo: null });
  }
  pendingRow(id) {
    this.load('checkpointReviewRows', []);
    return structuredClone(this.pending.get(id));
  }
}
module.exports = { requireIdentity, History, identity, migrate, keys };
