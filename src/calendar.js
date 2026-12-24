'use strict';

const crypto = require('crypto');
const IcalExpander = require('ical-expander');

const MAX_FEED_BYTES = 5 * 1024 * 1024;
const MAX_RANGE_DAYS = 93;
const MAX_ITERATIONS = 5000;
const DEFAULT_TIMEOUT_MS = 20000;

class CalendarError extends Error {
  constructor(message, code = 'CALENDAR_ERROR') {
    super(message);
    this.name = 'CalendarError';
    this.code = code;
  }
}

function validateCalendarUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) {
    throw new CalendarError(
      'Add a published ICS URL in Settings first.',
      'CALENDAR_NOT_CONFIGURED'
    );
  }
  if (raw.length > 4096) {
    throw new CalendarError('The published calendar URL is too long.', 'CALENDAR_URL_INVALID');
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    throw new CalendarError('Enter a valid HTTPS calendar URL.', 'CALENDAR_URL_INVALID');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new CalendarError('Published calendar URLs must use HTTPS.', 'CALENDAR_URL_INVALID');
  }
  return parsed.toString();
}

function parseBoundary(value, name, endOfDate = false) {
  const raw = String(value || '').trim();
  if (!raw) throw new CalendarError(`Calendar ${name} is required.`, 'CALENDAR_RANGE_INVALID');

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  let date;
  if (dateOnly) {
    const [, year, month, day] = dateOnly.map(Number);
    const original = new Date(year, month - 1, day);
    if (
      original.getFullYear() !== year ||
      original.getMonth() !== month - 1 ||
      original.getDate() !== day
    ) {
      throw new CalendarError(`Calendar ${name} is not a valid date.`, 'CALENDAR_RANGE_INVALID');
    }
    date = endOfDate ? new Date(year, month - 1, day + 1) : original;
  } else {
    date = new Date(raw);
  }

  if (!Number.isFinite(date.getTime())) {
    throw new CalendarError(`Calendar ${name} is not a valid date.`, 'CALENDAR_RANGE_INVALID');
  }
  return date;
}

function normalizeRange(range = {}) {
  const from = parseBoundary(range.from, 'start');
  const to = parseBoundary(range.to, 'end', /^\d{4}-\d{2}-\d{2}$/.test(String(range.to || '')));
  if (to <= from) {
    throw new CalendarError('Calendar end must be after start.', 'CALENDAR_RANGE_INVALID');
  }
  if ((to - from) / 86400000 > MAX_RANGE_DAYS) {
    throw new CalendarError(
      `Calendar range cannot exceed ${MAX_RANGE_DAYS} days.`,
      'CALENDAR_RANGE_INVALID'
    );
  }
  return { from, to };
}

function cleanText(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLength);
}

function redactEmailAddresses(value) {
  return String(value || '').replace(
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    '[email]'
  );
}

function propertyDisplayValues(component, name) {
  if (!component || typeof component.getAllProperties !== 'function') return [];
  return component.getAllProperties(name).map((property) => {
    const commonName = cleanText(property.getParameter('cn'), 250);
    if (commonName) return commonName;
    const raw = cleanText(property.getFirstValue(), 250);
    return raw.replace(/^mailto:/i, '');
  }).filter(Boolean);
}

function attendeeEmail(property) {
  return cleanText(property?.getFirstValue?.(), 320)
    .replace(/^mailto:/i, '')
    .toLowerCase();
}

function isDeclinedByConfiguredUser(component, configuredEmails) {
  if (!component || typeof component.getAllProperties !== 'function') return false;
  const emails = new Set(
    (Array.isArray(configuredEmails) ? configuredEmails : [configuredEmails])
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (emails.size === 0) return false;
  return component.getAllProperties('attendee').some((property) => (
    emails.has(attendeeEmail(property))
    && cleanText(property.getParameter('partstat'), 40).toUpperCase() === 'DECLINED'
  ));
}

function normalizeEvent(item, startDate, endDate, options) {
  const start = startDate.toJSDate();
  const end = endDate.toJSDate();
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null;

  const component = item.component;
  const status = cleanText(component?.getFirstPropertyValue('status'), 40).toUpperCase();
  if (status === 'CANCELLED') return null;
  if (isDeclinedByConfiguredUser(component, options.declinedAttendeeEmails)) return null;

  const uid = cleanText(item.uid || component?.getFirstPropertyValue('uid'), 1000);
  const startIso = start.toISOString();
  const sourceId = crypto
    .createHash('sha256')
    .update(`${uid}\n${startIso}`)
    .digest('hex')
    .slice(0, 24);

  const rawTitle = cleanText(
    item.summary || component?.getFirstPropertyValue('summary') || '(untitled)',
    500
  );
  const activity = {
    source: 'published-ics',
    sourceId,
    title: options.includePeople ? rawTitle : redactEmailAddresses(rawTitle),
    start: startIso,
    end: end.toISOString(),
    allDay: !!startDate.isDate
  };

  if (options.includePeople) {
    activity.people = Array.from(new Set([
      ...propertyDisplayValues(component, 'organizer'),
      ...propertyDisplayValues(component, 'attendee')
    ])).slice(0, 50);
  }
  if (options.includeBody) {
    activity.body = cleanText(component?.getFirstPropertyValue('description'), 8000);
  }
  return activity;
}

function parseCalendarActivities(ics, range = {}, options = {}) {
  if (typeof ics !== 'string' || !/BEGIN:VCALENDAR/i.test(ics)) {
    throw new CalendarError('The calendar feed did not contain valid ICS data.', 'CALENDAR_ICS_INVALID');
  }

  const { from, to } = normalizeRange(range);
  let expanded;
  try {
    const expander = new IcalExpander({
      ics,
      maxIterations: MAX_ITERATIONS,
      skipInvalidDates: true
    });
    expanded = expander.between(from, to);
  } catch (_) {
    throw new CalendarError('The calendar feed could not be parsed.', 'CALENDAR_ICS_INVALID');
  }

  const includePeople = options.includePeople === true;
  const includeBody = options.includeBody === true;
  const declinedAttendeeEmails = options.declinedAttendeeEmails || [];
  const normalized = [];

  for (const event of expanded.events) {
    const activity = normalizeEvent(
      event,
      event.startDate,
      event.endDate,
      { includePeople, includeBody, declinedAttendeeEmails }
    );
    if (activity) normalized.push(activity);
  }
  for (const occurrence of expanded.occurrences) {
    const activity = normalizeEvent(
      occurrence.item,
      occurrence.startDate,
      occurrence.endDate,
      { includePeople, includeBody, declinedAttendeeEmails }
    );
    if (activity) normalized.push(activity);
  }

  const byId = new Map();
  for (const activity of normalized) {
    const start = new Date(activity.start);
    const end = new Date(activity.end);
    const overlaps = end > from && start < to;
    const pointInRange = end.getTime() === start.getTime() && start >= from && start < to;
    if (overlaps || pointInRange) byId.set(activity.sourceId, activity);
  }
  return Array.from(byId.values()).sort((a, b) => (
    a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.sourceId.localeCompare(b.sourceId)
  ));
}

async function readBoundedResponseText(response, maxBytes = MAX_FEED_BYTES) {
  const declaredSize = Number(response.headers?.get?.('content-length')) || 0;
  if (declaredSize > maxBytes) {
    throw new CalendarError('The calendar feed is too large.', 'CALENDAR_FEED_TOO_LARGE');
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch (_) { /* ignore */ }
        throw new CalendarError('The calendar feed is too large.', 'CALENDAR_FEED_TOO_LARGE');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total).toString('utf8');
  }

  // Test doubles and older fetch implementations may not expose a web
  // ReadableStream. Retain a bounded fallback for those environments.
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new CalendarError('The calendar feed is too large.', 'CALENDAR_FEED_TOO_LARGE');
  }
  return text;
}

async function fetchCalendarFeed(url, options = {}) {
  const safeUrl = validateCalendarUrl(url);
  const fetchImpl = options.fetchImpl || global.fetch;
  const timeoutMs = Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(safeUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1'
      }
    });

    if (response.url) validateCalendarUrl(response.url);
    if (!response.ok) {
      throw new CalendarError(
        `Calendar feed returned HTTP ${response.status}.`,
        'CALENDAR_HTTP_ERROR'
      );
    }

    const text = await readBoundedResponseText(response);
    if (!/BEGIN:VCALENDAR/i.test(text)) {
      throw new CalendarError(
        'The published URL did not return an ICS calendar.',
        'CALENDAR_ICS_INVALID'
      );
    }
    return text;
  } catch (error) {
    if (error instanceof CalendarError) throw error;
    if (error?.name === 'AbortError') {
      throw new CalendarError('Calendar request timed out.', 'CALENDAR_TIMEOUT');
    }
    throw new CalendarError('Calendar request failed.', 'CALENDAR_REQUEST_FAILED');
  } finally {
    clearTimeout(timer);
  }
}

async function listActivities(range, options = {}) {
  // Load the Electron/keychain-backed store only on the app-facing path. This
  // keeps parsing and feed validation independently testable in plain Node.
  const url = options.url ?? await require('./store').getCalendarIcsUrl();
  const ics = await fetchCalendarFeed(url, options);
  return parseCalendarActivities(ics, range, options);
}

function defaultTestRange(now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 31);
  return { from: from.toISOString(), to: to.toISOString() };
}

async function testConnection(options = {}) {
  const range = defaultTestRange(options.now);
  const activities = await listActivities(range, options);
  return {
    ok: true,
    count: activities.length,
    from: range.from,
    to: range.to
  };
}

module.exports = {
  CalendarError,
  validateCalendarUrl,
  redactEmailAddresses,
  normalizeRange,
  parseCalendarActivities,
  isDeclinedByConfiguredUser,
  readBoundedResponseText,
  fetchCalendarFeed,
  listActivities,
  defaultTestRange,
  testConnection
};
