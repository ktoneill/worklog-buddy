// Minimal Jira REST client. Auth: Basic(email:apiToken) for Jira Cloud.

const store = require('./store');
const { requestJson } = require('./apiClient');

function trimSlash(s) {
  return (s || '').trim().replace(/\/+$/, '');
}

async function authHeader() {
  const { jiraEmail } = store.getSettings();
  const token = await store.getJiraToken();
  if (!jiraEmail || !token) {
    throw new Error('Jira credentials are not configured.');
  }
  const b64 = Buffer.from(`${jiraEmail}:${token}`).toString('base64');
  return `Basic ${b64}`;
}

async function jiraFetch(path, init = {}) {
  const { jiraBaseUrl } = store.getSettings();
  if (!jiraBaseUrl) throw new Error('Jira base URL is not configured.');
  const url = `${trimSlash(jiraBaseUrl)}${path}`;
  const method = (init.method || 'GET').toUpperCase();
  const headers = {
    Accept: 'application/json',
    Authorization: await authHeader(),
    ...(init.headers || {})
  };
  if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  return requestJson({
    service: 'Jira',
    url,
    init: { ...init, method },
    headers
  });
}

async function getMyself() {
  return jiraFetch('/rest/api/3/myself');
}

// Uses the new POST /rest/api/3/search/jql endpoint. The legacy
// /rest/api/3/search was removed (returns 410 Gone) — see:
// https://developer.atlassian.com/changelog/#CHANGE-2046
// POST is preferred because long JQL can blow the URL limit on GET.
const ISSUE_FIELDS = ['summary', 'status', 'issuetype', 'priority', 'project', 'assignee', 'timespent'];

function mapIssue(i) {
  // `timespent` aggregates every worklog (every user) on this issue; Jira
  // returns null when nothing has been logged.
  const timeSpentSeconds = Number(i.fields?.timespent) || 0;
  return {
    id: i.id,           // numeric string; needed for Tempo
    key: i.key,
    summary: i.fields?.summary || '',
    statusId: i.fields?.status?.id ? String(i.fields.status.id) : '',
    statusName: i.fields?.status?.name || '',
    statusCategory: i.fields?.status?.statusCategory?.key || '',
    issueType: i.fields?.issuetype?.name || '',
    issueTypeIcon: i.fields?.issuetype?.iconUrl || '',
    priority: i.fields?.priority?.name || '',
    priorityIcon: i.fields?.priority?.iconUrl || '',
    projectKey: i.fields?.project?.key || '',
    projectName: i.fields?.project?.name || '',
    assigneeAccountId: i.fields?.assignee?.accountId || '',
    assigneeName: i.fields?.assignee?.displayName || '',
    assigneeAvatarUrl: i.fields?.assignee?.avatarUrls?.['24x24'] || '',
    timeSpentSeconds
  };
}

async function searchIssues({ jql, maxResults = 50, nextPageToken, deferPage, cursors = new Set(), allPages = false } = {}) {
  const { jql: defaultJql } = store.getSettings();
  const effectiveJql = (jql && jql.trim()) || defaultJql;
  const body = {
    jql: effectiveJql,
    // New endpoint supports up to 5000; 50 is plenty for a sprint popover.
    maxResults,
    fields: ISSUE_FIELDS
  };
  const { readSearchPages } = require('./jiraSearchPages');
  const issues = await readSearchPages((token) => jiraFetch('/rest/api/3/search/jql', {
    method: 'POST',
    body: JSON.stringify({ ...body, ...(token ? { nextPageToken: token } : {}) })
  }), { allPages, nextPageToken, onNext(token) {
    if (!deferPage) return;
    if (cursors.has(token)) throw Error('Jira returned a repeated page cursor.');
    cursors.add(token);
    deferPage(() => searchIssues({jql:effectiveJql, maxResults, nextPageToken:token, deferPage, cursors}));
  } });
  return issues.map(mapIssue);
}

// JQL-safe escape for string literal contents (double-quoted). Jira JQL
// strings escape backslashes and double quotes the usual way.
function jqlEscapeStringLiteral(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function looksLikeIssueKey(s) {
  return /^[A-Z][A-Z0-9_]*-\d+$/i.test(String(s).trim());
}

/**
 * List issues within a single Jira project, optionally narrowed by a free-text
 * query. Used by the picker so users can reach *any* issue in the project,
 * independent of the configured JQL and any client-side view filters.
 *
 *   - projectKey: Jira project key (e.g. "ABC"). Required.
 *   - query:     Optional free-text match against summary/description/comments
 *                (Jira `text` alias). If the query parses as an issue key,
 *                an exact key match is also included.
 *   - maxResults: Page size cap (default 200 unfiltered, 50 for queries).
 */
async function searchProjectIssues({ projectKey, query, maxResults } = {}) {
  if (!projectKey) throw new Error('projectKey is required.');
  // Sanitize the project key to characters Jira allows, so it can't break out
  // of the JQL literal and inject extra clauses.
  const safeKey = String(projectKey).replace(/[^A-Za-z0-9_]/g, '');
  if (!safeKey) throw new Error('Invalid projectKey.');

  const q = (query || '').trim();
  let jql = `project = "${safeKey}"`;
  if (q) {
    const esc = jqlEscapeStringLiteral(q);
    if (looksLikeIssueKey(q)) {
      jql += ` AND (key = "${q.toUpperCase()}" OR text ~ "${esc}")`;
    } else {
      jql += ` AND text ~ "${esc}*"`;
    }
  }
  jql += ' ORDER BY updated DESC';

  const cap = Math.max(1, Number(maxResults) || (q ? 50 : 200));
  return searchIssues({ jql, maxResults: cap });
}

/**
 * Search Jira projects by key or name. Used as an on-demand escape hatch from
 * the local project picker, which is otherwise limited to projects represented
 * in the current filtered issue set.
 */
async function searchProjects({ query, maxResults = 20 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];

  const cap = Math.min(Math.max(Number(maxResults) || 20, 1), 50);
  const qs = new URLSearchParams({
    query: q,
    maxResults: String(cap)
  });
  const data = await jiraFetch(`/rest/api/3/project/search?${qs.toString()}`);
  const values = Array.isArray(data?.values) ? data.values : [];

  return values
    .map((p) => ({
      id: p.id ? String(p.id) : '',
      key: p.key || '',
      name: p.name || p.key || ''
    }))
    .filter((p) => p.key);
}

/**
 * Bulk-resolve a list of Jira issue ids (numeric strings) into issue
 * records with the same shape as `searchIssues` results. Chunked so we
 * don't blow JQL length limits.
 */
async function getIssuesByIds(ids = []) {
  const unique = Array.from(new Set((ids || []).map(String).filter(Boolean)));
  if (unique.length === 0) return [];

  const out = [];
  const chunkSize = 100;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const body = {
      jql: `id in (${chunk.join(',')})`,
      maxResults: chunk.length,
      fields: ISSUE_FIELDS
    };
    const data = await jiraFetch('/rest/api/3/search/jql', {
      method: 'POST',
      body: JSON.stringify(body)
    });
    for (const i2 of (data.issues || [])) out.push(mapIssue(i2));
  }
  return out;
}

/**
 * Issues the current user has touched recently (assigned, reported, or
 * logged work against). Used to surface "recent" items beyond the
 * configured JQL (which may be scoped to open sprints only).
 */
async function searchRecentActivityIssues({ days = 30, maxResults = 100, allPages = false, deferPage } = {}) {
  const n = Math.max(1, Number(days) || 30);
  const jql =
    `(assignee = currentUser() OR reporter = currentUser() OR worklogAuthor = currentUser()) ` +
    `AND updated >= -${n}d ORDER BY updated DESC`;
  return searchIssues({ jql, maxResults, allPages, deferPage });
}

/**
 * Bulk-resolve Jira issue ids (numeric strings) into the same shape as
 * searchIssues(): id, key, summary, status*, issueType*, priority, project*.
 * Used to merge favorited issues that fall outside the user's JQL result.
 */
async function getIssuesFullByIds(ids = []) {
  // Kept as an alias so older callers keep working; same as getIssuesByIds
  // now that both return the full issue shape.
  return getIssuesByIds(ids);
}

/**
 * Fetch the issue types available for creating issues in a given project.
 * Uses the modern `createmeta/{key}/issuetypes` endpoint which returns a
 * compact paginated list; the old `createmeta?expand=…` returns 410 on
 * some Cloud sites.
 */
async function getCreateIssueTypes(projectKey) {
  if (!projectKey) throw new Error('projectKey is required.');
  const safeKey = String(projectKey).replace(/[^A-Za-z0-9_]/g, '');
  if (!safeKey) throw new Error('Invalid projectKey.');

  const out = [];
  let startAt = 0;
  const maxResults = 50;
  for (let i = 0; i < 10; i++) {
    const qs = new URLSearchParams({ startAt: String(startAt), maxResults: String(maxResults) });
    const data = await jiraFetch(
      `/rest/api/3/issue/createmeta/${encodeURIComponent(safeKey)}/issuetypes?${qs.toString()}`
    );
    const types = Array.isArray(data?.issueTypes) ? data.issueTypes : (data?.values || []);
    for (const t of types) {
      // Skip subtask types unless the user explicitly wants them — the
      // dialog doesn't support picking a parent yet.
      if (t.subtask) continue;
      out.push({
        id: String(t.id),
        name: t.name || '',
        iconUrl: t.iconUrl || '',
        description: t.description || ''
      });
    }
    const total = Number(data?.total ?? out.length);
    startAt += types.length;
    if (types.length < maxResults || startAt >= total) break;
  }
  return out;
}

// Minimal plain-text → Atlassian Document Format converter. Splits on blank
// lines to build paragraphs; preserves hard line breaks inside a paragraph
// as `hardBreak` nodes. Good enough for the quick-create dialog.
function plainTextToAdf(text) {
  const s = String(text || '');
  if (!s.trim()) return undefined;
  const paragraphs = s.replace(/\r\n/g, '\n').split(/\n{2,}/);
  const content = paragraphs.map((p) => {
    const lines = p.split('\n');
    const nodes = [];
    lines.forEach((line, idx) => {
      if (line.length > 0) nodes.push({ type: 'text', text: line });
      if (idx < lines.length - 1) nodes.push({ type: 'hardBreak' });
    });
    return { type: 'paragraph', content: nodes.length > 0 ? nodes : [] };
  });
  return { type: 'doc', version: 1, content };
}

/**
 * Create a new Jira issue in a project. Returns a record shaped like the
 * searchIssues() results so the caller can select it for worklog logging
 * without a second round-trip.
 */
async function createIssue({ projectKey, summary, description, issueTypeId } = {}) {
  if (!projectKey) throw new Error('projectKey is required.');
  if (!summary || !summary.trim()) throw new Error('Summary is required.');
  if (!issueTypeId) throw new Error('issueTypeId is required.');

  const fields = {
    project: { key: String(projectKey) },
    summary: summary.trim(),
    issuetype: { id: String(issueTypeId) }
  };
  const adf = plainTextToAdf(description);
  if (adf) fields.description = adf;

  const created = await jiraFetch('/rest/api/3/issue', {
    method: 'POST',
    body: JSON.stringify({ fields })
  });

  // POST /issue only returns { id, key, self }; fetch the full record so the
  // renderer can render/select it exactly like a searchIssues() row.
  const full = await getIssuesByIds([created.id]).catch(() => []);
  if (full.length > 0) return full[0];
  // Fall back to a minimal shape if the follow-up read fails (unlikely).
  return {
    id: String(created.id),
    key: created.key,
    summary: summary.trim(),
    statusName: '',
    statusCategory: '',
    issueType: '',
    issueTypeIcon: '',
    priority: '',
    projectKey: String(projectKey),
    projectName: '',
    assigneeAccountId: '',
    assigneeName: ''
  };
}

/**
 * List Jira filters owned by or favorited by the current user.
 * Uses `/rest/api/3/filter/my?expand=jql,description`, which returns a plain
 * array (not paginated). Results are mapped to the minimal shape the UI needs.
 */
async function getMyFilters({ includeFavourites = true } = {}) {
  const qs = new URLSearchParams({
    expand: 'jql,description',
    includeFavourites: includeFavourites ? 'true' : 'false'
  });
  const data = await jiraFetch(`/rest/api/3/filter/my?${qs.toString()}`);
  const list = Array.isArray(data) ? data : [];
  return list.map((f) => ({
    id: String(f.id),
    name: f.name || '',
    description: f.description || '',
    jql: f.jql || '',
    favourite: !!f.favourite,
    owner: f.owner?.displayName || '',
    viewUrl: f.viewUrl || ''
  }));
}

/**
 * Resolve a single Jira filter id into its full record (including JQL).
 * Useful for "refreshing" a filter-backed chained query on demand.
 */
async function getFilterById(id) {
  const safeId = String(id || '').replace(/[^0-9]/g, '');
  if (!safeId) throw new Error('filter id is required.');
  const f = await jiraFetch(`/rest/api/3/filter/${safeId}?expand=jql,description`);
  return {
    id: String(f.id),
    name: f.name || '',
    description: f.description || '',
    jql: f.jql || '',
    favourite: !!f.favourite,
    owner: f.owner?.displayName || '',
    viewUrl: f.viewUrl || ''
  };
}

async function testConnection() {
  const me = await getMyself();
  return {
    accountId: me.accountId,
    displayName: me.displayName,
    emailAddress: me.emailAddress
  };
}

/**
 * Fetch board configuration including columns and their status mappings.
 * Uses Jira Agile API /rest/agile/1.0/board/{boardId}/configuration
 */
async function getBoardConfiguration(boardId) {
  if (!boardId) throw new Error('boardId is required.');
  const id = String(boardId).replace(/[^0-9]/g, '');
  if (!id) throw new Error('Invalid boardId.');

  const data = await jiraFetch(`/rest/agile/1.0/board/${id}/configuration`);
  return {
    id: String(data.id || id),
    name: data.name || '',
    columns: (data.columnConfig?.columns || []).map((col) => ({
      name: col.name || '',
      statuses: (col.statuses || []).map((s) => ({
        id: String(s.id),
        name: s.name || ''
      }))
    }))
  };
}

/**
 * Fetch issues for a specific board.
 * Uses Jira Agile API /rest/agile/1.0/board/{boardId}/issue
 */
async function getBoardIssues(boardId, { maxResults = 100, assignee, deferPage, offset = 0, seenPages = new Set() } = {}) {
  if (!boardId) throw new Error('boardId is required.');
  const id = String(boardId).replace(/[^0-9]/g, '');
  if (!id) throw new Error('Invalid boardId.');

  const pageSize = Math.min(Math.max(Number(maxResults) || 100, 1), 100);
  const out = [];
  let startAt = offset;
  const jql = assignee === 'currentUser' ? 'assignee = currentUser()' : '';

  while (true) {
    const qs = new URLSearchParams({
      startAt: String(startAt),
      maxResults: String(pageSize),
      fields: ISSUE_FIELDS.join(',')
    });
    if (jql) qs.set('jql', jql);
    const data = await jiraFetch(`/rest/agile/1.0/board/${id}/issue?${qs.toString()}`);
    const issues = Array.isArray(data?.issues) ? data.issues : [];
    if (issues.length) {
      const signature = issues.map(issue => issue.id).join(',');
      if (seenPages.has(signature)) throw new Error('Jira board returned a repeated page. Retry loading suggestions.');
      seenPages.add(signature);
    }
    out.push(...issues.map(mapIssue));
    startAt += issues.length;
    if (!issues.length || data.isLast === true
      || (Number.isFinite(Number(data.total)) && data.total != null ? startAt >= Number(data.total) : issues.length < pageSize)) break;
    if (deferPage) {
      deferPage(() => getBoardIssues(boardId, {maxResults,assignee,deferPage,offset:startAt,seenPages}));
      break;
    }
  }

  return out;
}

module.exports = {
  getMyself,
  searchIssues,
  searchProjects,
  searchProjectIssues,
  searchRecentActivityIssues,
  getIssuesByIds,
  getIssuesFullByIds,
  getCreateIssueTypes,
  createIssue,
  getMyFilters,
  getFilterById,
  testConnection,
  getBoardConfiguration,
  getBoardIssues
};
