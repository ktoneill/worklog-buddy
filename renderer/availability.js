(function (root) {
  'use strict';
  const { spans, conflict, QUARTER_HOUR_SECONDS } =
    typeof module !== 'undefined' ? require('../src/timeRules') : root.TimeRules;
  const step = QUARTER_HOUR_SECONDS * 1000;
  const pad = (n) => String(n).padStart(2, '0');
  const hm = (t) => pad(new Date(t).getHours()) + ':' + pad(new Date(t).getMinutes());
  const midnight = (date, offset = 0) => {
    const d = new Date(date + 'T00:00');
    d.setDate(d.getDate() + offset);
    return +d;
  };

  function gaps(date, busy, limit = Infinity) {
    const start = midnight(date),
      end = Math.min(midnight(date, 2), Math.floor(limit / step) * step);
    const windows = [];
    let cursor = start;
    for (const row of busy) {
      if (row.end <= cursor || row.start >= end) continue;
      const until = Math.floor(row.start / step) * step;
      if (until > cursor) windows.push({ start: cursor, end: until });
      cursor = Math.max(cursor, Math.ceil(row.end / step) * step);
    }
    if (cursor < end) windows.push({ start: cursor, end });
    return windows;
  }

  function nextFree(windows, from, length, tomorrow) {
    if (!Number.isFinite(from) || !(length > 0)) return null;
    for (const slot of windows) {
      const t = Math.max(slot.start, Math.ceil(from / step) * step);
      if (t < tomorrow && t + length <= slot.end) return t;
    }
    return null;
  }

  // Count only the occupied part of each local day/week. A pending interval
  // awaiting reconciliation can coincide with a log, so count shared time once.
  function capacity(day, busy, {maxDailyHours=8,maxWeeklyHours=40}={}){
    const offset=(new Date(midnight(day)).getDay()+6)%7;
    function remaining(start,end,hours){
      let cursor=start,used=0;
      for(const row of busy){
        if(row.start>=end)break;
        if(row.end<=cursor)continue;
        used+=Math.min(row.end,end)-Math.max(cursor,row.start);
        cursor=row.end;
      }
      return Math.max(0,Math.floor((hours*3600000-used)/step)*step);
    }
    const daily=remaining(midnight(day),midnight(day,1),maxDailyHours);
    const weekly=remaining(midnight(day,-offset),midnight(day,7-offset),maxWeeklyHours);
    return {remaining:Math.min(daily,weekly),period:daily<=weekly?'daily':'weekly'};
  }

  // Share only concurrent reads. Reopening a form must see later writes.
  const loading = new Map();
  function load(day, count = 1, clockOut = false) {
    const key = day + '/' + count + '/' + clockOut;
    if (!loading.has(key)) {
      const job = root.api.busyTime(day, count, clockOut).finally(() => loading.delete(key));
      loading.set(key, job);
    }
    return loading.get(key);
  }
  function attach({
    date,
    apply,
    container,
    onRefresh,
    ignore = () => ({}),
    pending,
    onLocalOnly,
    pastOnly = false
  }) {
    const info = document.createElement('div');
    info.className = 'available-time';
    const ranges = document.createElement('span');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn';
    retry.textContent = 'Retry';
    retry.ariaDescription = 'Check available time in Tempo again.';
    retry.hidden = true;
    const move = document.createElement('button');
    move.type = 'button';
    move.className = 'btn free-slot';
    move.hidden = true;
    info.append(ranges, move, retry);
    container.append(info);
    let snapshot;
    let requested = '',
      request,
      data,
      failed = false,
      loaded = 0;
    function invalidate() {
      snapshot = null;
      requested = '';
      data = null;
      request = null;
      failed = false;
      loaded = 0;
    }
    retry.onclick = () => {
      invalidate();
      onRefresh();
    };
    function check({ endDay, from, to, rawFrom, rawTo }) {
      snapshot = null;
      move.hidden = true;
      const day = date.value;
      if (!day) {
        ranges.textContent = '';
        retry.hidden = true;
        return '';
      }
      if (requested !== day || (data && Date.now() - loaded > 60000)) {
        requested = day;
        data = null;
        failed = false;
        const task = load(day, 1, Boolean(onLocalOnly));
        request = task;
        task
          .then(
            (value) => {
              if (task !== request) return;
              data = value;
              onLocalOnly?.(Boolean(data.localOnly));
              loaded = Date.now();
            },
            () => {
              if (task === request) failed = true;
            }
          )
          .then(() => {
            if (task === request && container.isConnected) onRefresh();
          });
      }
      retry.hidden = !failed && !data?.localOnly;
      if (!data) {
        ranges.textContent = '';
        return failed
          ? 'Could not check available time. Retry before saving.'
          : 'Checking available time…';
      }
      const pendingRows = new Map(data.pending.map(row => [row.id,row]));
      for (const row of pending?.() || []) {
        const saved = pendingRows.get(row.id);
        pendingRows.set(row.id, {...saved,...row});
      }
      const busy = spans(data.logs, pendingRows.values(), ignore());
      const limit = pastOnly ? Date.now() : Infinity;
      const windows = gaps(day, busy, limit);
      snapshot = { day, windows, busy, localOnly:data.localOnly, capacity:capacity(day,busy,data) };
      const tomorrow = midnight(day, 1);
      const shown = windows.filter((w) => w.start < tomorrow);
      ranges.textContent = shown.length
        ? (data.localOnly ? 'Local gaps only · ' : 'Available · ') +
          shown.map((w) => hm(w.start) + '–' + (w.end >= tomorrow ? '24:00' : hm(w.end))).join('  ·  ')
        : 'No available quarter hours on this date.';
      const slot = windows.find((w) => w.start <= from && from < w.end);
      const maxEnd = slot ? Math.min(slot.end, from + 86400000) : 0;
      if (slot && endDay && endDay !== day && maxEnd >= tomorrow) {
        ranges.textContent += ' · Next day until ' + hm(maxEnd);
      }
      const hit = conflict(busy, from, to) || conflict(busy, rawFrom, rawTo);
      if (hit && apply && !date.disabled) {
        const length = rawTo > rawFrom ? rawTo - rawFrom : to - from;
        const at = nextFree(windows, Math.max(from, hit.end), Math.max(length, to - from), tomorrow);
        if (at !== null && length > 0 && length % 60000 === 0) {
          move.hidden = false;
          move.textContent =
            'Use ' + hm(at) + '–' + hm(at + length) + (at + length >= tomorrow ? ' (+1 day)' : '');
          move.ariaDescription = 'Move this entry to the next available time and keep its duration.';
          move.onclick = () => apply(at, at + length);
        }
      }
      if (hit)
        return (
          'Overlaps ' +
          hit.label +
          ' (' +
          hm(hit.start) +
          '–' +
          hm(hit.end) +
          '). Choose a free interval.'
        );
      if (pastOnly && to > limit) return 'Choose an end time in the past.';
      return '';
    }
    return { check, invalidate, ready: () => request, snapshot: () => snapshot };
  }
  const api = { load, nextFree, spans, gaps, capacity, conflict, attach, midnight };
  if (typeof module !== 'undefined') module.exports = api;
  if (root) root.TimeBounds = api;
})(typeof window === 'undefined' ? null : window);
