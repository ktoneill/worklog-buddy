'use strict';

const http = require('http');

const timesheetService = require('./timesheetService');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 47832;
const SERVER_INFO = { name: 'worklog-buddy', version: require('../package.json').version };
const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
};
const LOCAL_PROPOSAL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
};
const TOOL_DEFINITIONS = [
  {
    name: 'get_status',
    title: 'Get Worklog Buddy status',
    description: 'Check whether Jira, Tempo, and the published calendar are configured. Never returns credentials or secret URLs.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'get_timesheet',
    title: 'Get Tempo timesheet',
    description: 'Read Tempo worklogs and optional published-calendar hints for an inclusive date range. This tool never creates, edits, or deletes worklogs.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        from: {
          type: 'string',
          pattern: '^\\d{4}-\\d{2}-\\d{2}$',
          description: 'Inclusive start date in YYYY-MM-DD format.'
        },
        to: {
          type: 'string',
          pattern: '^\\d{4}-\\d{2}-\\d{2}$',
          description: 'Inclusive end date in YYYY-MM-DD format.'
        },
        includeCalendar: {
          type: 'boolean',
          default: false,
          description: 'Explicitly opt in to privacy-filtered calendar hints when configured.'
        }
      },
      required: ['from', 'to'],
      additionalProperties: false
    }
  },
  {
    name: 'get_jira_issue_suggestions',
    title: 'Suggest Jira issues',
    description: 'Return bounded Jira issue suggestions using Worklog Buddy configured queries, recent Jira activity, recent Tempo activity, the configured board, favorite issues, and favorite projects. Does not accept arbitrary JQL or mutate Jira.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          maxLength: 120,
          description: 'Optional issue key or short search phrase. When supplied, unrelated issues are omitted.'
        },
        context: {
          type: 'string',
          maxLength: 500,
          description: 'Optional work or calendar context used only to rank suggestions.'
        },
        projectKey: {
          type: 'string',
          pattern: '^[A-Za-z][A-Za-z0-9_]*$',
          maxLength: 32,
          description: 'Optional Jira project key used to constrain suggestions.'
        },
        includeBoard: {
          type: 'boolean',
          default: true,
          description: 'Include issues assigned to the current user from the one board configured in Worklog Buddy.'
        },
        maxResults: {
          type: 'integer',
          minimum: 1,
          maximum: 25,
          default: 15
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_jira_board',
    title: 'Get configured Jira board',
    description: 'Read up to 100 issues assigned to the current user from the Jira board configured in Worklog Buddy. The caller cannot select another board or assignee.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'get_jira_favorites',
    title: 'Get Worklog Buddy Jira favorites',
    description: 'Read favorite Jira projects and resolved favorite issues stored by Worklog Buddy. Does not add or remove favorites.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'search_jira_projects',
    title: 'Search Jira projects',
    description: 'Search Jira project names and keys with a required bounded text query. Does not list every project without a query.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          minLength: 1,
          maxLength: 80
        },
        maxResults: {
          type: 'integer',
          minimum: 1,
          maximum: 25,
          default: 20
        }
      },
      required: ['query'],
      additionalProperties: false
    }
  },
  {
    name: 'search_jira_issues',
    title: 'Search issues in a Jira project',
    description: 'Search issues only within one sanitized Jira project key, matching Worklog Buddy project search. No arbitrary JQL, comments, or descriptions are exposed.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: {
          type: 'string',
          pattern: '^[A-Za-z][A-Za-z0-9_]*$',
          maxLength: 32
        },
        query: {
          type: 'string',
          maxLength: 120,
          description: 'Optional issue key or text fragment. Empty returns the project’s most recently updated issues.'
        },
        maxResults: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 20
        }
      },
      required: ['projectKey'],
      additionalProperties: false
    }
  },
  {
    name: 'get_staged_timesheet_drafts',
    title: 'Get staged timesheet drafts',
    description: 'Read locally staged timesheet proposals waiting for review in Worklog Buddy. These records are not Tempo worklogs.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'stage_timesheet_drafts',
    title: 'Stage timesheet drafts for review',
    description: 'Persist an idempotent batch of up to 31 local timesheet proposals after resolving each numeric issue id against Jira. This never submits, edits, or deletes a Tempo worklog; final logging requires an explicit bulk action in the Worklog Buddy Timesheet UI.',
    annotations: LOCAL_PROPOSAL_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          minLength: 1,
          maxLength: 80,
          pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$',
          description: 'Stable idempotency key for this proposal batch.'
        },
        drafts: {
          type: 'array',
          minItems: 1,
          maxItems: 31,
          items: {
            type: 'object',
            properties: {
              clientDraftId: {
                type: 'string',
                minLength: 1,
                maxLength: 80,
                pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$',
                description: 'Stable idempotency key for this draft within the batch.'
              },
              issueId: {
                type: 'string',
                pattern: '^[0-9]+$',
                description: 'Numeric Jira issue id returned by a Worklog Buddy Jira tool.'
              },
              issueKey: {
                type: 'string',
                pattern: '^[A-Za-z][A-Za-z0-9_]*-[0-9]+$',
                maxLength: 32,
                description: 'Expected Jira issue key. Staging rejects a mismatch with Jira.'
              },
              startDate: {
                type: 'string',
                pattern: '^\\d{4}-\\d{2}-\\d{2}$'
              },
              startTime: {
                type: 'string',
                pattern: '^([01]\\d|2[0-3]):(00|15|30|45)(:00)?$',
                description: 'Quarter-hour-aligned local time in HH:MM or HH:MM:SS.'
              },
              timeSpentSeconds: {
                type: 'integer',
                minimum: 900,
                maximum: 86400,
                multipleOf: 900
              },
              description: {
                type: 'string',
                minLength: 1,
                maxLength: 500
              },
              calendarSourceId: {
                type: 'string',
                maxLength: 160,
                pattern: '^[A-Za-z0-9._:-]+$',
                description: 'Optional source id returned by a Worklog Buddy calendar hint.'
              },
              confirmedByUser: {
                type: 'boolean',
                enum: [true],
                description: 'Must be true only after Kyle explicitly supplied or confirmed the actual Jira issue, worked duration, date, and start time. Calendar duration or activity alone is not confirmation.'
              }
            },
            required: [
              'clientDraftId',
              'issueId',
              'issueKey',
              'startDate',
              'startTime',
              'timeSpentSeconds',
              'description',
              'confirmedByUser'
            ],
            additionalProperties: false
          }
        }
      },
      required: ['batchId', 'drafts'],
      additionalProperties: false
    }
  }
];

function createTempoTrayMcpServer(options = {}) {
  const getTimesheet = options.getTimesheet || timesheetService.getTimesheet;
  const getStore = () => options.store || require('./store');
  const getCredentialStatus = options.getCredentialStatus
    || (() => getStore().credentialStatus());
  const getSettings = options.getSettings || (() => getStore().getSettings());
  const getIssueDiscovery = () => (
    options.issueDiscovery || require('./issueDiscoveryService')
  );
  const getIssueSuggestions = options.getIssueSuggestions
    || ((args) => getIssueDiscovery().getIssueSuggestions(args));
  const getJiraBoard = options.getJiraBoard
    || (() => getIssueDiscovery().getConfiguredBoard());
  const getJiraFavorites = options.getJiraFavorites
    || (() => getIssueDiscovery().getFavorites());
  const searchJiraProjects = options.searchJiraProjects
    || ((args) => getIssueDiscovery().searchProjects(args));
  const searchJiraIssues = options.searchJiraIssues
    || ((args) => getIssueDiscovery().searchProjectIssues(args));
  const getStagedDraftService = () => (
    options.stagedDraftService || require('./stagedDraftService')
  );
  const getStagedTimesheetDrafts = options.getStagedTimesheetDrafts
    || (() => getStagedDraftService().getStagedTimesheetDrafts());
  const stageTimesheetDrafts = options.stageTimesheetDrafts
    || ((args) => getStagedDraftService().stageTimesheetDrafts(args));

  function successfulToolResult(result) {
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      structuredContent: result
    };
  }

  async function runTool(operation, fallbackMessage) {
    try {
      const version = options.context?.();
      const result = await operation();
      if (version !== options.context?.()) throw Error('Account changed. Request fresh data.');
      return successfulToolResult(result);
    } catch (error) {
      return {
        isError: true,
        content: [{
          type: 'text',
          text: error?.message || fallbackMessage
        }]
      };
    }
  }

  async function getStatus() {
    const [credentials, settings] = await Promise.all([
      getCredentialStatus(),
      Promise.resolve(getSettings())
    ]);
    const result = {
      jiraConfigured: !!settings.jiraBaseUrl
        && !!settings.jiraEmail
        && credentials.hasJiraToken === true,
      tempoConfigured: !!settings.tempoBaseUrl && credentials.hasTempoToken === true,
      calendarConfigured: credentials.hasCalendarIcsUrl === true,
      demoMode: settings.demoMode === true,
      calendarPrivacy: {
        includePeople: settings.calendarIncludePeople === true,
        includeBody: settings.calendarIncludeBody === true
      }
    };
    return successfulToolResult(result);
  }

  async function getTimesheetTool(args = {}) {
    const { from, to } = args;
    const includeCalendar = args.includeCalendar === true;
    return runTool(
      () => getTimesheet({ from, to }, { includeCalendar }),
      'Worklog Buddy could not load the requested timesheet.'
    );
  }

  return {
    async dispatch(request) {
      const method = String(request?.method || '');
      if (method === 'initialize') {
        return {
          protocolVersion: String(request?.params?.protocolVersion || '2025-06-18'),
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
          instructions: 'Worklog Buddy Jira and timesheet reads are read-only. Calendar hints are opt-in and evidence only; never infer worked hours or a Jira project from a meeting. Prefer get_jira_issue_suggestions for explicit review, and use only configured Jira searches and the configured board. stage_timesheet_drafts requires confirmedByUser=true for actual user-supplied or user-confirmed issue, date, time, and duration; it only persists local proposals in Review time and never creates Tempo worklogs. Nag checkpoints and MCP drafts share Review time, overlap validation, and a separate explicit native approval before submission.'
        };
      }
      if (method === 'ping') return {};
      if (method === 'tools/list') return { tools: TOOL_DEFINITIONS };
      if (method === 'tools/call') {
        const name = String(request?.params?.name || '');
        const args = request?.params?.arguments || {};
        if (name === 'get_status') return getStatus();
        if (name === 'get_timesheet') return getTimesheetTool(args);
        if (name === 'get_jira_issue_suggestions') {
          return runTool(
            () => getIssueSuggestions(args),
            'Worklog Buddy could not generate Jira issue suggestions.'
          );
        }
        if (name === 'get_jira_board') {
          return runTool(
            () => getJiraBoard(),
            'Worklog Buddy could not load the configured Jira board.'
          );
        }
        if (name === 'get_jira_favorites') {
          return runTool(
            () => getJiraFavorites(),
            'Worklog Buddy could not load Jira favorites.'
          );
        }
        if (name === 'search_jira_projects') {
          return runTool(
            () => searchJiraProjects(args),
            'Worklog Buddy could not search Jira projects.'
          );
        }
        if (name === 'search_jira_issues') {
          return runTool(
            () => searchJiraIssues(args),
            'Worklog Buddy could not search Jira issues.'
          );
        }
        if (name === 'get_staged_timesheet_drafts') {
          return runTool(
            () => getStagedTimesheetDrafts(),
            'Worklog Buddy could not load staged timesheet drafts.'
          );
        }
        if (name === 'stage_timesheet_drafts') {
          return runTool(
            () => stageTimesheetDrafts(args),
            'Worklog Buddy could not stage the proposed timesheet drafts.'
          );
        }
        const error = new Error(`Unknown tool: ${name || '(missing)'}`);
        error.code = -32602;
        throw error;
      }
      if (method.startsWith('notifications/')) return undefined;
      const error = new Error(`Method not found: ${method || '(missing)'}`);
      error.code = -32601;
      throw error;
    }
  };
}

function writeJson(res, statusCode, payload) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

function methodNotAllowed(_req, res) {
  writeJson(res, 405, {
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed.' },
    id: null
  });
}

function isLoopbackHostHeader(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return false;
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end > 0 && raw.slice(1, end) === '::1';
  }
  const hostname = raw.split(':')[0];
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

function isAllowedOriginHeader(value) {
  const raw = String(value || '').trim();
  if (!raw) return true;
  try {
    const origin = new URL(raw);
    return (origin.protocol === 'http:' || origin.protocol === 'https:')
      && isLoopbackHostHeader(origin.host);
  } catch (_) {
    return false;
  }
}

function isJsonContentType(value) {
  return String(value || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase() === 'application/json';
}

async function readJsonBody(req, limitBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) throw new Error('Request body is too large.');
    chunks.push(chunk);
  }
  if (!chunks.length) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function startMcpHttpServer(options = {}) {
  const host = options.host || DEFAULT_HOST;
  const requestedPort = options.port == null ? DEFAULT_PORT : Number(options.port);
  const port = Number.isInteger(requestedPort) && requestedPort >= 0
    ? requestedPort
    : DEFAULT_PORT;
  const mcp = createTempoTrayMcpServer(options);
  const httpServer = http.createServer(async (req, res) => {
    if (!isLoopbackHostHeader(req.headers.host)) {
      writeJson(res, 403, {
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Invalid Host header.' },
        id: null
      });
      return;
    }
    if (!isAllowedOriginHeader(req.headers.origin)) {
      writeJson(res, 403, {
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Cross-origin requests are not allowed.' },
        id: null
      });
      return;
    }
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host}`);
    if (requestUrl.pathname !== '/mcp') {
      writeJson(res, 404, {
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Not found.' },
        id: null
      });
      return;
    }
    if (req.method !== 'POST') {
      methodNotAllowed(req, res);
      return;
    }
    if (!isJsonContentType(req.headers['content-type'])) {
      writeJson(res, 415, {
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Content-Type must be application/json.' },
        id: null
      });
      return;
    }

    let body = null;
    try {
      body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        writeJson(res, 400, {
          jsonrpc: '2.0',
          error: { code: -32600, message: 'Invalid JSON-RPC request.' },
          id: null
        });
        return;
      }
      const result = await mcp.dispatch(body);
      if (!Object.prototype.hasOwnProperty.call(body, 'id')) {
        res.writeHead(202);
        res.end();
        return;
      }
      writeJson(res, 200, {
        jsonrpc: '2.0',
        id: body.id,
        result
      });
    } catch (error) {
      console.error('[mcp] request failed:', error?.message || error);
      if (!res.headersSent) {
        writeJson(res, 200, {
          jsonrpc: '2.0',
          error: {
            code: Number.isInteger(error?.code) ? error.code : -32603,
            message: error?.message || 'Internal server error.'
          },
          id: body && Object.prototype.hasOwnProperty.call(body, 'id')
            ? body.id
            : null
        });
      }
    }
  });

  await new Promise((resolve, reject) => {
    httpServer.listen(port, host, resolve);
    httpServer.once('error', reject);
  });
  const actualPort = httpServer.address().port;

  return {
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}/mcp`,
    close: () => new Promise((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    })
  };
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_PORT,
  createTempoTrayMcpServer,
  isLoopbackHostHeader,
  startMcpHttpServer
};
