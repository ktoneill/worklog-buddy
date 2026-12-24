const $ = (sel) => document.querySelector(sel);

const boardEl = $('#kanban-board');
const emptyEl = $('#kanban-empty');
const boardNameEl = $('#board-name');
const boardMetaEl = $('#board-meta');
const statusEl = $('#status');
const btnRefresh = $('#btn-refresh');
const btnLog = $('#btn-log');
const btnTimesheet = $('#btn-timesheet');
const btnSettings = $('#btn-settings');
const btnClose = $('#btn-close');

const modalEl = $('#worklog-modal');
const modalBackdropEl = $('#worklog-modal-backdrop');
const btnModalClose = $('#btn-modal-close');
const btnModalCancel = $('#btn-modal-cancel');
const btnModalSubmit = $('#btn-modal-submit');
const worklogIssueEl = $('#worklog-issue');
const worklogDescriptionEl = $('#worklog-description');

const worklogDateEl = $('#worklog-date');

const worklogMsgEl = $('#worklog-msg');

let settingsCache = null;
let credsCache = null;
let boardConfig = null;
let boardIssues = [];
let selectedIssue = null;
let issuePicker = null;
const KANBAN_ASSIGNEE_SCOPE = 'currentUser';

function setStatus(msg, kind = '') {
  statusEl.textContent = msg || '';
  statusEl.className = 'status-bar' + (kind ? ` ${kind}` : '');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function getConfiguredBoardId() {
  return String(settingsCache?.kanbanBoardId || '').trim();
}

function getIssueUrl(issueKey) {
  const baseUrl = settingsCache?.jiraBaseUrl;
  if (!baseUrl || !issueKey) return '';
  return `${baseUrl.replace(/\/+$/, '')}/browse/${issueKey}`;
}

function getAssigneeInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
  if (parts.length === 0) return '?';
  return parts.map((p) => p[0]).join('').toUpperCase();
}

function priorityClass(priority) {
  const p = String(priority || '').trim().toLowerCase();
  if (p.includes('highest') || p.includes('blocker')) return 'priority-highest';
  if (p.includes('high')) return 'priority-high';
  if (p.includes('medium')) return 'priority-medium';
  if (p.includes('low') || p.includes('lowest')) return 'priority-low';
  return 'priority-none';
}

function showPrompt(title, msg) {
  boardConfig = null;
  boardIssues = [];
  boardNameEl.textContent = title;
  boardMetaEl.textContent = '';
  boardEl.innerHTML = `<div class="empty">${escapeHtml(title)}<div class="hint">${escapeHtml(msg)}</div></div>`;
}

async function loadSettings() {
  const { settings, creds } = await window.api.getSettings();
  settingsCache = settings;
  credsCache = creds;

  if (!settings.jiraBaseUrl || !settings.jiraEmail || !creds.hasJiraToken) {
    showPrompt(
      'Setup required',
      'Open Settings to add your Jira credentials before using the board.'
    );
    return false;
  }

  if (!getConfiguredBoardId()) {
    showPrompt(
      'Board not configured',
      'Open Settings and add a Jira board ID to enable the Kanban view.'
    );
    return false;
  }

  return true;
}

function groupColumns(config, issues) {
  const cols = (config?.columns || []).map((col, idx) => ({
    id: `col_${idx}`,
    name: col.name || `Column ${idx + 1}`,
    statuses: Array.isArray(col.statuses) ? col.statuses : [],
    issues: []
  }));
  const byStatusId = new Map();
  cols.forEach((col, idx) => {
    col.statuses.forEach((status) => byStatusId.set(String(status.id), idx));
  });

  const unmapped = [];
  issues.forEach((issue) => {
    const idx = byStatusId.get(String(issue.statusId || ''));
    if (idx == null) unmapped.push(issue);
    else cols[idx].issues.push(issue);
  });

  cols.forEach((col) => {
    col.issues.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  });
  if (unmapped.length > 0) {
    unmapped.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
    cols.push({
      id: 'col_unmapped',
      name: 'Other',
      statuses: [],
      issues: unmapped,
      isUnmapped: true
    });
  }

  return cols;
}

function renderCard(issue) {
  const card = document.createElement('div');
  card.className = 'kanban-card';
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.title = 'Log work on this issue';

  const header = document.createElement('div');
  header.className = 'kanban-card-header';

  const left = document.createElement('div');
  left.className = 'kanban-card-keyrow';
  if (issue.issueTypeIcon) {
    const icon = document.createElement('img');
    icon.className = 'kanban-card-typeicon';
    icon.src = issue.issueTypeIcon;
    icon.alt = issue.issueType || 'Issue type';
    icon.title = issue.issueType || 'Issue type';
    left.appendChild(icon);
  }

  const key = document.createElement('a');
  key.className = 'kanban-card-key';
  key.textContent = issue.key;
  key.href = getIssueUrl(issue.key);
  key.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (key.href) window.api.openExternal(key.href);
  });
  left.appendChild(key);

  if (issue.projectName) {
    const project = document.createElement('span');
    project.className = 'kanban-card-project';
    project.textContent = issue.projectName;
    project.title = issue.projectKey
      ? `${issue.projectName} (${issue.projectKey})`
      : issue.projectName;
    left.appendChild(project);
  }

  const priority = document.createElement('div');
  priority.className = `kanban-priority ${priorityClass(issue.priority)}`;
  priority.title = issue.priority || 'No priority';
  priority.textContent = issue.priority || 'No priority';

  header.append(left, priority);

  const body = document.createElement('div');
  body.className = 'kanban-card-body';
  body.textContent = issue.summary || '(No summary)';

  const footer = document.createElement('div');
  footer.className = 'kanban-card-footer';

  const assignee = document.createElement('div');
  assignee.className = 'kanban-assignee';
  if (issue.assigneeAvatarUrl) {
    const avatar = document.createElement('img');
    avatar.className = 'kanban-assignee-avatar';
    avatar.src = issue.assigneeAvatarUrl;
    avatar.alt = issue.assigneeName || 'Assignee';
    assignee.appendChild(avatar);
  } else {
    const avatar = document.createElement('div');
    avatar.className = 'kanban-assignee-avatar kanban-assignee-fallback';
    avatar.textContent = getAssigneeInitials(issue.assigneeName);
    assignee.appendChild(avatar);
  }

  const assigneeName = document.createElement('span');
  assigneeName.className = 'kanban-assignee-name';
  assigneeName.textContent = issue.assigneeName || 'Unassigned';
  assignee.appendChild(assigneeName);

  const status = document.createElement('div');
  status.className = 'kanban-card-status';
  status.textContent = issue.statusName || 'Unknown';

  footer.append(assignee, status);
  card.append(header, body, footer);

  card.addEventListener('click', () => openWorklogModal(issue));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openWorklogModal(issue);
    }
  });

  return card;
}

function renderBoard() {
  if (!boardConfig) {
    boardEl.innerHTML = '';
    boardEl.appendChild(emptyEl);
    return;
  }

  const cols = groupColumns(boardConfig, boardIssues);
  const issueCount = cols.reduce((sum, col) => sum + col.issues.length, 0);

  boardNameEl.textContent = boardConfig.name || `Board ${boardConfig.id}`;
  const scopeLabel = KANBAN_ASSIGNEE_SCOPE === 'currentUser' ? 'assigned to you' : 'on this board';
  boardMetaEl.textContent = `${issueCount} issue${issueCount === 1 ? '' : 's'} ${scopeLabel} across ${cols.length} column${cols.length === 1 ? '' : 's'}`;

  boardEl.innerHTML = '';
  if (cols.length === 0) {
    boardEl.innerHTML = '<div class="empty">No columns found for this board.</div>';
    return;
  }

  cols.forEach((col) => {
    const el = document.createElement('section');
    el.className = 'kanban-column' + (col.isUnmapped ? ' is-unmapped' : '');

    const header = document.createElement('div');
    header.className = 'kanban-column-header';

    const title = document.createElement('div');
    title.className = 'kanban-column-title';
    title.textContent = col.name;

    const count = document.createElement('div');
    count.className = 'kanban-column-count';
    count.textContent = String(col.issues.length);

    header.append(title, count);
    el.appendChild(header);

    if (col.statuses.length > 0) {
      const meta = document.createElement('div');
      meta.className = 'kanban-column-meta';
      meta.textContent = col.statuses.map((s) => s.name).join(' • ');
      el.appendChild(meta);
    } else if (col.isUnmapped) {
      const meta = document.createElement('div');
      meta.className = 'kanban-column-meta';
      meta.textContent = 'Statuses not mapped to a board column';
      el.appendChild(meta);
    }

    const list = document.createElement('div');
    list.className = 'kanban-column-cards';
    if (col.issues.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'kanban-column-empty';
      empty.textContent = KANBAN_ASSIGNEE_SCOPE === 'currentUser'
        ? 'No issues assigned to you'
        : 'No issues';
      list.appendChild(empty);
    } else {
      col.issues.forEach((issue) => list.appendChild(renderCard(issue)));
    }
    el.appendChild(list);
    boardEl.appendChild(el);
  });
}

const boardEditor=WorklogEditor.bind({
 date:worklogDateEl,container:$('#board-time'),button:btnModalSubmit,
 reason:()=>!selectedIssue?'Select a Jira issue from the results above.':!credsCache?.hasTempoToken?'Add a Tempo token in Settings.':''
});
function openWorklogModal(issue) {
  selectedIssue = issue;
  issuePicker?.destroy();
  issuePicker = window.TempoIssuePicker.mount({
    root: worklogIssueEl,
    api: window.api,
    initialIssue: issue,
    initialIssues: boardIssues,
    onChange: (nextIssue) => {
      selectedIssue = nextIssue;
      boardEditor.refresh();
    }
  });
  worklogDescriptionEl.value = '';
  // Default minutes -> hours (snapped to 15-min increments).
  const defMins = Number(settingsCache?.defaultLogMinutes) || 60;
  worklogMsgEl.textContent='';
  boardEditor.set(WorklogEditor.proposal(defMins/60));
  modalEl.removeAttribute('hidden');
  setTimeout(() => worklogDateEl.focus(), 40);
}

function closeWorklogModal() {
  issuePicker?.destroy();
  issuePicker = null;
  modalEl.setAttribute('hidden', '');
  selectedIssue = null;
}

async function submitWorklog() {
  if (btnModalSubmit.disabled) return;
  if (!selectedIssue) return;

  const timing=boardEditor.refresh();
  if(!timing)return;

  boardEditor.lock(true);
  worklogMsgEl.textContent = 'Logging…';
  worklogMsgEl.className = 'modal-msg';
  try {
    await window.api.createWorklog({
      issueId: selectedIssue.id,
      ...timing.payload,
      description:worklogDescriptionEl.value.trim()
    });
    const label = WorklogEditor.duration(timing.minutes);
    worklogMsgEl.textContent = `Logged ${label} to ${selectedIssue.key}.`;
    worklogMsgEl.className = 'modal-msg success';
    setStatus(`Logged ${label} to ${selectedIssue.key}.`, 'success');
    setTimeout(closeWorklogModal, 700);
  } catch (err) {
    worklogMsgEl.textContent = err.message || 'Failed to log work.';
    worklogMsgEl.className = 'modal-msg error';
    setStatus(err.message || 'Failed to log work.', 'error');
    boardEditor.lock(false);
  }
}

async function refreshBoard() {
  const ok = await loadSettings();
  if (!ok) return;

  const boardId = getConfiguredBoardId();
  boardNameEl.textContent = `Board ${boardId}`;
  boardMetaEl.textContent = '';
  boardEl.innerHTML = '<div class="empty">Loading board…</div>';
  setStatus('Loading board…');
  ButtonHelp.setDisabled(btnRefresh, 'Loading board columns and issues.');

  try {
    const [config, issues] = await Promise.all([
      window.api.getBoardConfig(boardId),
      window.api.getBoardIssues(boardId, {
        maxResults: 100,
        assignee: KANBAN_ASSIGNEE_SCOPE
      })
    ]);
    boardConfig = config;
    boardIssues = issues || [];
    renderBoard();
    const issueLabel = KANBAN_ASSIGNEE_SCOPE === 'currentUser'
      ? 'your assigned board issue'
      : 'board issue';
    if (!credsCache?.hasTempoToken) {
      setStatus(`Loaded ${boardIssues.length} ${issueLabel}(s). Tempo token missing, so logging is disabled.`, 'error');
    } else {
      setStatus(`Loaded ${boardIssues.length} ${issueLabel}(s).`);
    }
  } catch (err) {
    boardConfig = null;
    boardIssues = [];
    showPrompt('Failed to load board', err.message || String(err));
    setStatus('Kanban load failed.', 'error');
  } finally {
    ButtonHelp.setDisabled(btnRefresh, null);
  }
}

btnRefresh.addEventListener('click', refreshBoard);
btnLog.addEventListener('click', () => window.api.openLog());
btnTimesheet.addEventListener('click', () => window.api.openTimesheet());
btnSettings.addEventListener('click', () => window.api.openSettings());
btnClose.addEventListener('click', () => window.api.closeWindow());

btnModalClose.addEventListener('click', closeWorklogModal);
btnModalCancel.addEventListener('click', closeWorklogModal);
btnModalSubmit.addEventListener('click', submitWorklog);
modalBackdropEl.addEventListener('click', closeWorklogModal);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!modalEl.hasAttribute('hidden')) {
      closeWorklogModal();
      e.preventDefault();
      return;
    }
    window.api.closeWindow();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !modalEl.hasAttribute('hidden')) {
    submitWorklog();
    e.preventDefault();
  }
});

(async function boot() {
  await refreshBoard();
})();
