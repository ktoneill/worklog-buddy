'use strict';

const MAX_CONVERSIONS = 2000;
const MAX_AGE_MS = 550 * 24 * 60 * 60 * 1000;

function cleanSourceId(value) {
  const sourceId = String(value || '').trim();
  return /^[A-Za-z0-9.:_-]{1,160}$/.test(sourceId) ? sourceId : '';
}

function cleanWorklogId(value) {
  return String(value || '').trim().slice(0, 128);
}

function normalize(entries, now = Date.now()) {
  const oldest = now - MAX_AGE_MS;
  const bySourceId = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const sourceId = cleanSourceId(entry?.sourceId);
    const worklogId = cleanWorklogId(entry?.worklogId);
    const createdAt = Number(entry?.createdAt) || now;
    if (!sourceId || !worklogId || createdAt < oldest) continue;
    if (!bySourceId.has(sourceId)) {
      bySourceId.set(sourceId, {
        sourceId,
        worklogId,
        date: String(entry?.date || '').slice(0, 10),
        createdAt
      });
    }
  }
  return Array.from(bySourceId.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_CONVERSIONS);
}

function record(entries, conversion, now = Date.now()) {
  return normalize([
    {
      sourceId: conversion?.sourceId,
      worklogId: conversion?.worklogId,
      date: conversion?.date,
      createdAt: now
    },
    ...(Array.isArray(entries) ? entries : [])
  ], now);
}

function removeForWorklog(entries, worklogId, now = Date.now()) {
  const id = cleanWorklogId(worklogId);
  return normalize(entries, now).filter((entry) => entry.worklogId !== id);
}

function convertedSourceIds(entries, now = Date.now()) {
  return new Set(normalize(entries, now).map((entry) => entry.sourceId));
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function localYmd(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localHm(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function likelyConverted(activity, worklog) {
  // Similar timestamps, duration, and text are not evidence that calendar
  // attendance became worked time. Only the persisted source-id conversion
  // ledger is authoritative; this legacy compatibility hook intentionally
  // returns false.
  return false;
}

function filterLikelyConvertedActivities(activities, worklogs) {
  const logs = Array.isArray(worklogs) ? worklogs : [];
  return (Array.isArray(activities) ? activities : []).filter(
    (activity) => !logs.some((worklog) => likelyConverted(activity, worklog))
  );
}

// An old conversion is only a hint. Show a logged badge when the referenced
// worklog still belongs to this author. A read failure never deletes evidence.
async function verifiedLinks(activities, entries, remote, author, guard, deleted) {
  const sources = new Set(activities.map((a) => a.sourceId));
  const queue = entries.filter((e) => sources.has(e.sourceId));
  const links = new Map();
  async function verify() {
    while (queue.length) {
      const entry = queue.pop();
      guard();
      try {
        const log = await remote.getWorklog(entry.worklogId);
        if (
          author &&
          (log?.author?.accountId || log?.authorAccountId) === author &&
          String(log?.tempoWorklogId || log?.worklogId || log?.id) === entry.worklogId
        )
          links.set(entry.sourceId, entry);
      } catch (error) {
        guard();
        if (error.status === 404) deleted(entry.worklogId);
      }
    }
  }
  await Promise.all([verify(), verify(), verify()]);
  guard();
  return links;
}

module.exports = {
  verifiedLinks,
  MAX_CONVERSIONS,
  cleanSourceId,
  normalize,
  record,
  removeForWorklog,
  convertedSourceIds,
  likelyConverted,
  filterLikelyConvertedActivities
};
