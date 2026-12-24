'use strict';

const DEFAULT_DAILY_TARGET_HOURS = 8;
const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5];

function pad(value) {
  return String(value).padStart(2, '0');
}

function localYmd(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function workingDays(settings = {}) {
  const values = Array.isArray(settings.workingDays)
    ? settings.workingDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    : [];
  return values.length > 0 ? Array.from(new Set(values)) : DEFAULT_WORKING_DAYS.slice();
}

function dailyTargetSeconds(settings = {}) {
  const configured = Number(settings.dailyTargetHours);
  const hours = Number.isFinite(configured) && configured > 0
    ? Math.min(24, Math.round(configured * 4) / 4)
    : DEFAULT_DAILY_TARGET_HOURS;
  return Math.round(hours * 3600);
}

function configuredStartHour(settings = {}) {
  const configured = Number(settings.workingHoursStart);
  return Number.isFinite(configured)
    ? Math.max(0, Math.min(23, Math.floor(configured)))
    : 9;
}

function isConfiguredWorkingDay(nowMs, settings = {}) {
  const date = new Date(nowMs);
  return Number.isFinite(date.getTime()) && workingDays(settings).includes(date.getDay());
}

function nextWorkingStartMs(nowMs, settings = {}) {
  const now = new Date(nowMs);
  if (!Number.isFinite(now.getTime())) throw new Error('A valid current time is required.');
  const days = workingDays(settings);
  const next = new Date(now);
  next.setHours(configuredStartHour(settings), 0, 0, 0);
  next.setDate(next.getDate() + 1);
  for (let offset = 0; offset < 8; offset++) {
    if (days.includes(next.getDay())) return next.getTime();
    next.setDate(next.getDate() + 1);
  }
  throw new Error('No configured working day could be resolved.');
}

function evaluateTodayTarget({
  nowMs = Date.now(),
  cacheDate = '',
  confirmedSeconds = 0,
  settings = {}
} = {}) {
  const now = new Date(nowMs);
  if (!Number.isFinite(now.getTime())) throw new Error('A valid current time is required.');
  const today = localYmd(now);
  const targetSeconds = dailyTargetSeconds(settings);
  const loggedSeconds = Math.max(0, Number(confirmedSeconds) || 0);
  const cacheIsCurrent = String(cacheDate || '') === today;
  const workingDay = isConfiguredWorkingDay(nowMs, settings);
  const complete = workingDay
    && cacheIsCurrent
    && targetSeconds > 0
    && loggedSeconds >= targetSeconds;

  return {
    kind: 'today-target',
    today,
    targetSeconds,
    confirmedSeconds: loggedSeconds,
    cacheIsCurrent,
    workingDay,
    complete,
    shouldSuppressNag: complete,
    nextWorkingStartMs: complete ? nextWorkingStartMs(nowMs, settings) : 0
  };
}

module.exports = {
  DEFAULT_DAILY_TARGET_HOURS,
  DEFAULT_WORKING_DAYS,
  localYmd,
  workingDays,
  dailyTargetSeconds,
  isConfiguredWorkingDay,
  nextWorkingStartMs,
  evaluateTodayTarget
};
