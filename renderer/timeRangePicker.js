// Adapter between any worklog editor and the reusable day column.
// A clean drag or explicit confirmation edits only the parent draft.
window.TimeRangePicker = (() => {
  let nextId = 0;
  // Expand around the trigger's center, clamping each axis only at a window edge.
  function place(panel, anchor) {
    const margin = 8;
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const w = Math.min(Math.max(anchor.width, 288), width - margin * 2);
    const h = Math.min(368, height - margin * 2);
    const center = (point, size, limit) =>
      Math.max(margin, Math.min(point - size / 2, limit - size - margin));
    const x = center(anchor.left + anchor.width / 2, w, width);
    const y = center(anchor.top + anchor.height / 2, h, height);
    Object.assign(panel.style, {
      width: w + 'px', height: h + 'px', left: x + 'px', top: y + 'px'
    });
    // Reveal from the field's actual bounds without scaling text or moving the grid.
    const insets = [anchor.top - y, x + w - anchor.right, y + h - anchor.bottom, anchor.left - x];
    panel.style.setProperty('--tr-origin', insets.map(n => Math.max(0, n) + 'px').join(' '));
  }
  // The Timesheet editor can reposition itself after issue results arrive.
  // Track the actual field while open, including moves with no resize event.
  function follow(panel, trigger) {
    let previous;
    function frame() {
      if (!panel.matches(':popover-open')) return;
      const rect = trigger.getBoundingClientRect();
      if (!rect.width || rect.bottom <= 0 || rect.top >= innerHeight ||
          rect.left >= innerWidth || rect.right <= 0) {
        panel.hidePopover();
        return;
      }
      const key = [rect.left, rect.top, rect.width, rect.height, innerWidth, innerHeight].join(',');
      if (key !== previous) place(panel, rect);
      previous = key;
      requestAnimationFrame(frame);
    }
    frame();
  }

  function mount({ group, date, bounds, refresh, apply }) {
    const label = document.createElement('label');
    label.textContent = 'Time range';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'btn tr-trigger';
    trigger.setAttribute('aria-expanded', 'false');
    const menuId = 'time-range-' + ++nextId;
    trigger.ariaDescription = 'Drag a range or select a start and end on the timeline.';
    label.append(trigger);
    group.append(label);
    let state, panel, retiring;
    function close() {
      if (!panel) return;
      ButtonHelp.hide();
      panel.ontoggle = null;
      trigger.popoverTargetElement = null;
      trigger.removeAttribute('aria-controls');
      if (panel.matches(':popover-open')) panel.hidePopover();
      // Release the selection immediately. Keep only an inert surface during the exit.
      const exiting = retiring = panel;
      exiting.inert = true;
      exiting.removeAttribute('id');
      const transitions = exiting.getAnimations();
      const cleanup = () => {
        exiting.remove();
        if (retiring === exiting) retiring = null;
      };
      if (transitions.length) Promise.allSettled(transitions.map(t => t.finished)).then(cleanup);
      else cleanup();
      panel = null;
      trigger.setAttribute('aria-expanded', 'false');
    }
    function cancel() {
      close();
      refresh();
      trigger.focus({ preventScroll: true });
    }
    function update(next) {
      state = next;
      const { from, to, disabled, blocked } = state;
      const start = new Date(from),
        end = new Date(to);
      if (panel && (disabled || date.value !== panel.dataset.date || !bounds.snapshot())) close();
      trigger.textContent =
        Number.isFinite(from) && to > from
          ? WorklogEditor.hm(start) +
            ' → ' +
            WorklogEditor.hm(end) +
            (WorklogEditor.ymd(end) !== date.value ? ' (+1 day)' : '') +
            '   ·   ' +
            WorklogEditor.duration((to - from) / 60000) +
            '    ▾'
          : 'Choose time…';
      ButtonHelp.setDisabled(
        trigger,
        disabled || (!bounds.snapshot() ? blocked || 'Checking available time…' : '')
      );
    }
    trigger.onclick = (event) => {
      event.preventDefault();
      if (panel) return cancel();
      refresh();
      const data = bounds.snapshot();
      if (!data || trigger.disabled || panel) return;
      const { day } = data;
      const focus = Number.isFinite(state.from)
        ? state.from
        : Math.round(state.rawFrom / 900000) * 900000;
      retiring?.remove();
      panel = document.createElement('section');
      trigger.setAttribute('aria-expanded', 'true');
      panel.className = 'tr-picker';
      panel.popover = 'auto';
      panel.id = menuId;
      trigger.setAttribute('aria-controls', menuId);
      panel.setAttribute('role', 'group');
      panel.dataset.date = day;
      panel.setAttribute('aria-label', 'Choose time range');
      panel.innerHTML = `<div class="tr-summary">
         <button type="button" class="tr-edge">Start</button> →
         <button type="button" class="tr-edge">End</button>
         <button type="button" class="tr-fill">Fill gap</button>
         <button type="button" class="tr-use" hidden>Use range</button>
       </div>
       <div class="tr-bounds"></div>
       <div role="status" class="tr-hint"></div>
       <div class="tg-grid" role="group" aria-label="Available time in 15 minute intervals"></div>`;
      const find = (q) => panel.querySelector(q);
      group.after(panel);
      const [start, end, fill, use] = panel.querySelectorAll('button');
      fill.ariaDescription = 'Use the entire free interval on this date.';
      start.ariaDescription = 'Adjust just the start time.';
      end.ariaDescription = 'Adjust just the end time.';
      panel.onclick = (event) => event.stopPropagation();
      panel.onpointerdown = (event) => event.stopPropagation();
      trigger.popoverTargetElement = panel;
      panel.ontoggle = (event) => {
        if (event.newState === 'closed' && panel === event.target) {
          close();
          refresh();
        }
      };
      refresh();
      if (!panel) return;
      panel.showPopover({ source: trigger });
      follow(panel, trigger);
      let draft;
      const grid = TimeGrid.mount(find('.tg-grid'), {
        ...data,
        initial: [focus, state.to],
        onComplete: commit,
        onChange(next) {
          draft = next;
          const { valid, a, b, gap, edit, fmt, message, confirm } = next;
          use.hidden = !confirm;
          fill.hidden = confirm || Boolean(data.localOnly);
          start.textContent = a === null ? 'Start' : fmt(a);
          end.textContent = valid ? fmt(b) : 'End';
          start.setAttribute('aria-pressed', edit === 'start');
          end.setAttribute('aria-pressed', edit === 'end');
          const midnight = TimeBounds.midnight(day, 1);
          const bounded = gap && gap.start < midnight;
          find('.tr-bounds').textContent = bounded
            ? (data.localOnly ? 'Local gaps only ' : 'Available ') +
              fmt(gap.start) +
              ' – ' +
              (gap.end >= midnight ? '24:00' : fmt(gap.end)) +
              (gap.end > midnight && a !== null && (b >= midnight || a >= midnight - 8 * 900000)
                ? ' · Next day until ' + fmt(Math.min(gap.end, a + 86400000)).slice(0, 5)
                : '')
            : data.windows.some((w) => w.start < midnight)
              ? 'Shaded time is reserved. Choose an open slot.'
              : 'No free time on this date.';
          const why = valid ? '' : 'Choose both a start and an end time.';
          for (const button of [use, start, end]) ButtonHelp.setDisabled(button, why);
          const {remaining,period}=data.capacity;
          const interval=TimeGrid.fillRange(gap,a??next.focus,midnight,remaining);
          const limited=interval && interval[1]-interval[0]<Math.min(gap.end,midnight)-gap.start;
          fill.textContent=limited?'Fill gap · '+WorklogEditor.duration((interval[1]-interval[0])/60000):'Fill gap';
          const capMessage=remaining?'':'No full quarter hour remains under the '+period+' limit.';
          ButtonHelp.setDisabled(fill,capMessage||(!interval?'Select a free interval on this date.':''));
          if(interval)fill.ariaDescription='Fill gap from '+fmt(interval[0])+' to '+fmt(interval[1])+' within the daily and weekly limits.';
          find('.tr-hint').textContent = message || (edit ? 'Choose the ' + edit + ' time.' : '');
        }
      });
      start.onclick = () => grid.adjust('start');
      end.onclick = () => grid.adjust('end');
      fill.onclick = () => grid.fill();
      function commit() {
        if (!panel || !draft.valid || !group.isConnected || date.value !== day) return;
        refresh();
        if (!panel || trigger.disabled) return;
        const available = bounds.snapshot()?.windows.some(w => w.start <= draft.a && draft.b <= w.end);
        if (!available) {
          cancel();
          trigger.click();
          if (panel) panel.querySelector('.tr-hint').textContent = 'Availability changed. Choose a free time.';
          return;
        }
        const { a, b } = draft;
        close();
        apply(a, b);
        trigger.focus({ preventScroll: true });
      }
      use.onclick = commit;
      panel.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          if (!grid.cancelEdit()) cancel();
        }
      };
    };
    group.addEventListener('keydown', e => {
      if (panel && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    });
    return { update, trigger, close, get expanded() { return !!panel; } };
  }
  return { mount };
})();
