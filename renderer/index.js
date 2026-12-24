const $ = (sel) => document.querySelector(sel);

const issuesEl = $('#issues');
const emptyEl = $('#empty');
const filterEl = $('#filter');
const composerEl = $('#composer');
const descriptionEl = $('#description');

const dateEl = $('#date');

const statusEl = $('#status');
const btnLog = $('#btn-log');
const btnClockIn = $('#btn-clockin');
const btnRefresh = $('#btn-refresh');
const btnSettings = $('#btn-settings');
const btnTimesheet = $('#btn-timesheet');
const btnKanban = $('#btn-kanban');
const btnClose = $('#btn-close');
const btnHeaderMore = $('#btn-header-more');
const headerMoreMenu = $('#header-more-menu');
const btnBack = $('#btn-back');
const btnFilters = $('#btn-filters');
const btnFiltersReset = $('#btn-filters-reset');
const headerUserEl = $('#header-user');
const filterPanelEl = $('#filter-panel');
const filterStatusInputs = () => document.querySelectorAll('.filter-status');
const projectHeadingEl = $('#project-heading');
const phKeyEl = $('#ph-key');
const phNameEl = $('#ph-name');
const btnNewIssue = $('#btn-new-issue');
const createModalEl = $('#create-modal');
const createModalBackdropEl = $('#create-modal-backdrop');
const btnCreateClose = $('#btn-create-close');
const btnCreateCancel = $('#btn-create-cancel');
const btnCreateSubmit = $('#btn-create-submit');
const createMsgEl = $('#create-msg');
const newProjectEl = $('#new-project');
const newIssueTypeEl = $('#new-issuetype');
const newSummaryEl = $('#new-summary');
const newDescriptionEl = $('#new-description');

const newDateEl = $('#new-date');
const newWorklogDescEl = $('#new-worklog-desc');
const calendarHintsEl = $('#calendar-hints');
const calendarHintsListEl = $('#calendar-hints-list');
const btnCalendarRefresh = $('#btn-calendar-refresh');
const calendarIssuePickEl = $('#calendar-issue-pick');
const calendarIssuePickTitleEl = $('#calendar-issue-pick-title');
const btnCalendarPickCancel = $('#btn-calendar-pick-cancel');
const logWorkIssueEl = $('#log-work-issue');

// Clock-in / clock-out UI elements
const clockBarEl = $('#clock-bar');
const clockIssueEl = $('#clock-issue');
const clockElapsedEl = $('#clock-elapsed');
const btnClockStop = $('#btn-clock-stop');
const btnClockDiscard = $('#btn-clock-discard');
const clockoutModalEl = $('#clockout-modal');
const clockoutModalBackdropEl = $('#clockout-modal-backdrop');
const btnClockoutClose = $('#btn-clockout-close');
const btnClockoutDiscard = $('#btn-clockout-discard');
const btnClockoutCancel = $('#btn-clockout-cancel');
const btnClockoutSubmit = $('#btn-clockout-submit');
const clockoutIssueEl = $('#clockout-issue');
const clockoutDescEl = $('#clockout-desc');
const clockoutDateEl = $('#clockout-date');

const clockoutMsgEl = $('#clockout-msg');

let allIssues = [];
let selected = null;
let settingsCache = null;
let projectBrowser = false;
let currentView = 'projects'; // 'projects' | 'issues'
let selectedProjectKey = null;
let favoriteProjects = new Set();
let favoriteIssues = new Set();
let calendarConfigured = false;
let calendarActivities = [];
let calendarWorklogs = [];
let pendingCalendarDraft = null;
let activeCalendarDraft = null;
let logWorkIssuePicker = null;
const FAVORITES_KEY = '__favorites__';

// --- clock-in/out state ---
// Mirror of main process state ({ issueId, issueKey, issueSummary, projectKey,
// startedAt }) populated from the reminder:tick payload and the boot snapshot.
let activeClock = null;
let clockoutSelectedIssue = null;
let clockoutIssuePicker = null;
// 1s local interval for keeping the elapsed pill ticking smoothly between
// IPC ticks (which can be skipped while the window is hidden).
let clockUiTimer = null;
// Set when the tray context menu opens the popover specifically to start a
// clock. The next issue pick starts the timer immediately.
let trayClockMode = null;

const SNOOZE_INCREMENT_MS = 15 * 60 * 1000;

// --- quarter-hour helpers ---
function snapQuarterHours(h) {
  return window.TempoTimeInputs.snapHours(h);
}
function formatHoursLabel(h) {
  const n = snapQuarterHours(h);
  if (n === 0) return '0h';
  return Number.isInteger(n) ? `${n}h` : `${n.toString()}h`;
}
function defaultLogHoursFromSettings() {
  const mins = Number(settingsCache?.defaultLogMinutes) || 60;
  return snapQuarterHours(mins / 60) || 1;
}

// --- filters ---
const ALL_STATUS_CATEGORIES = ['new', 'indeterminate', 'done', 'undefined'];
const DEFAULT_STATUS_CATEGORIES = ['new', 'indeterminate', 'undefined'];
let statusCategoryFilter = new Set(DEFAULT_STATUS_CATEGORIES);
// Default view filter: only issues assigned to me. User can switch to 'all'.
let assigneeFilter = 'me';

// --- project-scoped issue cache ---
// projectKey -> Array<issue>. Populated lazily on project entry so the user
// can see *every* issue in the project, not just those matching the
// configured JQL.
const projectIssuesCache = new Map();
let projectLoadingKey = null;

// --- remote (Jira) search inside the current project ---
// We run the user's filter text against Jira's search/jql whenever the query
// is long enough. Remote results bypass the view filters so a user can always
// reach any issue in the project by typing its key or a text fragment.
let searchGen = 0;
let searchDebounceTimer = null;
let remoteSearchResults = [];
let remoteSearchQuery = '';
let projectExpandSearchGen = 0;
let expandedProjectResults = [];
let expandedProjectQuery = '';
let expandedProjectSearchLoading = false;
let expandedProjectSearchTried = false;

function normalizeStatusCategory(cat) {
  // Jira returns an empty string for issues without a status category; treat
  // that the same as the explicit 'undefined' key the filter UI exposes.
  const v = (cat || '').trim();
  return v || 'undefined';
}

function filtersAreDefault() {
  if (assigneeFilter !== 'me') return false;
  if (statusCategoryFilter.size !== DEFAULT_STATUS_CATEGORIES.length) return false;
  for (const c of DEFAULT_STATUS_CATEGORIES) {
    if (!statusCategoryFilter.has(c)) return false;
  }
  return true;
}

function passesFilters(issue) {
  // Starred issues always bypass filters so favorites stay reachable.
  if (favoriteIssues.has(String(issue.id))) return true;
  // Just-created issues should be visible right away even if unassigned,
  // regardless of the active assignee/status filters.
  if (Array.isArray(issue?.sources) && issue.sources.includes('created')) return true;
  if (assigneeFilter === 'me') {
    const myId = settingsCache?.accountId || '';
    // If we don't know the current user's accountId yet, fall open rather
    // than hiding every issue.
    if (myId && (issue.assigneeAccountId || '') !== myId) return false;
  }
  return statusCategoryFilter.has(normalizeStatusCategory(issue.statusCategory));
}

function updateFilterButtonBadge() {
  btnFilters.classList.toggle('has-active', !filtersAreDefault());
}

function syncFilterPanelFromState() {
  for (const el of filterStatusInputs()) {
    el.checked = statusCategoryFilter.has(el.value);
  }
  for (const el of document.querySelectorAll('.filter-assignee')) {
    el.checked = el.value === assigneeFilter;
  }
  updateFilterButtonBadge();
}

function loadFilterStateFromSettings() {
  const f = settingsCache?.issueFilters || {};
  const cats = f.statusCategories;
  if (Array.isArray(cats)) {
    statusCategoryFilter = new Set(
      cats.filter((c) => ALL_STATUS_CATEGORIES.includes(c))
    );
  } else {
    statusCategoryFilter = new Set(DEFAULT_STATUS_CATEGORIES);
  }
  assigneeFilter = (f.assignee === 'all') ? 'all' : 'me';
  syncFilterPanelFromState();
}

async function persistFilterState() {
  const issueFilters = {
    ...(settingsCache?.issueFilters || {}),
    statusCategories: Array.from(statusCategoryFilter),
    assignee: assigneeFilter
  };
  settingsCache = { ...(settingsCache || {}), issueFilters };
  try {
    await window.api.setSettings({ issueFilters });
  } catch (err) {
    console.warn('[filters] persist failed:', err);
  }
}

function toggleFilterPanel(force) {
  const shouldOpen = force != null ? !!force : filterPanelEl.hasAttribute('hidden');
  if (shouldOpen) {
    filterPanelEl.removeAttribute('hidden');
    btnFilters.setAttribute('aria-expanded', 'true');
    btnFilters.classList.add('is-open');
  } else {
    filterPanelEl.setAttribute('hidden', '');
    btnFilters.setAttribute('aria-expanded', 'false');
    btnFilters.classList.remove('is-open');
  }
}

function pad(n) { return String(n).padStart(2, '0'); }
function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Compact "Xh" / "Xh Ym" rendering for total time-spent on an issue. Aimed at
// the per-issue tally pill in the project view, where horizontal space is
// tight, so we collapse to whole hours once we're past 10h.
function formatHours(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s === 0) return '0h';
  if (s < 60) return '<1m';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  const totalMin = Math.round(s / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h >= 10 || m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function getJiraIssueUrl(issueKey) {
  const baseUrl = settingsCache?.jiraBaseUrl;
  if (!baseUrl || !issueKey) return null;
  return `${baseUrl}/browse/${issueKey}`;
}

function setStatus(msg, kind = '') {
  const target = composerEl.open ? $('#entry-message') : statusEl;
  target.textContent = msg || '';
  target.className = (composerEl.open ? 'modal-msg' : 'status-bar') + (kind ? ' ' + kind : '');
}

async function loadFavorites() {
  try {
    const { projects, issues } = await window.api.getFavorites();
    favoriteProjects = new Set(projects || []);
    favoriteIssues = new Set((issues || []).map(String));
  } catch (err) {
    console.warn('[favorites] load failed:', err);
  }
}

function makeStarBtn(isFav, kind, id) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'star-btn' + (isFav ? ' is-fav' : '');
  btn.textContent = isFav ? '★' : '☆';
  btn.title = isFav ? 'Unfavorite' : 'Favorite';
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      if (kind === 'project') {
        const { projects } = await window.api.toggleFavoriteProject(id);
        favoriteProjects = new Set(projects || []);
      } else {
        const { issues } = await window.api.toggleFavoriteIssue(id);
        favoriteIssues = new Set((issues || []).map(String));
      }
      render();
    } catch (err) {
      console.warn('[favorites] toggle failed:', err);
    }
  });
  return btn;
}

function visibleIssues() {
  return allIssues.filter(passesFilters);
}

// Merged list of known issues for a given project: configured JQL results
// (from allIssues) plus the lazily-fetched full project listing. Deduped by
// issue id so either source is acceptable.
function issuesForProject(projectKey) {
  const out = new Map();
  for (const i of allIssues) {
    if ((i.projectKey || '—') === projectKey) out.set(String(i.id), i);
  }
  const fetched = projectIssuesCache.get(projectKey) || [];
  for (const i of fetched) {
    if (!out.has(String(i.id))) out.set(String(i.id), i);
  }
  return Array.from(out.values());
}

async function ensureProjectLoaded(projectKey) {
  if (!projectKey || projectKey === FAVORITES_KEY) return;
  if (projectIssuesCache.has(projectKey)) return;
  if (projectLoadingKey === projectKey) return;
  projectLoadingKey = projectKey;
  if (selectedProjectKey === projectKey) { updateProjectHeading(); render(); }
  try {
    const issues = await window.api.listProjectIssues({ projectKey, maxResults: 200 });
    projectIssuesCache.set(projectKey, issues || []);
  } catch (err) {
    console.warn('[project] fetch failed:', err);
    setStatus(`Failed to load ${projectKey} issues: ${err.message || err}`, 'error');
  } finally {
    if (projectLoadingKey === projectKey) projectLoadingKey = null;
    if (selectedProjectKey === projectKey) { updateProjectHeading(); render(); }
  }
}

function clearRemoteSearch() {
  searchGen++;
  if (searchDebounceTimer) { clearTimeout(searchDebounceTimer); searchDebounceTimer = null; }
  remoteSearchResults = [];
  remoteSearchQuery = '';
}

function clearExpandedProjectSearch() {
  projectExpandSearchGen++;
  expandedProjectResults = [];
  expandedProjectQuery = '';
  expandedProjectSearchLoading = false;
  expandedProjectSearchTried = false;
}

function syncExpandedProjectSearchToQuery() {
  if (currentView !== 'projects') return;
  const q = filterEl.value.trim();
  if (!q || q !== expandedProjectQuery) clearExpandedProjectSearch();
}

function getKnownProject(projectKey) {
  if (!projectKey || projectKey === FAVORITES_KEY) return null;

  const fromIssues = groupByProject(allIssues).find((x) => x.key === projectKey);
  if (fromIssues) return fromIssues;

  const cached = projectIssuesCache.get(projectKey) || [];
  if (cached.length > 0) {
    return {
      key: projectKey,
      name: cached[0].projectName || projectKey,
      issues: cached
    };
  }

  return expandedProjectResults.find((x) => x.key === projectKey) || null;
}

async function expandProjectSearchOnce() {
  if (currentView !== 'projects') return;
  const q = filterEl.value.trim();
  if (q.length < 2) return;
  if (expandedProjectSearchTried && expandedProjectQuery === q) return;

  const localKeys = new Set(groupByProject(visibleIssues()).map((g) => g.key));
  const myGen = ++projectExpandSearchGen;
  expandedProjectSearchLoading = true;
  expandedProjectSearchTried = true;
  expandedProjectQuery = q;
  expandedProjectResults = [];
  render();

  try {
    const results = await window.api.searchProjects({ query: q, maxResults: 20 });
    if (myGen !== projectExpandSearchGen) return;
    if (currentView !== 'projects' || filterEl.value.trim() !== q) return;

    expandedProjectResults = (results || [])
      .filter((p) => p?.key && !localKeys.has(p.key))
      .map((p) => ({
        key: p.key,
        name: p.name || p.key,
        issues: []
      }));
  } catch (err) {
    if (myGen !== projectExpandSearchGen) return;
    expandedProjectSearchLoading = false;
    expandedProjectSearchTried = false;
    expandedProjectQuery = '';
    expandedProjectResults = [];
    setStatus(`Failed to search other projects: ${err.message || err}`, 'error');
    render();
    return;
  }

  if (myGen === projectExpandSearchGen) {
    expandedProjectSearchLoading = false;
    render();
  }
}

function scheduleRemoteSearch() {
  if (currentView !== 'issues' || !selectedProjectKey || selectedProjectKey === FAVORITES_KEY) {
    return;
  }
  const q = filterEl.value.trim();
  if (searchDebounceTimer) { clearTimeout(searchDebounceTimer); searchDebounceTimer = null; }
  // Short queries: don't hit Jira; local substring match is enough.
  if (q.length < 2) {
    if (remoteSearchResults.length || remoteSearchQuery) {
      remoteSearchResults = [];
      remoteSearchQuery = '';
      render();
    }
    return;
  }
  const projectKey = selectedProjectKey;
  const myGen = ++searchGen;
  searchDebounceTimer = setTimeout(async () => {
    try {
      const res = await window.api.listProjectIssues({
        projectKey,
        query: q,
        maxResults: 50
      });
      if (myGen !== searchGen) return; // superseded
      if (currentView !== 'issues' || selectedProjectKey !== projectKey) return;
      remoteSearchResults = res || [];
      remoteSearchQuery = q;
      render();
    } catch (err) {
      if (myGen !== searchGen) return;
      console.warn('[search] project search failed:', err);
    }
  }, 250);
}

function renderStarredIssuesEntry() {
  const favList = allIssues.filter((i) => favoriteIssues.has(String(i.id)));
  if (favList.length === 0) return null;
  const row = document.createElement('div');
  row.className = 'issue project-row favorites-entry';

  const star = document.createElement('span');
  star.className = 'star-btn is-fav static';
  star.textContent = '★';

  const key = document.createElement('div');
  key.className = 'key';
  key.textContent = '★';

  const name = document.createElement('div');
  name.className = 'summary';
  name.textContent = 'Starred issues';

  row.append(star, key, name);
  row.addEventListener('click', () => enterProject(FAVORITES_KEY));
  return row;
}

function groupByProject(issues) {
  const map = new Map();
  for (const i of issues) {
    const k = i.projectKey || '—';
    if (!map.has(k)) {
      map.set(k, { key: k, name: i.projectName || k, issues: [] });
    }
    const g = map.get(k);
    g.issues.push(i);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
}

function updateToolbar() {
  document.getElementById('topic-mode').hidden = currentView === 'issues';
  document.getElementById('recommended').ariaPressed = String(!projectBrowser);
  document.getElementById('browse-projects').ariaPressed = String(projectBrowser);
  if (currentView === 'issues') {
    btnBack.style.display = '';
    if (selectedProjectKey === FAVORITES_KEY) {
      filterEl.placeholder = 'Filter starred issues…';
    } else {
      const g = getKnownProject(selectedProjectKey);
      filterEl.placeholder = `Search ${g?.name || selectedProjectKey}… (key or text)`;
    }
  } else {
    btnBack.style.display = 'none';
    filterEl.placeholder = !projectBrowser ? "Search tasks…" : pendingCalendarDraft
      ? 'Search projects for this calendar event…'
      : 'Filter projects…';
  }
  updateProjectHeading();
}

function updateProjectHeading() {
  if (currentView !== 'issues') {
    projectHeadingEl.setAttribute('hidden', '');
    return;
  }
  if (selectedProjectKey === FAVORITES_KEY) {
    phKeyEl.textContent = '★';
    phNameEl.textContent = 'Starred issues';
    btnNewIssue.style.display = 'none';
  } else {
    const g = getKnownProject(selectedProjectKey);
    phKeyEl.textContent = selectedProjectKey || '';
    phNameEl.textContent = g?.name || selectedProjectKey || '';
    btnNewIssue.style.display = '';
  }
  projectHeadingEl.removeAttribute('hidden');
}

function render() {
  if (currentView === 'issues') renderIssues();
  else if (projectBrowser) renderProjects();
  else renderRecommendations();
}

function clearSelection() {
  logWorkIssuePicker?.destroy();
  logWorkIssuePicker = null;
  selected = null;
  activeCalendarDraft = null;
  composerEl.close();
  descriptionEl.value = '';
  logEditor.set(WorklogEditor.proposal(defaultLogHoursFromSettings()));
}

function applySelectedIssue(issue) {
  selected = issue || null;
  logEditor.invalidate();
  updateClockButton();
  updateLogButtonState();
}

function mountLogWorkIssuePicker(issue) {
  logWorkIssuePicker?.destroy();
  logWorkIssuePicker = window.TempoIssuePicker.mount({
    root: logWorkIssueEl,
    api: window.api,
    initialIssue: issue,
    initialIssues: allIssues,
    onChange: (nextIssue) => {
      applySelectedIssue(nextIssue);
      if (nextIssue) setTimeout(() => dateEl.focus(), 30);
    }
  });
}

const logEditor = WorklogEditor.bind({
  date:dateEl,container:$('#log-time'),button:btnLog,
  enabled:()=>!!selected,
  reason:()=>selected?'':'Select a Jira issue from the results above.'
});
function updateLogButtonState() { logEditor.refresh(); }

function applyCalendarDraftToComposer(activity) {
  const draft = window.CalendarHints.activityToDraft(activity, defaultLogHoursFromSettings());
  descriptionEl.value = draft.description;
  logEditor.set({date:draft.date,start:draft.startTime,hours:''});
  activeCalendarDraft = activity;
  pendingCalendarDraft = null;
  updateCalendarIssuePickMode();
  updateToolbar();
  updateLogButtonState();
  renderCalendarHints();
  setStatus('Calendar is reference only. Choose an issue and select the time you worked.', 'success');
}

function isPendingCalendarActivity(activity) {
  if (!pendingCalendarDraft || !activity) return false;
  if (pendingCalendarDraft.sourceId && activity.sourceId) {
    return pendingCalendarDraft.sourceId === activity.sourceId;
  }
  return pendingCalendarDraft === activity;
}

function updateCalendarIssuePickMode() {
  const active = !!pendingCalendarDraft;
  calendarIssuePickEl.hidden = !active;
  if (!active) {
    calendarIssuePickTitleEl.textContent = '';
    return;
  }
  const time = window.CalendarHints.activityTimeLabel(pendingCalendarDraft);
  const title = pendingCalendarDraft.title || '(untitled)';
  calendarIssuePickTitleEl.textContent = `${time} · ${title}`;
}

function cancelCalendarIssueSelection() {
  if (!pendingCalendarDraft) return;
  pendingCalendarDraft = null;
  updateCalendarIssuePickMode();
  updateToolbar();
  renderCalendarHints();
  setStatus('Calendar issue selection canceled.');
}

function beginCalendarIssueSelection(activity) {
  projectBrowser = true;
  pendingCalendarDraft = activity;
  if (currentView === 'issues') {
    exitProject();
  } else {
    clearSelection();
    selectedProjectKey = null;
    currentView = 'projects';
    filterEl.value = '';
    clearRemoteSearch();
    clearExpandedProjectSearch();
    updateToolbar();
    render();
  }
  updateCalendarIssuePickMode();
  renderCalendarHints();
  setStatus('Choose a project, then select the Jira issue to log this calendar event against.', 'success');
  setTimeout(() => {
    filterEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    filterEl.focus();
  }, 30);
}

function chooseCalendarActivity(activity, issue = null) {
  if (!issue) {
    beginCalendarIssueSelection(activity);
    return;
  }
  pendingCalendarDraft = activity;
  enterProject(issue.projectKey || '—');
  selectIssue(issue);
}

function renderCalendarHints() {
  if (!calendarConfigured) {
    calendarHintsEl.hidden = true;
    return;
  }
  calendarHintsEl.hidden = false;
  calendarHintsListEl.innerHTML = '';

  if (calendarActivities.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'calendar-hints-empty';
    empty.textContent = 'No calendar events today.';
    calendarHintsListEl.appendChild(empty);
    return;
  }

  for (const activity of calendarActivities.slice(0, 8)) {
    const row = document.createElement('div');
    row.className = 'calendar-hint';
    const isPending = isPendingCalendarActivity(activity);
    const reconciliation = window.CalendarHints.activityReconciliation(
      activity,
      calendarWorklogs
    );
    row.classList.toggle('is-pending', isPending);
    row.classList.toggle('is-logged', reconciliation.logged);

    const time = document.createElement('div');
    time.className = 'calendar-hint-time';
    time.textContent = window.CalendarHints.activityTimeLabel(activity);

    const title = document.createElement('div');
    title.className = 'calendar-hint-title';
    title.textContent = activity.title || '(untitled)';

    const actions = document.createElement('div');
    actions.className = 'calendar-hint-actions';
    if (reconciliation.logged) {
      const logged = document.createElement('span');
      logged.className = 'calendar-hint-logged';
      logged.textContent = reconciliation.timeSpentSeconds == null
        ? 'Logged'
        : `${formatHours(reconciliation.timeSpentSeconds)} logged`;
      logged.title = reconciliation.match === 'source'
        ? 'Logged from this calendar event'
        : 'Matched by date, start time, duration, and description';
      actions.appendChild(logged);
      row.append(time, title, actions);
      calendarHintsListEl.appendChild(row);
      continue;
    }
    const candidates = window.CalendarHints.rankIssues(activity, allIssues, 3);
    for (const issue of candidates) {
      const issueBtn = document.createElement('button');
      issueBtn.type = 'button';
      issueBtn.className = 'btn calendar-issue-suggestion';
      issueBtn.textContent = issue.key;
      issueBtn.title = `Prepare a draft for ${issue.key} · ${issue.summary}`;
      issueBtn.addEventListener('click', () => chooseCalendarActivity(activity, issue));
      actions.appendChild(issueBtn);
    }
    const chooseBtn = document.createElement('button');
    chooseBtn.type = 'button';
    chooseBtn.ariaDescription = 'Use this event as a starting point. Choose an issue and enter the time you worked.';
    chooseBtn.className = 'btn' + (isPending ? ' btn-primary' : '');
    chooseBtn.textContent = isPending
      ? 'Choosing…'
      : 'Prepare draft';
    chooseBtn.setAttribute('aria-pressed', String(isPending));
    chooseBtn.addEventListener('click', () => chooseCalendarActivity(activity));
    actions.appendChild(chooseBtn);

    row.append(time, title, actions);
    calendarHintsListEl.appendChild(row);
  }
}

async function loadCalendarHints() {
  if (!calendarConfigured) {
    calendarActivities = [];
    renderCalendarHints();
    return;
  }
  calendarHintsEl.hidden = false;
  calendarHintsListEl.innerHTML = '<div class="calendar-hints-empty">Loading calendar…</div>';
  const range = {
    from: todayYmd(),
    to: todayYmd()
  };
  try {
    const [activitiesResult, worklogsResult] = await Promise.allSettled([
      window.api.listCalendarActivities(range),
      window.api.listWorklogs(range)
    ]);
    if (activitiesResult.status === 'rejected') throw activitiesResult.reason;
    calendarActivities = activitiesResult.value || [];
    calendarWorklogs = worklogsResult.status === 'fulfilled'
      ? (worklogsResult.value || [])
      : [];
    renderCalendarHints();
  } catch (err) {
    calendarActivities = [];
    calendarWorklogs = [];
    calendarHintsListEl.innerHTML = '';
    const error = document.createElement('div');
    error.className = 'calendar-hints-empty error';
    error.textContent = `Calendar unavailable: ${err.message || err}`;
    calendarHintsListEl.appendChild(error);
  }
}

function renderProjectRow(g, isFav, opts = {}) {
  const row = document.createElement('div');
  row.className = 'issue project-row'
    + (isFav ? ' is-fav' : '')
    + (opts.isExpanded ? ' is-expanded-search' : '');
  row.dataset.projectKey = g.key;

  const star = makeStarBtn(isFav, 'project', g.key);

  const key = document.createElement('div');
  key.className = 'key';
  key.textContent = g.key;

  const name = document.createElement('div');
  name.className = 'summary';
  name.textContent = g.name;

  row.append(star, key, name);
  if (opts.countLabel) row.title = opts.countLabel;
  if (opts.badgeText) {
    const badge = document.createElement('div');
    badge.className = 'badge badge-search';
    badge.title = opts.badgeTitle || opts.badgeText;
    badge.textContent = opts.badgeText;
    row.appendChild(badge);
  }
  row.addEventListener('click', () => enterProject(g.key));
  return row;
}

function browseTopics(projects) {
  projectBrowser = projects;
  filterEl.value = '';
  clearRemoteSearch();
  updateToolbar();
  render();
  issuesEl.scrollTop = 0;
}
document.getElementById('recommended').onclick = () => browseTopics(false);
document.getElementById('browse-projects').onclick = () => browseTopics(true);

function renderRecommendations() {
  const query = filterEl.value.trim().toLowerCase();
  const tasks = visibleIssues()
    .filter(i => [i.key, i.summary, i.projectName].join(' ').toLowerCase().includes(query))
    .sort((a,b) => (a.topicRank ?? Infinity) - (b.topicRank ?? Infinity));
  issuesEl.replaceChildren();
  for (const issue of tasks) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'recommended-task';
    row.ariaPressed = String(selected?.id === issue.id);
    const title = document.createElement('strong');
    title.textContent = issue.summary || issue.key;
    const detail = document.createElement('span');
    detail.textContent = [issue.key, issue.projectName].filter(Boolean).join(' · ');
    row.append(title, detail);
    row.onclick = () => selectIssue(issue);
    issuesEl.append(row);
  }
  if (!tasks.length) issuesEl.textContent = 'No matching tasks. Try Projects or change your filters.';
}

function renderProjects() {
  const q = filterEl.value.trim().toLowerCase();
  const rawQuery = filterEl.value.trim();
  const allGroups = groupByProject(visibleIssues());
  const favGroups = allGroups.filter((g) => favoriteProjects.has(g.key));
  const otherGroups = allGroups
    .filter((g) => !favoriteProjects.has(g.key))
    .filter((g) => !q || g.name.toLowerCase().includes(q) || g.key.toLowerCase().includes(q));

  issuesEl.innerHTML = '';

  const starredEntry = renderStarredIssuesEntry();
  if (starredEntry) issuesEl.appendChild(starredEntry);

  for (const g of favGroups) issuesEl.appendChild(renderProjectRow(g, true));

  const hasFavSection = favGroups.length > 0 || starredEntry !== null;
  if (hasFavSection && otherGroups.length > 0) {
    const divider = document.createElement('div');
    divider.className = 'list-divider';
    issuesEl.appendChild(divider);
  }

  for (const g of otherGroups) issuesEl.appendChild(renderProjectRow(g, false));

  if (rawQuery.length >= 2) {
    const shouldOfferExpand = !expandedProjectSearchLoading
      && (!expandedProjectSearchTried || expandedProjectQuery !== rawQuery);
    if ((starredEntry || favGroups.length > 0 || otherGroups.length > 0) && (
      shouldOfferExpand
      || expandedProjectSearchLoading
      || (expandedProjectSearchTried && expandedProjectQuery === rawQuery)
    )) {
      const divider = document.createElement('div');
      divider.className = 'list-divider';
      issuesEl.appendChild(divider);
    }

    if (shouldOfferExpand) {
      const action = document.createElement('div');
      action.className = 'search-expand';

      const copy = document.createElement('div');
      copy.className = 'search-expand-copy';
      copy.textContent = `Need a project outside this list? Expand search for "${rawQuery}".`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn search-expand-btn';
      btn.textContent = 'Search Other Projects';
      btn.addEventListener('click', expandProjectSearchOnce);

      action.append(copy, btn);
      issuesEl.appendChild(action);
    } else if (expandedProjectSearchLoading && expandedProjectQuery === rawQuery) {
      const loading = document.createElement('div');
      loading.className = 'search-expand-state';
      loading.textContent = 'Searching other Jira projects…';
      issuesEl.appendChild(loading);
    } else if (expandedProjectSearchTried && expandedProjectQuery === rawQuery) {
      if (expandedProjectResults.length > 0) {
        const label = document.createElement('div');
        label.className = 'search-expand-label';
        label.textContent = 'Other matching projects';
        issuesEl.appendChild(label);
        for (const g of expandedProjectResults) {
          issuesEl.appendChild(
            renderProjectRow(g, favoriteProjects.has(g.key), {
              countLabel: 'Outside current filter',
              badgeText: 'expanded',
              badgeTitle: 'Found outside the current filtered project list',
              isExpanded: true
            })
          );
        }
      } else {
        const empty = document.createElement('div');
        empty.className = 'search-expand-state';
        empty.textContent = 'No additional matching projects found outside the current filter.';
        issuesEl.appendChild(empty);
      }
    }
  }

  if (!starredEntry && favGroups.length === 0 && otherGroups.length === 0) {
    if (rawQuery.length >= 2 && issuesEl.children.length > 0) return;
    const div = document.createElement('div');
    div.className = 'empty';
    if (allIssues.length === 0) {
      div.innerHTML = 'No issues returned by your JQL.<div class="hint">Adjust the JQL in Settings.</div>';
    } else if (visibleIssues().length === 0 && !q) {
      div.innerHTML = `All ${allIssues.length} issue${allIssues.length !== 1 ? 's' : ''} hidden by filters.`
        + '<div class="hint">Adjust filters from the ⚑ button.</div>';
    } else {
      div.textContent = 'No matches.';
    }
    issuesEl.appendChild(div);
  }
}

function renderIssueRow(issue, isFav) {
  const row = document.createElement('div');
  row.className = 'issue'
    + (selected && selected.id === issue.id ? ' selected' : '')
    + (isFav ? ' is-fav' : '');
  row.dataset.id = issue.id;

  const star = makeStarBtn(isFav, 'issue', issue.id);

  const key = document.createElement('div');
  key.className = 'key';
  const issueUrl = getJiraIssueUrl(issue.key);
  if (issueUrl) {
    const link = document.createElement('a');
    link.href = issueUrl;
    link.textContent = issue.key;
    link.title = `Open ${issue.key} in Jira`;
    link.addEventListener('click', (e) => {
      e.stopPropagation();
      window.api.openExternal(issueUrl);
      e.preventDefault();
    });
    key.appendChild(link);
  } else {
    key.textContent = issue.key;
  }


  row.title = [issue.statusName, issue.timeSpentSeconds ? formatHours(issue.timeSpentSeconds) + ' logged by all users' : ''].filter(Boolean).join(' · ');
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'pick-task';
  pick.textContent = issue.summary || issue.key;
  row.append(star, key, pick);
  row.addEventListener('click', () => selectIssue(issue));
  return row;
}

function renderIssues() {
  const q = filterEl.value.trim();
  const qLower = q.toLowerCase();
  const isFavView = selectedProjectKey === FAVORITES_KEY;

  let base = isFavView
    ? allIssues.filter((i) => favoriteIssues.has(String(i.id)))
    : issuesForProject(selectedProjectKey);

  if (!isFavView && q && remoteSearchResults.length > 0) {
    const have = new Set(base.map((i) => String(i.id)));
    for (const i of remoteSearchResults) {
      const k = String(i.id);
      if (!have.has(k)) { base.push(i); have.add(k); }
    }
  }

  const favRows = base.filter((i) => favoriteIssues.has(String(i.id)));
  const others = base.filter((i) => !favoriteIssues.has(String(i.id)));
  const remoteIds = new Set((remoteSearchResults || []).map((i) => String(i.id)));

  let visible;
  if (q && !isFavView) {
    visible = others.filter((i) =>
      remoteIds.has(String(i.id))
      || i.key.toLowerCase().includes(qLower)
      || i.summary.toLowerCase().includes(qLower)
    );
  } else if (q && isFavView) {
    visible = others.filter((i) =>
      i.key.toLowerCase().includes(qLower) || i.summary.toLowerCase().includes(qLower)
    );
  } else {
    visible = others.filter(passesFilters);
  }

  const byKey = (a, b) => a.key.localeCompare(b.key, undefined, { numeric: true });
  const favSorted = favRows.slice().sort(byKey);
  const restSorted = visible.slice().sort(byKey);

  issuesEl.innerHTML = '';

  if (favSorted.length === 0 && restSorted.length === 0) {
    const div = document.createElement('div');
    div.className = 'empty';
    if (base.length === 0) {
      if (!isFavView && projectLoadingKey === selectedProjectKey) {
        div.textContent = 'Loading project issues…';
      } else if (isFavView) {
        div.textContent = 'No starred issues yet.';
      } else {
        div.textContent = 'No issues in this project.';
      }
    } else if (q) {
      div.innerHTML = 'No matches in this project.'
        + '<div class="hint">Search scans every issue regardless of filters.</div>';
    } else if (!filtersAreDefault()) {
      const hidden = others.length;
      div.innerHTML = `All ${hidden} issue${hidden !== 1 ? 's' : ''} hidden by filters.`
        + '<div class="hint">Adjust filters from the ⚑ button or clear search.</div>';
    } else {
      div.textContent = 'No matches.';
    }
    issuesEl.appendChild(div);
    return;
  }

  for (const issue of favSorted) issuesEl.appendChild(renderIssueRow(issue, true));
  if (favSorted.length > 0 && restSorted.length > 0) {
    const divider = document.createElement('div');
    divider.className = 'list-divider';
    issuesEl.appendChild(divider);
  }
  for (const issue of restSorted) issuesEl.appendChild(renderIssueRow(issue, false));
}

function enterProject(projectKey) {
  clearSelection();
  selectedProjectKey = projectKey;
  currentView = 'issues';
  filterEl.value = '';
  clearRemoteSearch();
  clearExpandedProjectSearch();
  updateToolbar();
  render();
  setTimeout(() => filterEl.focus(), 30);
  if (projectKey !== FAVORITES_KEY) {
    // Fire-and-forget: loads every issue in the project so the view filter
    // has something broader than the JQL result to work with.
    ensureProjectLoaded(projectKey);
  }
}

function exitProject() {
  clearSelection();
  selectedProjectKey = null;
  currentView = 'projects';
  filterEl.value = '';
  clearRemoteSearch();
  clearExpandedProjectSearch();
  updateToolbar();
  render();
}

let entryBusy = false;
function lockEntry(flag) {
  entryBusy = flag;
  logEditor.lock(flag);
  for (const el of [logWorkIssueEl, descriptionEl, btnClockIn, $('#entry-close'), $('#entry-cancel')])
    el.inert = flag;
}
function cancelEntry() {
  if (entryBusy) return;
  trayClockMode = null;
  clearSelection();
}
$('#entry-close').onclick = $('#entry-cancel').onclick = cancelEntry;
composerEl.oncancel = event => {
  event.preventDefault();
  cancelEntry();
};

function selectIssue(issue) {
  applySelectedIssue(issue);
  mountLogWorkIssuePicker(issue);
  statusEl.textContent = '';
  $('#entry-message').textContent = '';
  if (!composerEl.open) composerEl.showModal();
  if (pendingCalendarDraft) applyCalendarDraftToComposer(pendingCalendarDraft);
  if (trayClockMode === 'clock-in') {
    setTimeout(async () => {
      const started = await startClock();
      if (started) {
        trayClockMode = null;
        setTimeout(() => window.api.closeWindow(), 650);
      }
    }, 0);
  } else {
    descriptionEl.focus();
  }
}

async function loadSettings() {
  const { settings, creds } = await window.api.getSettings();
  settingsCache = settings;
  calendarConfigured = !!creds.hasCalendarIcsUrl || !!settings.demoMode;
  updateHeaderMeta();
  if (!creds.hasJiraToken || !creds.hasTempoToken || !settings.jiraBaseUrl || !settings.jiraEmail) {
    showConfigPrompt();
    return false;
  }
  logEditor.set(WorklogEditor.proposal(defaultLogHoursFromSettings()));
  return true;
}

function showConfigPrompt() {
  emptyEl.innerHTML = 'Not configured yet.<div class="hint">Open <a href="#" id="open-settings-link">Settings</a> to add your Jira + Tempo tokens.</div>';
  document.getElementById('open-settings-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    window.api.openSettings();
  });
}

async function loadIssues(options = {}) {
  emptyEl.textContent = 'Loading issues…';
  emptyEl.style.display = '';
  issuesEl.innerHTML = '';
  issuesEl.appendChild(emptyEl);
  try {
    const issues = await window.api.listIssues({ ...options, ranked: true });
    allIssues = issues || [];
    // Refresh the settings cache so the assignee filter can key off the
    // just-populated accountId (main.js fills it in lazily on first call).
    try {
      const { settings } = await window.api.getSettings();
      settingsCache = { ...(settingsCache || {}), ...settings };
      updateHeaderMeta();
    } catch (_) { /* non-fatal */ }
    if (selected) {
      const match = allIssues.find((i) => i.id === selected.id);
      if (match) {
        selected = match;
        logWorkIssuePicker?.setIssue(match);
      }
      else clearSelection();
    }
    logWorkIssuePicker?.setIssues(allIssues);
    if (currentView === 'issues') {
      if (selectedProjectKey === FAVORITES_KEY) {
        const anyFav = allIssues.some((i) => favoriteIssues.has(String(i.id)));
        if (!anyFav) exitProject();
      } else if (selectedProjectKey) {
        const stillThere = allIssues.some(
          (i) => (i.projectKey || '—') === selectedProjectKey
        );
        if (!stillThere) exitProject();
      }
    }
    updateToolbar();
    render();
    renderCalendarHints();
    if (!composerEl.open) setStatus('');
  } catch (err) {
    allIssues = [];
    issuesEl.innerHTML = '';
    const div = document.createElement('div');
    div.className = 'empty';
    div.innerHTML = `Failed to load issues.<div class="hint">${escapeHtml(err.message || String(err))}</div>`;
    issuesEl.appendChild(div);
    setStatus('Jira error', 'error');
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

async function submitWorklog() {
  if (entryBusy || !composerEl.open || btnLog.disabled) return;
  if (!selected) { setStatus('Pick an issue first.', 'error'); return; }
  const current=logEditor.refresh();
  if(!current)return;
  const {timeSpentSeconds:seconds,startDate:dateStr,startTime}=current.payload;
  const hours=seconds/3600;
  const description=descriptionEl.value.trim();
  lockEntry(true);
  setStatus('Logging…');
  try {
    const calendarDraft = activeCalendarDraft;
    const created = await window.api.createWorklog({
      issueId: selected.id,
      timeSpentSeconds: seconds,
      description,
      startDate: dateStr,
      ...(calendarDraft?.sourceId
        ? { calendarSourceId: calendarDraft.sourceId, confirmedByUser: true }
        : {}),
      startTime
    });
    if (calendarDraft?.sourceId) {
      const sourceId = String(calendarDraft.sourceId);
      const worklogId = String(
        created?.tempoWorklogId || created?.worklogId || created?.id || ''
      );
      calendarActivities = calendarActivities.map((activity) => (
        String(activity?.sourceId || '') === sourceId
          ? {
              ...activity,
              ...(worklogId
                ? { calendarConversion: { worklogId, date: dateStr } }
                : {})
            }
          : activity
      ));
      calendarWorklogs.push({
        tempoWorklogId: worklogId,
        timeSpentSeconds: seconds,
        startDate: dateStr,
        startTime,
        description
      });
      activeCalendarDraft = null;
      renderCalendarHints();
    }
    const key = selected.key;
    clearSelection();
    setStatus(`Logged ${formatHoursLabel(hours)} to ${key}.`, 'success');
  } catch (err) {
    setStatus(err.message || 'Failed to log worklog.', 'error');
  } finally {
    lockEntry(false);
  }
}

// --- events ---

function setHeaderMenuOpen(open) {
  if (!btnHeaderMore || !headerMoreMenu) return;
  headerMoreMenu.hidden = !open;
  btnHeaderMore.setAttribute('aria-expanded', open ? 'true' : 'false');
  btnHeaderMore.classList.toggle('is-open', open);
}

function isHeaderMenuOpen() {
  return !!(headerMoreMenu && !headerMoreMenu.hidden);
}

filterEl.addEventListener('input', () => {
  syncExpandedProjectSearchToQuery();
  render();
  if (projectBrowser) scheduleRemoteSearch();
});
btnBack.addEventListener('click', exitProject);
btnRefresh.addEventListener('click', () => {
  // Invalidate per-project caches so a refresh genuinely re-fetches.
  projectIssuesCache.clear();
  clearRemoteSearch();
  clearExpandedProjectSearch();
  loadIssues({ forceRefresh: true });
  if (currentView === 'issues' && selectedProjectKey && selectedProjectKey !== FAVORITES_KEY) {
    ensureProjectLoaded(selectedProjectKey);
  }
});
btnSettings.addEventListener('click', () => window.api.openSettings());
btnTimesheet.addEventListener('click', () => window.api.openTimesheet());
btnKanban.addEventListener('click', () => window.api.openKanban());
btnClose.addEventListener('click', () => window.api.closeWindow());
btnHeaderMore?.addEventListener('click', (e) => {
  e.stopPropagation();
  setHeaderMenuOpen(!isHeaderMenuOpen());
});
headerMoreMenu?.addEventListener('click', (e) => {
  if (e.target instanceof Element && e.target.closest('button')) setHeaderMenuOpen(false);
});
document.addEventListener('click', (e) => {
  if (!isHeaderMenuOpen()) return;
  if (e.target instanceof Element && e.target.closest('.header-menu-wrap')) return;
  setHeaderMenuOpen(false);
});
btnLog.addEventListener('click', submitWorklog);
btnFilters.addEventListener('click', () => toggleFilterPanel());
btnCalendarPickCancel.addEventListener('click', cancelCalendarIssueSelection);
btnFiltersReset.addEventListener('click', async () => {
  statusCategoryFilter = new Set(DEFAULT_STATUS_CATEGORIES);
  assigneeFilter = 'me';
  syncFilterPanelFromState();
  await persistFilterState();
  render();
});
filterPanelEl.addEventListener('change', async (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement)) return;
  if (t.classList.contains('filter-status')) {
    if (t.checked) statusCategoryFilter.add(t.value);
    else statusCategoryFilter.delete(t.value);
  } else if (t.classList.contains('filter-assignee')) {
    assigneeFilter = (t.value === 'all') ? 'all' : 'me';
  } else {
    return;
  }
  updateFilterButtonBadge();
  await persistFilterState();
  render();
});

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented) return;
  if (composerEl.open) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      submitWorklog();
    }
    return;
  }
  if (e.key === 'Escape') {
    if (isHeaderMenuOpen()) {
      setHeaderMenuOpen(false); e.preventDefault(); return;
    }
    if (clockoutModalEl && !clockoutModalEl.hasAttribute('hidden')) {
      closeClockoutModal(); e.preventDefault(); return;
    }
    if (!createModalEl.hasAttribute('hidden')) {
      closeCreateModal(); e.preventDefault(); return;
    }
    if (!filterPanelEl.hasAttribute('hidden')) {
      toggleFilterPanel(false); e.preventDefault(); return;
    }
    if (currentView === 'issues') { exitProject(); e.preventDefault(); return; }
    if (pendingCalendarDraft) {
      cancelCalendarIssueSelection(); e.preventDefault(); return;
    }
    window.api.closeWindow();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    if (clockoutModalEl && !clockoutModalEl.hasAttribute('hidden')) {
      submitClockout(); e.preventDefault(); return;
    }
    if (!createModalEl.hasAttribute('hidden')) {
      submitCreateIssue(); e.preventDefault(); return;
    }
    submitWorklog();
  }
});

window.api.onFocusComposer(() => {
  if (composerEl.open) descriptionEl.focus();
  else filterEl.focus();
});

window.api.onTrayClockAction(async (action) => {
  if (action === 'clear') {
    trayClockMode = null;
    return;
  }

  const freshClock = await window.api.getClock().catch(() => null);
  setActiveClockState(freshClock);

  if (action === 'clock-out') {
    trayClockMode = null;
    if (activeClock) openClockoutModal();
    else setStatus('No active clock to stop.', 'error');
    return;
  }

  if (action === 'clock-in') {
    if (activeClock) {
      trayClockMode = null;
      openClockoutModal();
      return;
    }
    trayClockMode = 'clock-in';
    if (currentView === 'issues') exitProject();
    clearSelection();
    filterEl.focus();
    setStatus('Choose an issue to start the clock.');
  }
});

window.api.onDeepLink((payload) => {
  if (!payload || payload.action !== 'log') return;
  if (payload.issueKey) {
    filterEl.value = payload.issueKey;
    filterEl.dispatchEvent(new Event('input'));
    filterEl.focus();
  } else {
    (composerEl.open ? descriptionEl : filterEl).focus();
  }
});

window.api.onCalendarDraft((activity) => {
  if (!activity || !activity.start || !activity.end) return;
  if (composerEl.open || entryBusy) {
    setStatus('Finish the open entry first, then select the calendar event again.', 'error');
    return;
  }
  trayClockMode = null;
  chooseCalendarActivity(activity, activity.issue);
});

// --- create issue modal ---

let createIssueContext = null;
const addTime=$('#add-time');
const newEditor=WorklogEditor.bind({
  enabled:()=>addTime.checked && !createIssueContext?.uncertain,
  validation:why=>{
    const ctx=createIssueContext;
    if (!ctx || ctx.busy || (!ctx.issue && !newIssueTypeEl.value))return;
    ButtonHelp.setDisabled(btnCreateSubmit,addTime.checked && !ctx.uncertain ? why : null);
  },
  date:newDateEl,container:$('#new-entry-time')});
function timeChoice(){
  $('#new-time').hidden=!addTime.checked;
  if (!btnCreateSubmit.disabled) {
    btnCreateSubmit.ariaDescription = createIssueContext?.issue
      ? 'Check the existing issue in Tempo without creating another Jira issue.'
      : addTime.checked ? 'Create the Jira issue, then log the time shown below.' : 'Create the Jira issue without logging time.';
  }
  btnCreateSubmit.textContent=createIssueContext?.issue?
    (createIssueContext.uncertain?'Recheck Tempo':'Retry time only'):
    addTime.checked?'Create and log time':'Create';
}
addTime.onchange=()=>{ timeChoice(); newEditor.refresh(); if(addTime.checked)newDateEl.focus(); };
function issueLocked(locked, uncertain=false){
  for(const el of [newIssueTypeEl,newSummaryEl,newDescriptionEl,addTime])el.disabled=locked;
  for(const el of $('#new-time').querySelectorAll('input,textarea'))el.disabled=uncertain;
  btnCreateCancel.textContent=locked?'Close':'Cancel';
}
async function recoveryLink(){
  const drafts=await window.api.issueTimeDrafts();
  const resume=$('#resume-entry');
  resume.hidden=!drafts.length;
  if(!drafts.length)return;
  const draft=drafts[0];
  resume.textContent='Finish logging time for '+draft.issue.key+(drafts.length>1?' ('+drafts.length+' pending)':'');
  resume.onclick=()=>{
    const {issue,time,uncertain}=draft;
    createIssueContext={...draft,projectKey:issue.projectKey};
    newProjectEl.textContent=[issue.key,issue.projectName].filter(Boolean).join(' · ');
    newSummaryEl.value=issue.summary;
    newDescriptionEl.value='';
    newIssueTypeEl.replaceChildren(new Option(issue.issueType||'Created','created'));
    newWorklogDescEl.value=time.description;
    addTime.checked=true;
    newEditor.set({date:time.startDate,start:time.startTime.slice(0,5),hours:time.timeSpentSeconds/3600});
    issueLocked(true,uncertain);timeChoice();
    createMsgEl.textContent=issue.key+' exists. Only the time entry is pending.';
    newEditor.refresh();
    createModalEl.hidden=false;
  };
}


async function openCreateModal() {
  if (!selectedProjectKey || selectedProjectKey === FAVORITES_KEY) return;
  const context = createIssueContext = { projectKey: selectedProjectKey };
  const g = getKnownProject(selectedProjectKey);
  newProjectEl.textContent = `${selectedProjectKey} — ${g?.name || selectedProjectKey}`;
  newSummaryEl.value = '';
  newDescriptionEl.value = '';
  issueLocked(false);
  addTime.checked=false;
  timeChoice();
  newEditor.set(WorklogEditor.proposal(defaultLogHoursFromSettings()));
  newWorklogDescEl.value = '';
  createMsgEl.textContent = '';
  createMsgEl.className = 'modal-msg';
  ButtonHelp.setDisabled(btnCreateSubmit, 'Loading Jira issue types for this project.');
  newIssueTypeEl.innerHTML = '<option value="">Loading…</option>';
  createModalEl.removeAttribute('hidden');
  setTimeout(() => newSummaryEl.focus(), 50);

  try {
    const types = await window.api.getCreateIssueTypes(selectedProjectKey);
    if(context!==createIssueContext)return;
    if (!types || types.length === 0) {
      newIssueTypeEl.innerHTML = '<option value="">No issue types available</option>';
      createMsgEl.textContent = 'This project has no creatable issue types.';
      ButtonHelp.setDisabled(btnCreateSubmit, 'Choose a project where you can create issues.');
      createMsgEl.className = 'modal-msg error';
      return;
    }
    newIssueTypeEl.innerHTML = types.map((t) =>
      `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`
    ).join('');
    ButtonHelp.setDisabled(btnCreateSubmit, null);
    timeChoice();
    newEditor.refresh();
  } catch (err) {
    if(context!==createIssueContext)return;
    newIssueTypeEl.innerHTML = '<option value="">Failed to load</option>';
    createMsgEl.textContent = err.message || 'Failed to load issue types.';
    ButtonHelp.setDisabled(btnCreateSubmit, 'Could not load issue types. Close and reopen the form to retry.');
    createMsgEl.className = 'modal-msg error';
  }
}

function closeCreateModal() {
  if(createIssueContext?.busy)return;
  createModalEl.setAttribute('hidden', '');
  createIssueContext = null;
}

async function submitCreateIssue() {
  if (btnCreateSubmit.disabled) return;
  if (!createIssueContext) return;
  const summary = newSummaryEl.value.trim();
  const description = newDescriptionEl.value.trim();
  const issueTypeId = newIssueTypeEl.value;
  const ctx=createIssueContext;
  if(!ctx.issue&&(!summary||!issueTypeId)){
    createMsgEl.textContent='Choose an issue type and enter a summary.';
    newSummaryEl.focus();return;
  }
  // The editor is deliberately locked while the original request is uncertain.
  const recheck = ctx.issue && ctx.uncertain;
  const timing=addTime.checked && !recheck ? newEditor.refresh() : null;
  if(addTime.checked&&!timing&&!recheck)return;
  const worklog=timing?{...timing.payload,description:newWorklogDescEl.value.trim()}:null;
  ctx.busy=true;
  newEditor.lock(true);
  ButtonHelp.setDisabled(btnCreateSubmit, ctx.issue ? 'Checking the existing time entry.' : 'Creating the Jira issue.');
  issueLocked(true,true);
  createMsgEl.className='modal-msg';
  try{
    if(!ctx.issue){
      createMsgEl.textContent='Creating issue…';
      ctx.issue=await window.api.createIssue({projectKey:ctx.projectKey,summary,description,issueTypeId,worklog});
      ctx.id='new-issue:'+ctx.issue.id;
      allIssues.push(ctx.issue);
      projectIssuesCache.get(ctx.projectKey)?.push(ctx.issue);
      render();
    }
    if(recheck){
      await window.api.logIssueTime(ctx.id);
      ctx.busy=false;
      closeCreateModal();
      setStatus(ctx.issue.key+' · Time verified in Tempo.','success');
      return;
    }
    if(worklog){
      createMsgEl.textContent=ctx.issue.key+' created. Checking time…';
      if(ctx.issue.recoveryFailed){
        await window.api.createWorklog({...worklog,issueId:ctx.issue.id,submissionId:ctx.id});
      }else await window.api.logIssueTime(ctx.id,worklog);
    }
    ctx.busy=false;
    closeCreateModal();
    if (!worklog) selectIssue(ctx.issue);
    setStatus(ctx.issue.key+(worklog?' · '+WorklogEditor.duration(timing.minutes)+' logged.':' created.'),'success');
  }catch(error){
    createMsgEl.className='modal-msg error';
    const detail=error.message.replace(/^Error invoking remote method .*?: Error: /,'');
    createMsgEl.textContent=(ctx.issue?ctx.issue.key+' was created. ':'')+detail;
    if(ctx.issue){
      if(ctx.issue.recoveryFailed)createMsgEl.textContent+=' Keep this form open. The draft could not be saved locally.';
      const drafts=await window.api.issueTimeDrafts().catch(()=>[]);
      ctx.uncertain=drafts.find(d=>d.id===ctx.id)?.uncertain||/Unconfirmed Tempo/.test(error.message);
      newProjectEl.textContent=ctx.issue.key;
    }
  }finally{
    ctx.busy=false;
    newEditor.lock(false);
    issueLocked(!!ctx.issue,ctx.uncertain);
    ButtonHelp.setDisabled(btnCreateSubmit, null);
    timeChoice();
    newEditor.refresh();
    recoveryLink().catch(error=>setStatus(error.message,'error'));
  }
}

btnNewIssue.addEventListener('click', openCreateModal);
btnCreateClose.addEventListener('click', closeCreateModal);
btnCreateCancel.addEventListener('click', closeCreateModal);
btnCreateSubmit.addEventListener('click', submitCreateIssue);
createModalBackdropEl.addEventListener('click', closeCreateModal);

function updateHeaderMeta() {
  const name = settingsCache?.lastDisplayName || settingsCache?.jiraEmail || 'Jira user';
  headerUserEl.textContent = name.trim().split(/\s+/).slice(0,2).map(word => word[0]).join('').toUpperCase();
  headerUserEl.title = name;
  headerUserEl.ariaLabel = name;
}

window.api.onReminderTick(status => setActiveClockState(status?.activeClock || null));

// --- clock-in / clock-out ---

function formatElapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function setActiveClockState(clock) {
  // Treat empty objects as null — main can return either when nothing runs.
  if(activeClock && activeClock.startedAt!==clock?.startedAt && !clockoutModalEl.hidden) closeClockoutModal();
  activeClock = clock && clock.issueId ? clock : null;
  renderClockBar();
  updateClockButton();



  // Drive a 1s local interval only while a clock is active. Avoids needless
  // wake-ups when no session is running.
  if (activeClock && !clockUiTimer) {
    clockUiTimer = setInterval(renderClockBar, 1000);
  } else if (!activeClock && clockUiTimer) {
    clearInterval(clockUiTimer);
    clockUiTimer = null;
  }
}

function renderClockBar() {
  if (!clockBarEl) return;
  if (!activeClock) {
    clockBarEl.setAttribute('hidden', '');
    return;
  }
  clockBarEl.removeAttribute('hidden');
  const label = activeClock.issueKey
    ? `${activeClock.issueKey} — ${activeClock.issueSummary || ''}`.trim()
    : (activeClock.issueSummary || activeClock.issueId);
  clockIssueEl.textContent = label;
  clockElapsedEl.textContent = formatElapsed(Date.now() - (activeClock.startedAt || Date.now()));
}

// Reflects whether the visible composer's selected issue is the one we're
// clocked into. Lets us swap "Clock In" with a per-issue "Stop" affordance.
function updateClockButton() {
  if (!btnClockIn) return;
  const sameIssue = activeClock && selected && String(selected.id) === String(activeClock.issueId);
  ButtonHelp.setDisabled(btnClockIn, !selected ? 'Select an issue before starting a timer.' :
    activeClock && !sameIssue ? 'Clock out of ' + (activeClock.issueKey || 'the current issue') + ' before starting another timer.' : null);
  if (activeClock && sameIssue) {
    btnClockIn.textContent = 'Clock Out…';
    btnClockIn.ariaDescription = 'Review the timer before logging time.';
    btnClockIn.classList.add('is-clocked-in');
  } else if (activeClock) {
    // Clocked into a different issue — block accidental double-starts.
    btnClockIn.textContent = '▶ Clock In';
    btnClockIn.classList.remove('is-clocked-in');
  } else {
    btnClockIn.textContent = '▶ Clock In';
    if (selected) btnClockIn.ariaDescription = 'Start timing this issue now. The interval above is for completed work.';
    btnClockIn.classList.remove('is-clocked-in');
  }
}

async function startClock() {
  if (entryBusy) return false;
  if (!selected) { setStatus('Pick an issue first.', 'error'); return false; }
  if (activeClock) {
    if (String(activeClock.issueId) === String(selected.id)) {
      // Tapping "Stop" on the active issue ends the session.
      openClockoutModal();
      return false;
    }
    setStatus(`Already clocked into ${activeClock.issueKey || 'another issue'}. Stop that session first.`, 'error');
    return false;
  }
  try {
    lockEntry(true);
    const next = await window.api.startClock({
      issueId: selected.id,
      issueKey: selected.key,
      issueSummary: selected.summary || '',
      projectKey: selected.projectKey || selected.project?.key || selected.key.split('-')[0]
    });
    setActiveClockState(next);
    clearSelection();
    return true;
  } catch (err) {
    setStatus(err.message || 'Failed to start clock.', 'error');
    return false;
  } finally {
    lockEntry(false);
  }
}

// --- clock-out modal ---

// A successful availability retry clears only the Tempo outage.
let clockoutMode = {};
function requiresClockoutReview() {
  return Boolean(clockoutMode.needsBreakReview || clockoutMode.jiraUnavailable || clockoutMode.tempoUnavailable);
}
function setClockoutMode(mode) {
  clockoutMode = mode;
  const review = requiresClockoutReview();
  const unavailable = mode.tempoUnavailable ? 'Tempo' : mode.jiraUnavailable ? 'Jira' : '';
  btnClockoutSubmit.textContent = review ? 'Stop & review' : 'Log to Tempo';
  btnClockoutSubmit.setAttribute('aria-description', review
    ? 'Stop the timer and save this range for review without logging to Tempo.'
    : 'End the timer and log the reviewed interval to Tempo.');
  clockoutMsgEl.className = 'modal-msg';
  clockoutMsgEl.textContent = unavailable
    ? unavailable + ' unavailable. Save locally with the original issue and review before submitting.'
    : review ? 'Possible break detected. Stop the timer and check this range in Review time before logging it.'
      : '';
}

function clockoutError(error) {
  return (error?.message || 'Failed to save this session.')
    .replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
}

function openClockoutModal() {
  if (!activeClock || entryBusy) return;
  if (composerEl.open) cancelEntry();
  const startedAt = activeClock.startedAt || Date.now();
  const initialIssue = {
    id: activeClock.issueId,
    key: activeClock.issueKey || '',
    summary: activeClock.issueSummary || '',
    projectKey: activeClock.projectKey || '',
    projectName: ''
  };
  clockoutSelectedIssue = initialIssue;
  clockoutIssuePicker?.destroy();
  clockoutIssuePicker = window.TempoIssuePicker.mount({
    root: clockoutIssueEl,
    api: window.api,
    initialIssue,
    initialIssues: allIssues,
    onChange: (issue) => {
      clockoutSelectedIssue = issue;
      refreshClockoutSummary();
    }
  });
  clockoutDescEl.value = '';
  const begin=new Date(startedAt), now=new Date();
  const elapsed=Math.max(0,(+now-Number(startedAt))/60000);
  const proposal = window.TimeRules.clockProposal(begin, now);
  const exact = 'Timer ' + begin.toLocaleTimeString() + ' – ' + now.toLocaleTimeString() +
    ' · ' + Math.floor(elapsed) + 'm ' + Math.floor(elapsed % 1 * 60) + 's';
  sessionEditor.set({
    ...proposal,
    exact: proposal.hours ? exact : exact + ' · No completed quarter hour yet.'
  });
  setClockoutMode({ needsBreakReview: Boolean(activeClock.needsBreakReview) });
  refreshClockoutSummary();
  clockoutModalEl.removeAttribute('hidden');
  setTimeout(() => clockoutDateEl.focus(), 50);
}

function closeClockoutModal() {
  clockoutIssuePicker?.destroy();
  clockoutIssuePicker = null;
  clockoutSelectedIssue = null;
  clockoutModalEl.setAttribute('hidden', '');
}

const sessionEditor=WorklogEditor.bind({
 pastOnly:true,ignore:()=>({timer:true}),
 onLocalOnly: tempoUnavailable => {
   if (tempoUnavailable === Boolean(clockoutMode.tempoUnavailable)) return;
   setClockoutMode({
     ...clockoutMode,
     tempoUnavailable,
     needsBreakReview: clockoutMode.needsBreakReview || Boolean(activeClock?.needsBreakReview)
   });
 },
 date:clockoutDateEl,
 container:$('#session-time'),button:btnClockoutSubmit,
 reason:()=>clockoutSelectedIssue?'':'Select a Jira issue from the results above.'
});
function refreshClockoutSummary(){sessionEditor.refresh();}

async function submitClockout() {
  if (btnClockoutSubmit.disabled) return;
  if (!activeClock || !clockoutSelectedIssue) return;
  const clock = activeClock;
  const targetIssue = clockoutSelectedIssue;
  const timing=sessionEditor.refresh();
  if(!timing)return;
  sessionEditor.lock(true);
  clockoutMsgEl.className = 'modal-msg';
  const reviewClockout = requiresClockoutReview();
  clockoutMsgEl.textContent = reviewClockout ? 'Saving for review…' : 'Logging…';
  try {
    const seconds = await window.api.clockOut({
      reviewOnly: reviewClockout,
      startedAt: clock.startedAt,
      issueId: targetIssue.id,
      description: clockoutDescEl.value.trim(),
      startDate: timing.payload.startDate,
      endDate: timing.endDate,
      startTime: timing.payload.startTime.slice(0,5),
      endInstant: new Date(Date.parse(timing.payload.startDate+'T'+timing.payload.startTime) +
        timing.payload.timeSpentSeconds*1000).toISOString(),
      endTime: timing.endTime
    });
    if (seconds?.needsBreakReview || seconds?.jiraUnavailable) {
      setClockoutMode({ ...clockoutMode, ...seconds });
      sessionEditor.lock(false);
      return;
    }
    if (seconds?.savedForReview) {
      setActiveClockState(null);
      closeClockoutModal();
      setStatus('Session saved for review. Nothing sent to Tempo.', 'success');
      await window.api.openCheckpointReview().catch(() => setStatus('Session saved. Open Review time to check it.', 'error'));
      return;
    }
    setStatus(
      `Logged ${formatHoursLabel(seconds / 3600)} to ${targetIssue.key || targetIssue.id}.`,
      'success'
    );
    setActiveClockState(null);
    closeClockoutModal();
  } catch (err) {
    if (clockoutError(err).includes('Timer saved locally')) {
      closeClockoutModal();
      setStatus(clockoutError(err), 'error');
      await window.api.openCheckpointReview();
      return;
    }
    clockoutMsgEl.textContent = clockoutError(err);
    clockoutMsgEl.className = 'modal-msg error';
    sessionEditor.lock(false);
  }
}

async function discardClock() {
  if (!activeClock) return;
  const {startedAt,issueKey}=activeClock;
  if (!await confirmDiscard('Discard this session?', 'The timer for '+(issueKey || 'this issue')+' will stop without logging time.', 'Discard session'))return;
  if(activeClock?.startedAt!==startedAt)return;
  try {
    await window.api.stopClock(startedAt);
    setActiveClockState(null);
    setStatus('Session discarded.', '');
    closeClockoutModal();
  } catch (err) {
    setStatus(err.message || 'Failed to stop clock.', 'error');
  }
}

// These actions belong to Log Work.
btnClockIn?.addEventListener('click', startClock);
btnClockStop?.addEventListener('click', openClockoutModal);
btnClockDiscard?.addEventListener('click', discardClock);
btnClockoutClose?.addEventListener('click', closeClockoutModal);
btnClockoutDiscard?.addEventListener('click', discardClock);
btnClockoutCancel?.addEventListener('click', closeClockoutModal);
btnClockoutSubmit?.addEventListener('click', submitClockout);
btnCalendarRefresh?.addEventListener('click', loadCalendarHints);
window.api.onPromptWorklog(() => {
  loadCalendarHints();
  logEditor.invalidate();
  if (composerEl.open) logEditor.refresh();
});
clockoutModalBackdropEl?.addEventListener('click', closeClockoutModal);
// Boot-time hydration so the banner reflects any persisted session even
// before the first reminder:tick fires.
window.api.getClock().then((c) => setActiveClockState(c)).catch(() => { /* ignore */ });

// --- boot ---

(async function boot() {
  const ok = await loadSettings();
  if (!ok) return;
  await recoveryLink();
  loadFilterStateFromSettings();
  await loadFavorites();
  await Promise.all([loadIssues(), loadCalendarHints()]);
})();
