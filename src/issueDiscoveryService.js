'use strict';

const MAX_SUGGESTIONS = 25;
const MAX_PROJECT_RESULTS = 25;
const MAX_ISSUE_SEARCH_RESULTS = 50;
const MAX_BOARD_ISSUES = 100;
const RECENT_DAYS = 30;

const STOP_WORDS = new Set([
  'and', 'the', 'for', 'with', 'from', 'this', 'that', 'your', 'our',
  'meeting', 'call', 'sync', 'review', 'weekly', 'daily', 'project',
  'work', 'working', 'issue', 'jira'
]);

function defaultDependencies() {
  return {
    store: require('./store'),
    jira: require('./jira'),
    tempo: require('./tempo'),
    demoData: require('./demoData')
  };
}

function clampInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(number)));
}

function boundedText(value, maxLength, name, { required = false } = {}) {
  const text = String(value || '').trim();
  if (required && !text) throw new Error(`${name} is required.`);
  if (text.length > maxLength) {
    throw new Error(`${name} cannot exceed ${maxLength} characters.`);
  }
  return text;
}

function cleanProjectKey(value, { required = false } = {}) {
  const raw = boundedText(value, 32, 'projectKey', { required });
  if (!raw) return '';
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(raw)) {
    throw new Error('projectKey must contain only Jira project-key characters.');
  }
  return raw.toUpperCase();
}

function cleanSourceList(value) {
  return Array.from(new Set(
    (Array.isArray(value) ? value : [])
      .map((source) => String(source || '').trim())
      .filter(Boolean)
  ));
}

function mergeIssue(map, issue, source) {
  const id = String(issue?.id || '').trim();
  if (!id) return;
  const existing = map.get(id);
  if (!existing) {
    map.set(id, {
      ...issue,
      id,
      sources: cleanSourceList([...(issue?.sources || []), source])
    });
    return;
  }
  existing.sources = cleanSourceList([
    ...(existing.sources || []),
    ...(issue?.sources || []),
    source
  ]);
  if (Array.isArray(issue?.queryIds)) {
    existing.queryIds = Array.from(new Set([
      ...(existing.queryIds || []),
      ...issue.queryIds.map(String)
    ]));
  }
}

function publicProject(project) {
  return {
    id: String(project?.id || ''),
    key: String(project?.key || '').toUpperCase(),
    name: String(project?.name || project?.key || '')
  };
}

function publicIssue(issue, context = {}) {
  const currentAccountId = String(context.currentAccountId || '');
  const assigneeAccountId = String(issue?.assigneeAccountId || '');
  return {
    id: String(issue?.id || ''),
    key: String(issue?.key || ''),
    summary: String(issue?.summary || ''),
    project: {
      key: String(issue?.projectKey || ''),
      name: String(issue?.projectName || '')
    },
    status: {
      name: String(issue?.statusName || ''),
      category: String(issue?.statusCategory || '')
    },
    issueType: String(issue?.issueType || ''),
    priority: String(issue?.priority || ''),
    assignee: {
      name: String(issue?.assigneeName || ''),
      isCurrentUser: !!currentAccountId && assigneeAccountId === currentAccountId
    },
    timeSpentSeconds: Number(issue?.timeSpentSeconds) || 0,
    sources: cleanSourceList(issue?.sources),
    favoriteIssue: context.favoriteIssues?.has(String(issue?.id || '')) || false,
    favoriteProject: context.favoriteProjects?.has(String(issue?.projectKey || '')) || false,
    ...(Array.isArray(context.reasons) ? { reasons: context.reasons } : {}),
    ...(Number.isFinite(context.score) ? { score: context.score } : {})
  };
}

function effectiveQueries(store) {
  if (typeof store.getEffectiveQueries === 'function') {
    return store.getEffectiveQueries();
  }
  const settings = store.getSettings();
  const configured = Array.isArray(settings.jqlQueries)
    ? settings.jqlQueries.filter((query) => query?.enabled !== false && String(query?.jql || '').trim())
    : [];
  if (configured.length > 0) return configured;
  const legacy = String(settings.jql || '').trim();
  return legacy
    ? [{ id: '__legacy__', name: 'Default', jql: legacy, enabled: true }]
    : [];
}

function favoriteSets(store) {
  const favorites = typeof store.getFavorites === 'function'
    ? store.getFavorites()
    : {
        projects: store.getSettings().favoriteProjects || [],
        issues: store.getSettings().favoriteIssues || []
      };
  return {
    favoriteProjects: new Set((favorites.projects || []).map((key) => String(key).toUpperCase())),
    favoriteIssues: new Set((favorites.issues || []).map(String))
  };
}

async function loadIssueCatalog(options = {}, dependencies = null) {
  const deps = dependencies || defaultDependencies();
  const settings = deps.store.getSettings();
  const demoMode = deps.demoData.isDemoMode(settings);
  const overrideJql = boundedText(options.overrideJql, 2000, 'overrideJql');
  const queries = overrideJql
    ? [{ id: '__override__', name: 'Override', jql: overrideJql, enabled: true }]
    : effectiveQueries(deps.store);
  const warnings = [];
  const byId = new Map();

  let latestWork = new Map();
  if (demoMode) {
    for (const issue of deps.demoData.allIssues()) mergeIssue(byId, issue);
  } else {
    if (queries.length === 0) {
      throw new Error('No JQL queries configured. Add one in Settings.');
    }
    const results = await Promise.allSettled(
      queries.map((query) => deps.jira.searchIssues({
        jql: query.jql,
        maxResults: 100,
        allPages: !!options.comprehensive && !options.deferPage, deferPage: options.deferPage
      }))
    );
    let anyQuerySucceeded = false;
    results.forEach((result, index) => {
      const query = queries[index];
      if (result.status !== 'fulfilled') {
        const message = result.reason?.message || String(result.reason);
        warnings.push(`Configured query "${query.name}" failed: ${message}`);
        return;
      }
      anyQuerySucceeded = true;
      for (const issue of result.value) {
        mergeIssue(byId, { ...issue, queryIds: [String(query.id)] }, 'jql');
      }
    });
    if (!anyQuerySucceeded && !options.comprehensive) {
      throw new Error(warnings[0] || 'All configured Jira queries failed.');
    }

    if (options.comprehensive) {
      try {
        const assigned = await deps.jira.searchIssues({
          jql: 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
          maxResults: 100, allPages: !options.deferPage, deferPage: options.deferPage
        });
        for (const issue of assigned) mergeIssue(byId, issue, 'assignment');
      } catch (error) {
        warnings.push(`Active assignments unavailable: ${error?.message || error}`);
      }
    }

    try {
      const recent = await deps.jira.searchRecentActivityIssues({
        days: RECENT_DAYS,
        maxResults: 100,
        allPages: !!options.comprehensive && !options.deferPage, deferPage: options.deferPage
      });
      for (const issue of recent) mergeIssue(byId, issue, 'activity');
    } catch (error) {
      warnings.push(`Recent Jira activity unavailable: ${error?.message || error}`);
    }

    try {
      let recentIds;
      if (options.comprehensive || options.includeWorkTimes) {
        const rows = await deps.tempo.listRecentWorklogs({ days: RECENT_DAYS });
        latestWork = require('./activityCaptures').latestWorklogTimes(rows);
        recentIds = [...latestWork.keys()];
      } else {
        recentIds = await deps.tempo.listRecentIssueIds({ days: RECENT_DAYS });
      }
      const normalizedIds = Array.from(new Set((recentIds || []).map(String).filter(Boolean)));
      const missing = normalizedIds.filter((id) => !byId.has(id));
      if (missing.length > 0) {
        try {
          const resolved = await deps.jira.getIssuesFullByIds(missing);
          for (const issue of resolved) mergeIssue(byId, issue, 'timesheet');
        } catch (error) {
          warnings.push(`Recent Tempo issue details unavailable: ${error?.message || error}`);
        }
      }
      for (const id of normalizedIds) {
        if (byId.has(id)) mergeIssue(byId, byId.get(id), 'timesheet');
      }
    } catch (error) {
      warnings.push(`Recent Tempo activity unavailable: ${error?.message || error}`);
    }
  }

  const { favoriteIssues } = favoriteSets(deps.store);
  const missingFavorites = Array.from(favoriteIssues).filter((id) => !byId.has(id));
  if (missingFavorites.length > 0) {
    try {
      const extras = demoMode
        ? deps.demoData.getIssuesFullByIds(missingFavorites)
        : await deps.jira.getIssuesFullByIds(missingFavorites);
      for (const issue of extras) mergeIssue(byId, issue, 'favorite');
    } catch (error) {
      warnings.push(`Favorite issue details unavailable: ${error?.message || error}`);
    }
  }
  for (const id of favoriteIssues) {
    if (byId.has(id)) mergeIssue(byId, byId.get(id), 'favorite');
  }

  return {
    issues: Array.from(byId.values()),
    ...(options.comprehensive || options.includeWorkTimes ? { latestWork } : {}),
    queries: queries.map((query) => ({
      id: String(query.id || ''),
      name: String(query.name || 'Query')
    })),
    warnings
  };
}

async function getConfiguredBoard(dependencies = null, options = {}) {
  const deps = dependencies || defaultDependencies();
  const settings = deps.store.getSettings();
  const boardId = String(settings.kanbanBoardId || '').replace(/[^0-9]/g, '');
  if (!boardId) {
    return {
      configured: false,
      board: null,
      issues: [],
      warnings: ['No Jira board is configured in Worklog Buddy Settings.']
    };
  }

  const demoMode = deps.demoData.isDemoMode(settings);
  const [board, issues] = await Promise.all([
    demoMode
      ? deps.demoData.getBoardConfiguration(boardId)
      : deps.jira.getBoardConfiguration(boardId),
    demoMode
      ? deps.demoData.getBoardIssues(boardId, {
          maxResults: MAX_BOARD_ISSUES,
          assignee: 'currentUser'
        })
      : deps.jira.getBoardIssues(boardId, {
          deferPage: options.deferPage,
          maxResults: MAX_BOARD_ISSUES,
          assignee: 'currentUser'
        })
  ]);
  const favorites = favoriteSets(deps.store);
  const currentAccountId = String(settings.accountId || '');
  return {
    configured: true,
    board: {
      id: String(board?.id || boardId),
      name: String(board?.name || `Board ${boardId}`),
      columns: (board?.columns || []).map((column) => ({
        name: String(column?.name || ''),
        statuses: (column?.statuses || []).map((status) => ({
          id: String(status?.id || ''),
          name: String(status?.name || '')
        }))
      }))
    },
    scope: 'currentUser',
    issues: (options.allIssues ? (issues || []) : (issues || []).slice(0, MAX_BOARD_ISSUES)).map((issue) => publicIssue(
      { ...issue, sources: cleanSourceList([...(issue?.sources || []), 'board']) },
      { ...favorites, currentAccountId }
    )),
    warnings: !options.allIssues && (issues || []).length > MAX_BOARD_ISSUES
      ? [`Board results were limited to ${MAX_BOARD_ISSUES} issues.`]
      : []
  };
}

async function getFavorites(dependencies = null) {
  const deps = dependencies || defaultDependencies();
  const settings = deps.store.getSettings();
  const favorites = favoriteSets(deps.store);
  const catalog = await loadIssueCatalog({}, deps);
  const byProject = new Map();
  for (const issue of catalog.issues) {
    const key = String(issue.projectKey || '').toUpperCase();
    if (key && !byProject.has(key)) {
      byProject.set(key, {
        id: key,
        key,
        name: String(issue.projectName || key)
      });
    }
  }

  return {
    projects: Array.from(favorites.favoriteProjects).map((key) => (
      publicProject(byProject.get(key) || { id: key, key, name: key })
    )),
    issues: catalog.issues
      .filter((issue) => favorites.favoriteIssues.has(String(issue.id)))
      .map((issue) => publicIssue(issue, {
        ...favorites,
        currentAccountId: settings.accountId
      })),
    warnings: catalog.warnings
  };
}

async function searchProjects(args = {}, dependencies = null) {
  const deps = dependencies || defaultDependencies();
  const query = boundedText(args.query, 80, 'query', { required: true });
  const maxResults = clampInteger(
    args.maxResults,
    20,
    1,
    MAX_PROJECT_RESULTS
  );
  const settings = deps.store.getSettings();
  const projects = deps.demoData.isDemoMode(settings)
    ? deps.demoData.searchProjects({ query, maxResults })
    : await deps.jira.searchProjects({ query, maxResults });
  const { favoriteProjects } = favoriteSets(deps.store);
  return {
    query,
    projects: (projects || []).slice(0, maxResults).map((project) => ({
      ...publicProject(project),
      favorite: favoriteProjects.has(String(project?.key || '').toUpperCase())
    }))
  };
}

async function searchProjectIssues(args = {}, dependencies = null) {
  const deps = dependencies || defaultDependencies();
  const projectKey = cleanProjectKey(args.projectKey, { required: true });
  const query = boundedText(args.query, 120, 'query');
  const maxResults = clampInteger(
    args.maxResults,
    query ? 20 : 50,
    1,
    MAX_ISSUE_SEARCH_RESULTS
  );
  const settings = deps.store.getSettings();
  const issues = deps.demoData.isDemoMode(settings)
    ? deps.demoData.searchProjectIssues({ projectKey, query, maxResults })
    : await deps.jira.searchProjectIssues({ projectKey, query, maxResults });
  const favorites = favoriteSets(deps.store);
  return {
    projectKey,
    query,
    issues: (issues || []).slice(0, maxResults).map((issue) => publicIssue(
      { ...issue, sources: cleanSourceList([...(issue?.sources || []), 'project-search']) },
      { ...favorites, currentAccountId: settings.accountId }
    ))
  };
}

function tokens(value) {
  return Array.from(new Set(
    String(value || '')
      .toLowerCase()
      .match(/[a-z0-9][a-z0-9_-]{1,}/g) || []
  )).filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

function issueText(issue) {
  return [
    issue?.key,
    issue?.summary,
    issue?.projectKey,
    issue?.projectName,
    issue?.statusName,
    issue?.issueType
  ].map((value) => String(value || '').toLowerCase()).join(' ');
}

function scoreIssue(issue, options) {
  const sources = new Set(cleanSourceList(issue?.sources));
  const favoriteIssue = options.favoriteIssues.has(String(issue?.id || ''));
  const favoriteProject = options.favoriteProjects.has(String(issue?.projectKey || '').toUpperCase());
  const reasons = [];
  let score = 0;

  if (favoriteIssue) {
    score += 120;
    reasons.push('favorite issue');
  }
  if (sources.has('board')) {
    score += 70;
    reasons.push('configured board');
  }
  if (sources.has('jql')) {
    score += 50;
    reasons.push('configured query');
  }
  if (favoriteProject) {
    score += 40;
    reasons.push('favorite project');
  }
  if (sources.has('activity')) {
    score += 35;
    reasons.push(`recent Jira activity (${RECENT_DAYS} days)`);
  }
  if (sources.has('timesheet')) {
    score += 30;
    reasons.push(`recent Tempo activity (${RECENT_DAYS} days)`);
  }
  if (
    options.currentAccountId
    && String(issue?.assigneeAccountId || '') === options.currentAccountId
  ) {
    score += 15;
    reasons.push('assigned to you');
  }
  if (String(issue?.statusCategory || '') !== 'done') score += 8;

  const text = issueText(issue);
  const key = String(issue?.key || '').toLowerCase();
  const projectKey = String(issue?.projectKey || '').toLowerCase();
  let queryMatches = 0;
  let contextMatches = 0;
  for (const token of options.queryTokens) {
    if (key === token) {
      score += 180;
      queryMatches += 1;
    } else if (text.includes(token)) {
      score += token.length >= 7 ? 20 : 12;
      queryMatches += 1;
    }
  }
  for (const token of options.contextTokens) {
    if (key === token) {
      score += 160;
      contextMatches += 1;
    } else if (text.includes(token)) {
      score += token.length >= 7 ? 12 : 6;
      contextMatches += 1;
    }
  }
  if (queryMatches > 0) reasons.push('matches search text');
  if (contextMatches > 0) reasons.push('matches work context');
  if (options.projectKey && projectKey === options.projectKey.toLowerCase()) {
    score += 80;
    reasons.push('requested project');
  }

  return {
    score,
    reasons,
    queryMatches,
    contextMatches,
    favoriteIssue,
    favoriteProject
  };
}

function summarizeRecentProjects(issues, favoriteProjects) {
  const projects = new Map();
  for (const issue of issues) {
    const key = String(issue?.projectKey || '').toUpperCase();
    if (!key) continue;
    const sources = new Set(cleanSourceList(issue?.sources));
    const recentSources = ['board', 'activity', 'timesheet']
      .filter((source) => sources.has(source));
    if (recentSources.length === 0 && !favoriteProjects.has(key)) continue;
    if (!projects.has(key)) {
      projects.set(key, {
        key,
        name: String(issue?.projectName || key),
        issueCount: 0,
        sources: new Set(),
        favorite: favoriteProjects.has(key)
      });
    }
    const project = projects.get(key);
    project.issueCount += 1;
    recentSources.forEach((source) => project.sources.add(source));
  }
  return Array.from(projects.values())
    .map((project) => ({
      key: project.key,
      name: project.name,
      issueCount: project.issueCount,
      sources: Array.from(project.sources),
      favorite: project.favorite
    }))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite)
      || b.issueCount - a.issueCount
      || a.key.localeCompare(b.key))
    .slice(0, 15);
}

async function getIssueSuggestions(args = {}, dependencies = null, {pages, recentIds = []} = {}) {
  const deps = dependencies || defaultDependencies();
  const query = boundedText(args.query, 120, 'query');
  const context = boundedText(args.context, 500, 'context');
  const projectKey = cleanProjectKey(args.projectKey);
  const maxResults = clampInteger(
    args.maxResults,
    15,
    1,
    MAX_SUGGESTIONS
  );
  const includeBoard = args.includeBoard !== false;
  const settings = deps.store.getSettings();
  const deferPage = pages && (load => pages.push(async () => {
    const rows = await load();
    const pins = favoriteSets(deps.store);
    return rows.map(row => publicIssue(row, {...pins, currentAccountId:settings.accountId}));
  }));
  const catalog = await loadIssueCatalog({ comprehensive: !!args.forCapture, deferPage }, deps);
  const byId = new Map();
  for (const issue of catalog.issues) mergeIssue(byId, issue);
  const warnings = [...catalog.warnings];
  let board = null;

  if (includeBoard) {
    try {
      const boardResult = await getConfiguredBoard(deps, { allIssues: !!args.forCapture, deferPage });
      board = boardResult.board;
      warnings.push(...boardResult.warnings);
      for (const publicBoardIssue of boardResult.issues) {
        mergeIssue(byId, {
          id: publicBoardIssue.id,
          key: publicBoardIssue.key,
          summary: publicBoardIssue.summary,
          projectKey: publicBoardIssue.project.key,
          projectName: publicBoardIssue.project.name,
          statusName: publicBoardIssue.status.name,
          statusCategory: publicBoardIssue.status.category,
          issueType: publicBoardIssue.issueType,
          priority: publicBoardIssue.priority,
          assigneeName: publicBoardIssue.assignee.name,
          assigneeAccountId: publicBoardIssue.assignee.isCurrentUser
            ? settings.accountId
            : '',
          timeSpentSeconds: publicBoardIssue.timeSpentSeconds,
          sources: publicBoardIssue.sources
        }, 'board');
      }
    } catch (error) {
      warnings.push(`Configured board unavailable: ${error?.message || error}`);
    }
  }

  // Recently captured topics may have left the active Jira queries after completion.
  const missing = recentIds.filter(id => /^\d+$/.test(id) && !byId.has(id));
  if (missing.length && !deps.demoData.isDemoMode(settings)) {
    try {
      for (const issue of await deps.jira.getIssuesFullByIds(missing)) mergeIssue(byId,issue,'capture');
    } catch { warnings.push('Some recent issue statuses are unavailable.'); }
  }
  const favorites = favoriteSets(deps.store);
  const scoringOptions = {
    ...favorites,
    currentAccountId: String(settings.accountId || ''),
    projectKey,
    queryTokens: tokens(query),
    contextTokens: tokens(context)
  };
  const scored = Array.from(byId.values())
    .filter((issue) => !projectKey || String(issue.projectKey || '').toUpperCase() === projectKey)
    .map((issue) => ({ issue, ...scoreIssue(issue, scoringOptions) }))
    .filter((entry) => !query || entry.queryMatches > 0)
    .sort((a, b) => b.score - a.score
      || String(a.issue?.key || '').localeCompare(String(b.issue?.key || ''), undefined, {
        numeric: true
      }));

  let suggestions = scored.map((entry) => publicIssue(entry.issue, {
    ...favorites,
    currentAccountId: settings.accountId,
    reasons: entry.reasons,
    score: entry.score
  }));
  const completed = suggestions.filter(issue => issue.status.category === 'done');
  if (args.forCapture) {
    suggestions = require('./activityCaptures').rankCaptureIssues(suggestions.map(issue => ({
      ...issue,
      lastWorkedAt: catalog.latestWork.has(issue.id)
        ? new Date(catalog.latestWork.get(issue.id)).toISOString() : null
    })));
  }
  if (!args.forCapture) suggestions = suggestions.slice(0, maxResults);
  const allIssues = Array.from(byId.values());

  return {
    query,
    context,
    projectKey,
    limits: {
      suggestions: args.forCapture ? null : maxResults,
      boardIssues: args.forCapture ? null : MAX_BOARD_ISSUES,
      recentDays: RECENT_DAYS
    },
    sources: {
      configuredQueries: catalog.queries,
      configuredBoard: board,
      favoriteIssueCount: favorites.favoriteIssues.size,
      favoriteProjectCount: favorites.favoriteProjects.size
    },
    ...(args.forCapture ? {completed} : {}),
    recentProjects: summarizeRecentProjects(allIssues, favorites.favoriteProjects),
    suggestions,
    warnings
  };
}

module.exports = {
  MAX_SUGGESTIONS,
  MAX_PROJECT_RESULTS,
  MAX_ISSUE_SEARCH_RESULTS,
  MAX_BOARD_ISSUES,
  RECENT_DAYS,
  publicIssue,
  cleanProjectKey,
  loadIssueCatalog,
  getConfiguredBoard,
  getFavorites,
  searchProjects,
  searchProjectIssues,
  getIssueSuggestions
};
