const $ = (sel) => document.querySelector(sel);
const fromEl = $('#ts-from');
const toEl = $('#ts-to');
const bodyEl = $('#ts-body');
const statusEl = $('#ts-status');
const totalEl = $('#ts-total');
const refreshBtn = $('#ts-refresh');
const btnLog = $('#ts-log');
const btnKanban = $('#ts-kanban');
const btnSettings = $('#ts-settings');
const btnClose = $('#ts-close');
let currentView = 'list';   // 'list' | 'blocks'
let lastWorklogs = [];      // cache the last load so view toggle is instant
let lastCalendarActivities = []; // read-only calendar hints for the loaded range
let lastLoadedRange = null; // { from, to } of the last successful fetch
let selectedBlockDay = null;// YMD string — the focused day in blocks mode
let composerState = null;   // live draft-composer state; see openComposer()
let listComposerState = null; // live list-mode quick composer state
let settingsCache = null;   // cached settings for building Jira URLs
let calendarConfigured = false;
let accountIdCache = null;  // own accountId — used to gate edit/delete buttons
let blocksResizeTimer = null;
function pad(n) { return String(n).padStart(2, '0'); }
function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function parseYmd(s) {
  // Parse as local date (avoid UTC drift from `new Date("YYYY-MM-DD")`).
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
function formatHm(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return `${h}h ${m}m`;
}
function setStatus(msg, kind = '') {
  statusEl.textContent = msg || '';
  statusEl.className = 'status-bar' + (kind ? ' ' + kind : '');
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/**
 * Returns true if the given worklog row is editable/deletable:
 * the worklog must belong to the current user AND be dated in the current
 * calendar month. This mirrors the hard constraint in src/tempo.js.
 */
function isWorklogEditable(entry) {
  if (!entry) return false;
  // Month check
  const now = new Date();
  const currentYm = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const wlYm = (entry.startDate || '').slice(0, 7);
  if (wlYm !== currentYm) return false;
  // Author check — only skip if we positively know it's someone else's.
  // If accountIdCache is not yet loaded we optimistically show the buttons
  // (the server guard will reject if needed).
  if (accountIdCache && entry.authorAccountId && entry.authorAccountId !== accountIdCache) return false;
  return true;
}

function getJiraIssueUrl(issueKey) {
  const baseUrl = settingsCache?.jiraBaseUrl;
  if (!baseUrl || !issueKey) return null;
  return `${baseUrl}/browse/${issueKey}`;
}

function makeIssueKeyElement(issueKey) {
  const url = getJiraIssueUrl(issueKey);
  if (url) {
    const link = document.createElement('a');
    link.href = url;
    link.textContent = issueKey;
    link.title = `Open ${issueKey} in Jira`;
    link.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.api.openExternal(url);
    });
    return link;
  }
  const span = document.createElement('span');
  span.textContent = issueKey;
  return span;
}

// --- presets ---

function startOfWeek(d) {
  // ISO-ish: Monday as first day of the week.
  const copy = new Date(d);
  const day = (copy.getDay() + 6) % 7; // Mon=0, Sun=6
  copy.setDate(copy.getDate() - day);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function applyPreset(name) {
  const now = new Date();
  let from, to;
  switch (name) {
    case 'today':
      from = to = now;
      selectedBlockDay = ymd(now);
      break;
    case 'week': {
      from = startOfWeek(now);
      to = new Date(from);
      to.setDate(from.getDate() + 6);
      break;
    }
    case 'lastweek': {
      const thisMon = startOfWeek(now);
      from = new Date(thisMon);
      from.setDate(thisMon.getDate() - 7);
      to = new Date(thisMon);
      to.setDate(thisMon.getDate() - 1);
      break;
    }
    case 'month': {
      from = new Date(now.getFullYear(), now.getMonth(), 1);
      to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      break;
    }
    default:
      return;
  }
  fromEl.value = ymd(from);
  toEl.value = ymd(to);
  loadTimesheet();
}

// --- rendering ---

function groupByDate(worklogs) {
  const map = new Map();
  for (const w of worklogs) {
    const key = w.startDate || '—';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(w);
  }
  // Sort days descending (most recent first).
  return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
}

function calendarActivitiesForDate(date) {
  return lastCalendarActivities.filter(
    (activity) => window.CalendarHints.localYmd(activity.start) === date
  );
}

function retireCalendarActivity(activity) {
  const sourceId = String(activity?.sourceId || '');
  if (!sourceId) return;
  lastCalendarActivities = lastCalendarActivities.filter(
    (candidate) => String(candidate?.sourceId || '') !== sourceId
  );
}

function render() {
  const worklogs = lastWorklogs;
  closeListComposer();
  bodyEl.innerHTML = '';

  if (currentView === 'blocks') {
    if (!selectedBlockDay) selectedBlockDay = fromEl.value || todayYmd();
    const visibleDates = getBlockVisibleDates();
    const visibleDateSet = new Set(visibleDates);
    const visibleEntries = worklogs.filter((w) => visibleDateSet.has(w.startDate));
    const visibleCalendar = lastCalendarActivities.filter(
      (activity) => visibleDateSet.has(window.CalendarHints.localYmd(activity.start))
    );
    const visibleSec = visibleEntries.reduce((s, w) => s + (w.timeSpentSeconds || 0), 0);
    totalEl.textContent = formatHm(visibleSec);
    totalEl.title = visibleDates.length > 1
      ? `${formatHm(visibleSec)} logged from ${visibleDates[0]} to ${visibleDates[visibleDates.length - 1]}`
      : `${formatHm(visibleSec)} logged on ${selectedBlockDay}`;
    renderBlocks(visibleDates, visibleEntries, visibleCalendar);
    return;
  }

  // List mode: total is the whole range.
  totalEl.textContent = formatHm(worklogs.reduce((s, w) => s + (w.timeSpentSeconds || 0), 0));
  totalEl.title = '';

  renderList(worklogs);
}

function worklogIdOf(entry) {
  return String(entry?.tempoWorklogId || entry?.worklogId || entry?.id || '');
}

function worklogInLoadedRange(entry) {
  const date = entry?.startDate || '';
  if (!date) return false;
  const from = fromEl.value;
  const to = toEl.value;
  return (!from || date >= from) && (!to || date <= to);
}

function expandVisibleRangeToDate(date) {
  if (!date) return;
  if (!fromEl.value || date < fromEl.value) fromEl.value = date;
  if (!toEl.value || date > toEl.value) toEl.value = date;
  if (lastLoadedRange) {
    lastLoadedRange = {
      from: fromEl.value || lastLoadedRange.from,
      to: toEl.value || lastLoadedRange.to
    };
  }
}

function normalizeCreatedWorklog(payload, issue, created = {}) {
  const rawIssue = created.issue || {};
  const issueId = String(rawIssue.id || payload.issueId || issue?.id || '');
  return {
    tempoWorklogId: created.tempoWorklogId || created.worklogId || created.id || '',
    issueId,
    issueKey: issue?.key || created.issueKey || '',
    issueSummary: issue?.summary || created.issueSummary || '',
    timeSpentSeconds: Number(created.timeSpentSeconds ?? payload.timeSpentSeconds) || 0,
    billableSeconds: Number(created.billableSeconds) || 0,
    startDate: created.startDate || payload.startDate || '',
    startTime: created.startTime || payload.startTime || '',
    description: created.description ?? payload.description ?? '',
    authorAccountId: created.author?.accountId || created.authorAccountId || accountIdCache || ''
  };
}

function addWorklogInPlace(entry) {
  if (!entry?.startDate) return;
  expandVisibleRangeToDate(entry.startDate);

  const id = worklogIdOf(entry);
  const existingIdx = id
    ? lastWorklogs.findIndex((w) => worklogIdOf(w) === id)
    : -1;
  if (existingIdx >= 0) {
    lastWorklogs = [
      ...lastWorklogs.slice(0, existingIdx),
      entry,
      ...lastWorklogs.slice(existingIdx + 1)
    ];
  } else {
    lastWorklogs = [...lastWorklogs, entry];
  }
  render();
}

function updateWorklogInPlace(entry) {
  const id = worklogIdOf(entry);
  if (!id) {
    loadTimesheet();
    return;
  }
  const existingIdx = lastWorklogs.findIndex((w) => worklogIdOf(w) === id);
  if (existingIdx === -1) {
    if (worklogInLoadedRange(entry)) addWorklogInPlace(entry);
    else render();
    return;
  }
  if (!worklogInLoadedRange(entry)) {
    lastWorklogs = lastWorklogs.filter((w) => worklogIdOf(w) !== id);
  } else {
    lastWorklogs = [
      ...lastWorklogs.slice(0, existingIdx),
      entry,
      ...lastWorklogs.slice(existingIdx + 1)
    ];
  }
  render();
}

function removeWorklogInPlace(entry) {
  const id = worklogIdOf(entry);
  if (!id) {
    loadTimesheet();
    return;
  }
  lastWorklogs = lastWorklogs.filter((w) => worklogIdOf(w) !== id);
  render();
}

function renderList(worklogs) {
  const grouped = new Map(groupByDate(worklogs));
  let dates = [];
  if (fromEl.value && toEl.value && fromEl.value <= toEl.value) {
    dates = daysInRange(fromEl.value, toEl.value).reverse();
  } else {
    dates = Array.from(grouped.keys());
  }

  if (!dates.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Pick a range and click Refresh.';
    bodyEl.appendChild(empty);
    return;
  }

  for (const date of dates) {
    const entries = grouped.get(date) || [];
    const calendarEntries = calendarActivitiesForDate(date);
    const daySeconds = entries.reduce((sum, e) => sum + (e.timeSpentSeconds || 0), 0);

    const dayEl = document.createElement('div');
    dayEl.className = 'ts-day';

    const header = document.createElement('div');
    header.className = 'ts-day-header';
    const dLabel = document.createElement('div');
    dLabel.className = 'ts-day-label';
    dLabel.textContent = formatDayLabel(date);
    const dTotal = document.createElement('div');
    dTotal.className = 'ts-day-total';
    dTotal.textContent = formatHm(daySeconds);
    const dayActions = document.createElement('div');
    dayActions.className = 'ts-day-actions';
    const logBtn = document.createElement('button');
    logBtn.type = 'button';
    logBtn.className = 'btn btn-primary ts-day-log';
    logBtn.textContent = 'Log time';
    logBtn.title = `Log time on ${formatDayLabel(date)}`;
    logBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openListComposer(date, dayEl, header, { triggerBtn: logBtn });
    });
    dayActions.append(dTotal, logBtn);
    header.append(dLabel, dayActions);
    dayEl.appendChild(header);

    for (const activity of calendarEntries) {
      const calendarRow = document.createElement('div');
      calendarRow.className = 'ts-calendar-entry';

      const source = document.createElement('div');
      source.className = 'ts-calendar-source';
      source.textContent = 'Calendar';

      const main = document.createElement('div');
      main.className = 'ts-entry-main';
      const title = document.createElement('div');
      title.className = 'ts-entry-summary';
      title.textContent = activity.title || '(untitled)';
      const privacy = document.createElement('div');
      privacy.className = 'ts-entry-desc';
      privacy.textContent = 'Read-only hint · review before logging';
      main.append(title, privacy);

      const time = document.createElement('div');
      time.className = 'ts-entry-time';
      const label = document.createElement('div');
      label.className = 'ts-entry-start';
      label.textContent = window.CalendarHints.activityTimeLabel(activity);
      time.appendChild(label);

      const draftBtn = document.createElement('button');
      draftBtn.type = 'button';
      draftBtn.className = 'btn ts-calendar-draft';
      draftBtn.textContent = 'Prepare draft';
      draftBtn.ariaDescription = 'Use this event as a starting point. Choose an issue and enter the time you worked.';
      draftBtn.addEventListener('click', () => {
        openListComposer(date, dayEl, calendarRow, { calendarActivity: activity });
      });

      calendarRow.append(source, main, time, draftBtn);
      dayEl.appendChild(calendarRow);
    }

    // Sort entries by startTime within the day (earliest first).
    entries.sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

    if (entries.length === 0) {
      const emptyDay = document.createElement('button');
      emptyDay.className = 'ts-day-empty';
      emptyDay.type='button';
      emptyDay.textContent='No work logged';
      emptyDay.ariaDescription=logBtn.title;
      emptyDay.onclick=()=>openListComposer(date,dayEl,header,{triggerBtn:emptyDay});
      dayEl.appendChild(emptyDay);
    }

    for (const e of entries) {
      const editable = isWorklogEditable(e);
      const row = document.createElement('div');
      row.className = 'ts-entry';

      const keyCol = document.createElement('div');
      keyCol.className = 'ts-entry-key';
      if (e.issueKey) {
        keyCol.appendChild(makeIssueKeyElement(e.issueKey));
      } else {
        keyCol.textContent = e.issueId ? `#${e.issueId}` : '—';
      }

      const mainCol = document.createElement('div');
      mainCol.className = 'ts-entry-main';
      const summary = document.createElement('div');
      summary.className = 'ts-entry-summary';
      summary.textContent = e.issueSummary || '';
      const desc = document.createElement('div');
      desc.className = 'ts-entry-desc';
      desc.textContent = e.description || '';
      mainCol.append(summary, desc);

      const timeCol = document.createElement('div');
      timeCol.className = 'ts-entry-time';
      const dur = document.createElement('div');
      dur.className = 'ts-entry-dur';
      dur.textContent = formatHm(e.timeSpentSeconds);
      const start = document.createElement('div');
      start.className = 'ts-entry-start';
      start.textContent = (e.startTime || '').slice(0, 5);
      timeCol.append(dur, start);

      const actionsCol = document.createElement('div');
      actionsCol.className = 'ts-entry-actions';
      if (e.issueId) {
        const cloneBtn = document.createElement('button');
        cloneBtn.type = 'button';
        cloneBtn.className = 'icon-btn ts-entry-clone';
        cloneBtn.title = 'Copy this worklog into a new editable draft.';
        cloneBtn.textContent = '⧉';
        cloneBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openListComposer(date, dayEl, row, { cloneSource: e });
        });
        actionsCol.appendChild(cloneBtn);
      }
      if (editable) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'icon-btn ts-entry-edit';
        editBtn.title = 'Edit worklog';
        editBtn.textContent = '✎';
        editBtn.addEventListener('click', (ev) => { ev.stopPropagation(); openEditModal(e); });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'icon-btn ts-entry-delete';
        delBtn.title = 'Delete worklog';
        delBtn.textContent = '🗑';
        delBtn.addEventListener('click', (ev) => { ev.stopPropagation(); openDeleteModal(e); });

        actionsCol.append(editBtn, delBtn);
      }

      row.append(keyCol, mainCol, timeCol, actionsCol);
      dayEl.appendChild(row);
    }

    bodyEl.appendChild(dayEl);
  }
}

// --- blocks view ---

// Hours shown in the grid. Extended from any entry outside this window so we
// never clip a worklog.
const DEFAULT_DAY_START = 7;
const DEFAULT_DAY_END = 20;
const HOUR_HEIGHT = 36; // px per hour
const WEEK_BLOCKS_MIN_WIDTH = 980;

function daysInRange(fromStr, toStr) {
  const out = [];
  const from = parseYmd(fromStr);
  const to = parseYmd(toStr);
  // Cap to a safe upper bound to avoid runaway DOM for huge ranges.
  for (let i = 0, d = new Date(from); i < 62 && d <= to; i++) {
    out.push(ymd(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

function parseHms(s) {
  const [h = 0, m = 0, sec = 0] = String(s || '').split(':').map(Number);
  return h * 3600 + m * 60 + sec;
}

// Stable hue per issue key so blocks read as "same ticket" across the week.
function colorForKey(key) {
  const s = String(key || '—');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  const hue = Math.abs(h) % 360;
  return { bg: `hsl(${hue} 55% 40% / 0.85)`, border: `hsl(${hue} 65% 55%)` };
}

function todayYmd() {
  return ymd(new Date());
}

function useWeekBlocks() {
  return Math.max(document.documentElement.clientWidth, bodyEl.clientWidth) >= WEEK_BLOCKS_MIN_WIDTH;
}

function weekRangeForDay(ymdStr) {
  const from = startOfWeek(parseYmd(ymdStr));
  const to = new Date(from);
  to.setDate(from.getDate() + 6);
  return { from: ymd(from), to: ymd(to) };
}

function getBlockVisibleRange() {
  const day = selectedBlockDay || fromEl.value || todayYmd();
  return useWeekBlocks()
    ? weekRangeForDay(day)
    : { from: day, to: day };
}

function getBlockVisibleDates() {
  const range = getBlockVisibleRange();
  return daysInRange(range.from, range.to);
}

function shiftDay(ymdStr, delta) {
  const d = parseYmd(ymdStr);
  d.setDate(d.getDate() + delta);
  return ymd(d);
}

async function setBlockDay(ymdStr) {
  selectedBlockDay = ymdStr;
  const visibleRange = getBlockVisibleRange();
  // If the visible block range isn't inside the last loaded range, expand the load.
  const needsFetch = !lastLoadedRange
    || visibleRange.from < lastLoadedRange.from
    || visibleRange.to > lastLoadedRange.to;
  if (needsFetch) {
    await loadWorklogsForRange(visibleRange.from, visibleRange.to);
  } else {
    render();
  }
}

async function loadWorklogsForDay(ymdStr) {
  await loadWorklogsForRange(ymdStr, ymdStr);
}

async function loadWorklogsForRange(from, to) {
  setStatus('Loading worklogs and calendar hints…');
  try {
    const data = await fetchRangeData(from, to);
    lastWorklogs = data.worklogs;
    lastCalendarActivities = data.calendarActivities;
    lastLoadedRange = { from, to };
    render();
    const base = from === to
      ? `${lastWorklogs.length} worklog(s) on ${from}.`
      : `${lastWorklogs.length} worklog(s) from ${from} to ${to}.`;
    const warnings = [
      data.calendarError ? 'Calendar unavailable.' : '',
    ].filter(Boolean).join(' ');
    setStatus(warnings ? `${base} ${warnings}` : base);
  } catch (err) {
    lastWorklogs = [];
    lastCalendarActivities = [];
    setStatus(`Error: ${err.message || err}`, 'error');
    render();
  }
}

function formatBlockRangeLabel(visibleDates) {
  if (visibleDates.length <= 1) return formatDayLabel(visibleDates[0] || selectedBlockDay);
  const first = parseYmd(visibleDates[0]);
  const last = parseYmd(visibleDates[visibleDates.length - 1]);
  const sameYear = first.getFullYear() === last.getFullYear();
  const firstLabel = first.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' })
  });
  const lastLabel = last.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
  return `${firstLabel} - ${lastLabel}`;
}

function formatBlockDayTitle(ymdStr) {
  return parseYmd(ymdStr).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric'
  });
}

function renderBlocks(visibleDates, visibleEntries, visibleCalendar = []) {
  if (!selectedBlockDay) selectedBlockDay = fromEl.value || todayYmd();
  const isWeek = visibleDates.length > 1;
  const dragData = TimeBounds.load(visibleDates[0], visibleDates.length)
    .then(data => TimeBounds.spans(data.logs, data.pending))
    .catch(() => null);

  // Compute the visible hour window: default 7–20, widened to fit worklogs.
  let startHour = DEFAULT_DAY_START;
  let endHour = DEFAULT_DAY_END;
  for (const w of visibleEntries) {
    const startSec = parseHms(w.startTime);
    const endSec = startSec + (Number(w.timeSpentSeconds) || 0);
    startHour = Math.min(startHour, Math.floor(startSec / 3600));
    endHour = Math.max(endHour, Math.ceil(endSec / 3600));
  }
  for (const activity of visibleCalendar) {
    if (activity.allDay) continue;
    const start = new Date(activity.start);
    const end = new Date(activity.end);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) continue;
    const startSec = start.getHours() * 3600 + start.getMinutes() * 60;
    const endSec = end.getHours() * 3600 + end.getMinutes() * 60;
    startHour = Math.min(startHour, Math.floor(startSec / 3600));
    endHour = Math.max(endHour, Math.ceil(endSec / 3600));
  }
  startHour = Math.max(0, startHour);
  endHour = Math.min(24, Math.max(endHour, startHour + 1));
  const hourCount = endHour - startHour;

  // Root
  const grid = document.createElement('div');
  grid.className = `ts-blocks ${isWeek ? 'ts-blocks--week' : 'ts-blocks--single'}`;
  grid.style.setProperty('--ts-hour-height', `${HOUR_HEIGHT}px`);
  grid.style.setProperty('--ts-day-count', String(visibleDates.length));

  // Day navigation bar
  const nav = document.createElement('div');
  nav.className = 'ts-day-nav';
  const shiftAmount = isWeek ? 7 : 1;
  const prev = document.createElement('button');
  prev.className = 'btn icon-btn';
  prev.textContent = '◀';
  prev.title = isWeek ? 'Previous week' : 'Previous day';
  prev.addEventListener('click', () => setBlockDay(shiftDay(selectedBlockDay, -shiftAmount)));

  const next = document.createElement('button');
  next.className = 'btn icon-btn';
  next.textContent = '▶';
  next.title = isWeek ? 'Next week' : 'Next day';
  next.addEventListener('click', () => setBlockDay(shiftDay(selectedBlockDay, shiftAmount)));

  const today = document.createElement('button');
  today.className = 'btn';
  today.textContent = 'Today';
  today.addEventListener('click', () => setBlockDay(todayYmd()));

  const label = document.createElement('div');
  label.className = 'ts-day-nav-label';
  const visibleTotal = visibleEntries.reduce((s, w) => s + (w.timeSpentSeconds || 0), 0);
  label.innerHTML = `<span class="ts-day-nav-date">${escapeHtml(formatBlockRangeLabel(visibleDates))}</span>`
                 + `<span class="ts-day-nav-total">${formatHm(visibleTotal)} logged</span>`;

  const hint = document.createElement('div');
  hint.className = 'ts-day-nav-hint';
  hint.textContent = isWeek ? 'Click & drag in any day to log time' : 'Click & drag to log time';

  nav.append(prev, today, next, label, hint);
  grid.appendChild(nav);

  const header = document.createElement('div');
  header.className = 'ts-blocks-header';
  const corner = document.createElement('div');
  corner.className = 'ts-blocks-corner';
  header.appendChild(corner);
  for (const date of visibleDates) {
    const entries = visibleEntries.filter((w) => w.startDate === date);
    const daySeconds = entries.reduce((s, w) => s + (w.timeSpentSeconds || 0), 0);
    const dayHeader = document.createElement('div');
    dayHeader.className = 'ts-blocks-day-header';
    dayHeader.innerHTML = `<div class="ts-blocks-day-title">${escapeHtml(formatBlockDayTitle(date))}</div>`
                        + `<div class="ts-blocks-day-total">${formatHm(daySeconds)}</div>`;
    header.appendChild(dayHeader);
  }
  grid.appendChild(header);

  // Body
  const bodyGrid = document.createElement('div');
  bodyGrid.className = 'ts-blocks-body';
  bodyGrid.style.height = `${hourCount * HOUR_HEIGHT}px`;

  const gutter = document.createElement('div');
  gutter.className = 'ts-blocks-gutter';
  for (let h = startHour; h < endHour; h++) {
    const tick = document.createElement('div');
    tick.className = 'ts-blocks-tick';
    tick.textContent = `${pad(h)}:00`;
    gutter.appendChild(tick);
  }
  bodyGrid.appendChild(gutter);

  for (const date of visibleDates) {
    const col = document.createElement('div');
    col.className = 'ts-blocks-col ts-blocks-col--drag';
    col.dataset.startHour = String(startHour);
    col.dataset.day = date;

    for (let h = 0; h < hourCount; h++) {
      const line = document.createElement('div');
      line.className = 'ts-blocks-hourline';
      line.style.top = `${h * HOUR_HEIGHT}px`;
      col.appendChild(line);
    }

    const dayCalendar = visibleCalendar
      .filter((activity) => !activity.allDay && window.CalendarHints.localYmd(activity.start) === date)
      .sort((a, b) => String(a.start).localeCompare(String(b.start)));
    for (const activity of dayCalendar) {
      col.appendChild(buildCalendarBlock(activity, col, startHour));
    }

    const sorted = visibleEntries
      .filter((w) => w.startDate === date)
      .sort((a, b) => parseHms(a.startTime) - parseHms(b.startTime));
    const laid = layoutDay(sorted);

    for (const item of laid) {
      const { w, col: laneIdx, cols: laneTotal } = item;
      col.appendChild(buildWorklogBlock(w, laneIdx, laneTotal, startHour));
    }

    attachDragToCreate(col, startHour, endHour, date, dragData);
    bodyGrid.appendChild(col);
  }

  grid.appendChild(bodyGrid);
  bodyEl.appendChild(grid);
}

function blockDetails(block, text) {
  block.tabIndex = 0;
  block.setAttribute('aria-label', text);
  block.addEventListener('focus', () => {
    const detail = document.createElement('div');
    detail.className = 'block-focus-detail';
    detail.textContent = text;
    document.body.append(detail);
    block.addEventListener('blur', () => detail.remove(), { once: true });
  });
}

function buildCalendarBlock(activity, columnEl, startHour) {
  const draft = window.CalendarHints.activityToDraft(activity, defaultLogHours());
  const [hour = 0, minute = 0] = draft.startTime.split(':').map(Number);
  const startSec = hour * 3600 + minute * 60;
  const durationSec = Math.max(
    15 * 60,
    Math.round(window.CalendarHints.activityReferenceHours(activity, defaultLogHours()) * 3600)
  );
  const topPx = ((startSec / 3600) - startHour) * HOUR_HEIGHT;
  const heightPx = (durationSec / 3600) * HOUR_HEIGHT;

  const block = document.createElement('button');
  block.type = 'button';
  block.className = 'ts-block ts-calendar-block';
  block.style.top = `${topPx}px`;
  block.style.height = `${Math.max(20, heightPx)}px`;
  block.innerHTML = `
    <div class="ts-block-title">Prepare draft · ${escapeHtml(activity.title || '(untitled)')}</div>
    <div class="ts-block-meta">${escapeHtml(window.CalendarHints.activityTimeLabel(activity))} · calendar</div>
  `;
  block.title = `${activity.title || '(untitled)'}\nPrepare draft`;
  blockDetails(block, 'Planned · ' + window.CalendarHints.activityTimeLabel(activity) + ' · ' + block.title);
  block.addEventListener('mousedown', (event) => event.stopPropagation());
  block.addEventListener('click', (event) => {
    event.stopPropagation();
    closeComposer();
    const draftEl = document.createElement('div');
    draftEl.className = 'ts-block ts-block--draft';
    columnEl.appendChild(draftEl);
    openComposer({
      dayYmd: draft.date,
      startSec,
      endSec: startSec + durationSec,
      draftEl,
      columnEl,
      calendarActivity: activity
    });
  });
  return block;
}

function buildWorklogBlock(w, laneIdx, laneTotal, startHour) {
  const startSec = parseHms(w.startTime);
  const durSec = Math.max(300, Number(w.timeSpentSeconds) || 0);
  const topPx = ((startSec / 3600) - startHour) * HOUR_HEIGHT;
  const heightPx = (durSec / 3600) * HOUR_HEIGHT;
  const colWidthPct = 100 / laneTotal;
  const c = colorForKey(w.issueKey || w.issueId);

  const block = document.createElement('div');
  block.className = 'ts-block';
  block.style.top = `${topPx}px`;
  block.style.height = `${Math.max(18, heightPx)}px`;
  block.style.left = `calc(${laneIdx * colWidthPct}% + 2px)`;
  block.style.width = `calc(${colWidthPct}% - 4px)`;
  block.style.background = c.bg;
  block.style.borderColor = c.border;

  const title = w.issueKey || (w.issueId ? `#${w.issueId}` : '—');
  const summary = w.issueSummary || '';
  const startLabel = (w.startTime || '').slice(0, 5);
  const editable = isWorklogEditable(w);
  if (editable) {
    block.classList.add('is-editable');
    block.setAttribute('role', 'button');
    block.tabIndex = 0;
    block.setAttribute('aria-label', `Edit ${title} worklog`);
  }

  block.innerHTML = `
    <div class="ts-block-title">Logged · ${escapeHtml(title)} · ${formatHm(w.timeSpentSeconds)}</div>
    <div class="ts-block-summary">${escapeHtml(summary)}</div>
    <div class="ts-block-meta">${escapeHtml(startLabel)}</div>
  `;
  block.title = `${title} · ${formatHm(w.timeSpentSeconds)}\n`
              + `${startLabel} on ${w.startDate}\n`
              + (summary ? `${summary}\n` : '')
              + (w.description ? `\n${w.description}` : '')
              + (editable ? '\nClick to edit' : '');
  if (!editable) block.setAttribute('role','group');
  blockDetails(block, 'Logged · ' + block.title);
  // Prevent accidental drag-creation when clicking on an existing block.
  block.addEventListener('mousedown', (e) => e.stopPropagation());
  if (editable) {
    block.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditModal(w);
    });
    block.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      openEditModal(w);
    });
  }
  return block;
}

// --- drag-to-create ---

function attachDragToCreate(col, startHour, endHour, dayYmd, dragData) {
  const dayStart = TimeBounds.midnight(dayYmd);
  let busy;
  dragData.then(result => { busy = result; });
  col.addEventListener('mousedown', (e) => {
    if (!busy) {
      setStatus(busy === null ? 'Refresh to check available time before dragging.' : 'Checking available time…');
      return;
    }
    if (composerState) return;                  // already editing
    if (e.button !== 0) return;                  // left-click only
    if (e.target.closest('.ts-block')) return;   // don't start on existing block
    e.preventDefault();

    const rect = col.getBoundingClientRect();
    const anchorY = e.clientY - rect.top;
    const anchorSec = startHour * 3600 + (anchorY / HOUR_HEIGHT) * 3600;

    const tomorrow=TimeBounds.midnight(dayYmd,1);
    const model=TimeGrid.model({dayStart,tomorrow,windows:TimeBounds.gaps(dayYmd,busy)});
    // Blocks columns use local wall time rather than elapsed time on DST days.
    const at=sec=>{
      const d=new Date(dayStart);
      d.setSeconds(Math.round(sec));
      return +d;
    };
    const seconds=t=>{
      if(t===tomorrow)return 86400;
      const d=new Date(t);
      return d.getHours()*3600+d.getMinutes()*60;
    };
    const rangeAt=sec=>model.dragRange(at(anchorSec),at(sec),at(startHour*3600),at(endHour*3600));
    if(!rangeAt(anchorSec)){setStatus('Start inside a free interval.','error');return;}
    const draft = document.createElement('div');
    draft.className = 'ts-block ts-block--draft';
    draft.style.left = '2px';
    draft.style.width = 'calc(100% - 4px)';
    col.appendChild(draft);

    const updateDraft = (clientY) => {
      const y = Math.max(0, Math.min(clientY - rect.top, rect.height));
      const nowSec = startHour * 3600 + (y / HOUR_HEIGHT) * 3600;
      const range=rangeAt(nowSec);
      if(!range)return;
      const [a,b]=range.map(seconds);
      draft.dataset.duration=String((range[1]-range[0])/1000);
      const top = ((a / 3600) - startHour) * HOUR_HEIGHT;
      const height = ((b - a) / 3600) * HOUR_HEIGHT;
      draft.style.top = `${top}px`;
      draft.style.height = `${Math.max(18, height)}px`;
      draft.dataset.startSec = String(a);
      draft.dataset.endSec = String(b);
      draft.textContent = `${secToHm(a)} – ${secToHm(b)} · ${formatHm(b - a)}`;
    };

    updateDraft(e.clientY);

    const onMove = (ev) => updateDraft(ev.clientY);
    const onUp = (ev) => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      updateDraft(ev.clientY);
      const a = Number(draft.dataset.startSec);
      const b = Number(draft.dataset.endSec);
      if (!(b > a)) { draft.remove(); return; }
      openComposer({
        dayYmd,
        startSec: a,
        endSec: b,
        durationSeconds:Number(draft.dataset.duration),
        draftEl: draft,
        columnEl: col
      });
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

function secToHm(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${pad(h)}:${pad(m)}`;
}

function defaultLogHours() {
  const mins = Number(settingsCache?.defaultLogMinutes);
  const hours = (Number.isFinite(mins) && mins > 0 ? mins : 60) / 60;
  return Math.max(0.25, snapQuarterHours(hours));
}

function snapQuarterHours(hours) {
  return window.TempoTimeInputs.snapHours(hours);
}

function defaultStartForListDay(dayYmd) {
  if (dayYmd === todayYmd()) {
    const now = new Date();
    const currentSeconds = now.getHours() * 3600 + now.getMinutes() * 60;
    const completedSeconds = Math.floor(currentSeconds / (15 * 60)) * (15 * 60);
    const startSeconds = completedSeconds - Math.round(defaultLogHours() * 3600);
    return startSeconds >= 0 ? secToHm(startSeconds) : '';
  }
  return '09:00';
}

function closeListComposer() {
  if (!listComposerState) return;
  if (listComposerState.triggerBtn) {
    ButtonHelp.setDisabled(listComposerState.triggerBtn, null);
    listComposerState.triggerBtn.setAttribute('aria-expanded', 'false');
  }
  listComposerState.issuePicker?.destroy();
  listComposerState.el.close();
  listComposerState.el?.remove();
  listComposerState = null;
}

function openListComposer(dayYmd, dayEl, afterEl, options = {}) {
  closeComposer();
  closeListComposer();
  const cloneSource = options.cloneSource || null;
  const calendarActivity = options.calendarActivity || null;
  const calendarDraft = calendarActivity
    ? window.CalendarHints.activityToDraft(calendarActivity, defaultLogHours())
    : null;
  const triggerBtn = options.triggerBtn || dayEl.querySelector('.ts-day-log');

  const el = document.createElement('dialog');
  el.className = 'ts-list-composer';
  el.setAttribute('aria-label','Log time on '+formatDayLabel(dayYmd));
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `
    <div class="ts-composer-issue" data-field="issuePicker"></div>
    <div data-field="time"><input data-field="date"></div>
    <textarea data-field="description" aria-label="Description" placeholder="What did you work on?"></textarea>
    <div class="ts-list-composer-footer">
      <div class="ts-composer-msg" data-field="msg"></div>
      <div class="ts-composer-actions">
        <button type="button" class="btn" data-act="cancel">Cancel</button>
        <button type="button" class="btn btn-primary" data-act="log" aria-description="Log the displayed interval to Tempo for the selected issue." disabled>Log to Tempo</button>
      </div>
    </div>
  `;
  document.body.append(el);
  el.addEventListener('cancel',event=>{event.preventDefault();closeListComposer()});
  el.addEventListener('click',event=>{
    if(event.target!==el)return;
    const r=el.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeListComposer();
  });
  el.showModal();

  if (triggerBtn) {
    ButtonHelp.setDisabled(triggerBtn, 'Finish or cancel the open entry for this day first.');
    triggerBtn.setAttribute('aria-expanded', 'true');
  }

  listComposerState = { dayYmd, el, chosenIssue: null, triggerBtn };

  const dateInput = el.querySelector('[data-field="date"]');


  const issueEl = el.querySelector('.ts-composer-issue');
  const descEl = el.querySelector('[data-field="description"]');
  const msgEl = el.querySelector('[data-field="msg"]');
  const logBtn = el.querySelector('[data-act="log"]');

  const editor=WorklogEditor.bind({
    date:dateInput,button:logBtn,container:el.querySelector('[data-field=time]'),
    reason:()=>listComposerState?.chosenIssue?'':'Select a Jira issue from the results above.'
  });
  editor.set({
    date:cloneSource?.startDate||calendarDraft?.date||dayYmd,
    start:cloneSource?cloneSource.startTime?.slice(0,5):calendarDraft?calendarDraft.startTime:defaultStartForListDay(dayYmd),
    hours:cloneSource?cloneSource.timeSpentSeconds/3600:calendarDraft?'':defaultLogHours(),
    proposed:!cloneSource
  });
  descEl.value=cloneSource?.description||calendarDraft?.description||'';

  const initialIssue = cloneSource?.issueId
    ? {
        id: cloneSource.issueId,
        key: cloneSource.issueKey || '',
        summary: cloneSource.issueSummary || '',
        projectKey: cloneSource.projectKey || '',
        projectName: cloneSource.projectName || ''
      }
    : null;
  const issuePicker = window.TempoIssuePicker.mount({
    root: issueEl,
    api: window.api,
    initialIssue,
    orderIssues: calendarActivity
      ? (issues) => {
          const ranked = window.CalendarHints.rankIssues(calendarActivity, issues, 8);
          const rankedIds = new Set(ranked.map((issue) => String(issue.id)));
          return [...ranked, ...issues.filter((issue) => !rankedIds.has(String(issue.id)))];
        }
      : undefined,
    onChange: (issue) => {
      if (!listComposerState?.el || listComposerState.el !== el) return;
      listComposerState.chosenIssue = issue;
      editor.refresh();
    }
  });
  listComposerState.issuePicker = issuePicker;
  listComposerState.chosenIssue = initialIssue;
  editor.refresh();

  async function submit() {
    if (logBtn.disabled) return;
    const chosenIssue = listComposerState?.chosenIssue;
    if (!chosenIssue) return;
    const timing=editor.refresh();
    if(!timing)return;
    const targetDate=timing.payload.startDate;
    editor.lock(true);
    msgEl.textContent = cloneSource ? 'Cloning...' : 'Adding...';
    msgEl.className = 'ts-composer-msg';
    try {
      const payload = {
        issueId: chosenIssue.id,
        ...timing.payload,
        description:descEl.value.trim(),
        ...(calendarActivity?.sourceId
          ? { calendarSourceId: calendarActivity.sourceId, confirmedByUser: true }
          : {})
      };
      const created = await window.api.createWorklog(payload);
      msgEl.textContent = cloneSource ? 'Cloned.' : 'Logged.';
      msgEl.className = 'ts-composer-msg success';
      if (calendarActivity) retireCalendarActivity(calendarActivity);
      closeListComposer();
      addWorklogInPlace(normalizeCreatedWorklog(payload, chosenIssue, created));
      setStatus(
        calendarActivity
          ? `Converted calendar draft to a worklog on ${targetDate}.`
          : `Added worklog on ${targetDate}.`,
        'success'
      );
    } catch (err) {
      msgEl.textContent = err.message || String(err);
      msgEl.className = 'ts-composer-msg error';
      editor.lock(false);
    }
  }

  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'cancel') closeListComposer();
    if (act === 'log') submit();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeListComposer(); }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.stopPropagation();
      submit();
    }
  });

  issuePicker.focus();
}

// --- composer popover ---

function closeComposer() {
  if (!composerState) return;
  composerState.resizeObserver?.disconnect();
  if (composerState.reposition) {
    window.removeEventListener('resize', composerState.reposition);
  }
  composerState.issuePicker?.destroy();
  composerState.draftEl?.remove();
  composerState.popover?.remove();
  composerState = null;
}

function openComposer({
  dayYmd,
  startSec,
  endSec,
  durationSeconds=endSec-startSec,
  draftEl,
  columnEl,
  calendarActivity = null
}) {
  closeComposer();

  const popover = document.createElement('div');
  popover.className = 'ts-composer';
  popover.innerHTML = `
    <div class="ts-composer-head">
      <div class="ts-composer-title">New worklog</div>
      <button type="button" class="icon-btn" data-act="close" title="Cancel">✕</button>
    </div>
    <div class="ts-composer-issue" data-field="issuePicker"></div>
    <div data-field="time"><input data-field="date"></div>
    <textarea data-field="description" aria-label="Description" placeholder="What did you work on?"></textarea>
    <div class="ts-composer-footer">
      <div class="ts-composer-msg" data-field="msg"></div>
      <div class="ts-composer-actions">
        <button type="button" class="btn" data-act="cancel">Cancel</button>
        <button type="button" class="btn btn-primary" data-act="log" aria-description="Log the displayed interval to Tempo for the selected issue." disabled>Log to Tempo</button>
      </div>
    </div>
  `;

  // Insert outside the column (absolute-positioned within the blocks body)
  // so popover sizing doesn't reflow the column.
  document.body.appendChild(popover);

  composerState = {
    dayYmd,
    startSec,
    endSec,
    draftEl,
    columnEl,
    popover,
    chosenIssue: null,
    calendarActivity,
    durationConfirmed: !calendarActivity
  };

  const dateInput=popover.querySelector('[data-field=date]');


  const issueEl = popover.querySelector('.ts-composer-issue');
  const descEl = popover.querySelector('[data-field="description"]');
  const msgEl = popover.querySelector('[data-field="msg"]');
  const logBtn = popover.querySelector('[data-act="log"]');
  if (calendarActivity) {
    descEl.value = window.CalendarHints.activityToDraft(
      calendarActivity,
      defaultLogHours()
    ).description;
  }

  function updateDraftPreview() {
    const s = composerState.startSec;
    const e = composerState.endSec;
    const startHour = Number(columnEl.dataset.startHour) || 0;
    const top = ((s / 3600) - startHour) * HOUR_HEIGHT;
    const height = Math.max(18, ((e - s) / 3600) * HOUR_HEIGHT);
    draftEl.style.top = `${top}px`;
    draftEl.style.height = `${height}px`;
    draftEl.textContent = `${secToHm(s)} – ${secToHm(e)} · ${formatHm(e - s)}`;
  }
  const editor=WorklogEditor.bind({
    date:dateInput,button:logBtn,container:popover.querySelector('[data-field=time]'),
    reason:()=>composerState?.chosenIssue?'':'Select a Jira issue from the results above.',
    onChange:value=>{
      if(composerState?.popover!==popover)return;
      draftEl.hidden=!value||value.payload.startDate!==dayYmd;
      if(!value)return;
      composerState.startSec=parseHms(value.payload.startTime);
      composerState.endSec=composerState.startSec+value.payload.timeSpentSeconds;
      updateDraftPreview();
    }
  });
  editor.set({date:dayYmd,start:calendarActivity?window.CalendarHints.activityToDraft(calendarActivity).startTime:secToHm(startSec),hours:calendarActivity?'':durationSeconds/3600,proposed:!!calendarActivity});

  popover.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close' || act === 'cancel') closeComposer();
    if (act === 'log') submitComposer();
  });
  popover.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeComposer(); }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submitComposer();
  });

  const issuePicker = window.TempoIssuePicker.mount({
    root: issueEl,
    api: window.api,
    orderIssues: calendarActivity
      ? (issues) => {
          const ranked = window.CalendarHints.rankIssues(calendarActivity, issues, 8);
          const rankedIds = new Set(ranked.map((issue) => String(issue.id)));
          return [...ranked, ...issues.filter((issue) => !rankedIds.has(String(issue.id)))];
        }
      : undefined,
    onChange: (issue) => {
      if (!composerState?.popover || composerState.popover !== popover) return;
      composerState.chosenIssue = issue;
      editor.refresh();
    }
  });
  composerState.issuePicker = issuePicker;

  async function submitComposer() {
    if (logBtn.disabled) return;
    const timing=editor.refresh();
    if(!timing||!composerState.chosenIssue)return;
    editor.lock(true);
    msgEl.textContent = 'Logging…';
    msgEl.className = 'ts-composer-msg';
    try {
      const payload = {
        issueId: composerState.chosenIssue.id,
        ...timing.payload,
        description:descEl.value.trim(),
        ...(composerState.calendarActivity?.sourceId
          ? { calendarSourceId: composerState.calendarActivity.sourceId, confirmedByUser: true }
          : {})
      };
      const issue = composerState.chosenIssue;
      const convertedActivity = composerState.calendarActivity;
      const created = await window.api.createWorklog(payload);
      msgEl.textContent = 'Logged.';
      msgEl.className = 'ts-composer-msg success';
      if (convertedActivity) retireCalendarActivity(convertedActivity);
      closeComposer();
      addWorklogInPlace(normalizeCreatedWorklog(payload, issue, created));
      setStatus(
        convertedActivity
          ? `Converted calendar draft to a worklog on ${payload.startDate}.`
          : `Added worklog on ${payload.startDate}.`,
        'success'
      );
    } catch (err) {
      msgEl.textContent = err.message || String(err);
      msgEl.className = 'ts-composer-msg error';
      editor.lock(false);
    }
  }

  // Position popover next to the draft block.
  positionComposer();
  window.addEventListener('resize', positionComposer);
  composerState.reposition = positionComposer;
  composerState.resizeObserver = new ResizeObserver(positionComposer);
  composerState.resizeObserver.observe(popover);

  editor.refresh();
  issuePicker.focus();
}

function positionComposer() {
  if (!composerState) return;
  const { popover, draftEl } = composerState;
  const dr = draftEl.getBoundingClientRect();
  const pw = popover.offsetWidth || 360;
  const ph = popover.offsetHeight || 380;
  const margin = 8;
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;

  // Prefer to the right of the draft; fall back to left or below if clipped.
  let left = draftEl.hidden ? (vw - pw) / 2 : dr.right + margin;
  if (left + pw > vw - margin) left = dr.left - pw - margin;
  if (left < margin) left = Math.max(margin, (vw - pw) / 2);

  let top = draftEl.hidden ? (vh - ph) / 2 : dr.top;
  if (top + ph > vh - margin) top = Math.max(margin, vh - ph - margin);
  if (top < margin) top = margin;

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

// Assign each entry a lane so overlapping blocks sit side-by-side instead of
// stacking on top of each other. Classic sweep-line grouping.
function layoutDay(entries) {
  const out = [];
  let group = [];
  let groupEnd = -Infinity;

  const flush = () => {
    // Place each entry in the lowest lane index where it doesn't overlap.
    const lanes = []; // array of end-seconds per lane
    const withCols = group.map((w) => {
      const start = parseHms(w.startTime);
      const end = start + (Number(w.timeSpentSeconds) || 0);
      let lane = lanes.findIndex((e) => e <= start);
      if (lane === -1) { lane = lanes.length; lanes.push(end); }
      else lanes[lane] = end;
      return { w, col: lane, cols: 0, start, end };
    });
    const cols = lanes.length || 1;
    for (const it of withCols) it.cols = cols;
    out.push(...withCols);
    group = [];
    groupEnd = -Infinity;
  };

  for (const w of entries) {
    const start = parseHms(w.startTime);
    const end = start + (Number(w.timeSpentSeconds) || 0);
    if (group.length && start >= groupEnd) flush();
    group.push(w);
    groupEnd = Math.max(groupEnd, end);
  }
  if (group.length) flush();
  return out;
}

function formatDayLabel(ymdStr) {
  if (!ymdStr || ymdStr === '—') return ymdStr;
  const d = parseYmd(ymdStr);
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

// --- edit / delete modals ---

const editModal = document.getElementById('edit-modal');
const editModalClose = document.getElementById('edit-modal-close');
const editCancel = document.getElementById('edit-cancel');
const editSubmit = document.getElementById('edit-submit');
const editModalMsg = document.getElementById('edit-modal-msg');
const editIssuePickerEl = document.getElementById('edit-issue-picker');
const editDateInput = document.getElementById('edit-date');


const editDescInput = document.getElementById('edit-desc');

const deleteModal = document.getElementById('delete-modal');
const deleteModalClose = document.getElementById('delete-modal-close');
const deleteCancel = document.getElementById('delete-cancel');
const deleteSubmit = document.getElementById('delete-submit');
const deleteModalMsg = document.getElementById('delete-modal-msg');
const deleteSummaryEl = document.getElementById('delete-summary');

let activeEditEntry = null;
let editSelectedIssue = null;
let editIssuePicker = null;
let activeDeleteEntry = null;

const editEditor=WorklogEditor.bind({
  ignore:()=>({worklogId:activeEditEntry?.tempoWorklogId ?? activeEditEntry?.id}),
  date:editDateInput,container:$('#edit-time'),button:editSubmit,
  reason:()=>editSelectedIssue?'':'Select a Jira issue from the results above.'
});
function openEditModal(entry) {
  activeEditEntry = entry;
  editModalMsg.textContent = '';
  editModalMsg.className = 'ts-modal-msg';

  editSelectedIssue = {
    id: entry.issueId,
    key: entry.issueKey || '',
    summary: entry.issueSummary || '',
    projectKey: String(entry.issueKey || '').split('-')[0] || '',
    projectName: ''
  };
  editIssuePicker?.destroy();
  editIssuePicker = window.TempoIssuePicker.mount({
    root: editIssuePickerEl,
    api: window.api,
    initialIssue: editSelectedIssue,
    onChange: (issue) => {
      editSelectedIssue = issue;
      editEditor.refresh();
    }
  });
  editEditor.set({date:entry.startDate,start:entry.startTime?.slice(0,5),hours:entry.timeSpentSeconds/3600});
  editDescInput.value = entry.description || '';

  editModal.hidden = false;
  editDateInput.focus();
}

function closeEditModal() {
  editIssuePicker?.destroy();
  editIssuePicker = null;
  editSelectedIssue = null;
  editModal.hidden = true;
  activeEditEntry = null;
}

async function submitEditModal() {
  if (editSubmit.disabled) return;
  if (!activeEditEntry || !editSelectedIssue) return;
  const timing=editEditor.refresh();
  if(!timing)return;
  editEditor.lock(true);
  editModalMsg.textContent = 'Saving…';
  editModalMsg.className = 'ts-modal-msg';
  try {
    const entry = activeEditEntry;
    const payload={worklogId:entry.tempoWorklogId,issueId:editSelectedIssue.id,...timing.payload,description:editDescInput.value.trim()};
    const updated = await window.api.updateWorklog(payload);
    const nextEntry = {
      ...entry,
      issueId: String(editSelectedIssue.id || entry.issueId || ''),
      issueKey: editSelectedIssue.key || entry.issueKey || '',
      issueSummary: editSelectedIssue.summary || entry.issueSummary || '',
      tempoWorklogId: updated.tempoWorklogId || updated.worklogId || updated.id || entry.tempoWorklogId,
      timeSpentSeconds: Number(updated.timeSpentSeconds ?? payload.timeSpentSeconds) || 0,
      billableSeconds: Number(updated.billableSeconds ?? entry.billableSeconds) || 0,
      startDate: updated.startDate || payload.startDate,
      startTime: updated.startTime || payload.startTime,
      description: updated.description ?? payload.description,
      authorAccountId: updated.author?.accountId || updated.authorAccountId || entry.authorAccountId || accountIdCache || ''
    };
    editModalMsg.textContent = 'Saved!';
    editModalMsg.className = 'ts-modal-msg success';
    setTimeout(() => {
      closeEditModal();
      updateWorklogInPlace(nextEntry);
    }, 600);
  } catch (err) {
    editModalMsg.textContent = err.message || String(err);
    editModalMsg.className = 'ts-modal-msg error';
    editEditor.lock(false);
  }
}

function openDeleteModal(entry) {
  activeDeleteEntry = entry;
  deleteModalMsg.textContent = '';
  deleteModalMsg.className = 'ts-modal-msg';
  ButtonHelp.setDisabled(deleteSubmit, null);

  const key = entry.issueKey || (entry.issueId ? `#${entry.issueId}` : '—');
  const summary = entry.issueSummary ? ` — ${entry.issueSummary}` : '';
  const date = entry.startDate || '—';
  const dur = formatHm(entry.timeSpentSeconds);
  const startT = (entry.startTime || '').slice(0, 5);
  const desc = entry.description ? `\n"${entry.description}"` : '';
  deleteSummaryEl.textContent = `${key}${summary}\n${date} at ${startT} · ${dur}${desc}`;

  deleteModal.hidden = false;
  deleteSubmit.focus();
}

function closeDeleteModal() {
  deleteModal.hidden = true;
  activeDeleteEntry = null;
}

async function submitDeleteModal() {
  if (deleteSubmit.disabled) return;
  if (!activeDeleteEntry) return;
  ButtonHelp.setDisabled(deleteSubmit, 'Deleting this worklog from Tempo.');
  deleteModalMsg.textContent = 'Deleting…';
  deleteModalMsg.className = 'ts-modal-msg';
  try {
    const entry = activeDeleteEntry;
    await window.api.deleteWorklog(entry.tempoWorklogId);
    deleteModalMsg.textContent = 'Deleted.';
    deleteModalMsg.className = 'ts-modal-msg success';
    setTimeout(() => {
      closeDeleteModal();
      removeWorklogInPlace(entry);
      // The main process also removes any calendar-conversion link. Refresh
      // the range so its source hint can return immediately after deletion.
      loadTimesheet();
    }, 600);
  } catch (err) {
    deleteModalMsg.textContent = err.message || String(err);
    deleteModalMsg.className = 'ts-modal-msg error';
    ButtonHelp.setDisabled(deleteSubmit, null);
  }
}

// Modal event wiring
editModalClose.addEventListener('click', closeEditModal);
editCancel.addEventListener('click', closeEditModal);
editSubmit.addEventListener('click', submitEditModal);
document.getElementById('edit-modal-backdrop').addEventListener('click', closeEditModal);
editModal.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); closeEditModal(); }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submitEditModal();
});

deleteModalClose.addEventListener('click', closeDeleteModal);
deleteCancel.addEventListener('click', closeDeleteModal);
deleteSubmit.addEventListener('click', submitDeleteModal);
document.getElementById('delete-modal-backdrop').addEventListener('click', closeDeleteModal);
deleteModal.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); closeDeleteModal(); }
});

// --- data ---

async function fetchRangeData(from, to) {
  const worklogsPromise = window.api.listWorklogs({ from, to });
  const calendarPromise = calendarConfigured
    ? window.api.listCalendarActivities({ from, to })
    : Promise.resolve([]);
  const [worklogsResult, calendarResult] = await Promise.allSettled([
    worklogsPromise,
    calendarPromise,
  ]);
  if (worklogsResult.status === 'rejected') throw worklogsResult.reason;
  const worklogs = worklogsResult.value || [];
  const calendarActivities = calendarResult.status === 'fulfilled'
    ? (calendarResult.value || [])
    : [];
  return {
    worklogs,
    calendarActivities: window.CalendarHints.filterConvertedActivities(
      calendarActivities,
      worklogs
    ),
    calendarError: calendarResult.status === 'rejected'
      ? calendarResult.reason
      : null,
  };
}

async function loadTimesheet() {
  const from = fromEl.value;
  const to = toEl.value;
  if (!from || !to) { setStatus('Pick a date range.', 'error'); return; }
  if (from > to) { setStatus('"From" must be on or before "To".', 'error'); return; }

  bodyEl.innerHTML = '<div class="empty">Loading…</div>';
  setStatus('Loading worklogs and calendar hints…');
  ButtonHelp.setDisabled(refreshBtn, 'Refreshing worklogs for the selected dates.');
  try {
    const data = await fetchRangeData(from, to);
    lastWorklogs = data.worklogs;
    lastCalendarActivities = data.calendarActivities;
    lastLoadedRange = { from, to };
    render();
    const message = `${lastWorklogs.length} worklog(s), ${lastCalendarActivities.length} calendar hint(s) from ${from} to ${to}.`;
    const warnings = [
      data.calendarError ? 'Calendar unavailable.' : '',
    ].filter(Boolean).join(' ');
    setStatus(warnings ? `${message} ${warnings}` : message);
  } catch (err) {
    lastWorklogs = [];
    lastCalendarActivities = [];
    lastLoadedRange = null;
    bodyEl.innerHTML = `<div class="empty">Failed to load.<div class="hint">${escapeHtml(err.message || String(err))}</div></div>`;
    totalEl.textContent = '0h 0m';
    setStatus('Error loading timesheet.', 'error');
  } finally {
    ButtonHelp.setDisabled(refreshBtn, null);
  }
}

// --- events ---

refreshBtn.addEventListener('click', loadTimesheet);
window.api.onPromptWorklog(() => {
  if (!composerState && !listComposerState && editModal.hidden && deleteModal.hidden) loadTimesheet();
  else setStatus('Time logged from Tempo. Refresh after finishing your edit.');
});
$('#open-pending').onclick=()=>window.api.openCheckpointReview();
btnLog.addEventListener('click', () => window.api.openLog());
btnKanban.addEventListener('click', () => window.api.openKanban());
btnSettings.addEventListener('click', () => window.api.openSettings());
btnClose.addEventListener('click', () => window.api.closeWindow());
document.querySelectorAll('.ts-presets .btn').forEach((b) => {
  b.addEventListener('click', () => applyPreset(b.dataset.preset));
});
document.querySelectorAll('.ts-view-btn').forEach((b) => {
  b.addEventListener('click', async () => {
    const v = b.dataset.view;
    if (!v || v === currentView) return;
    closeComposer();
    closeListComposer();
    currentView = v;
    document.querySelectorAll('.ts-view-btn').forEach((x) => {
      x.classList.toggle('is-active', x.dataset.view === currentView);
    });
    if (currentView === 'blocks') {
      // Enter single-day mode on whichever day is most reasonable: today if
      // it falls in the loaded range, else the range start.
      const t = todayYmd();
      const pick = (lastLoadedRange
        && t >= lastLoadedRange.from && t <= lastLoadedRange.to)
        ? t
        : (fromEl.value || t);
      await setBlockDay(pick);
    } else {
      render();
    }
  });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {

    if (composerState) { closeComposer(); e.preventDefault(); return; }
    if (listComposerState) { closeListComposer(); e.preventDefault(); return; }
    window.api.closeWindow();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    if (!composerState && !listComposerState) loadTimesheet();
  }
});
window.addEventListener('resize', () => {
  if (currentView !== 'blocks') return;
  clearTimeout(blocksResizeTimer);
  blocksResizeTimer = setTimeout(() => {
    if (currentView === 'blocks') setBlockDay(selectedBlockDay || fromEl.value || todayYmd());
  }, 120);
});
// --- boot ---

(async function boot() {
  // Load settings for Jira URL generation and own accountId.
  try {
    const { settings, creds } = await window.api.getSettings();
    settingsCache = settings;
    accountIdCache = settings.accountId || null;
    calendarConfigured = !!creds.hasCalendarIcsUrl || !!settings.demoMode;
  } catch (err) {
    console.warn('[timesheet] failed to load settings:', err);
  }
  // Default to this week on open.
  applyPreset('week');
})();
