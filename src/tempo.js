// Tempo Cloud API v4 client. Auth: Bearer <personal API token>.
// Docs: https://apidocs.tempo.io/

const store = require('./store');
const { requestJson } = require('./apiClient');
const { createWorklogSafely } = require('./worklogWriteService');
const {
  approvalStatusKey,
  isLockedApprovalStatus,
  validateWorklogTiming
} = require('./worklogSafety');

function trimSlash(s) {
  return (s || '').trim().replace(/\/+$/, '');
}

async function tempoFetch(path, init = {}) {
  const { tempoBaseUrl } = store.getSettings();
  const token = await store.getTempoToken();
  if (!token) throw new Error('Tempo API token is not configured.');
  const base = trimSlash(tempoBaseUrl || 'https://api.tempo.io');
  const url = `${base}${path}`;
  const method = (init.method || 'GET').toUpperCase();

  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    ...(init.headers || {})
  };
  // Only send Content-Type when there's a body; some gateways 401 on GET+CT.
  if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  console.log(`[tempo] ${method} ${url} token=configured`);
  return requestJson({
    service: 'Tempo',
    url,
    init: { ...init, method },
    headers,
    hintForStatus: (status) => {
      if (status === 401) {
        return ' — Token rejected. Check: (1) token not expired, (2) base URL region '
          + '(https://api.tempo.io for US, https://api.eu.tempo.io for EU), '
          + '(3) no stray whitespace on paste.';
      }
      if (status === 403) {
        return ' — Token lacks required scope. For worklog list/create you need the '
          + '"Worklogs" scope with at least View (GET) or Manage (POST).';
      }
      return '';
    }
  });
}

function pad(n) { return String(n).padStart(2, '0'); }

function todayYmd(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function periodResults(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.results)) return value.results;
  if (Array.isArray(value?.periods)) return value.periods;
  return [];
}

async function getPeriodEditability({ date, authorAccountId }, dependencies = {}) {
  const fetcher = dependencies.tempoFetch || tempoFetch;
  let periods;
  try {
    const query = new URLSearchParams({ from: date, to: date });
    periods = periodResults(await fetcher(`/4/periods?${query.toString()}`));
  } catch (error) {
    if ([401, 403, 404].includes(Number(error?.status))) {
      return { available: false, reason: 'period-api-unavailable' };
    }
    throw error;
  }
  const period = periods.find((entry) => (
    String(entry?.from || '') <= date && String(entry?.to || '') >= date
  ));
  if (!period?.from || !period?.to) {
    return { available: false, reason: 'period-not-returned' };
  }

  try {
    const query = new URLSearchParams({ from: period.from, to: period.to });
    const approval = await fetcher(
      `/4/timesheet-approvals/user/${encodeURIComponent(authorAccountId)}?${query.toString()}`
    );
    const status = approvalStatusKey(approval);
    if (isLockedApprovalStatus(approval)) {
      throw new Error(
        `Tempo period ${period.from} through ${period.to} is ${status || 'locked'} and cannot accept new worklogs.`
      );
    }
    return { available: true, period: { from: period.from, to: period.to }, status: status || 'UNKNOWN' };
  } catch (error) {
    if ([401, 403, 404].includes(Number(error?.status))) {
      return { available: false, reason: 'approval-api-unavailable' };
    }
    throw error;
  }
}

/**
 * Create a Tempo worklog.
 * @param {object} params
 * @param {string|number} params.issueId - Numeric Jira issue id.
 * @param {number} params.timeSpentSeconds
 * @param {string} params.description
 * @param {string} [params.startDate] - YYYY-MM-DD (defaults to today)
 * @param {string} [params.startTime] - HH:MM:SS (defaults to now)
 * @param {string} [params.authorAccountId] - Atlassian accountId (defaults to stored)
 */
async function createWorklog({
  issueId,
  timeSpentSeconds,
  description,
  startDate,
  startTime,
  authorAccountId
}, dependencies = {}) {
  const settings = dependencies.settings || store.getSettings();
  const { accountId } = settings;
  const author = authorAccountId || accountId;
  const fetcher = dependencies.tempoFetch || tempoFetch;
  const listWorklogs = dependencies.listWorklogsForUser || listWorklogsForUser;
  return createWorklogSafely({
    issueId,
    timeSpentSeconds,
    description,
    startDate: startDate || todayYmd(dependencies.now),
    startTime,
    authorAccountId: author
  }, {
    now: dependencies.now,
    listWorklogs,
    checkPeriod: dependencies.checkPeriod || ((params) => getPeriodEditability(params, {
      tempoFetch: fetcher
    })),
    createRemote: (body) => {
      dependencies.beforeMutation?.();
      return fetcher('/4/worklogs', {
        method: 'POST',
        body: JSON.stringify(body)
      });
    }
  });
}

async function testConnection() {
  // A lightweight read that requires auth. Use worklogs list with a tiny page.
  const data = await tempoFetch('/4/worklogs?limit=1');
  return { ok: true, sampleCount: Array.isArray(data?.results) ? data.results.length : 0 };
}

/**
 * List worklogs for the configured user within a date range.
 * @param {object} params
 * @param {string} params.from - YYYY-MM-DD (inclusive)
 * @param {string} params.to - YYYY-MM-DD (inclusive)
 * @param {string} [params.authorAccountId] - defaults to stored accountId
 * @returns {Promise<Array>} Flattened list of worklogs from Tempo.
 */
async function listWorklogsForUser({ from, to, authorAccountId } = {}) {
  const { accountId } = store.getSettings();
  const author = authorAccountId || accountId;
  if (!author) {
    throw new Error('Atlassian accountId missing. Test the Jira connection in Settings first.');
  }
  if (!from || !to) throw new Error('Both `from` and `to` dates are required (YYYY-MM-DD).');

  const all = [];
  const limit = 1000;
  let offset = 0;
  // Tempo paginates with limit/offset; fetch until metadata.next is absent.
  // Hard cap iterations to avoid runaway loops on API quirks.
  for (let i = 0; i < 20; i++) {
    const qs = new URLSearchParams({ from, to, limit: String(limit), offset: String(offset) });
    const data = await tempoFetch(`/4/worklogs/user/${encodeURIComponent(author)}?${qs.toString()}`);
    if (!Array.isArray(data?.results)) throw Error('Could not verify the Tempo ledger.');
    const results = data.results;
    all.push(...results);
    if (!data.metadata?.next) break;
    if (!results.length || i===19) throw Error('Incomplete Tempo ledger. Narrow the date range.');
    offset += results.length;
  }
  return all;
}

/**
 * Worklogs for the current user over
 * the last N days. Used to surface recently-worked issues in the picker.
 */
async function listRecentWorklogs({ days = 30, authorAccountId } = {}) {
  const n = Math.max(1, Number(days) || 30);
  const toD = new Date();
  const fromD = new Date();
  fromD.setDate(fromD.getDate() - n);
  return listWorklogsForUser({
    from: todayYmd(fromD),
    to: todayYmd(toD),
    authorAccountId
  });
}

async function listRecentIssueIds(options) {
  const worklogs = await listRecentWorklogs(options);
  const ids = new Set();
  for (const w of worklogs) {
    const id = w?.issue?.id;
    if (id != null) ids.add(String(id));
  }
  return Array.from(ids);
}

/**
 * Guard: throws if the worklog's author or date is outside the allowed window.
 * Allowed window = own worklogs (authorAccountId matches store accountId) AND
 * startDate falls within the current calendar month.
 * This is a hard constraint — callers must not bypass it.
 */
function assertEditAllowed(worklog) {
  const { accountId } = store.getSettings();

  // Author check
  const wlAuthor = worklog?.author?.accountId || worklog?.authorAccountId || '';
  if (!accountId) {
    throw new Error('Atlassian accountId missing. Test the Jira connection in Settings first.');
  }
  if (wlAuthor !== accountId) {
    throw new Error('You can only edit your own worklogs.');
  }

  // Current-month check
  const startDate = worklog?.startDate || '';
  if (!startDate) throw Error('Cannot verify the date of the existing worklog.');
  if (startDate) {
    const now = new Date();
    const currentYm = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const wlYm = startDate.slice(0, 7); // "YYYY-MM"
    if (wlYm !== currentYm) {
      throw new Error(
        `You can only edit worklogs from the current month (${currentYm}). ` +
        `This worklog is from ${wlYm}.`
      );
    }
  }
}

/**
 * Fetch a single worklog by id so we can validate author + date before mutating.
 */
async function getWorklog(worklogId) {
  const id = String(worklogId || '').replace(/[^0-9]/g, '');
  if (!id) throw new Error('worklogId is required.');
  return tempoFetch(`/4/worklogs/${id}`);
}

/**
 * Update an existing Tempo worklog.
 * Hard constraint: only own worklogs from the current calendar month.
 * @param {object} params
 * @param {string|number} params.worklogId
 * @param {number} [params.timeSpentSeconds]
 * @param {string} [params.description]
 * @param {string} [params.startDate] - YYYY-MM-DD
 * @param {string} [params.startTime] - HH:MM:SS
 */
async function updateWorklog({ worklogId, issueId, timeSpentSeconds, description, startDate, startTime }, dependencies = {}) {
  const id = String(worklogId || '').replace(/[^0-9]/g, '');
  if (!id) throw new Error('worklogId is required.');

  // Fetch current state to validate authorship + date.
  const existing = await getWorklog(id);
  assertEditAllowed(existing);

  // If caller wants to move the worklog to a new date, validate the target too.
  if (startDate && startDate !== existing.startDate) {
    const now = new Date();
    const currentYm = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    if (startDate.slice(0, 7) !== currentYm) {
      throw new Error(
        `You can only move a worklog to a date within the current month (${currentYm}).`
      );
    }
  }

  const { accountId } = store.getSettings();
  const timing = validateWorklogTiming({
    startDate: startDate || existing.startDate,
    startTime: startTime || existing.startTime,
    timeSpentSeconds: timeSpentSeconds != null
      ? Math.round(timeSpentSeconds)
      : existing.timeSpentSeconds
  });
  if (existing.startDate !== timing.startDate) {
    await getPeriodEditability({ date: existing.startDate, authorAccountId: accountId });
  }
  await getPeriodEditability({ date: timing.startDate, authorAccountId: accountId });
  const body = {
    issueId: issueId != null
      ? Number(String(issueId).replace(/[^0-9]/g, ''))
      : (existing.issue?.id ? Number(existing.issue.id) : undefined),
    timeSpentSeconds: timing.timeSpentSeconds,
    startDate: timing.startDate,
    startTime: timing.startTime,
    description: description != null ? description : (existing.description || ''),
    authorAccountId: accountId
  };
  // issueId is required by the PUT endpoint.
  if (!Number.isSafeInteger(body.issueId) || body.issueId <= 0) {
    throw new Error('Cannot determine a valid numeric issueId for this worklog.');
  }

  dependencies.beforeMutation?.();
  return tempoFetch(`/4/worklogs/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body)
  });
}

/**
 * Delete a Tempo worklog.
 * Hard constraint: only own worklogs from the current calendar month.
 * @param {string|number} worklogId
 */
async function deleteWorklog(worklogId, dependencies = {}) {
  const id = String(worklogId || '').replace(/[^0-9]/g, '');
  if (!id) throw new Error('worklogId is required.');

  // Fetch current state to validate authorship + date.
  const existing = await getWorklog(id);
  assertEditAllowed(existing);
  const { accountId } = store.getSettings();
  await getPeriodEditability({ date: existing.startDate, authorAccountId: accountId });

  dependencies.beforeMutation?.();
  await tempoFetch(`/4/worklogs/${id}`, { method: 'DELETE' });
  return { deleted: true, worklogId: id };
}

module.exports = {
  getWorklog,
  createWorklog,
  getPeriodEditability,
  updateWorklog,
  deleteWorklog,
  listWorklogsForUser,
  listRecentIssueIds,
  listRecentWorklogs,
  testConnection
};
