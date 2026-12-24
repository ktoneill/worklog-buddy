(function (root) {
  'use strict';
  const { calculate, proposal, duration, hm, ymd } =
    typeof module !== 'undefined' ? require('../src/timeRules') : root.TimeRules;
  function bind({
    date,
    container,
    button,
    ignore,
    pastOnly,
    onLocalOnly,
    enabled = () => true,
    validation,
    quietEmpty = false,
    reason = () => '',
    onChange = () => {}
  }) {
    const group = document.createElement('div');
    group.className = 'worklog-time';
    const label = document.createElement('label');
    label.textContent = 'Date';
    date.type = 'date';
    label.append(date);
    group.append(label);
    const feedback = document.createElement('div');
    feedback.className = 'worklog-note';
    feedback.setAttribute('role', 'status');
    container.replaceChildren(group, feedback);
    let draft = {},
      locked = false;
    const bounds = TimeBounds.attach({ date, container, ignore, pastOnly, onLocalOnly, apply, onRefresh: refresh });
    const range = TimeRangePicker.mount({ group, date, bounds, refresh, apply });
    function apply(from, to) {
      if (locked || !enabled() || ymd(new Date(from)) !== date.value) return;
      draft = { start: hm(new Date(from)), hours: (to - from) / 3600000, exact: draft.exact };
      refresh();
    }
    function refresh() {
      let value,
        problem = '';
      try {
        value = calculate({ ...draft, date: date.value, mode: draft.end ? 'end' : 'hours' });
      } catch (error) {
        problem = !draft.start || draft.hours === '' ? 'Choose a time range.' : error.message;
      }
      const from = value ? Date.parse(value.payload.startDate + 'T' + value.payload.startTime) : NaN;
      const rawFrom = Date.parse(date.value + 'T' + (draft.start || ''));
      const to = from + (value?.minutes || 0) * 60000;
      const blocked = enabled()
        ? bounds.check({
            endDay: value?.endDate,
            from,
            to,
            rawFrom,
            rawTo: rawFrom + (value?.raw || 0) * 60000
          })
        : '';
      const disabled = locked
        ? 'Saving this entry. Please wait.'
        : !enabled()
          ? reason() || 'Time editing is unavailable for this entry.'
          : !date.value
            ? 'Choose a date.'
            : '';
      range.update({ from, to, rawFrom, blocked, disabled });
      const choosing = range.expanded ? 'Finish choosing a time or cancel the adjustment.' : '';
      const feedbackReason = disabled || problem || blocked || reason();
      const why = disabled || choosing || feedbackReason;
      if (validation) validation(why);
      const parts = draft.exact ? [draft.exact] : [];
      if (value?.rounded)
        parts.push('Entered ' + duration(value.raw) + ' · Rounded to ' + duration(value.minutes));
      if (quietEmpty && draft.hours === '' && !disabled) {
        if (blocked) parts.push(blocked);
      } else if (feedbackReason) parts.push(feedbackReason);
      feedback.textContent = parts.join(' · ');
      feedback.classList.toggle('invalid', !!(problem || blocked));
      if (button) ButtonHelp.setDisabled(button, why);
      onChange(blocked ? null : value);
      return why ? null : value;
    }
    date.addEventListener('input', refresh);
    date.addEventListener('change', refresh);
    return {
      refresh,
      trigger: range.trigger,
      ready: bounds.ready,
      invalidate: bounds.invalidate,
      lock(flag) {
        locked = flag;
        refresh();
      },
      set(value) {
        range.close();
        bounds.invalidate();
        date.value = value.date || '';
        draft = { ...value };
        locked = false;
        refresh();
      }
    };
  }
  const api = { calculate, proposal, bind, duration, hm, ymd };
  if (typeof module !== 'undefined') module.exports = api;
  if (root) root.WorklogEditor = api;
})(typeof window === 'undefined' ? null : window);
