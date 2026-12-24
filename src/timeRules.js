// Shared by sandboxed editors and privileged write handlers. Manual entries may
// be planned ahead. Checkpoint approvals must describe completed work.
(function (root) {
  'use strict';
  const QUARTER_HOUR_SECONDS = 15 * 60;
  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function localYmd(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function parseDate(value) {
    const raw = String(value || '');
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!match) throw new Error('startDate must use YYYY-MM-DD.');
    const [, year, month, day] = match.map(Number);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      throw new Error(`startDate is not a real date: ${raw}.`);
    }
    return { raw, year, month, day, date };
  }

  function parseTime(value) {
    const raw = String(value || '');
    const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(raw);
    if (!match) throw new Error('startTime must use HH:MM or HH:MM:SS.');
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    const second = Number(match[3] || 0);
    if (minute % 15 !== 0 || second !== 0) {
      throw new Error('startTime must be aligned to a 15-minute boundary.');
    }
    return {
      hour,
      minute,
      second,
      seconds: hour * 3600 + minute * 60,
      normalized: `${pad(hour)}:${pad(minute)}:00`
    };
  }

  function validateDuration(value) {
    const seconds = Number(value);
    if (!Number.isInteger(seconds) || seconds < QUARTER_HOUR_SECONDS) {
      throw new Error('timeSpentSeconds must be an integer of at least 900 seconds.');
    }
    if (seconds > 24 * 60 * 60 || seconds % QUARTER_HOUR_SECONDS !== 0) {
      throw new Error(
        'timeSpentSeconds must be a multiple of 900 seconds and no more than 24 hours.'
      );
    }
    return seconds;
  }

  function safeDefaultStartTime(startDate, durationSeconds, now) {
    if (startDate !== localYmd(now)) return '09:00:00';
    const secondsNow = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const start =
      Math.floor((secondsNow - durationSeconds) / QUARTER_HOUR_SECONDS) * QUARTER_HOUR_SECONDS;
    // Preserve the convenient "most recent completed interval" default when
    // possible. Early in the day a long duration may not fit before `now`; use
    // the normal 09:00 allocation start instead of rejecting a valid planned
    // worklog solely because its end is later than the current clock time.
    if (start < 0) return '09:00:00';
    const hour = Math.floor(start / 3600);
    const minute = Math.floor((start % 3600) / 60);
    return `${pad(hour)}:${pad(minute)}:00`;
  }

  function validateWorklogTiming({ startDate, startTime, timeSpentSeconds } = {}, options = {}) {
    const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
    if (!Number.isFinite(now.getTime())) throw new Error('A valid current time is required.');
    const duration = validateDuration(timeSpentSeconds);
    const date = parseDate(startDate || localYmd(now));
    const normalizedStart = startTime
      ? parseTime(startTime).normalized
      : safeDefaultStartTime(date.raw, duration, now);
    const parsedStart = parseTime(normalizedStart);
    const instant = new Date(date.raw + 'T' + normalizedStart);
    if (localYmd(instant) !== date.raw || hm(instant) !== normalizedStart.slice(0, 5))
      throw Error('This local time does not exist on the selected date.');
    return {
      startDate: date.raw,
      startTime: parsedStart.normalized,
      timeSpentSeconds: duration
    };
  }

  const ymd = localYmd;
  const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const quarter = QUARTER_HOUR_SECONDS * 1000;
  function nextDate(date) {
    const d = new Date(date + 'T12:00');
    d.setDate(d.getDate() + 1);
    return ymd(d);
  }
  function duration(minutes) {
    return (
      [
        minutes >= 60 ? Math.floor(minutes / 60) + 'h' : '',
        minutes % 60 ? +(minutes % 60).toFixed(2) + 'm' : ''
      ]
        .filter(Boolean)
        .join(' ') || '0m'
    );
  }
  function clockProposal(startedAt, now = new Date()) {
    const start = new Date(Math.round(+startedAt / quarter) * quarter);
    // A running timer can only end on a completed quarter in the past-only picker.
    const end = Math.floor(+now / quarter) * quarter;
    return { date: ymd(start), start: hm(start), hours: end > +start ? (end - start) / 3600000 : '' };
  }
  function proposal(hours, now = new Date()) {
    const start = new Date(Math.floor(+now / quarter) * quarter - Math.round(hours * 4) * quarter);
    return { date: ymd(start), start: hm(start), hours, proposed: true };
  }
  function stamp(date, time) {
    const d = new Date(date + 'T' + time);
    if (!Number.isFinite(+d) || ymd(d) !== date || hm(d) !== time)
      throw Error('Enter a valid local date and time.');
    return +d;
  }
  function calculate({ date, start, end, hours, overnight, mode = 'hours' }) {
    if (!date) throw Error('Choose a date.');
    if (!start) throw Error('Enter a start time.');
    const from = stamp(date, start);
    let raw;
    if (mode === 'end') {
      if (!end) throw Error('Enter an end time or duration.');
      raw = (stamp(overnight ? nextDate(date) : date, end) - from) / 60000;
      if (raw <= 0) throw Error('End must follow start. For overnight work, select Next day.');
    } else {
      raw = Number(hours) * 60;
      if (!Number.isFinite(raw) || raw <= 0) throw Error('Enter a duration greater than zero.');
    }
    if (raw > 1440) throw Error('Use a duration of 24 hours or less.');
    const minutes = Math.round(raw / 15) * 15;
    if (!minutes)
      throw Error('This rounds to zero. Enter at least 15 minutes or adjust the interval.');
    const roundedStart = new Date(Math.round(from / quarter) * quarter);
    const roundedEnd = new Date(+roundedStart + minutes * 60000);
    const exactEnd = new Date(from + raw * 60000);
    const payload = validateWorklogTiming({
      startDate: ymd(roundedStart),
      startTime: hm(roundedStart) + ':00',
      timeSpentSeconds: minutes * 60
    });
    if (stamp(payload.startDate, hm(roundedStart)) !== +roundedStart)
      throw Error('This start is ambiguous after a clock change. Choose a different start.');
    return {
      payload,
      minutes,
      raw,
      end: hm(exactEnd),
      overnight: ymd(exactEnd) !== date,
      endDate: ymd(roundedEnd),
      endTime: hm(roundedEnd),
      rounded: raw !== minutes || +roundedStart !== from
    };
  }
  // Tempo accepts a wall-clock start and elapsed seconds. Retain the exact end
  // when a local hour occurs twice, including pre-upgrade rows with evidence.
  function reviewEnd(row) {
    const day = row.endDate || row.startDate;
    const wall = Date.parse(day + 'T' + row.endTime);
    if (!Number.isFinite(wall)) return wall;
    const evidence = row.endInstant || row.observedEndAt || row.proposedThroughAt;
    if (evidence) {
      const raw = Date.parse(evidence);
      const round =
        row.proposedThroughAt && !row.endInstant && !row.observedEndAt ? Math.floor : Math.round;
      const instant = row.endInstant || row.source === 'mcp' ? raw : round(raw / quarter) * quarter;
      const d = new Date(instant);
      if (instant % quarter === 0 && ymd(d) === day && hm(d) === row.endTime) return instant;
    }
    return wall;
  }

  // A stored attempt already has a canonical payload. Recovery only compares
  // it with Tempo, even if the machine's current zone skips that local hour.
  function historicalTiming({ startDate, startTime, timeSpentSeconds }) {
    return {
      startDate: parseDate(startDate).raw,
      startTime: parseTime(startTime).normalized,
      timeSpentSeconds: validateDuration(timeSpentSeconds)
    };
  }

  function timingFor(row, now = new Date()) {
    if (!row.endTime) throw new Error('Enter an end time.');
    const end = /^([01]\d|2[0-3]):(00|15|30|45)$/.exec(row.endTime);
    const start = /^([01]\d|2[0-3]):(00|15|30|45)$/.exec(row.startTime);
    if (!start || !end) throw new Error('Start and end must use 15-minute boundaries.');
    const endDate = row.endDate || row.startDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw new Error('A valid end date is required.');
    const startAt = new Date(`${row.startDate}T${row.startTime}:00`);
    const endAt = new Date(reviewEnd(row));
    if (!Number.isFinite(+endAt)) throw Error('A valid end date is required.');
    if (
      row.endInstant &&
      (typeof row.endInstant !== 'string' || row.endInstant !== endAt.toISOString())
    )
      throw Error('Choose the end again after the clock change.');
    const observed = new Date(Math.round(Date.parse(row.observedStartAt) / quarter) * quarter);
    if (ymd(observed) === row.startDate && hm(observed) === row.startTime && +observed !== +startAt)
      throw Error('This start is ambiguous after a clock change. Choose a different start.');
    if (!Number.isFinite(endAt.getTime()) || localYmd(endAt) !== endDate)
      throw new Error('A valid end date is required.');
    if (hm(startAt) !== row.startTime || hm(endAt) !== row.endTime)
      throw Error('This local time does not exist on the selected date.');
    const duration = (endAt - startAt) / 1000;
    // A different system zone may no longer represent the original draft.
    // A deliberate range selection can replace the source duration.
    if (
      row.source === 'mcp' &&
      row.sourceDuration &&
      !row.endInstant &&
      !row.editedFields?.some((field) =>
        ['startDate', 'startTime', 'endDate', 'endTime'].includes(field)
      ) &&
      duration !== Number(row.sourceDuration)
    )
      throw Error('The original duration changed in this time zone. Choose the range again.');
    const timing = validateWorklogTiming(
      { startDate: row.startDate, startTime: `${row.startTime}:00`, timeSpentSeconds: duration },
      { now }
    );
    if (endAt > now) throw new Error('The interval cannot end in the future.');
    return timing;
  }

  function overlap(a, b) {
    const as = Date.parse(`${a.startDate}T${a.startTime || '00:00:00'}`);
    const bs = Date.parse(`${b.startDate}T${b.startTime || '00:00:00'}`);
    return intersects(
      as,
      as + Number(a.timeSpentSeconds) * 1000,
      bs,
      bs + Number(b.timeSpentSeconds) * 1000
    );
  }

  function intersects(start, end, otherStart, otherEnd) {
    return start < otherEnd && otherStart < end;
  }
  // Work in local instants and half-open intervals. Existing partial quarters
  // reserve the whole quarter, while back-to-back entries may share a boundary.
  function spans(logs, pending = [], ignore = {}) {
    const result = [];
    for (const row of logs) {
      if (
        ignore.worklogId != null &&
        String(row.tempoWorklogId ?? row.id) === String(ignore.worklogId)
      )
        continue;
      const start = Date.parse(row.startDate + 'T' + (row.startTime || '00:00'));
      result.push({
        start,
        end: start + Number(row.timeSpentSeconds) * 1000,
        label: 'logged time',
        row
      });
    }
    for (const row of pending) {
      if ((ignore.rowId && row.id === ignore.rowId) || (ignore.timer && row.runningTimer)) continue;
      if (row.state && !['pending', 'uncertain', 'submitting'].includes(row.state)) continue;
      const start = row.liveSince
        ? Date.parse(row.liveSince)
        : Date.parse(row.startDate + 'T' + row.startTime);
      const end = reviewEnd(row);
      result.push({
        start,
        end: row.runningTimer || row.liveSince ? Math.max(end || 0, Date.now()) : end,
        row,
        pending: true,
        label: row.issueKey ? 'pending ' + row.issueKey : 'a pending entry'
      });
    }
    return result.filter((r) => r.start < r.end).sort((a, b) => a.start - b.start);
  }

  function conflict(busy, from, to) {
    return busy.find((row) => intersects(from, to, row.start, row.end));
  }

  const api = {
    historicalTiming,
    reviewEnd,
    spans,
    conflict,
    QUARTER_HOUR_SECONDS,
    localYmd,
    validateWorklogTiming,
    timingFor,
    overlap,
    intersects,
    calculate,
    proposal,
    clockProposal,
    duration,
    hm,
    ymd
  };
  if (typeof module !== 'undefined') module.exports = api;
  else root.TimeRules = api;
})(typeof window === 'undefined' ? null : window);
