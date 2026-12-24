// Offline recovery for rows whose origin predated account scoping.
// Never reads credentials, contacts Jira, or submits work.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { History, identity, keys } = require('./history');

function signatureFor(collection, index, row) {
  return createHash('sha256')
    .update(JSON.stringify([collection, index, row]))
    .digest('hex');
}
function assign(root, selection, apply = false) {
  const { collection, index, owner } = selection;
  if (!keys.includes(collection) || collection === 'promptCache')
    throw Error('Choose a history collection. Cached suggestions are rebuilt.');
  const settings = JSON.parse(fs.readFileSync(path.join(root, 'settings.json')));
  if (
    settings.historyVersion !== 1 ||
    !owner?.accountId ||
    !owner.jiraBaseUrl ||
    typeof owner.demoMode !== 'boolean' ||
    identity(settings) !== identity(owner) ||
    process.env.WORKLOG_BUDDY_DEMO === '1'
  )
    throw Error('Select the intended account in Worklog Buddy, then quit it before recovery.');
  const file = path.join(root, 'history-v1', 'unassigned', collection + '.json');
  const original = JSON.parse(fs.readFileSync(file));
  const source = collection === 'activeClock' ? [original] : original;
  if (!Array.isArray(source) || !Number.isSafeInteger(index) || index < 0 || !source[index])
    throw Error('Unknown record.');
  const row = source[index];
  const author = row.approvedPayload?.authorAccountId;
  if (author && author !== JSON.parse(identity(settings))[2])
    throw Error('The approved author belongs to another account.');
  const signature = signatureFor(collection, index, row);
  const target = new History(root, identity(settings));
  const marker = path.join(path.dirname(file), signature + '.owner');
  const ownerId = path.basename(target.dir);
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') !== ownerId)
    throw Error('Already assigned elsewhere.');
  const single = collection === 'activeClock';
  const timeline = target.get('timeline', null);
  const combined = timeline && Object.hasOwn(timeline, collection);
  const entries = combined ? timeline[collection] : target.get(collection, single ? null : []);
  function save(value) {
    if (!combined) return target.set(collection, value);

    const next = require('./timeline').initialize(
      collection === 'activityCaptures' ? value : timeline.activityCaptures,
      collection === 'checkpointReviewRows' ? value : timeline.checkpointReviewRows,
      collection === 'activeClock' ? value : null,
      settings
    );
    target.set('timeline', {
      ...timeline,
      activityCaptures: next.activityCaptures,
      checkpointReviewRows: next.checkpointReviewRows,
      undo: null,
      ...(single ? { activeClock: value } : {})
    });
  }
  const same = (r) =>
    collection === 'stagedTimesheetDrafts'
      ? r.batchId === row.batchId && r.clientDraftId === row.clientDraftId
      : typeof r === 'string'
        ? r === row
        : (r.id || r.sourceId) === (row.id || row.sourceId);
  const existing = single ? entries : entries.find(same);
  if (existing && JSON.stringify(existing) !== JSON.stringify(row))
    throw Error('Conflicting identity. Keep both originals for manual review.');
  if (!apply) return signature;
  if (selection.confirm !== signature)
    throw Error('Review the source record and confirm the dry-run fingerprint.');
  if (
    !existing &&
    combined &&
    (timeline.activeClock || timeline.paused || require('./timeline').active(timeline))
  )
    throw Error('Finish the current session before recovering timeline records.');
  if (
    !existing &&
    single &&
    timeline?.activityCaptures.length &&
    Date.parse(timeline.activityCaptures.at(-1).capturedAt) >= Number(row.startedAt)
  )
    throw Error(
      'This timer predates newer activity. Review the original separately to avoid replacing your timeline.'
    );
  if (!fs.existsSync(marker)) {
    fs.writeFileSync(marker + '.pending', '', { mode: 0o600 });
    fs.writeFileSync(marker, ownerId, { flag: 'wx', mode: 0o600, flush: true });
  }
  if (existing) {
    fs.rmSync(marker + '.pending', { force: true });
    return 'Already present';
  }
  if (single) save(row);
  else {
    entries.push(row);
    if (collection === 'activityCaptures')
      entries.sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
    save(entries);
  }
  fs.rmSync(marker + '.pending', { force: true });
  return 'Assigned locally';
}
function unassigned(root, settings) {
  const dir = path.join(root, 'history-v1', 'unassigned');
  const owner = settings;
  const ownerId = path.basename(new History(root, identity(owner)).dir);
  const available = [];
  for (const collection of keys) {
    if (collection === 'promptCache') continue;
    const file = path.join(dir, collection + '.json');
    if (!fs.existsSync(file)) continue;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rows = collection === 'activeClock' ? [value] : value;
    if (!Array.isArray(rows)) continue;
    rows.forEach((row, index) => {
      if (!row) return;
      const confirm = signatureFor(collection, index, row);
      const marker = path.join(dir, confirm + '.owner');
      if (
        fs.existsSync(marker) &&
        (!fs.existsSync(marker + '.pending') || fs.readFileSync(marker, 'utf8') !== ownerId)
      )
        return;
      if (
        row.approvedPayload?.authorAccountId &&
        row.approvedPayload.authorAccountId !== owner.accountId
      )
        return;
      const label =
        typeof row === 'object'
          ? [
              row.issueKey || row.issueId,
              row.startDate ||
                row.date ||
                row.capturedAt ||
                (row.startedAt && new Date(row.startedAt).toLocaleString()),
              row.startTime,
              row.description || row.issueSummary,
              row.state,
              row.worklogId || row.id
            ]
              .filter(Boolean)
              .join(' · ')
          : String(row);
      available.push({ collection, index, confirm, label: label || 'Record ' + (index + 1) });
    });
  }
  return available;
}
module.exports = { assign, unassigned };
