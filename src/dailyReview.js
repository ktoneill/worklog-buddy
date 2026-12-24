'use strict';
const { localYmd, reviewEnd } = require('./timeRules');

function covered(ranges) {
  let total = 0,
    through = -Infinity;
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, end - Math.max(start, through));
    through = Math.max(through, end);
  }
  return total / 1000;
}

function summarize(rows, worklogs, day) {
  const start = Date.parse(day + 'T00:00'),
    next = new Date(start);
  next.setDate(next.getDate() + 1);
  const clip = ([a, b]) => [Math.max(start, a), Math.min(+next, b)];
  const valid = ([a, b]) => b > a;
  const ledger = worklogs
    .map((w) => {
      const a = Date.parse(w.startDate + 'T' + (w.startTime || '00:00'));
      return clip([a, a + Number(w.timeSpentSeconds) * 1000]);
    })
    .filter(valid);
  const pending = rows.filter((r) => ['pending', 'uncertain', 'submitting'].includes(r.state));
  const today = pending.filter((r) => r.startDate === day);
  const spans = pending
    .map((r) =>
      clip([Date.parse(r.startDate + 'T' + r.startTime), reviewEnd(r)])
    )
    .filter(valid);
  return {
    day,
    count: pending.length,
    today: today.length,
    older: pending.filter((r) => r.startDate < day).length,
    imported: pending.filter((r) => r.source === 'mcp').length,
    loggedSeconds: worklogs
      .filter((w) => w.startDate === day)
      .reduce((sum, w) => sum + Number(w.timeSpentSeconds || 0), 0),
    pendingSeconds: covered([...ledger, ...spans]) - covered(ledger),
    gaps: today.filter(
      (r) =>
        r.needsVerification ||
        !r.endTime ||
        !r.issueId ||
        r.state === 'uncertain' ||
        r.notes?.some((n) => /^(Uncovered|Later start)/.test(n))
    ).length
  };
}
function shouldOffer(settings, progress, lastDay, now, finished) {
  if (!progress.count || lastDay === localYmd(now) || !settings.remindersEnabled) return false;
  if (finished) return true;
  const end = Number(settings.workingHoursEnd);
  return (
    !!settings.workingHoursEnabled &&
    end > Number(settings.workingHoursStart) &&
    (settings.workingDays?.length ? settings.workingDays : [1, 2, 3, 4, 5]).includes(now.getDay()) &&
    now.getHours() + now.getMinutes() / 60 >= end
  );
}
function selectionIds(rows, selection) {
  if (!Array.isArray(selection) || !selection.length) throw Error('Select entries for review.');
  return selection.map(({ id, revision }) => {
    const current = rows.find((r) => r.id === id);
    if (!Number.isInteger(revision) || current?.revision !== revision || current.state !== 'pending')
      throw Error('Entry changed. Check the latest version and select it again.');
    return id;
  });
}
// Summarize the validated payloads, including the end date of overnight work.
function submissionSummary(prepared) {
  const count = prepared.length;
  const groups = new Map();
  let total = 0;
  for (const row of prepared) {
    const key = row.projectKey || row.issueKey?.split('-')[0] || row.projectName;
    const group = groups.get(key) || { name: row.projectName || key || 'Other', minutes: 0 };
    const minutes = row.payload.timeSpentSeconds / 60;
    group.minutes += minutes;
    total += minutes;
    groups.set(key, group);
  }
  const duration = (minutes) =>
    [minutes >= 60 && Math.floor(minutes / 60) + 'h', minutes % 60 && (minutes % 60) + 'm']
      .filter(Boolean)
      .join(' ');
  const projects = [...groups].map(([key, group]) => ({
    name: key && key !== group.name ? key + ' · ' + group.name : group.name,
    duration: duration(group.minutes)
  }));
  const dates = prepared
    .flatMap((row) => [row.payload.startDate, row.endDate || row.payload.startDate])
    .sort();
  const first = new Date(dates[0] + 'T12:00');
  const last = new Date(dates.at(-1) + 'T12:00');
  const single = +first === +last;
  const format = new Intl.DateTimeFormat('en-US', {
    weekday: single ? 'long' : undefined,
    month: single ? 'long' : 'short',
    day: 'numeric',
    year:
      first.getFullYear() !== last.getFullYear() || first.getFullYear() !== new Date().getFullYear()
        ? 'numeric'
        : undefined
  });
  const when = single ? format.format(first) : format.formatRange(first, last);
  return {
    total: duration(total),
    context: count + (count === 1 ? ' entry' : ' entries') + ' · ' + when,
    projects
  };
}

module.exports = { summarize, shouldOffer, selectionIds, submissionSummary };
