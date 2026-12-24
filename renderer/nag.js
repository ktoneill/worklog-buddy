'use strict';
const $ = (id) => document.getElementById(id);
const promptId = new URLSearchParams(location.search).get('prompt');
const topics = new Map();
const notice = $('notice');
let eventContext = null;
let currentId,
  currentSince,
  elapsedTimer,
  clock,
  view = 'all',
  selectedProject = null,
  loading = true,
  partial = false,
  saving = false,
  retry = null;

const list = $('issues');
let morePages = false, total = 0,
  offset = 0,
  generation = 0;
let expanded = false,
  pending = null,
  hoverTimer = null,
  hoverDelay = null;
let hovered = false,
  retainedRows = false;

function cancelHover() {
  clearTimeout(hoverTimer);
  hoverTimer = null;
}
function startHover() {
  if (hoverDelay === null || !hovered || expanded || saving || retry || hoverTimer !== null) return;
  hoverTimer = setTimeout(expand, hoverDelay);
}
document.body.addEventListener('mouseenter', () => {
  hovered = true;
  startHover();
});
document.body.addEventListener('mouseleave', () => {
  hovered = false;
  cancelHover();
});
window.addEventListener('pagehide', cancelHover);
function expand() {
  cancelHover();
  if (saving || retry) return;
  expanded = true;
  render(true);
  return loadMore();
}

// Fetch only the next page. Explicit search needs the complete ranked catalog.
async function loadMore() {
  if (saving || (!morePages && offset >= total && (!retainedRows || $('browse').hidden))) return;
  if (pending) return pending;
  const version = generation;
  const searchAll = !$('browse').hidden;
  // A refresh can preserve older rows under the pointer. Explicit browsing
  // needs the latest rank order, including the start of the catalog.
  const reset = searchAll && retainedRows;
  const start = reset ? 0 : offset;
  pending = window.api
    .promptPage(promptId, start, searchAll)
    .then(({items,total:count,more,removed}) => {
      if (version !== generation || saving) return;
      total = count;
      morePages = more;
      for (const id of removed) topics.delete(id);
      if (removed.includes(currentId)) currentId = currentSince = null;
      if (reset) {
        topics.clear();
        retainedRows = false;
      }
      offset = items.length ? start + items.length : total;
      merge(items.filter(item => !removed.includes(item.id)));
      render(true);
    })
    .catch(() => {
      if (version === generation) {
        partial = true;
        render(true);
      }
    })
    .finally(() => {
      if (version !== generation) return;
      pending = null;
      if (!searchAll && !$('browse').hidden && !partial) loadMore();
      else if (eventContext && !list.childElementCount) render();
    });
  return pending;
}
list.addEventListener('scroll', () => {
  if (expanded && list.scrollHeight - list.scrollTop - list.clientHeight < 240) loadMore();
});
list.addEventListener(
  'wheel',
  (e) => {
    if (!expanded && e.deltaY > 0) {
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? list.clientHeight : 1);
      e.preventDefault();
      Promise.resolve(expand()).then(() => {
        list.scrollTop += delta;
      });
    }
  },
  { passive: false }
);

function customer(project) {
  const parts = String(project.name || project.key)
    .split('/')
    .map((p) => p.trim());
  while (parts.length > 1 && /^(USA|ENT|SP)$/i.test(parts[0])) parts.shift();
  return parts[0];
}
function merge(items) {
  for (const item of items) {
    const id = String(item.id);
    topics.set(id, { ...topics.get(id), ...item, id });
  }
}
function visible() {
  const query = $('search').value.trim().toLowerCase();
  const browsing = !$('browse').hidden;
  let items = [...topics.values()];
  if (eventContext) {
    items = items.filter(i => i.kind !== 'project');
    if (!query) return CalendarHints.rankIssues(eventContext.activity, items, 3);
  }
  if (!browsing) return expanded ? items : items.slice(0, 4);
  if (selectedProject)
    items = items.filter((i) => i.project.key === selectedProject.key && i.kind !== 'project');
  if (view === 'projects') {
    const projects = new Map();
    for (const { project } of items) {
      const id = 'project:' + project.key;
      if (!projects.has(id))
        projects.set(id, { id, kind: 'project', project, key: project.key, summary: customer(project) });
    }
    items = [...projects.values()];
  }
  return items.filter(
    (i) =>
      (view !== 'assigned' || i.assignee?.isCurrentUser) &&
      (view !== 'recent' || i.capturedAt || i.lastWorkedAt) &&
      (view !== 'pinned' || i.favoriteIssue) &&
      [i.summary, i.key, i.project.name, i.project.key].join(' ').toLowerCase().includes(query)
  );
}
function updateElapsed() {
  clearTimeout(elapsedTimer);
  const label = list.querySelector('.is-current .elapsed');
  if (!label || !Number.isFinite(currentSince)) return;
  const elapsed = Math.max(0, Date.now() - currentSince);
  const minutes = Math.floor(elapsed / 60000);
  const hours = Math.floor(minutes / 60);
  label.textContent = hours ? hours + 'h ' + (minutes % 60) + 'm' : minutes ? minutes + 'm' : '<1m';
  label.closest('button').setAttribute('aria-description',
    label.dataset.help + '. Selected for ' + (minutes === 0 ? 'less than a minute' : minutes + (minutes === 1 ? ' minute' : ' minutes'))
  );
  elapsedTimer = setTimeout(updateElapsed, 60000 - (elapsed % 60000));
}

function render(append = false) {
  // A catalog refresh must never reset a range or replace a selected issue.
  if (eventContext?.issueId) return;
  const active = document.activeElement?.dataset.topic;
  const shown = visible();
  if (eventContext) {
    const searching = !!$('search').value.trim();
    $('match-label').textContent = searching ? 'Search results' : 'Suggested Jira issues';
  }
  $('count').textContent = expanded && $('browse').hidden && total > 4 ? total + ' topics ↓' : '';
  // Keep existing nodes under the pointer when appending rows.
  const keep = append === true && $('browse').hidden ? list.childElementCount : 0;
  const buttons = shown.slice(keep).map((item) => {
    const button = document.createElement('button');
    button.dataset.topic = item.id;
    const choosing = view === 'projects' && !$('browse').hidden;
    const current = !eventContext && !choosing && item.id === currentId;
    const project = item.kind === 'project';
    const title = choosing
      ? item.project.name || item.key
      : project
        ? customer(item.project)
        : item.summary;
    const meta = choosing
      ? item.key
      : item.key + ' · ' + (project ? 'Choose issue later' : customer(item.project));
    const action = eventContext
      ? 'Enter time for'
      : choosing
      ? 'View issues'
      : current
        ? 'Continue'
        : clock
          ? 'Stop timer and switch to'
          : currentId
            ? 'Switch to'
            : 'Start';

    button.className = 'capture-issue' + (current ? ' is-current' : '');
    if (!current) button.title = title + ' — ' + item.project.name;
    button.setAttribute('aria-label', action + ' ' + title + ', ' + meta);
    const name = document.createElement('strong'),
      detail = document.createElement('span'),
      hint = document.createElement('span');
    name.textContent = title;
    if (current) name.title = title + ' — ' + item.project.name;
    detail.className = 'meta';
    detail.textContent = meta;
    hint.className = 'action';
    hint.textContent = current ? 'Continue' : clock && !choosing ? 'Stop & switch' : '›';
    if (eventContext) {
      hint.textContent = '›';
    } else if (current) {
      const elapsed = document.createElement('span');
      elapsed.className = 'elapsed';
      elapsed.dataset.help = 'Started at ' + new Date(currentSince).toLocaleTimeString([], {
        hour: 'numeric', minute: '2-digit'
      });
      hint.append(elapsed);
    } else {
      const show = () => {
        hint.textContent = clock && !choosing ? 'Stop & switch' : action;
      };
      const hide = () => {
        hint.textContent = clock && !choosing ? 'Stop & switch' : '›';
      };
      button.onmouseenter = button.onfocus = show;
      button.onmouseleave = button.onblur = hide;
    }
    button.append(name, detail, hint);
    button.onclick = () => {
      if (eventContext) {
        editEvent(item);
      } else if (choosing) browse('all', item.project);
      else act('capture', item.id);
    };
    return button;
  });
  if (keep) list.append(...buttons);
  else list.replaceChildren(...buttons);
  updateElapsed();
  buttons.find((b) => b.dataset.topic === active)?.focus({ preventScroll: true });
  if (retry) return;
  notice.textContent = eventContext && !shown.length
    ? (loading || pending ? 'Finding Jira issues…' : 'No matching issues. Try a key or keyword.')
    : clock
    ? 'Switching saves the timer for review'
    : !shown.length
      ? loading
        ? 'Finding topics…'
        : topics.size
          ? 'No matches. Try another search.'
          : 'No topics available. Try again or use More.'
      : partial
        ? 'Some topics are unavailable. Showing saved choices.'
        : '';
  $('retry').hidden = loading || (!partial && !!topics.size);
  ButtonHelp.setDisabled($('retry'), loading ? 'Loading topics from Jira.' : null);
}
async function act(action, key) {
  if (saving) return;
  cancelHover();
  saving = true;
  try {
    const outcome = await window.api.promptAction(promptId, action, key);
    if (outcome?.failed) throw Error(outcome.message || 'Save failed');
  } catch (error) {
    saving = false;
    if (error.message.includes('Topic no longer')) {
      notice.textContent = error.message;
      return;
    }
    retry = () => act(action, key);
    notice.className = 'error';
    notice.textContent = /Timer changed|Wait for/.test(error.message)
      ? error.message
      : 'Couldn’t save your choice. Retry or snooze.';
    $('retry').hidden = false;
    ButtonHelp.setDisabled($('retry'), null);
  }
}
async function refresh() {
  loading = true;
  partial = false;
  try {
    const result = await window.api.refreshPrompt(promptId);
    const removed = result.excluded?.some((id) => topics.has(id));
    if (removed) {
      for (const id of result.excluded) topics.delete(id);
      currentId = result.currentId;
      currentSince = result.currentSince;
      render();
    }
    // Keep the pointer and keyboard target stable during a background refresh.
    if (
      !result.partial &&
      (!$('browse').hidden || !expanded) &&
      !saving &&
      !retry &&
      !list.matches(':hover, :focus-within')
    ) {
      topics.clear();
      currentId = result.currentId;
      currentSince = result.currentSince;
    }
    if (result.total !== undefined) {
      retainedRows = topics.size > 0 && !result.partial;
      generation++;
      pending = null;
      offset = result.issues.length;
      total = result.total;
      morePages = !!result.more;
      merge(result.issues);
    }
    partial = result.partial;
  } catch {
    partial = true;
  }
  loading = false;
  render(expanded || list.matches(':hover, :focus-within'));
  if (expanded || !$('browse').hidden) loadMore();
}
$('retry').onclick = () => {
  const attempt = retry;
  retry = null;
  notice.textContent = '';
  notice.className = '';
  $('retry').hidden = true;
  if (attempt) attempt();
  else refresh();
};
const eventEditor = WorklogEditor.bind({
  date: document.createElement('input'),
  container: $('event-range'),
  button: $('event-log'),
  quietEmpty: true,
  enabled: () => !!eventContext?.issueId,
  validation: why => {
    // Once a range is picked, keep the only submit action tied to that range.
    $('event-checkin').hidden = !why || $('event-range').querySelector('.tr-trigger')?.ariaExpanded === 'true';
  }
});
function editEvent(item) {
  const draft = CalendarHints.activityToDraft(eventContext.activity);
  eventContext.issueId = item.id;
  eventContext.issueScroll = list.scrollTop;
  $('event-issue').textContent = item.key + ' · ' + item.summary;
  $('event-issue').title = $('event-issue').textContent;
  $('event-checkin').textContent = clock && item.id !== currentId ? 'Stop & switch now' : 'Check in now';
  $('event-description').value = eventContext.notes ?? draft.description;
  $('event-result').textContent = '';
  notice.textContent = '';
  $('retry').hidden = true;
  eventEditing(true);
  eventEditor.set(eventContext.time || { date: draft.date, start: draft.startTime, hours: '' });
  $('change-event-issue').focus({ preventScroll: true });
}
function eventEditing(open) {
  document.body.classList.toggle('editing-event', open);
  $('event-editor').hidden = $('event-actions').hidden = $('event-draft').hidden = !open;
  $('event-back').textContent = open ? '‹ Issues' : '‹ Calendar';
  window.api.editingPrompt(promptId, open);
}
$('change-event-issue').onclick = () => {
  if (saving) return;
  const previous = eventContext.issueId;
  eventContext.notes = $('event-description').value;
  const chosen = eventEditor.refresh()?.payload;
  if (chosen) eventContext.time = {
    date: chosen.startDate, start: chosen.startTime.slice(0, 5), hours: chosen.timeSpentSeconds / 3600
  };
  eventContext.issueId = null;
  eventEditor.refresh();
  eventEditing(false);
  render();
  list.scrollTop = eventContext.issueScroll;
  (Array.from(list.children).find(row => row.dataset.topic === previous) || $('search')).focus({ preventScroll: true });
};
$('event-log').onclick = async () => {
  if (saving || !eventContext?.issueId || $('event-log').disabled) return;
  const range = eventEditor.refresh();
  if (!range) return;
  const { activity, issueId } = eventContext;
  saving = true;
  eventEditor.lock(true);
  document.body.inert = true;
  $('event-log').textContent = 'Logging…';
  $('event-checkin').hidden = true;
  $('event-result').textContent = '';
  try {
    await window.api.createWorklog({
      ...range.payload, issueId, description: $('event-description').value.trim(),
      calendarSourceId: activity.sourceId, confirmedByUser: true
    }, promptId);
    $('event-log').textContent = 'Logged ✓';
  } catch (error) {
    saving = false;
    document.body.inert = false;
    $('event-log').textContent = 'Log to Tempo';
    $('event-result').textContent = error.message || 'Could not log time. Check the range and try again.';
    eventEditor.invalidate();
    eventEditor.lock(false);
    $('event-result').scrollIntoView({ block: 'nearest' });
  }
};
const calendar = PopupCalendar(promptId, (activity, restore) => {
  eventContext = {
    activity, restore, issueId: null, previous: $('browse').hidden ? null : view,
    project: selectedProject, query: $('search').value, scroll: list.scrollTop
  };
  $('event-time').textContent = CalendarHints.activityTimeLabel(activity);
  $('event-title').textContent = $('event-title').title = activity.title || 'Untitled event';
  eventMode(true);
  browse('all');
});
function eventMode(open) {
  document.body.classList.toggle('matching-event', open);
  $('event-context').hidden = $('match-label').hidden = !open;
  $('event-actions').hidden = true;
  list.ariaLabel = open ? 'Jira issues for this event' : 'Topics';
}
$('event-back').onclick = () => {
  if (eventContext.issueId) return $('change-event-issue').click();
  const prior = eventContext;
  eventContext = null;
  eventMode(false);
  $('search').value = prior.query;
  browse(prior.previous, prior.project, true);
  list.scrollTop = prior.scroll;
  prior.restore();
};
$('event-checkin').onclick = () => {
  if (eventContext?.issueId) act('capture', eventContext.issueId);
};
$('event-draft').onclick = async () => {
  if (!eventContext?.issueId || saving) return;
  try {
    await window.api.petLogCalendarActivity(eventContext.activity, eventContext.issueId, promptId);
  } catch {
    notice.textContent = 'Could not prepare this draft. Choose another issue or try again.';
  }
};
function setMode(kind) {
  const reminder = kind === 'reminder';
  $('snooze').hidden = !reminder;
  $('close').title = reminder ? 'Snooze and close (Esc)' : 'Close (Esc)';
  $('close').ariaLabel = $('close').title;
  document.body.dataset.kind = kind;
}
window.api.onPromptMode(setMode);
function pin() {
  if (document.body.dataset.kind === 'peek') window.api.pinPrompt(promptId);
}
document.addEventListener('pointerdown', pin, true);
document.addEventListener('keydown', pin, true);
$('close').onclick = () => act('close');
$('snooze').onclick = () => act('snooze');
function browse(next, project = null, preserveQuery = false) {
  const opening = !!next;
  view = next || 'all';
  selectedProject = project;
  $('browse').hidden = !opening;
  $('project').hidden = opening;
  $('find-label').textContent = opening ? 'Back to suggestions' : 'Find topic…';
  document.querySelector('nav').hidden = !!project;
  $('scope').hidden = !project;
  $('clear-project').textContent = project ? project.key + ' ×' : '';
  $('clear-project').title = project ? 'Clear ' + project.name : '';
  for (const b of document.querySelectorAll('[data-view]'))
    b.setAttribute('aria-pressed', String(b.dataset.view === view));
  const search = $('search');
  if (!preserveQuery) search.value = '';
  search.placeholder = eventContext
    ? 'Search Jira issues by key or title…'
    : project
    ? 'Find an issue in ' + project.key
    : view === 'projects'
      ? 'Find a project by name or key'
      : 'Issue, customer or project';
  list.scrollTop = 0;
  render();
  if (opening) {
    search.focus();
    loadMore();
  } else $('find').focus();
}
$('project').onclick = () => browse('projects');
$('clear-project').onclick = () => browse('all');
$('later').onclick = () => act('capture', 'project:' + selectedProject.key);
$('find').onclick = () => browse($('browse').hidden ? 'all' : null);
$('search').oninput = () => {
  list.scrollTop = 0;
  render();
};
for (const button of document.querySelectorAll('[data-view]'))
  button.onclick = () =>
    browse(button.dataset.view, null, view !== 'projects' && button.dataset.view !== 'projects');
function menu(open) {
  $('options').hidden = !open;
  $('more').setAttribute('aria-expanded', String(open));
  if (open) {
    $('options').querySelector('button:not([hidden])').focus();
  }
}
$('more').onclick = () => menu($('options').hidden);
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#options,#more')) menu(false);
});
for (const b of document.querySelectorAll('[data-action]')) b.onclick = () => act(b.dataset.action);
document.addEventListener('keydown', async (e) => {
  if (saving || e.target.closest?.('.tr-picker') || e.defaultPrevented) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (!$('options').hidden) {
      menu(false);
      $('more').focus();
    } else if (eventContext) $('event-back').click();
    else if (selectedProject) browse('projects');
    else if (!$('browse').hidden) $('find').click();
    else if (!$('agenda').hidden) calendar.close();
    else act('close');
    return;
  }
  if (eventContext?.issueId && $('options').hidden) return;
  if (!['ArrowUp', 'ArrowDown'].includes(e.key) || $('agenda').contains(e.target)) return;
  if (
    e.key === 'ArrowDown' &&
    $('options').hidden &&
    document.activeElement === list.lastElementChild &&
    (offset < total || morePages)
  ) {
    e.preventDefault();
    await expand();
  }
  const rows = [
    ...document.querySelectorAll(
      $('options').hidden ? '.capture-issue:not(:disabled)' : '#options button:not([hidden])'
    )
  ];
  if (!rows.length) return;
  e.preventDefault();
  const i = rows.indexOf(document.activeElement);
  rows[i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus();
});
window.api
  .localPrompt(promptId)
  .then((result) => {
    setMode(document.body.dataset.kind || result.kind);
    calendar.init(result.demoMode);
    document.querySelector('[data-action=hidePet]').hidden = !result.withPet;
    $('today').textContent = daySummary(result.progress);
    $('undo').hidden = !result.undo;
    $('undo').textContent = 'Undo last change';
    $('undo').onclick = () => act('undo', result.undo);
    currentId = result.currentId;
    currentSince = result.currentSince;
    clock = result.clock;
    total = result.total;
    offset = result.issues.length;
    hoverDelay = result.expandSeconds * 1000;
    if (document.body.matches(':hover')) hovered = true;
    startHover();
    $('snooze').textContent = result.snoozeLabel;
    document.querySelector('[data-action=pause]').hidden = !clock && !currentId;
    document.querySelector('[data-action=resume]').hidden = !result.paused;
    if (clock) {
      document.body.classList.add('timer-running');
      $('later').textContent = 'Stop & switch to project';
      document.querySelector('[data-action=clock]').hidden = true;
      const manual = document.querySelector('[data-action=manual]');
      manual.textContent = 'Clock out…';
    }
    merge(result.issues);
    render();
    return refresh();
  })
  .catch(() => {
    notice.textContent = 'This check-in is unavailable. Open Check in now again.';
  });

function showReminderTiming(status) {
  const info = $('reminder-info');
  const remaining = status.nextReminderAt - Date.now();
  info.hidden = !status.remindersEnabled || !(remaining > 0) || status.paused;
  if (info.hidden) return;
  info.querySelector('span').textContent = 'Next check-in ' +
    new Date(status.nextReminderAt).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});
  info.querySelector('progress').value = Math.min(1, remaining / (status.reminderMinutes * 60000));
}
window.api.onReminderTick(showReminderTiming);
window.api.getReminderStatus().then(showReminderTiming).catch(() => {});
