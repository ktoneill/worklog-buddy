const $ = (s) => document.querySelector(s);

const fields = [
  'jiraBaseUrl', 'jiraEmail', 'tempoBaseUrl', 'jql', 'kanbanBoardId',
  'reminderMinutes', 'dailyTargetHours', 'maxDailyHours', 'maxWeeklyHours', 'nagAutoDismissSeconds', 'nagExpandSeconds', 'nagEmergencySnoozeMinutes',
  'workingHoursStart', 'workingHoursEnd', 'idleThresholdMinutes',
  'themePreference', 'jiraAuthMode', 'tempoAuthMode'
];
const checkboxes = [
  'petVisible', 'remindersEnabled', 'autoOpenOnReminder', 'reminderNotification', 'launchAtLogin',
  'workingHoursEnabled', 'demoMode', 'rendererSandboxEnabled', 'globalShortcutsEnabled',
  'calendarIncludePeople', 'calendarIncludeBody'
];
const workingDayInputs = () => document.querySelectorAll('.weekday-toggle input[data-day]');
const shortcutIds = ['checkIn', 'openLog', 'openTimesheet', 'snooze', 'clockToggle'];

// Snap a number of hours to the nearest quarter-hour. We display + persist
// time in 15-min increments; this guards against float drift in the input.
function snapQuarterHours(h) {
  const n = Number(h) || 0;
  return Math.max(0, Math.round(n * 4) / 4);
}

// In-memory working copy of the chained queries. Rendered by renderQueries();
// committed back to the store on save().
let queries = [];

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function genId() {
  return `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function setWorkingDays(days) {
  const enabled = new Set((Array.isArray(days) ? days : []).map((n) => Number(n)));
  workingDayInputs().forEach((el) => {
    el.checked = enabled.has(Number(el.dataset.day));
  });
}

function getWorkingDays() {
  return Array.from(workingDayInputs())
    .filter((el) => el.checked)
    .map((el) => Number(el.dataset.day))
    .sort((a, b) => a - b);
}

async function load() {
  $('#recovery-account').textContent = '';
  $('#recovery-attempts').replaceChildren();
  $('#recovery-records').replaceChildren();
  const { settings, creds, promptPreview, forcedDemo } = await window.api.getEditableSettings();
  for (const k of fields) {
    if ($(`#${k}`) && settings[k] != null) $(`#${k}`).value = settings[k];
  }
  // Default-log time is stored as minutes (legacy `defaultLogMinutes`) but
  // surfaced as quarter-hours in the UI now that we track time in 15-min
  // increments.
  if ($('#defaultLogHours')) {
    const mins = Number(settings.defaultLogMinutes) || 60;
    $('#defaultLogHours').value = snapQuarterHours(mins / 60) || 1;
  }
  for (const k of checkboxes) {
    if ($(`#${k}`)) $(`#${k}`).checked = !!settings[k];
  }
  for (const key of shortcutIds) {
    const el = $(`#shortcut-${key}`);
    if (el) el.value = settings.shortcuts?.[key] || '';
  }
  setWorkingDays(settings.workingDays);
  // Token placeholders indicate whether tokens are currently set
  $('#jiraToken').placeholder = creds.hasJiraToken
    ? '•••••• (saved — leave blank to keep)'
    : 'Paste your Jira API token';
  $('#tempoToken').placeholder = creds.hasTempoToken
    ? '•••••• (saved — leave blank to keep)'
    : 'Paste your Tempo API token';
  $('#calendarIcsUrl').placeholder = creds.hasCalendarIcsUrl
    ? '•••••• (saved — leave blank to keep)'
    : 'Paste an HTTPS .ics subscription URL';

  // Hydrate queries. First-run migration: if no queries are saved yet but a
  // legacy `jql` exists, seed with one entry so the user can see/edit it in
  // the new CRUD UI.
  const saved = Array.isArray(settings.jqlQueries) ? settings.jqlQueries : [];
  if (saved.length === 0 && (settings.jql || '').trim()) {
    queries = [{
      id: genId(),
      name: 'Default',
      jql: String(settings.jql).trim(),
      enabled: true
    }];
  } else {
    queries = saved.map((q) => ({
      id: q.id || genId(),
      name: q.name || 'Query',
      jql: q.jql || '',
      filterId: q.filterId,
      enabled: q.enabled !== false
    }));
  }
  renderQueries();
  if (forcedDemo) {
    $('.page-subtitle').textContent = 'Demo · Connection tests use sample data. Credentials are never saved.';
    ButtonHelp.setDisabled($('#demoMode'), 'This preview always uses sample data.');
    $('#demoMode').checked=true;
  }
  if (promptPreview) {
    showPage('Reminders');
    $('.page-subtitle').textContent = 'Check-in preview · You can change the pet’s visibility and the hover delay here. Changes stay in this preview.';
    for (const el of document.querySelectorAll('main input, main select, main textarea, main button')) {
      if (!el.dataset.page && !['petVisible','nagExpandSeconds','btn-save','btn-cancel'].includes(el.id)) {
        ButtonHelp.setDisabled(el, 'This setting is unavailable in the check-in preview. Open the full app to change it.');
      }
    }
    $('#nagExpandSeconds').scrollIntoView({block:'center'});
  }
}

function setTestResult(id, msg, kind = '') {
  const el = $(`#${id}`);
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'test-result' + (kind ? ` ${kind}` : '');
}

async function save() {
  const button = $('#btn-save');
  if (button.disabled) return;
  ButtonHelp.setDisabled(button, 'Saving your settings.');
  try {
    $('#settings-error').textContent='';
    await saveChanges();
  } catch (err) {
    $('#settings-error').textContent=err.message || 'Could not save settings.';
  } finally {
    ButtonHelp.setDisabled(button, null);
  }
}
async function saveChanges() {
  for (const id of ['maxDailyHours','maxWeeklyHours','nagExpandSeconds']) {
    const field=$('#'+id);
    if(!field.checkValidity()){showPage('Reminders');field.reportValidity();return;}
  }
  // Flush any pending input edits back into the working array before saving.
  syncQueriesFromDom();

  const patch = {};
  const numericFields = new Set([
    'reminderMinutes', 'dailyTargetHours', 'maxDailyHours', 'maxWeeklyHours', 'nagAutoDismissSeconds', 'nagExpandSeconds', 'nagEmergencySnoozeMinutes',
    'workingHoursStart', 'workingHoursEnd', 'idleThresholdMinutes'
  ]);
  for (const k of fields) {
    const v = $(`#${k}`).value;
    if (numericFields.has(k)) {
      patch[k] = Number(v) || 0;
    } else {
      patch[k] = v;
    }
  }
  // Convert the hours field back to the persisted minutes representation,
  // snapping to a 15-min multiple so storage stays clean.
  if ($('#defaultLogHours')) {
    const hrs = snapQuarterHours($('#defaultLogHours').value) || 1;
    patch.defaultLogMinutes = Math.round(hrs * 60);
  }
  patch.dailyTargetHours = snapQuarterHours(patch.dailyTargetHours) || 8;
  for (const k of checkboxes) patch[k] = !!$(`#${k}`).checked;
  patch.workingDays = getWorkingDays();
  patch.jqlQueries = queries;
  patch.shortcuts = {};
  for (const key of shortcutIds) {
    const el = $(`#shortcut-${key}`);
    patch.shortcuts[key] = el ? el.value.trim() : '';
  }

  await window.api.setSettings(patch, {
    Jira: $('#jiraToken').value, Tempo: $('#tempoToken').value,
    calendar: $('#calendarIcsUrl').value.trim() || (removeCalendar ? '' : undefined)
  });
  removeCalendar = false;
  $('#jiraToken').value = '';
  $('#tempoToken').value = '';
  $('#calendarIcsUrl').value = '';
  await load();

  if (!$('[data-settings="Recovery"]').hidden) await loadRecovery();
  // Reflect saved state briefly
  const btn = $('#btn-save');
  const orig = btn.textContent;
  btn.textContent = 'Saved ✓';
  setTimeout(() => { btn.textContent = orig; }, 900);
}

async function testKanbanBoard() {
  const boardId = ($('#kanbanBoardId').value || '').trim();
  if (!boardId) {
    setTestResult('board-test', 'Enter a board ID first.', 'err');
    return;
  }

  setTestResult('board-test', 'Testing…');
  try {
    const config = await testCandidate('board', {boardId});
    const columns = Array.isArray(config?.columns) ? config.columns.length : 0;
    const name = config?.name || `Board ${boardId}`;
    setTestResult(
      'board-test',
      `OK — ${name} (${columns} column${columns === 1 ? '' : 's'})`,
      'ok'
    );
  } catch (err) {
    setTestResult('board-test', err.message || 'Failed to load board.', 'err');
  }
}

// --- queries CRUD ---

function renderQueries() {
  const listEl = $('#queries-list');
  const emptyEl = $('#queries-empty');
  listEl.innerHTML = '';
  if (queries.length === 0) {
    emptyEl.removeAttribute('hidden');
    return;
  }
  emptyEl.setAttribute('hidden', '');

  queries.forEach((q, idx) => {
    const row = document.createElement('div');
    row.className = 'query-row' + (q.enabled ? '' : ' is-disabled');
    row.dataset.id = q.id;

    const filterBadge = q.filterId
      ? `<span class="filter-badge" title="Imported from Jira filter #${escapeHtml(q.filterId)}">filter #${escapeHtml(q.filterId)}</span>`
      : '';

    row.innerHTML = `
      <div class="query-row-head">
        <label class="query-toggle" title="Enable / disable">
          <input type="checkbox" class="q-enabled" ${q.enabled ? 'checked' : ''} />
        </label>
        <input type="text" class="q-name" placeholder="Name" value="${escapeHtml(q.name)}" />
        ${filterBadge}
        <div class="query-row-actions">
          <button class="icon-btn q-up"    type="button" title="Move up">↑</button>
          <button class="icon-btn q-down"  type="button" title="Move down">↓</button>
          <button class="btn q-test"       type="button" title="Test query">Test</button>
          ${q.filterId ? '<button class="btn q-refresh" type="button" title="Re-fetch JQL from the saved Jira filter">Refresh</button>' : ''}
          <button class="icon-btn q-delete" type="button" title="Delete">✕</button>
        </div>
      </div>
      <textarea class="q-jql" rows="2" placeholder="project = ABC AND ...">${escapeHtml(q.jql)}</textarea>
      <div class="q-test-result"></div>
    `;
    ButtonHelp.setDisabled(row.querySelector('.q-up'), idx === 0 ? 'This query is already first.' : null);
    ButtonHelp.setDisabled(row.querySelector('.q-down'), idx === queries.length - 1 ? 'This query is already last.' : null);
    listEl.appendChild(row);
  });
}

function syncQueriesFromDom() {
  const rows = $('#queries-list').querySelectorAll('.query-row');
  rows.forEach((row) => {
    const id = row.dataset.id;
    const q = queries.find((x) => x.id === id);
    if (!q) return;
    q.name = row.querySelector('.q-name').value.trim() || 'Query';
    q.jql = row.querySelector('.q-jql').value.trim();
    q.enabled = row.querySelector('.q-enabled').checked;
  });
}

function addQuery(initial = {}) {
  syncQueriesFromDom();
  queries.push({
    id: genId(),
    name: initial.name || 'New query',
    jql: initial.jql || '',
    filterId: initial.filterId,
    enabled: true
  });
  renderQueries();
  // Focus the new query's name input.
  const rows = $('#queries-list').querySelectorAll('.query-row');
  const last = rows[rows.length - 1];
  last?.querySelector('.q-name')?.focus();
}

function deleteQuery(id) {
  syncQueriesFromDom();
  queries = queries.filter((q) => q.id !== id);
  renderQueries();
}

function moveQuery(id, delta) {
  syncQueriesFromDom();
  const idx = queries.findIndex((q) => q.id === id);
  if (idx < 0) return;
  const next = idx + delta;
  if (next < 0 || next >= queries.length) return;
  const [item] = queries.splice(idx, 1);
  queries.splice(next, 0, item);
  renderQueries();
}

async function testQuery(id) {
  syncQueriesFromDom();
  const q = queries.find((x) => x.id === id);
  if (!q) return;
  const row = $(`#queries-list .query-row[data-id="${CSS.escape(id)}"]`);
  const out = row?.querySelector('.q-test-result');
  if (!out) return;
  if (!q.jql) {
    out.textContent = 'Empty JQL — nothing to test.';
    out.className = 'q-test-result err';
    return;
  }
  out.textContent = 'Testing…';
  out.className = 'q-test-result';
  try {
    const res = await testCandidate('jql', {jql:q.jql});
    const sample = res.sample?.length
      ? ` · e.g. ${res.sample.map((s) => s.key).join(', ')}`
      : '';
    out.textContent = `OK — ${res.count} issue${res.count === 1 ? '' : 's'} in first page${sample}`;
    out.className = 'q-test-result ok';
  } catch (err) {
    out.textContent = err.message || 'Failed';
    out.className = 'q-test-result err';
  }
}

async function refreshQueryFromFilter(id) {
  syncQueriesFromDom();
  const q = queries.find((x) => x.id === id);
  if (!q || !q.filterId) return;
  const row = $(`#queries-list .query-row[data-id="${CSS.escape(id)}"]`);
  const out = row?.querySelector('.q-test-result');
  if (out) { out.textContent = 'Refreshing…'; out.className = 'q-test-result'; }
  try {
    const f = await window.api.getJiraFilter(q.filterId);
    q.name = f.name || q.name;
    q.jql = f.jql || q.jql;
    renderQueries();
    const newRow = $(`#queries-list .query-row[data-id="${CSS.escape(id)}"]`);
    const newOut = newRow?.querySelector('.q-test-result');
    if (newOut) {
      newOut.textContent = 'Pulled latest JQL from Jira. Remember to Save.';
      newOut.className = 'q-test-result ok';
    }
  } catch (err) {
    if (out) {
      out.textContent = err.message || 'Failed';
      out.className = 'q-test-result err';
    }
  }
}

// Delegate all CRUD interactions on the queries list.
$('#queries-list').addEventListener('click', (e) => {
  const row = e.target.closest('.query-row');
  if (!row) return;
  const id = row.dataset.id;
  if (e.target.classList.contains('q-up'))      return moveQuery(id, -1);
  if (e.target.classList.contains('q-down'))    return moveQuery(id, +1);
  if (e.target.classList.contains('q-delete'))  return deleteQuery(id);
  if (e.target.classList.contains('q-test'))    return testQuery(id);
  if (e.target.classList.contains('q-refresh')) return refreshQueryFromFilter(id);
});

// Live-toggle the "is-disabled" class as the checkbox flips so users get
// instant visual feedback without waiting for a re-render.
$('#queries-list').addEventListener('change', (e) => {
  if (!e.target.classList.contains('q-enabled')) return;
  const row = e.target.closest('.query-row');
  if (row) row.classList.toggle('is-disabled', !e.target.checked);
});

$('#btn-add-query').addEventListener('click', () => addQuery());
$('#btn-test-board').addEventListener('click', testKanbanBoard);

// --- import from my Jira filters ---

let filterCache = [];

function openFilterModal() {
  const modal = $('#filter-modal');
  $('#filter-search').value = '';
  $('#filter-list-msg').textContent = 'Loading filters…';
  $('#filter-list').innerHTML = '<div class="hint" id="filter-list-msg">Loading filters…</div>';
  $('#filter-msg').textContent = '';
  $('#filter-msg').className = 'modal-msg';
  modal.removeAttribute('hidden');
  setTimeout(() => $('#filter-search').focus(), 50);
  loadFilters();
}

function closeFilterModal() {
  $('#filter-modal').setAttribute('hidden', '');
}

async function loadFilters() {
  try {
    filterCache = await window.api.listMyJiraFilters();
    renderFilterList('');
  } catch (err) {
    $('#filter-list').innerHTML = '';
    const msg = $('#filter-msg');
    msg.textContent = err.message || 'Failed to load filters.';
    msg.className = 'modal-msg error';
  }
}

function renderFilterList(query) {
  const listEl = $('#filter-list');
  const q = (query || '').trim().toLowerCase();
  const filtered = q
    ? filterCache.filter((f) =>
        f.name.toLowerCase().includes(q)
        || (f.description || '').toLowerCase().includes(q)
        || (f.owner || '').toLowerCase().includes(q))
    : filterCache;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="hint">${filterCache.length === 0 ? 'No filters found on your Jira account.' : 'No matches.'}</div>`;
    return;
  }

  listEl.innerHTML = '';
  for (const f of filtered) {
    const item = document.createElement('div');
    item.className = 'filter-item';
    item.dataset.id = f.id;
    item.innerHTML = `
      <div class="filter-item-head">
        <span class="filter-star" aria-hidden="true">${f.favourite ? '★' : '☆'}</span>
        <span class="filter-name">${escapeHtml(f.name)}</span>
        <span class="filter-id">#${escapeHtml(f.id)}</span>
      </div>
      <div class="filter-item-jql">${escapeHtml(f.jql || '(no JQL)')}</div>
      ${f.owner ? `<div class="filter-item-owner">owner: ${escapeHtml(f.owner)}</div>` : ''}
    `;
    item.addEventListener('click', () => pickFilter(f));
    listEl.appendChild(item);
  }
}

function pickFilter(f) {
  if (!f.jql) {
    const msg = $('#filter-msg');
    msg.textContent = 'That filter has no JQL — cannot import.';
    msg.className = 'modal-msg error';
    return;
  }
  addQuery({ name: f.name, jql: f.jql, filterId: f.id });
  closeFilterModal();
}

$('#btn-import-filter').addEventListener('click', openFilterModal);
$('#btn-filter-close').addEventListener('click', closeFilterModal);
$('#btn-filter-cancel').addEventListener('click', closeFilterModal);
$('#filter-modal-backdrop').addEventListener('click', closeFilterModal);
$('#filter-search').addEventListener('input', (e) => renderFilterList(e.target.value));

let removeCalendar = false;
function testCandidate(kind, extra = {}) {
  if (kind === 'calendar') return window.api.testDraft(kind,{url:$('#calendarIcsUrl').value.trim() || (removeCalendar ? '' : undefined)});
  const prefix = kind === 'tempo' ? '#tempo' : '#jira';
  return window.api.testDraft(kind,{base:$(prefix+'BaseUrl').value.trim(), token:$(prefix+'Token').value,
    email:$('#jiraEmail').value.trim(), ...extra});
}
async function checkConnection(kind) {
  const id = kind+'-test';
  setTestResult(id,'Testing…');
  try {
    const result = await testCandidate(kind);
    setTestResult(id, kind==='jira' ? 'Connected as '+result.displayName : kind==='calendar' ?
      'Found '+result.count+' calendar events.' : 'Tempo connected.', 'ok');
  } catch(error) { setTestResult(id,error.message,'err'); }
}
function clearCalendar(){
  removeCalendar = true;
  $('#calendarIcsUrl').value='';
  setTestResult('calendar-test','Calendar URL will be removed on Save.');
}
let recoveryBusy = false;
async function loadRecovery(item, version) {
  if (recoveryBusy) return;
  recoveryBusy = true;
  const panel = $('[data-settings="Recovery"]');
  const status = $('#recovery-status');
  panel.inert = true;
  status.textContent = 'Checking…';
  try {
    const result = item ? await window.api.recover(version,item) : '';
    const data = await window.api.recovery();
    $('#recovery-account').textContent = data.account;
    for (const key of ['attempts','records']) {
      const list = $('#recovery-'+key);
      list.textContent = data[key].length ? '' : 'Nothing to recover.';
      for (const row of data[key]) {
        const line = document.createElement('p');
        const action = document.createElement('button');
        action.className = 'btn';
        action.textContent = row.intent ? 'Recheck Tempo' : 'Review and restore…';
        action.onclick = () => loadRecovery(row,data.version);
        const type = row.collection?.replace(/([A-Z])/g,' $1').toLowerCase();
        line.append(action, '  ', type ? type+' · ' : '', row.label);
        list.append(line);
      }
    }
    status.textContent = result;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    panel.inert = false;
    recoveryBusy = false;
  }
}
$('#reload-recovery').onclick = () => loadRecovery();
function showPage(page) {
  if (page === 'Recovery') loadRecovery();
  for(const el of document.querySelectorAll('[data-settings]')) el.hidden=el.dataset.settings!==page;
  for(const el of document.querySelectorAll('.settings-tabs [data-page]')) el.setAttribute('aria-pressed',String(el.dataset.page===page));
  $('main').scrollTop=0;
}
for(const el of document.querySelectorAll('.settings-tabs [data-page]')) el.onclick=()=>showPage(el.dataset.page);
showPage('Connections');
$('#preview-picker').onclick=()=>{ $('#sample-picker').returnValue=''; $('#sample-picker').showModal(); };
$('#sample-picker').onclose=()=>{
  const key=$('#sample-picker').returnValue;
  $('#sample-result').textContent=key?'Sample '+key+' selected. Nothing logged.':'';
};
function scheduleStatus(state){
  $('#next-fire').textContent='Saved schedule · '+(!state.remindersEnabled?'Off':state.checkInOpen?'Check-in open':
    state.todayTargetComplete?'Daily target reached':state.systemIdle||state.systemSuspended||!state.workingHoursActive?'Paused':
    state.nextReminderAt?'Next reminder '+new Date(state.nextReminderAt).toLocaleString():'No reminder scheduled');
}
window.api.onReminderTick(scheduleStatus);
window.api.getReminderStatus().then(scheduleStatus);

async function refreshDiagnostics() {
  const out = $('#diagnostics-output');
  if (!out) return;
  out.value = 'Loading diagnostics...';
  try {
    const data = await window.api.getDiagnostics();
    out.value = JSON.stringify(data, null, 2);
  } catch (err) {
    out.value = err.message || String(err);
  }
}

$('#btn-save').addEventListener('click', save);
$('#btn-cancel').addEventListener('click', () => window.api.closeWindow());
$('#btn-log').addEventListener('click', () => window.api.openLog());
$('#btn-timesheet').addEventListener('click', () => window.api.openTimesheet());
$('#btn-kanban').addEventListener('click', () => window.api.openKanban());
$('#btn-close-top').addEventListener('click', () => window.api.closeWindow());
$('#btn-test-jira').addEventListener('click', () => checkConnection('jira'));
$('#btn-test-tempo').addEventListener('click', () => checkConnection('tempo'));
$('#btn-test-calendar').addEventListener('click', () => checkConnection('calendar'));
$('#btn-clear-calendar').addEventListener('click', clearCalendar);
$('#btn-refresh-diagnostics')?.addEventListener('click', refreshDiagnostics);

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(); }
  if (e.key === 'Escape') {
    if ($('#sample-picker').open) return;
    if (!$('#filter-modal').hasAttribute('hidden')) { closeFilterModal(); return; }
    window.api.closeWindow();
  }
});

load();

function renderPetAppearance(value) {
  $('#pet-name').value = value.name;
  $('#pet-appearance-status').textContent = value.imageDataUrl ? 'Custom image saved.' : 'Default animated pet.';
}
async function changePetAppearance(action) {
  const buttons = ['#btn-pet-rename', '#btn-pet-import', '#btn-pet-reset'].map($);
  buttons.forEach(button => { button.disabled = true; });
  try { renderPetAppearance(await action()); }
  catch (error) { $('#pet-appearance-status').textContent = error.message || 'Could not update pet.'; }
  finally { buttons.forEach(button => { button.disabled = false; }); }
}
$('#btn-pet-rename').onclick = () => changePetAppearance(() => window.api.renamePet($('#pet-name').value));
$('#btn-pet-import').onclick = () => changePetAppearance(() => window.api.importPetAppearance($('#pet-name').value));
$('#btn-pet-reset').onclick = () => changePetAppearance(() => window.api.resetPetAppearance());
window.api.getPetAppearance().then(renderPetAppearance).catch(() => {});
