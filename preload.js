const { contextBridge, ipcRenderer } = require('electron');

// A renderer opened for an earlier account must never submit its old form
// against the new profile, even when both accounts use the same issue ids.
const version = ipcRenderer.invoke('profile:version');
const scoped = async (channel, ...args) => {
  const context =
    location.pathname.endsWith('/settings.html') && channel.startsWith('kanban:')
      ? await ipcRenderer.invoke('profile:version')
      : await version;
  return ipcRenderer.invoke(channel, context, ...args);
};
contextBridge.exposeInMainWorld('api', {
  // settings
  recovery: () => ipcRenderer.invoke('recovery:list'),
  recover: (version, item) => ipcRenderer.invoke('recovery:resolve', version, item),
  getSettings: () => ipcRenderer.invoke('config:get'),
  getEditableSettings: () => ipcRenderer.invoke('config:getEditable'),
  setSettings: (patch, secrets) => ipcRenderer.invoke('config:set', patch, secrets),
  testDraft: (kind, input) => ipcRenderer.invoke('config:testDraft', kind, input),
  closeReview: () => ipcRenderer.invoke('review:close'),

  // credentials
  getCredStatus: () => ipcRenderer.invoke('creds:status'),

  // jira / tempo / calendar
  testJira: (options) => ipcRenderer.invoke('jira:test', options),
  testTempo: (options) => ipcRenderer.invoke('tempo:test', options),
  testCalendar: (options) => ipcRenderer.invoke('calendar:test', options),
  listCalendarActivities: (range) => scoped('calendar:list', range),
  getBoardConfig: (boardId) => scoped('kanban:getBoardConfig', boardId),
  getBoardIssues: (boardId, opts) => scoped('kanban:getBoardIssues', boardId, opts),
  listIssues: (opts) => scoped('jira:issues', opts),
  searchProjects: (opts) => scoped('jira:projects', opts),
  listProjectIssues: (opts) => scoped('jira:projectIssues', opts),
  getCreateIssueTypes: (projectKey) => scoped('jira:createIssueTypes', projectKey),
  issueTimeDrafts: () => scoped('issueTime:list'),
  logIssueTime: (id, time) => scoped('issueTime:log', id, time),
  createIssue: (payload) => scoped('jira:createIssue', payload),
  listMyJiraFilters: () => ipcRenderer.invoke('jira:myFilters'),
  getJiraFilter: (id) => ipcRenderer.invoke('jira:getFilter', id),
  testJql: (jql) => ipcRenderer.invoke('jira:testJql', jql),
  createWorklog: (payload, promptId) => scoped('worklog:create', payload, promptId),
  editingPrompt: (id, editing) => ipcRenderer.send('nag:editing', id, editing),
  onPromptWorklog: (cb) => ipcRenderer.on('prompt-worklog', () => cb()),
  updateWorklog: (payload) => scoped('worklog:update', payload),
  deleteWorklog: (worklogId) => scoped('worklog:delete', worklogId),
  busyTime: (date, count, clockOut) => scoped('worklog:busyTime', date, count, clockOut),
  listWorklogs: (range) => scoped('worklog:list', range),
  listStagedTimesheetDrafts: () => scoped('timesheetDrafts:list'),
  updateStagedTimesheetDraft: (id, patch) => scoped('timesheetDrafts:update', id, patch),
  dismissStagedTimesheetDrafts: (ids) => scoped('timesheetDrafts:dismiss', ids),
  acceptStagedTimesheetDrafts: (input) => scoped('timesheetDrafts:accept', input),

  // unified time review; approval is confirmed by a native main-process dialog
  openCheckpointReview: () => scoped('checkpoint:open'),
  loadReviewBuffer: () => scoped('checkpoint:buffer'),
  saveReviewBuffer: entries => scoped('checkpoint:buffer', entries),
  listCheckpointIntervals: (options) => scoped('checkpoint:list', options),
  updateCheckpointIntervals: (edits) => scoped('checkpoint:update', edits),
  discardCheckpointIntervals: (ids) => scoped('checkpoint:discard', ids),
  approveCheckpointIntervals: (ids) => scoped('checkpoint:approve', ids),
  reconcileCheckpointInterval: (id) => scoped('checkpoint:reconcile', id),

  onReviewSourcesChanged: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('review-sources-changed', listener);
    return () => ipcRenderer.removeListener('review-sources-changed', listener);
  },

  // favorites
  getFavorites: () => scoped('favorites:get'),
  toggleFavoriteProject: (key) => scoped('favorites:toggleProject', key),
  toggleFavoriteIssue: (id) => scoped('favorites:toggleIssue', id),

  // ui
  openSettings: () => ipcRenderer.invoke('ui:openSettings'),
  openLog: () => ipcRenderer.invoke('ui:openLog'),
  openTimesheet: () => ipcRenderer.invoke('ui:openTimesheet'),
  openKanban: () => ipcRenderer.invoke('ui:openKanban'),
  closeWindow: () => ipcRenderer.invoke('ui:close'),
  snooze: () => ipcRenderer.invoke('ui:snooze'),
  openExternal: (url) => ipcRenderer.invoke('ui:openExternal', url),

  // reminder / day-progress
  getReminderStatus: () => ipcRenderer.invoke('reminder:status'),
  testReminder: () => ipcRenderer.invoke('reminder:test'),
  getDiagnostics: () => ipcRenderer.invoke('diagnostics:get'),
  onReminderTick: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('reminder:tick', listener);
    return () => ipcRenderer.removeListener('reminder:tick', listener);
  },

  // nag window controls (used by renderer/nag.js)
  checkInNow: () => ipcRenderer.invoke('reminder:test'),
  localPrompt: (id) => ipcRenderer.invoke('nag:local', id),
  refreshPrompt: (id) => ipcRenderer.invoke('nag:refresh', id),
  promptPage: (id, offset, searchAll) => ipcRenderer.invoke('nag:page', id, offset, searchAll),
  promptAction: (id, action, key) => ipcRenderer.invoke('nag:action', id, action, key),
  undoTimeline: id => scoped('timeline:undo',id),

  getPetAppearance: () => ipcRenderer.invoke('pet:getAppearance'),
  renamePet: name => ipcRenderer.invoke('pet:rename', name),
  importPetAppearance: name => ipcRenderer.invoke('pet:importAppearance', name),
  resetPetAppearance: () => ipcRenderer.invoke('pet:resetAppearance'),
  onPetAppearanceChanged: cb => {
    const listener = (_event, appearance) => cb(appearance);
    ipcRenderer.on('pet:appearanceChanged', listener);
    return () => ipcRenderer.removeListener('pet:appearanceChanged', listener);
  },
  // persistent desktop pet
  onPetOffset: (cb) => ipcRenderer.on("pet:offset", (_event, offset) => cb(offset)),
  petLogCalendarActivity: (activity, issueId, promptId) =>
    ipcRenderer.invoke('pet:logCalendarActivity', activity, issueId, promptId),
  petPicker: (preview) => ipcRenderer.invoke('pet:picker', preview),
  sizePromptDrawer: (id, height) => ipcRenderer.send('nag:drawer', id, height),
  pinPrompt: (id) => ipcRenderer.send('nag:pin', id),
  onPromptMode: (cb) => ipcRenderer.on('nag:mode', (_event, kind) => cb(kind)),
  petSetInteractive: (interactive) => ipcRenderer.send('pet:setInteractive', !!interactive),
  petDragBy: (dx, dy) => ipcRenderer.send('pet:dragBy', { dx, dy }),

  // clock-in/out — see main.js for the exact persisted shape
  getClock: () => scoped('clock:get'),
  startClock: (payload) => scoped('clock:start', payload),
  stopClock: startedAt => scoped('clock:stop',startedAt),
  clockOut: payload => scoped('clock:out',payload),

  // events (main -> renderer)
  onFocusComposer: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('focus-composer', listener);
    return () => ipcRenderer.removeListener('focus-composer', listener);
  },
  onTrayClockAction: (cb) => {
    const listener = (_e, action) => cb(action);
    ipcRenderer.on('tray-clock-action', listener);
    return () => ipcRenderer.removeListener('tray-clock-action', listener);
  },
  onDeepLink: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('deep-link', listener);
    return () => ipcRenderer.removeListener('deep-link', listener);
  },
  onCalendarDraft: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('calendar-draft', listener);
    return () => ipcRenderer.removeListener('calendar-draft', listener);
  },
  onStagedTimesheetDraftsChanged: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('staged-drafts-changed', listener);
    return () => ipcRenderer.removeListener('staged-drafts-changed', listener);
  },
  onStagedTimesheetDraftsProgress: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('staged-drafts-progress', listener);
    return () => ipcRenderer.removeListener('staged-drafts-progress', listener);
  }
});
