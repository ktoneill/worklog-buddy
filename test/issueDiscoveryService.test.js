const assert = require('node:assert/strict');
const test = require('node:test');

const service = require('../src/issueDiscoveryService');

function issue(id, key, projectKey, overrides = {}) {
  return {
    id: String(id),
    key,
    summary: `${key} summary`,
    projectKey,
    projectName: `${projectKey} Project`,
    statusName: 'In Progress',
    statusCategory: 'indeterminate',
    issueType: 'Task',
    priority: 'Medium',
    assigneeAccountId: 'me',
    assigneeName: 'Current User',
    timeSpentSeconds: 0,
    ...overrides
  };
}

function dependencies() {
  const allById = {
    '1': issue(1, 'APP-1', 'APP', { summary: 'Calendar-assisted time entry' }),
    '2': issue(2, 'OPS-2', 'OPS', { summary: 'Recent operational follow-up' }),
    '3': issue(3, 'FAV-3', 'FAV', { summary: 'Favorite delivery issue' }),
    '4': issue(4, 'TMP-4', 'TMP', { summary: 'Recent Tempo work' }),
    '5': issue(5, 'BRD-5', 'BRD', { summary: 'Configured board issue' })
  };
  const settings = {
    demoMode: false,
    accountId: 'me',
    kanbanBoardId: '42',
    jqlQueries: [{
      id: 'configured-1',
      name: 'My configured work',
      jql: 'assignee = currentUser()',
      enabled: true
    }]
  };
  const calls = {
    boardId: '',
    boardAssignee: '',
    projectSearch: null
  };
  return {
    calls,
    deps: {
      store: {
        getSettings: () => settings,
        getEffectiveQueries: () => settings.jqlQueries,
        getFavorites: () => ({
          projects: ['FAV'],
          issues: ['3']
        })
      },
      jira: {
        searchIssues: async () => [allById['1']],
        searchRecentActivityIssues: async () => [allById['1'], allById['2']],
        getIssuesFullByIds: async (ids) => ids.map((id) => allById[String(id)]).filter(Boolean),
        getBoardConfiguration: async (boardId) => {
          calls.boardId = boardId;
          return {
            id: boardId,
            name: 'Configured Delivery Board',
            columns: [{
              name: 'In Progress',
              statuses: [{ id: '11', name: 'In Progress' }]
            }]
          };
        },
        getBoardIssues: async (boardId, options) => {
          calls.boardId = boardId;
          calls.boardAssignee = options.assignee;
          return [allById['2'], allById['5']];
        },
        searchProjects: async ({ query, maxResults }) => {
          calls.projectSearch = { query, maxResults };
          return [{ id: '100', key: 'FAV', name: 'Favorite Project' }];
        },
        searchProjectIssues: async ({ projectKey, query, maxResults }) => {
          calls.projectIssueSearch = { projectKey, query, maxResults };
          return [allById['3']];
        }
      },
      tempo: {
        listRecentIssueIds: async () => ['4'],
        listRecentWorklogs: async () => [
          { issue:{id:4}, startDate: new Date(Date.now()-86400000).toISOString().slice(0,10), startTime:'09:00:00' }
        ]
      },
      demoData: {
        isDemoMode: () => false
      }
    }
  };
}

test('catalog reuses configured queries, Jira activity, Tempo activity, and favorites', async () => {
  const { deps } = dependencies();
  const result = await service.loadIssueCatalog({}, deps);
  const byKey = Object.fromEntries(result.issues.map((item) => [item.key, item]));

  assert.deepEqual(result.queries, [{
    id: 'configured-1',
    name: 'My configured work'
  }]);
  assert.deepEqual(byKey['APP-1'].sources.sort(), ['activity', 'jql']);
  assert.deepEqual(byKey['OPS-2'].sources, ['activity']);
  assert.deepEqual(byKey['TMP-4'].sources, ['timesheet']);
  assert.deepEqual(byKey['FAV-3'].sources, ['favorite']);
  assert.deepEqual(result.warnings, []);
});

test('suggestions merge the configured board and explain favorite/recent ranking', async () => {
  const { deps, calls } = dependencies();
  const result = await service.getIssueSuggestions({
    context: 'Configured board operational follow-up',
    maxResults: 10
  }, deps);

  assert.equal(calls.boardId, '42');
  assert.equal(calls.boardAssignee, 'currentUser');
  assert.equal(result.sources.configuredBoard.name, 'Configured Delivery Board');
  assert.ok(result.suggestions.some((item) =>
    item.key === 'OPS-2'
    && item.reasons.includes('configured board')
    && item.reasons.includes('recent Jira activity (30 days)')));
  assert.ok(result.suggestions.some((item) =>
    item.key === 'FAV-3'
    && item.favoriteIssue
    && item.favoriteProject));
  assert.ok(result.recentProjects.some((project) =>
    project.key === 'TMP' && project.sources.includes('timesheet')));
});

test('search tools enforce project and result boundaries without arbitrary JQL', async () => {
  const { deps, calls } = dependencies();

  const projects = await service.searchProjects({
    query: 'fav',
    maxResults: 500
  }, deps);
  assert.equal(calls.projectSearch.maxResults, service.MAX_PROJECT_RESULTS);
  assert.equal(projects.projects[0].favorite, true);

  const issues = await service.searchProjectIssues({
    projectKey: 'fav',
    query: 'delivery',
    maxResults: 500
  }, deps);
  assert.deepEqual(calls.projectIssueSearch, {
    projectKey: 'FAV',
    query: 'delivery',
    maxResults: service.MAX_ISSUE_SEARCH_RESULTS
  });
  assert.equal(issues.issues[0].sources.includes('project-search'), true);

  await assert.rejects(
    service.searchProjectIssues({
      projectKey: 'FAV" OR project = SECRET',
      query: ''
    }, deps),
    /projectKey/
  );
  await assert.rejects(
    service.searchProjects({ query: 'x'.repeat(81) }, deps),
    /cannot exceed 80/
  );
});

test('nag loads complete sources and keeps issues beyond both old display caps', async () => {
  const { deps } = dependencies();
  const board = Array.from({ length: 140 }, (_, i) => issue(1000 + i, `BRD-${1000 + i}`, 'BRD'));
  const searches = [];
  deps.jira.searchIssues = async options => {
    searches.push(options);
    return options.jql.includes('statusCategory') ? [issue(9999, 'OUT-9999', 'OUT')] : [];
  };
  deps.jira.searchRecentActivityIssues = async options => {
    assert.equal(options.allPages, true);
    return [];
  };
  deps.jira.getBoardIssues = async () => board;
  const nag = await service.getIssueSuggestions({ forCapture: true }, deps);
  assert.ok(searches.every(options => options.allPages));
  assert.ok(nag.suggestions.some(i => i.key === 'OUT-9999'));
  assert.ok(nag.suggestions.some(i => i.key === 'BRD-1139'));
  assert.ok(nag.suggestions.length > 140);
  assert.equal(nag.suggestions[0].key, 'TMP-4');
  assert.deepEqual(nag.warnings, []);
  const bounded = await service.getConfiguredBoard(deps);
  assert.equal(bounded.issues.length, 100);
  assert.match(bounded.warnings[0], /limited to 100/);
});

test('popup defers extra pages and retains completion evidence for historical topics', async () => {
  const {deps} = dependencies();
  const pages = [];
  let fetched = 0;
  deps.jira.searchIssues = async options => {
    assert.equal(options.allPages,false);
    options.deferPage(async()=>{fetched++;return [issue(22,'APP-22','APP')];});
    return [];
  };
  deps.jira.getIssuesFullByIds = async ids => ids.map(id=>issue(id,'APP-'+id,'APP',
    id==='88'?{statusCategory:'done'}:{}));
  const result = await service.getIssueSuggestions({forCapture:true}, deps, {pages,recentIds:['88']});
  assert.equal(fetched,0);
  assert.equal(result.completed[0].id,'88');
  const ranked = require('../src/promptController').choices(
    [{issueId:'88',issueKey:'APP-88',projectKey:'APP',capturedAt:new Date().toISOString()}],
    [...result.suggestions,...result.completed]);
  assert.equal(ranked.currentId,null);
  assert.ok(!ranked.issues.some(i=>i.id==='88'));
  assert.equal((await pages.shift()())[0].project.key,'APP');
  assert.equal(fetched,1);
});
