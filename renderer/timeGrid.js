// A day column works in absolute quarter-hour boundaries, including across DST.
// Availability owns reservations. The grid never reads or writes a worklog.
(function (root) {
  const step = 900000,
    height = 26;
  function model({ windows, dayStart, tomorrow }) {
    const gapAt = (t) => windows.find((w) => w.start <= t && t < w.end);
    const startable = (t) => {
      if (!Number.isFinite(t)) return false;
      const d = new Date(t);
      return (
        t >= dayStart &&
        t < tomorrow &&
        t % step === 0 &&
        gapAt(t)?.end >= t + step &&
        new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()).getTime() ===
          t
      );
    };
    function maxEnd(t) {
      return Math.min(gapAt(t)?.end, t + 96 * step);
    }
    function valid(a, b) {
      return startable(a) && b % step === 0 && b > a && b <= maxEnd(a);
    }
    function firstFreePart(a, b) {
      for (const window of windows) {
        const start = Math.max(a, window.start);
        const end = Math.min(b, window.end);
        if (valid(start, end)) return [start, end];
      }
      return null;
    }
    function clamp(anchor, target, edge) {
      const gap = gapAt(anchor);
      if (!gap) return null;
      if (edge === 'end' || target > anchor)
        return [anchor, Math.min(maxEnd(anchor), Math.max(anchor + step, target))];
      return [Math.max(gap.start, target), anchor];
    }
    // A compact Timesheet column has a continuous pointer position instead
    // of tick targets. Limit a drag to the same opening as the original press.
    function dragRange(press, pointer, min = dayStart, max = tomorrow) {
      const gap = gapAt(press);
      if (!gap) return null;
      const left = Math.max(min, gap.start),
        right = Math.min(max, gap.end);
      if (right - left < step) return null;
      const snap = (t) => Math.round(t / step) * step;
      const a = Math.max(left, Math.min(snap(Math.min(press, pointer)), right - step));
      const b = Math.max(a + step, Math.min(right, snap(Math.max(press, pointer))));
      return valid(a, b) ? [a, b] : null;
    }
    return { startable, gapAt, valid, maxEnd, firstFreePart, clamp, dragRange };
  }
  // Keep the proposed start if possible in a long opening, sliding back
  // only enough to fit the capped range before the next reservation.
  function fillRange(gap,anchor,tomorrow,remaining){
    if(!gap || remaining<step)return null;
    const end=Math.min(gap.end,tomorrow);
    const length=Math.min(end-gap.start,remaining,96*step);
    if(length<step)return null;
    const start=Math.max(gap.start,Math.min(anchor,end-length));
    return [start,start+length];
  }
  // Keep adjacent reservations distinct, even when they share a blocked quarter.
  function reservedBlocks(start, end, busy) {
    const rows = busy.filter(r => r.start < end && r.end > start);
    const edges = new Set([start, end]);
    for (const r of rows) {
      edges.add(Math.max(start, Math.floor(r.start / step) * step));
      edges.add(Math.min(end, Math.ceil(r.end / step) * step));
    }
    const sorted = [...edges].sort((a, b) => a - b);
    return sorted.slice(1).map((to, i) => ({
      start: sorted[i], end: to,
      hits: rows.filter(r => r.start < to && r.end > sorted[i])
    }));
  }

  function reservationInfo({ start, end, row = {}, pending }, editor) {
    const key = row.issueKey || (row.issueId ? '#' + row.issueId : row.projectName);
    const status = row.runningTimer ? 'Running timer' : pending
      ? ({ uncertain: 'Needs review', submitting: 'Submitting' }[row.state] || 'Pending')
      : 'Logged';
    const format = t => {
      const d = new Date(t);
      return editor.ymd(d) + ' ' + editor.hm(d) +
        (d.getSeconds() ? ':' + String(d.getSeconds()).padStart(2, '0') : '');
    };
    const from = format(start), to = format(end);
    const range = from + ' – ' + (from.slice(0, 10) === to.slice(0, 10) ? to.slice(11) : to);
    const billable = row.billableSeconds;
    const details = [
      [key, row.issueSummary].filter(Boolean).join(' · '),
      row.projectName !== key && row.projectName,
      status + ' · ' + range + ' · ' + editor.duration((end - start) / 60000),
      billable != null && billable * 1000 !== end - start && 'Billable · ' + editor.duration(billable / 60),
      row.description !== row.issueSummary && row.description,
      row.tempoWorklogId && 'Tempo #' + row.tempoWorklogId
    ];
    return { key, status, details: details.filter(Boolean).join('\n') };
  }

  function mount(grid, { day, windows, busy, initial, onChange, onComplete, capacity }) {
    const dayStart = TimeBounds.midnight(day),
      tomorrow = TimeBounds.midnight(day, 1);
    const rules = model({ windows, dayStart, tomorrow });
    const lane = document.createElement('div');
    lane.className = 'tg-lane';
    grid.replaceChildren(lane);
    const y = (t) => ((t - dayStart) / step) * height;
    const fmt = (t) => WorklogEditor.hm(new Date(t)) + (t >= tomorrow ? ' +1' : '');
    const pair = (a, b) => fmt(a) + ' – ' + fmt(b);
    let [a, b] = initial,
      edit = '',
      down = null,
      old,
      raf,
      focus = a;
    let partial = false;
    if (!rules.valid(a, b)) {
      // Preview only the free portion. Never apply a shortened range on open.
      const free = rules.firstFreePart(a, b);
      [a, b] = free || [null, null];
      partial = Boolean(free);
      if (partial) focus = a;
    }
    const ticks = new Map(),
      blocks = [];
    const last = TimeBounds.midnight(day, 2);
    let cursor = dayStart;
    for (const slot of [...windows, { start: last, end: last }]) {
      for (const block of reservedBlocks(cursor, slot.start, busy)) {
        const { start, end, hits } = block;
        const info = hits.map(hit => reservationInfo(hit, WorklogEditor));
        const keys = [...new Set(info.map(r => r.key).filter(Boolean))];
        const status = [...new Set(info.map(r => r.status))].join(' + ') || 'Unavailable';
        const el = document.createElement('div');
        el.className = 'tg-block tg-busy';
        el.style.top = y(start) + 'px';
        const text = document.createElement('span');
        text.textContent = keys.length ? [...keys, status].join(' · ') : status + ' · ' + pair(start, end);
        if (info.length) {
          el.dataset.help = info.map(r => r.details).join('\n\n');
          el.setAttribute('aria-label', el.dataset.help);
          el.setAttribute('role', 'group');
        }
        el.append(text);
        lane.append(el);
        blocks.push({ el, start, end });
      }
      cursor = slot.end;
    }
    // The quarter-hour ticks retain pointer capture, including at shared edges.
    let hovered;
    function clearHover() {
      if (hovered) ButtonHelp.hide();
      hovered = null;
    }
    lane.onpointerleave = clearHover;
    lane.onpointermove = event => {
      const rect = lane.getBoundingClientRect();
      if (down || event.buttons || event.clientX < rect.left) return clearHover();
      const at = dayStart + (event.clientY - rect.top) * step / height;
      const block = blocks.find(r => r.start <= at && at < r.end);
      if (!block?.el.dataset.help) return clearHover();
      hovered = block.el;
      ButtonHelp.hover(hovered, event.clientY);
    };
    const mark = document.createElement('div');
    mark.className = 'tg-block tg-selected';
    const text = document.createElement('span');
    mark.append(text);
    lane.append(mark);
    function possible(t) {
      if (edit === 'start') return rules.valid(t, b);
      if (edit === 'end') return rules.valid(a, t);
      return rules.startable(t);
    }
    let confirmation;
    function draw(message, confirm = false) {
      // Navigation and cancelled edits must retain confirmation for this exact range.
      if (confirm) confirmation = { a, b, message };
      if (!edit && !down && confirmation && confirmation.a === a && confirmation.b === b) {
        confirm = true;
        message = confirmation.message;
      }
      const valid = rules.valid(a, b);
      const max = a !== null ? Math.max(tomorrow, rules.maxEnd(a)) : tomorrow;
      lane.style.height = y(max) + 'px';
      for (const { el, start, end } of blocks) {
        el.hidden = start >= max;
        if (!el.hidden) el.style.height = y(Math.min(end, max)) - y(start) + 'px';
      }
      mark.hidden = a === null;
      if (a !== null) {
        mark.style.top = y(a) + 'px';
        mark.style.height = y(b) - y(a) + 'px';
        mark.classList.toggle('tg-point', a === b);
        text.textContent = valid ? pair(a, b) + ' · ' + WorklogEditor.duration((b - a) / 60000) : '';
      }
      for (const [t, row] of ticks) {
        row.classList.remove('tg-resize');
        row.hidden = t > max;
        row.tabIndex = t === focus ? 0 : -1;
        row.setAttribute('aria-disabled', String(!possible(t)));
        row.classList.toggle('tg-midnight', t === tomorrow);
      }
      const gap = rules.gapAt(a ?? focus);
      if (!edit && a !== null && ticks.has(b)) ticks.get(b).classList.add('tg-resize');
      if (!edit && a !== null && ticks.has(a)) ticks.get(a).classList.add('tg-resize');
      onChange({ a, b, valid, edit, fmt, message, confirm, gap, focus, overnight: max > tomorrow });
    }
    function focusTick(t, center = false) {
      focus = t;
      const el = ticks.get(t);
      if (!el) return;
      el.tabIndex = 0;
      el.focus({ preventScroll: true });
      if (center) {
        const span = a === null || edit ? 0 : y(b) - y(a);
        const padding = Math.max(12, Math.min(grid.clientHeight * 0.32, (grid.clientHeight - span) / 2));
        grid.scrollTop = y(t) - padding + lane.offsetTop;
      } else el.scrollIntoView({ block: 'nearest' });
    }
    function complete() {
      if (!rules.valid(a, b)) return;
      if (b >= tomorrow) {
        draw('Ends next day. Check the range.', true);
        return;
      }
      draw();
      onComplete?.();
    }
    function choose(t) {
      if (!possible(t)) {
        draw(
          edit ? 'Choose a boundary in the same free interval.' : 'Select a free start on this date.'
        );
        return;
      }
      if (edit) {
        if (edit === 'start') a = t;
        else b = t;
        edit = '';
        focus = a;
        return complete();
      } else {
        old = [a, b];
        a = b = t;
        edit = 'end';
        focus = t + step;
      }
      draw();
      focusTick(focus);
    }
    function adjust(which) {
      old = [a, b];
      edit = which;
      focus = which === 'start' ? a : b;
      draw();
      focusTick(focus, true);
    }
    function cancelEdit() {
      if (!edit && !down) return false;
      if (old) [a, b] = old;
      down = null;
      edit = '';
      focus = a ?? initial[0];
      cancelAnimationFrame(raf);
      draw();
      return true;
    }
    function drag(clientY) {
      const { i, handle, origin } = down;
      const delta = (clientY - lane.getBoundingClientRect().top) / height;
      const t = dayStart + Math.round(delta) * step;
      if (!down.moved && Math.abs(clientY - down.y) < 5) return;
      down.moved = true;
      down.exact = false;
      let next;
      if (handle === 'start') {
        const left = Math.max(rules.gapAt(origin[0]).start, origin[1] - step * 96);
        next = [Math.max(left, Math.min(t, origin[1] - step, tomorrow - step)), origin[1]];
      } else next = rules.clamp(handle === 'end' ? origin[0] : i, t, handle);
      if (!next || !rules.valid(...next)) return;
      [a, b] = next;
      focus = a;
      const edge = handle === 'start' || (!handle && t < i) ? a : b;
      down.exact = edge === t && t !== i;
      draw(down.exact ? '' : 'Stopped at the available boundary.');
    }
    function autoScroll() {
      if (!down?.moved || !grid.isConnected) return;
      const rect = grid.getBoundingClientRect();
      const direction = down.clientY < rect.top + 22 ? -1 : down.clientY > rect.bottom - 22 ? 1 : 0;
      if (!direction) {
        down.edge = null;
        return;
      }
      // Give the user a moment to release on the first or last visible tick.
      if (down.edge !== direction) {
        down.edge = direction;
        down.edgeSince = performance.now();
      }
      if (performance.now() - down.edgeSince < 180) {
        raf = requestAnimationFrame(autoScroll);
        return;
      }
      const before = grid.scrollTop;
      grid.scrollTop += direction * 6;
      if (before === grid.scrollTop) return;
      drag(down.clientY);
      raf = requestAnimationFrame(autoScroll);
    }
    for (let t = dayStart; t <= last; t += step) {
      const row = document.createElement('div');
      row.className = 'tg-tick' + (new Date(t).getMinutes() === 0 ? ' tg-hour' : '');
      row.style.top = y(t) + 'px';
      row.textContent = fmt(t);
      row.setAttribute('role', 'button');
      row.ariaLabel = WorklogEditor.hm(new Date(t)) + (t >= tomorrow ? ' next day' : '');
      ticks.set(t, row);
      lane.append(row);
      row.onpointerdown = (e) => {
        if (e.button !== 0 || !e.isPrimary || down) return;
        const r = lane.getBoundingClientRect();
        const handle =
          !edit && a !== null && Math.abs(e.clientX - r.left - r.width / 2) < 42
            ? t === a
              ? 'start'
              : t === b
                ? 'end'
                : null
            : null;
        if (!possible(t) && !handle) return;
        if (!edit) old = [a, b];
        down = { id: e.pointerId, i: t, handle, origin: [a, b], y: e.clientY, moved: false };
        row.setPointerCapture(e.pointerId);
      };
      row.onpointermove = (e) => {
        if (!down || edit || down.i !== t || down.id !== e.pointerId) return;
        down.clientY = e.clientY;
        drag(e.clientY);
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(autoScroll);
      };
      row.onpointerup = (e) => {
        if (!down || down.i !== t || down.id !== e.pointerId) return;
        const rect = grid.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX >= rect.right ||
            e.clientY < rect.top || e.clientY >= rect.bottom) {
          cancelEdit();
          return;
        }
        if (!edit && down.moved) drag(e.clientY);
        const { handle, moved, exact, origin } = down;
        down = null;
        cancelAnimationFrame(raf);
        if (!moved) {
          if (handle && !possible(t)) adjust(handle);
          else choose(t);
        } else {
          row.blur();
          if (!rules.valid(a, b)) return;
          if (a === origin[0] && b === origin[1]) {
            draw(exact ? '' : 'Stopped at the available boundary.');
            return;
          }
          if (!exact) draw('Stopped at the available boundary.', true);
          else complete();
        }
      };
      row.onpointercancel = cancelEdit;
      row.onlostpointercapture = () => {
        if (down?.i === t) cancelEdit();
      };
      row.onclick = (e) => {
        if (!e.detail) choose(t);
      };
      row.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          choose(t);
          return;
        }
        const dir = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!dir) return;
        e.preventDefault();
        let j = t + dir * step;
        while (ticks.has(j) && !possible(j)) j += dir * step;
        if (ticks.has(j)) {
          focus = j;
          draw();
          focusTick(j);
        }
      };
    }
    if (!ticks.has(focus) || focus >= tomorrow)
      focus = windows.find((w) => w.start < tomorrow)?.start ?? dayStart;
    if (a === null && !rules.startable(focus)) {
      focus =
        windows.find((w) => w.start >= focus && w.start < tomorrow)?.start ??
        windows.find((w) => w.start < tomorrow)?.start ??
        dayStart;
    }
    draw(partial ? 'Only part is free. Adjust or confirm this range.' : '', partial);
    focusTick(focus, true);
    return {
      adjust,
      cancelEdit,
      fill() {
        const anchor=a??focus;
        const interval=fillRange(rules.gapAt(anchor),anchor,tomorrow,capacity.remaining);
        if(!interval||!rules.valid(...interval))return;
        [a,b]=interval;
        edit = '';
        focus = a;
        complete();
      }
    };
  }
  const api = { model, mount, fillRange, reservedBlocks, reservationInfo };
  if (typeof module !== 'undefined') module.exports = api;
  if (root) root.TimeGrid = api;
})(typeof window === 'undefined' ? null : window);
