const assert = require('node:assert/strict');
const test = require('node:test');

const { startMcpHttpServer } = require('../src/mcpServer');

async function rpc(url, id, method, params = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params
    })
  });
  assert.equal(response.status, 200);
  return response.json();
}

test('MCP exposes guarded reads and local draft staging over loopback HTTP', async (t) => {
  let stagingCalls = 0;
  const expected = {
    range: { from: '2026-07-01', to: '2026-07-31' },
    totals: { worklogs: 0, loggedSeconds: 0, loggedHours: 0, calendarHints: 0 },
    days: [],
    warnings: []
  };
  const host = await startMcpHttpServer({
    port: 0,
    getTimesheet: async () => expected,
    getCredentialStatus: async () => ({
      hasJiraToken: true,
      hasTempoToken: true,
      hasCalendarIcsUrl: true
    }),
    getSettings: () => ({
      jiraBaseUrl: 'https://example.atlassian.net',
      jiraEmail: 'user@example.com',
      tempoBaseUrl: 'https://api.tempo.io',
      demoMode: false,
      calendarIncludePeople: false,
      calendarIncludeBody: false
    }),
    getIssueSuggestions: async () => ({
      suggestions: [{
        id: '1001',
        key: 'APP-101',
        summary: 'Calendar-assisted time entry',
        reasons: ['favorite issue']
      }],
      recentProjects: [],
      warnings: []
    }),
    getJiraBoard: async () => ({
      configured: true,
      board: { id: '42', name: 'Delivery Board', columns: [] },
      issues: [],
      warnings: []
    }),
    getJiraFavorites: async () => ({
      projects: [],
      issues: [],
      warnings: []
    }),
    searchJiraProjects: async ({ query }) => ({
      query,
      projects: []
    }),
    searchJiraIssues: async ({ projectKey, query }) => ({
      projectKey,
      query,
      issues: []
    }),
    getStagedTimesheetDrafts: () => ({
      count: 0,
      totalSeconds: 0,
      drafts: []
    }),
    stageTimesheetDrafts: async ({ batchId, drafts }) => {
      stagingCalls += 1;
      return {
        batchId,
        added: drafts.length,
        updated: 0,
        unchanged: 0,
        stagedCount: drafts.length,
        drafts
      };
    }
  });
  t.after(() => host.close());

  const initialized = await rpc(host.url, 1, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'worklog-buddy-test', version: '1.0.0' }
  });
  assert.equal(initialized.result.protocolVersion, '2025-06-18');
  assert.match(initialized.result.instructions, /read-only/i);

  const tools = await rpc(host.url, 2, 'tools/list');
  assert.deepEqual(tools.result.tools.map((tool) => tool.name).sort(), [
    'get_jira_board',
    'get_jira_favorites',
    'get_jira_issue_suggestions',
    'get_staged_timesheet_drafts',
    'get_status',
    'get_timesheet',
    'search_jira_issues',
    'search_jira_projects',
    'stage_timesheet_drafts'
  ]);
  assert.equal(
    tools.result.tools.find((tool) => tool.name === 'get_jira_issue_suggestions')
      .annotations.readOnlyHint,
    true
  );
  assert.equal(
    tools.result.tools.find((tool) => tool.name === 'stage_timesheet_drafts')
      .annotations.readOnlyHint,
    false
  );

  const result = await rpc(host.url, 3, 'tools/call', {
    name: 'get_timesheet',
    arguments: { from: '2026-07-01', to: '2026-07-31', includeCalendar: true }
  });
  assert.deepEqual(result.result.structuredContent, expected);
  assert.equal(result.result.isError, undefined);

  const suggestions = await rpc(host.url, 4, 'tools/call', {
    name: 'get_jira_issue_suggestions',
    arguments: { context: 'calendar-assisted time entry' }
  });
  assert.equal(
    suggestions.result.structuredContent.suggestions[0].key,
    'APP-101'
  );
  assert.equal(suggestions.result.isError, undefined);

  const staged = await rpc(host.url, 5, 'tools/call', {
    name: 'stage_timesheet_drafts',
    arguments: {
      batchId: 'calendar-2026-07-27',
      drafts: [{
        clientDraftId: 'event-1',
        issueId: '1001',
        issueKey: 'APP-101',
        startDate: '2026-07-27',
        startTime: '10:00',
        timeSpentSeconds: 1800,
        description: 'Reviewed calendar-assisted time entry.',
        confirmedByUser: true
      }]
    }
  });
  assert.equal(staged.result.structuredContent.added, 1);
  assert.equal(staged.result.isError, undefined);
  assert.equal(stagingCalls, 1);

  const crossOrigin = await fetch(host.url, {
    method: 'POST',
    headers: {
      origin: 'https://attacker.example',
      'content-type': 'text/plain'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'stage_timesheet_drafts',
        arguments: {}
      }
    })
  });
  assert.equal(crossOrigin.status, 403);
  assert.equal(stagingCalls, 1);

  const nonJson = await fetch(host.url, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'stage_timesheet_drafts',
        arguments: {}
      }
    })
  });
  assert.equal(nonJson.status, 415);
  assert.equal(stagingCalls, 1);
});
