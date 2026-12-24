// Event selection stays in the live check-in view.
window.PopupCalendar = function (promptId, chooseEvent) {
  const agenda = document.getElementById('agenda');
  const toggle = document.getElementById('calendar-toggle');
  const list = document.getElementById('pet-calendar-list');
  const refresh = document.getElementById('pet-refresh');
  const count = document.getElementById('agenda-count');
  let generation = 0;
  let closing;
  let demo = false;

  function show(rows) {
    closing?.cancel();
    closing = null;
    agenda.inert = false;
    const height = 48 + Math.min(3, Math.max(1, rows)) * 48;
    agenda.style.setProperty('--agenda-height', height + 'px');
    agenda.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    toggle.textContent = 'Calendar ⌄';
    window.api.sizePromptDrawer(promptId, height);
  }
  function close() {
    if (closing) return;
    generation++;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.textContent = 'Calendar ⌃';
    toggle.focus({ preventScroll: true });
    agenda.inert = true;
    function collapse() {
      agenda.hidden = true;
      window.api.sizePromptDrawer(promptId, 0);
      closing = null;
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return collapse();
    closing = agenda.animate(
      { clipPath: ['inset(0)', 'inset(100% 0 0)'], opacity: [1, 0] },
      { duration: 110, easing: 'ease-in' }
    );
    closing.onfinish = collapse;
  }
  function message(text) {
    count.textContent = '';
    const el = document.createElement('div');
    el.className = 'pet-calendar-message';
    el.textContent = text;
    list.replaceChildren(el);
    show(0);
  }
  function eventRow(activity) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'pet-calendar-event';
    const when = document.createElement('span');
    when.className = 'pet-calendar-when';
    when.textContent = CalendarHints.activityTimeLabel(activity);
    const title = document.createElement('span');
    title.className = 'pet-calendar-title';
    title.textContent = activity.title || 'Untitled event';
    const arrow = document.createElement('span');
    arrow.className = 'pet-calendar-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '›';
    row.ariaLabel = title.textContent + ', ' + when.textContent + ', show suggested Jira issues';
    row.ariaDescription = 'See suggested Jira issues for ' + title.textContent + '.';
    row.onclick = () => {
      generation++;
      agenda.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.textContent = 'Calendar ⌃';
      window.api.sizePromptDrawer(promptId, 0);
      chooseEvent(activity, () => {
        show(list.childElementCount);
        row.focus({ preventScroll: true });
      });
    };
    row.append(when, title, arrow);
    return row;
  }
  async function load(preview = false) {
    const request = ++generation;
    const current = () => request === generation && (!preview || document.body.dataset.kind === 'peek');
    if (!preview) message('Loading calendar…');
    try {
      if (!demo) {
        const { creds } = await window.api.getSettings();
        if (!current()) return;
        if (!creds.hasCalendarIcsUrl) {
          if (!preview) message('Connect a calendar in Settings to see suggestions.');
          return;
        }
      }
      const today = CalendarHints.localYmd(new Date());
      const activities = await window.api.listCalendarActivities({ from: today, to: today });
      if (!current()) return;
      const suggestions = CalendarHints.filterConvertedActivities(activities, [])
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      if (!suggestions.length) {
        if (!preview) message('No calendar suggestions left for today.');
        return;
      }
      count.textContent = String(suggestions.length);
      list.replaceChildren(...suggestions.map(eventRow));
      list.scrollTop = 0;
      show(suggestions.length);
    } catch {
      if (current() && !preview) message('Calendar unavailable. Try refreshing.');
    }
  }
  toggle.onclick = () => {
    if (closing) show(list.querySelectorAll('.pet-calendar-event').length);
    else if (agenda.hidden) load();
    else close();
  };
  document.getElementById('agenda-close').onclick = close;
  refresh.onclick = () => load();
  return {
    close,
    init(demoMode) {
      demo = demoMode;
      if (document.body.dataset.kind === 'peek') load(true);
    }
  };
};
