// Persistent settings + secure credential storage.
// Non-secret settings live in electron-store (JSON on disk).
// Secrets (API tokens and published-calendar URLs) live in the OS keychain
// via keytar. Published ICS URLs are bearer credentials and must never be
// written to the JSON settings file.

const Store = require('electron-store');
const keytar = require('keytar');
const calendarConversions = require('./calendarConversions');
const timesheetDrafts = require('./timesheetDrafts');
const submissionReceipts = require('./submissionReceipts');

const SERVICE = 'worklog-buddy';

const {History,identity,migrate,requireIdentity} = require('./history');
const root = require('electron').app.getPath('userData');
migrate(root);

const defaults = {
  jiraBaseUrl: '',          // e.g. https://your-org.atlassian.net
  jiraEmail: '',            // Atlassian account email
  tempoBaseUrl: 'https://api.tempo.io', // Tempo Cloud default
  // Legacy single-JQL setting. Still honored when `jqlQueries` is empty so
  // existing installs keep working during upgrade.
  jql: 'assignee = currentUser() AND sprint in openSprints() ORDER BY updated DESC',
  // Ordered list of chained Jira queries. Issues shown in the popover are
  // the UNION of all enabled entries, deduped by issue id. Each entry:
  //   { id, name, jql, filterId?, enabled }
  // `filterId` is present when the query was imported from a Jira saved
  // filter; `jql` is always the effective query string used at fetch time
  // (cached from the filter on import or typed by the user).
  jqlQueries: [],
  reminderMinutes: 60,      // how often to prompt
  maxDailyHours: 8,
  maxWeeklyHours: 40,
  dailyTargetHours: 8,      // confirmed Tempo hours that complete a working day
  defaultLogMinutes: 60,    // default worklog duration suggested in UI
  remindersEnabled: true,
  autoOpenOnReminder: true, // new profiles start with the one-click picker
  reminderNotification: false, // if true, also post a system toast (off by default — toasts queue up under macOS DND/Focus)
  // Unanswered prompts defer without recording time.
  nagAutoDismissSeconds: 120,
  nagExpandSeconds: 3,
  nagEmergencySnoozeMinutes: 10,
  launchAtLogin: false,
  accountId: '',            // cached Atlassian accountId (fetched from /myself)
  lastDisplayName: '',
  // Remembered size of the main app window (user can resize it).
  logWindowSize: { width: 480, height: 580 },
  nagWindowSize: { width: 360, height: 330 },
  // Tempo is a persistent, dismissible desktop pet. Position is stored in
  // display coordinates and clamped back onto an available screen at launch.
  petVisible: true,
  petPosition: null,
  // Issue-list filters applied in the log-work popup. Starred issues always
  // bypass these filters so favorites remain reachable.
  issueFilters: {
    // Jira status categories to INCLUDE. Keys correspond to
    // statusCategory.key from the Jira REST API: 'new' (To Do),
    // 'indeterminate' (In Progress), 'done' (Done), 'undefined' (No category).
    // Default hides 'done'.
    statusCategories: ['new', 'indeterminate', 'undefined']
  },
  kanbanBoardId: '',         // Jira board ID for Kanban view
  // Working hours: reminders only fire between these hours (24h, local time).
  // Set workingHoursEnabled=false to disable the gate entirely.
  workingHoursEnabled: true,
  workingHoursStart: 9,      // hour (0-23), default 9 AM
  workingHoursEnd: 18,       // hour (0-23), default 6 PM
  // Days of the week on which reminders are active (0=Sun, 1=Mon, …, 6=Sat).
  // Default: Monday–Friday.
  workingDays: [1, 2, 3, 4, 5],
  // Idle detection: pause the reminder clock when the system has been idle
  // for this many minutes. 0 disables idle detection.
  idleThresholdMinutes: 5,
  // Demo mode uses local sample Jira / Tempo data and bypasses API tokens.
  // Useful for user-guide screenshots, demos, and onboarding.
  demoMode: false,
  // Native shell integration.
  themePreference: 'system', // 'system' | 'light' | 'dark'
  rendererSandboxEnabled: true,
  globalShortcutsEnabled: false,
  // Calendar content shared with automation/LLM consumers. The published ICS
  // URL itself is stored separately in the OS keychain.
  calendarIncludePeople: false,
  calendarIncludeBody: false,
  shortcuts: {
    checkIn: 'CommandOrControl+Shift+J',
    openLog: 'CommandOrControl+Shift+L',
    openTimesheet: 'CommandOrControl+Shift+T',
    snooze: 'CommandOrControl+Shift+S',
    clockToggle: 'CommandOrControl+Shift+K'
  },
  jiraAuthMode: 'pat',  // 'pat' today; OAuth is a forward-compatible setting.
  tempoAuthMode: 'token'
};

const prefs = new Store({ name: 'settings', defaults: { ...defaults, historyVersion: 1 } });
let settings = { ...defaults };
const saved = prefs.store;
for (const key of Object.keys(defaults)) settings[key] = saved[key] ?? defaults[key];
let store = new History(root, identity(settings));
let generation = 0;
function getSettings() {
  return structuredClone(settings);
}
function context() {
  return generation;
}
function assertContext(expected) {
  if (expected !== generation) throw Error('The account changed. Reopen this view and try again.');
}

// Normalize a single chained-query entry coming from the UI. Missing/garbage
// fields are replaced with safe defaults; extras are dropped. Returns null
// for unusable entries (no JQL AND no filter id).
function _sanitizeQueryEntry(q, idx = 0) {
  if (!q || typeof q !== 'object') return null;
  const jql = String(q.jql || '').trim();
  const filterId = q.filterId != null ? String(q.filterId).replace(/[^0-9]/g, '') : '';
  if (!jql && !filterId) return null;
  let id = String(q.id || '').trim();
  if (!id) id = `q_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    name: String(q.name || '').trim() || (filterId ? `Filter ${filterId}` : 'Query'),
    jql,
    filterId: filterId || undefined,
    enabled: q.enabled === false ? false : true
  };
}

function _sanitizeQueries(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  list.forEach((q, idx) => {
    const norm = _sanitizeQueryEntry(q, idx);
    if (!norm) return;
    // Dedupe ids so the array stays a valid keyed list.
    while (seen.has(norm.id)) norm.id = `${norm.id}_${idx}`;
    seen.add(norm.id);
    out.push(norm);
  });
  return out;
}

function setSettings(patch, credentialSlots) {
  const next = getSettings();
  const put = (k, v) => {
    next[k] = v;
  };
  if (['jiraBaseUrl', 'jiraEmail'].some((k) => patch?.[k] !== undefined && patch[k] !== next[k])) {
    next.accountId = '';
    next.lastDisplayName = '';
  }
  for (const [k, v] of Object.entries(patch || {})) {
    if (!Object.hasOwn(defaults, k)) continue;
    if (k === 'nagExpandSeconds') {
      if (Number.isInteger(v) && v >= 0 && v <= 3600) put(k, v);
    } else if (k === 'jqlQueries') {
      put(k, _sanitizeQueries(v));
    } else if (k === 'shortcuts') {
      put(k, _sanitizeShortcuts(v));
    } else if (k === 'themePreference') {
      put(k, ['system', 'light', 'dark'].includes(v) ? v : 'system');
    } else if (k === 'jiraAuthMode') {
      put(k, v === 'oauth' ? 'oauth' : 'pat');
    } else if (k === 'tempoAuthMode') {
      put(k, v === 'oauth' ? 'oauth' : 'token');
    } else {
      put(k, v);
    }
  }
  const changed = identity(next) !== identity(settings);
  const invalidate =
    changed ||
    ['jiraEmail', 'jiraBaseUrl', 'tempoBaseUrl', 'accountId', 'demoMode'].some(
      (k) => next[k] !== settings[k]
    );
  prefs.store = { ...prefs.store, ...next, ...(credentialSlots ? {credentialSlots} : {}), historyVersion: 1 };
  settings = next;
  if (invalidate) generation++;
  if (changed) store = new History(root, identity(next));
  for (const k of ['favoriteProjects', 'favoriteIssues'])
    if (Array.isArray(patch?.[k])) store.set(k, patch[k]);
  return getSettings();
}

function _sanitizeShortcuts(value) {
  const current = getSettings().shortcuts || defaults.shortcuts;
  const incoming = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const key of Object.keys(defaults.shortcuts)) {
    out[key] = String(incoming[key] || current[key] || defaults.shortcuts[key]).trim();
  }
  return out;
}

/**
 * Effective chain of queries to run, in order. If `jqlQueries` is empty,
 * falls back to the legacy single-JQL setting so existing installs keep
 * returning results. Disabled entries are filtered out.
 */
function getEffectiveQueries() {
  const s = getSettings();
  const list = Array.isArray(s.jqlQueries) ? s.jqlQueries : [];
  const enabled = list.filter((q) => q && q.enabled !== false && (q.jql || '').trim());
  if (enabled.length > 0) return enabled;
  const legacy = (s.jql || '').trim();
  if (legacy) {
    return [{ id: '__legacy__', name: 'Default', jql: legacy, enabled: true }];
  }
  return [];
}

// --- credentials ---

// Tokens pasted from the clipboard commonly arrive with a stray leading/trailing
// newline or space, which silently breaks Bearer/Basic auth. Always normalize.
function cleanToken(t) {
  if (t == null) return '';
  // Strip all whitespace (incl. embedded — a real token never has any)
  return String(t).replace(/\s+/g, '');
}

const credentials = require('./credentialSlots').credentialSlots(keytar, SERVICE, saved.credentialSlots);
const getJiraToken = async () => cleanToken(await credentials.read('JiraToken'));
const getTempoToken = async () => cleanToken(await credentials.read('TempoToken'));
const getCalendarIcsUrl = async () => (await credentials.read('CalendarIcsUrl')).trim();
function saveConnections(patch, updates) {
  return credentials.save(updates, credentialSlots => setSettings(patch, credentialSlots));
}

async function credentialStatus() {
  const [jira, tempo, calendarIcsUrl] = await Promise.all([
    getJiraToken(),
    getTempoToken(),
    getCalendarIcsUrl()
  ]);
  return {
    hasJiraToken: !!jira,
    hasTempoToken: !!tempo,
    hasCalendarIcsUrl: !!calendarIcsUrl
  };
}

// --- favorites ---

function _toggle(list, value) {
  const arr = Array.isArray(list) ? list.slice() : [];
  const idx = arr.indexOf(value);
  if (idx >= 0) arr.splice(idx, 1);
  else arr.push(value);
  return arr;
}

function getFavorites() {
  return {
    projects: store.get('favoriteProjects') || [],
    issues: (store.get('favoriteIssues') || []).map(String)
  };
}

function toggleFavoriteProject(key) {
  requireIdentity(settings);
  const k = String(key || '').trim();
  if (!k) return getFavorites();
  const next = _toggle(store.get('favoriteProjects') || [], k);
  store.set('favoriteProjects', next);
  return getFavorites();
}

function toggleFavoriteIssue(id) {
  requireIdentity(settings);
  const i = String(id || '').trim();
  if (!i) return getFavorites();
  const next = _toggle((store.get('favoriteIssues') || []).map(String), i);
  store.set('favoriteIssues', next);
  return getFavorites();
}

function getCalendarConversions() {
  // Internal dynamic key rather than a Settings default: this keeps the
  // renderer-editable configuration projection clean while preserving the
  // local link between a calendar occurrence and its created Tempo worklog.
  const normalized = calendarConversions.normalize(store.get('calendarConversions'));
  if (JSON.stringify(normalized) !== JSON.stringify(store.get('calendarConversions') || [])) {
    store.set('calendarConversions', normalized);
  }
  return normalized;
}

function getConvertedCalendarSourceIds() {
  return calendarConversions.convertedSourceIds(getCalendarConversions());
}

function recordCalendarConversion({ sourceId, worklogId, date } = {}) {
  const next = calendarConversions.record(getCalendarConversions(), {
    sourceId,
    worklogId,
    date
  });
  store.set('calendarConversions', next);
  return next;
}

function removeCalendarConversionForWorklog(worklogId) {
  const next = calendarConversions.removeForWorklog(
    getCalendarConversions(),
    worklogId
  );
  store.set('calendarConversions', next);
  return next;
}

// --- staged timesheet drafts ---
//
// These are local, reviewable proposals. MCP may add/update them, but only an
// explicit action in the Timesheet renderer may create the corresponding
// Tempo worklogs.
function getStagedTimesheetDrafts() {
  const stored = store.get('stagedTimesheetDrafts');
  const normalized = timesheetDrafts.normalizeStoredDrafts(stored);
  if (JSON.stringify(normalized) !== JSON.stringify(stored || [])) {
    store.set('stagedTimesheetDrafts', normalized);
  }
  return normalized;
}

function stageTimesheetDrafts(input) {
  requireIdentity(settings);
  const result = timesheetDrafts.stageBatch(
    getStagedTimesheetDrafts(),
    input
  );
  store.set('stagedTimesheetDrafts', result.drafts);
  return result;
}

function updateStagedTimesheetDraft(id, patch, options = {}) {
  const result = timesheetDrafts.updateDraft(
    getStagedTimesheetDrafts(),
    id,
    patch,
    options
  );
  store.set('stagedTimesheetDrafts', result.drafts);
  return result.draft;
}

function removeStagedTimesheetDrafts(ids) {
  const result = timesheetDrafts.removeDrafts(
    getStagedTimesheetDrafts(),
    ids
  );
  store.set('stagedTimesheetDrafts', result.drafts);
  return result;
}

function getWorklogSubmissionReceipt(id) {
  return submissionReceipts.find(store.get('worklogSubmissionReceipts'), id);
}

function recordWorklogSubmissionReceipt(receipt) {
  const next = submissionReceipts.record(
    store.get('worklogSubmissionReceipts'),
    receipt
  );
  store.set('worklogSubmissionReceipts', next);
  return next.at(-1);
}

// All fields that can change together during a check-in share one atomic commit.
// Older split collections are read only until the first timeline transaction.
const timeline = require('./timeline');
function state() {
  let snapshot = store.load('timeline', null);
  if (!snapshot) {
    snapshot = timeline.initialize(
      store.get('activityCaptures', []),
      store.get('checkpointReviewRows', []),
      store.get('activeClock', null),
      settings
    );
    store.index('timeline', snapshot);
  }
  const point = snapshot.activityCaptures.at(-1);
  const since =
    snapshot.paused?.at ||
    snapshot.activeClock?.startedAt ||
    (point && !point.closed && !point.stopAt && point.capturedAt);
  if (since && new Date(since).toDateString() !== new Date().toDateString()) {
    snapshot = timeline.transition(snapshot, { type: 'rollover' }, settings);
    store.set('timeline', snapshot);
  }
  return snapshot;
}
function changeTimeline(action) {
  if (action.type !== 'warning') requireIdentity(settings);
  const previous = state();
  const next = timeline.transition(previous, action, settings);
  if (next !== previous) store.set('timeline', next);
  return next;
}
function getActiveClock() {
  const clock = structuredClone(state().activeClock);
  if (clock && store.clockNeedsReview) clock.needsBreakReview = true;
  return clock;
}
function getActivityCaptures() {
  return structuredClone(state().activityCaptures);
}
function saveActivityCapture(issue, scope) {
  return changeTimeline({ type: 'capture', issue, scope }).activityCaptures.at(-1);
}
function getCheckpointReviewRows() {
  return structuredClone(state().checkpointReviewRows);
}
function setCheckpointReviewRows(rows, replay = false) {
  const current = state();
  const keepUndo = replay && !rows.some((r) => r.state === 'submitting');
  store.set('timeline', {
    ...current,
    checkpointReviewRows: rows,
    undo: keepUndo ? current.undo : null
  });
  return rows;
}
function timelineStatus() {
  const { paused, finishedUntil, undo } = state();
  return {
    paused: !!paused,
    finishedUntil,
    undoId: undo && new Date(undo.at).toDateString() === new Date().toDateString() ? undo.id : null
  };
}
function activeTopic() {
  state();
  const topic = store.topic;
  if (!topic) return null;
  const cached = store.load('promptCache', null)?.issues?.find((i) => String(i.id) === topic.id);
  if (!require('./activityCaptures').allowed(cached || topic, settings.issueFilters)) return null;
  return structuredClone(topic);
}

module.exports = {
  context,
  assertContext,
  pendingRow(id) {
    state();
    return store.pendingRow(id);
  },
  activeTopic,
  changeTimeline,
  timelineStatus,
  invalidateUndo() {
    const snapshot = state();
    if (snapshot.undo) store.set('timeline', { ...snapshot, undo: null });
  },
  issueTimeDrafts: () => store.get('issueTimeDrafts', []),
  saveIssueTimeDrafts: rows => store.set('issueTimeDrafts', rows),
  getAttempts: () => store.get('attempts', []),
  saveAttempts: (rows) => store.set('attempts', rows),
  invalidateWorklog(id, deleted) {
    store.set(
      'worklogSubmissionReceipts',
      store.get('worklogSubmissionReceipts', []).filter((r) => String(r.worklogId) !== String(id))
    );
    if (deleted) removeCalendarConversionForWorklog(id);
  },
  reviewVersion: () => generation + '/' + store.reviewVersion,
  reviewBuffer: () => store.get('reviewBuffer', []),
  saveReviewBuffer: entries => store.set('reviewBuffer', entries),
  lastReviewOffer: () => store.load('lastReviewOffer', ''),
  recordReviewOffer: day => store.set('lastReviewOffer', day),
  legacyRecords() {
    requireIdentity(settings);
    if (settings.demoMode || process.env.WORKLOG_BUDDY_DEMO === '1') return [];
    return require('./historyRecovery').unassigned(root, settings);
  },
  restoreRecord({collection,index,confirm}) {
    requireIdentity(settings);
    if (settings.demoMode || process.env.WORKLOG_BUDDY_DEMO === '1') throw Error('Exit demo mode first.');
    const result = require('./historyRecovery').assign(root, {
      collection,index,confirm,owner:settings
    },true);
    store = new History(root,identity(settings));
    generation++;
    return result;
  },
  migrationNotice: () => prefs.get('migrationNotice'),
  acknowledgeMigration: () => prefs.set('migrationNotice', true),
  reservations: () => structuredClone(timeline.reservations(state())),
  getCheckpointReviewRows,
  setCheckpointReviewRows,
  saveCheckpointRow(row) {
    state();
    store.saveCheckpointRow(row);
  },
  getActivityCaptures,
  saveActivityCapture,
  readPromptCache: (key) => {
    const cache = store.get('promptCache');
    return cache?.key === key ? cache.issues : [];
  },
  savePromptCache: (key, issues) => store.set('promptCache', { key, issues }),
  getSettings,
  setSettings,
  getEffectiveQueries,
  getJiraToken,
  getTempoToken,
  getCalendarIcsUrl,
  credentialStatus,
  saveConnections,
  getFavorites,
  toggleFavoriteProject,
  toggleFavoriteIssue,
  getCalendarConversions,
  getConvertedCalendarSourceIds,
  recordCalendarConversion,
  removeCalendarConversionForWorklog,
  getStagedTimesheetDrafts,
  stageTimesheetDrafts,
  updateStagedTimesheetDraft,
  removeStagedTimesheetDrafts,
  getWorklogSubmissionReceipt,
  recordWorklogSubmissionReceipt,
  getActiveClock
};
