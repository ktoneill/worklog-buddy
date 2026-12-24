# Worklog Buddy Architecture Overview

Worklog Buddy is a cross-platform Electron tray application for creating and
reviewing Tempo worklogs against Jira issues. It also exposes a guarded local
MCP server so an LLM can read bounded work context and prepare reviewable
timesheet proposals without receiving credentials or writing to Tempo.

For installation and daily use, start with [README.md](README.md) and
[USER_GUIDE.md](USER_GUIDE.md). This document describes implementation
ownership and trust boundaries.

## Runtime Components

```mermaid
flowchart LR
  User["User"]
  Tray["Tray menu and shortcuts"]
  Pet["Tempo desktop pet"]
  Window["Reusable app window"]
  Main["Electron main process"]
  MCP["Loopback MCP server\n127.0.0.1:47832"]
  Store["Settings and OS keychain"]
  Jira["Jira Cloud REST API"]
  Tempo["Tempo Cloud API"]
  Calendar["Published read-only ICS feed"]
  LLM["Local MCP client"]

  User --> Tray
  User --> Pet
  User --> Window
  Tray --> Main
  Pet --> Main
  Window --> Main
  LLM --> MCP
  MCP --> Main
  Main --> Store
  Main --> Jira
  Main --> Tempo
  Main --> Calendar
```

### Electron main process

`main.js` owns native and privileged behavior:

- tray menu, app lifecycle, notifications, reminders, global shortcuts, and
  `worklogbuddy://` deep links;
- the reusable application window and the separate transparent pet window;
- renderer IPC handlers and external-link validation;
- Jira, Tempo, calendar, settings, and keychain orchestration;
- the loopback MCP server lifecycle and staged-proposal notifications.

Renderers do not receive Node.js access or credential values. `preload.js`
exposes a narrow `window.api` bridge backed by IPC.

### Renderer surfaces

The main app window loads one renderer at a time:

| Surface | Primary files | Responsibility |
| --- | --- | --- |
| Log Work | `renderer/index.html`, `renderer/index.js` | Browse Jira work, prepare worklogs, create issues, and run the live clock. |
| Timesheet | `renderer/timesheet.html`, `renderer/timesheet.js` | Review, add, edit, and delete eligible worklogs; display calendar hints; review MCP-staged proposals. |
| Kanban | `renderer/kanban.html`, `renderer/kanban.js` | Display the configured Jira board and log time from cards. |
| Settings | `renderer/settings.html`, `renderer/settings.js` | Configure integrations, queries, reminders, calendar privacy, native behavior, and diagnostics. |
| Tempo pet | `renderer/pet.html`, `renderer/pet.js` | Show upcoming calendar context and quick Log Work or Clock actions. |

Shared visual rules live in `renderer/styles.css`; the pet has a separate
transparent-window stylesheet in `renderer/pet.css`.

## Integration Ownership

| Concern | Owning modules |
| --- | --- |
| Settings and secrets | `src/store.js`, `electron-store`, `keytar` |
| Jira requests and normalization | `src/jira.js` |
| Tempo requests and worklog constraints | `src/tempo.js` |
| Published ICS parsing and recurrence | `src/calendar.js` |
| Read-only timesheet aggregation | `src/timesheetService.js` |
| Bounded Jira discovery and ranking | `src/issueDiscoveryService.js` |
| Staged proposal validation and persistence | `src/timesheetDrafts.js`, `src/stagedDraftService.js` |
| Explicit selected-row submission | `src/stagedDraftAcceptanceService.js` |
| MCP transport, schemas, and tool dispatch | `src/mcpServer.js` |

## Data And Security Boundaries

### Credentials

Jira API tokens, Tempo API tokens, and published calendar URLs are stored via
the operating system keychain. Non-secret preferences are stored with
`electron-store`. Renderer settings payloads contain configured/not-configured
flags rather than token values.

### Renderer boundary

Browser windows use a preload bridge. Privileged operations are implemented in
the main process, IPC inputs are validated, and external navigation is limited
to trusted HTTPS hosts.

### Calendar boundary

The calendar integration fetches a user-supplied, read-only HTTPS ICS feed. It
does not automate Outlook or modify a calendar. Organizer/attendee information
and event descriptions are excluded unless separately enabled in Settings.

### MCP boundary

The MCP server listens only on `127.0.0.1:47832` and validates local host
headers. Its tools provide bounded status, timesheet, calendar, board,
favorites, suggestion, and project-scoped Jira search results.

`stage_timesheet_drafts` is deliberately proposal-only. It validates Jira
issue IDs, dates, quarter-hour boundaries, descriptions, batch limits, and
queue limits before writing to the local proposal queue. Only the user-facing
Timesheet action `Log selected` can create the corresponding Tempo worklogs.
Submissions run sequentially: successful proposals are removed and failed
proposals remain visible for correction and retry.

## Primary Workflows

### Direct worklog

```mermaid
sequenceDiagram
  participant U as User
  participant R as Renderer
  participant M as Main process
  participant T as Tempo API
  U->>R: Select issue and complete worklog
  R->>M: createWorklog payload
  M->>M: Validate and resolve account context
  M->>T: Create worklog
  T-->>M: Worklog result
  M-->>R: Success or actionable error
```

### MCP proposal review

```mermaid
sequenceDiagram
  participant C as Local MCP client
  participant M as MCP/main process
  participant Q as Local proposal queue
  participant U as User in Timesheet
  participant T as Tempo API
  C->>M: stage_timesheet_drafts
  M->>M: Validate and resolve Jira issues
  M->>Q: Add or update idempotent proposals
  M-->>C: Staged, no Tempo writes
  U->>Q: Review, edit, select
  U->>M: Log selected
  M->>T: Create selected worklogs sequentially
  M->>Q: Remove successes, retain failures
```

## Packaging

The build uses Electron 42 and electron-builder:

- macOS Apple Silicon: DMG
- Windows: NSIS installer
- Linux: AppImage

Artifacts are built on their target operating systems. Current public macOS
and Windows artifacts are unsigned; see
[docs/MACOS_SIGNING.md](docs/MACOS_SIGNING.md) for the supported installation
path and optional future signing configuration.

## Development And Verification

```bash
npm install
npm start
npm test
npm run screenshots:demo
```

The deterministic screenshot command uses local demo data and writes the user
guide images under `docs/screenshots/`. It does not require Jira or Tempo
credentials.
