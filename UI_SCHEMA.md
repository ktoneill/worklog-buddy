# Worklog Buddy UI Schema

This document describes the current UI structure of the Electron app as implemented in `main.js`, `preload.js`, and `renderer/*`.

## Application Shell

```mermaid
flowchart TD
  Tray["System tray / menu bar"]
  Main["main.js\nSingle app window, reminders, IPC"]
  AppWindow["Reusable appWindow\nLoads one renderer tab at a time"]
  PetWindow["Transparent petWindow\nTempo companion and calendar panel"]
  Preload["preload.js\nwindow.api bridge"]
  Store["src/store.js\nelectron-store + keytar"]
  Jira["src/jira.js\nJira REST"]
  Tempo["src/tempo.js\nTempo API"]
  Calendar["src/calendar.js\nPublished read-only ICS"]
  MCP["src/mcpServer.js\nLoopback MCP endpoint"]

  Tray --> AppWindow
  AppWindow --> Log["Log Work tab\nrenderer/index.html"]
  AppWindow --> Settings["Settings tab\nrenderer/settings.html"]
  AppWindow --> Timesheet["Timesheet tab\nrenderer/timesheet.html"]
  AppWindow --> Kanban["Kanban tab\nrenderer/kanban.html"]
  Tray --> PetWindow
  Main --> Preload
  Preload --> Log
  Preload --> Settings
  Preload --> Timesheet
  Preload --> Kanban
  Preload --> PetWindow
  Main --> Store
  Main --> Jira
  Main --> Tempo
  Main --> Calendar
  MCP --> Main
```

## Window Registry

| Window | Renderer | Main-process creator | Default size | Lifetime | Purpose |
| --- | --- | --- | --- | --- | --- |
| Tray menu | native `Menu` | `createTray`, `buildContextMenu` | native | app lifetime | Open workflows, clock in/out, reminders, snooze, settings, quit. |
| App window | `renderer/index.html`, `timesheet.html`, `kanban.html`, or `settings.html` | `createAppShellWindow`, `loadAppView` | saved, fresh install 1040x640 | hidden on close | Single reusable window. The left rail switches renderer tabs by loading the selected page into this window. |
| Tempo pet | `renderer/pet.html` | `createPetWindow`, `showPetWindow` | 340x470 transparent window | hidden when dismissed; restored from tray | Draggable animated companion with upcoming calendar hints and Log Work/Clock actions. |
| Nag mode | `renderer/index.html?mode=nag` | `showNagWindow` | 700x560 app window anchored beside Tempo | restores previous tab or hides after dismiss/snooze/recovery | Assertive reminder mode that reuses the Log Work issue picker and composer while retaining timeout, shortcut, tray, and crash recovery. |

## Navigation Schema

```mermaid
flowchart LR
  Tray["Tray click/menu"]
  DeepLinks["worklogbuddy:// links"]
  Shortcuts["Global shortcuts"]

  Tray --> AppWindow["Single app window"]
  AppWindow --> Log
  AppWindow --> Timesheet
  AppWindow --> Kanban
  AppWindow --> Settings
  Tray --> Snooze["Snooze / reminders"]

  DeepLinks --> Log
  DeepLinks --> Timesheet
  DeepLinks --> Kanban
  DeepLinks --> Settings
  DeepLinks --> Snooze

  Shortcuts --> Log
  Shortcuts --> Timesheet
  Shortcuts --> Snooze
  Shortcuts --> Clock["Clock action"]

  Log --> Settings
  Log --> Timesheet
  Log --> Kanban
  Timesheet --> Log
  Timesheet --> Kanban
  Timesheet --> Settings
  Kanban --> Log
  Kanban --> Timesheet
  Kanban --> Settings
  Settings --> Log
  Settings --> Timesheet
  Settings --> Kanban
```

Deep link actions are parsed by `src/deepLinks.js` and routed in `handleDeepLink`:

| URL action | Destination |
| --- | --- |
| `worklogbuddy://log?issue=ABC-123` | Opens Log Work and sends a `deep-link` renderer event. |
| `worklogbuddy://timesheet` | Opens Timesheet. |
| `worklogbuddy://kanban` | Opens Kanban. |
| `worklogbuddy://settings` | Opens Settings. |
| `worklogbuddy://snooze` | Applies smart snooze. |

## Shared UI Primitives

| Primitive | Main classes | Used by |
| --- | --- | --- |
| Vertical app shell | `.app-shell`, `.action-rail`, `.app-main` | Log, Kanban, Settings, Timesheet |
| Page titlebar | `.page-titlebar`, `.page-subtitle` | Log, Kanban, Settings, Timesheet |
| Icon button | `.icon-btn` | All windows |
| Text button | `.btn`, `.btn-primary`, `.btn-danger`, `.btn-ghost` | All windows |
| Modal shell | `.modal`, `.modal-dialog`, `.ts-modal` | Log, Kanban, Timesheet, Settings filter import |
| Field rows | `.field`, `.row-inline`, `.token-row` | Settings, Log modals, Kanban modal |
| Status output | `.status-bar`, `.modal-msg`, `.test-result` | All windows |
| Empty state | `.empty` | Log, Timesheet, Kanban |
| External issue link | Jira browse URL through `window.api.openExternal` | Log, Timesheet, Kanban |

## Log Work Schema

Renderer: `renderer/index.html` and `renderer/index.js`

### Layout

```text
.popup.app-shell
  .action-rail
    brand
    Log Work, Timesheet, Kanban, Settings
    selected project back item [issues view only]
    user/date status
    refresh, more menu
  .app-main
    .page-titlebar
      page title/subtitle
      today/next/clock status chips
    .reminder-bar
    .clock-bar [hidden when idle]
    .toolbar
      Back button, filter input, filter panel toggle
    .filter-panel [hidden]
    .project-heading [project view only]
    #issues
    #composer [hidden until issue selected]
    #status
  #create-modal
  #clockout-modal
```

### States

| State | Trigger | Visible surface |
| --- | --- | --- |
| Loading | Boot or refresh | `#issues .empty` |
| Setup required | Missing Jira settings/token | Empty message with settings link |
| Project list | Default after issue load | Project rows, starred projects, starred issues entry |
| Issue list | Project selected | Back button, project heading, issue rows, create issue button |
| Filter panel open | Filter button | Assignee and status filters |
| Composer open | Issue selected | Description, hours, date, Snooze, Clock In, Log to Tempo |
| Active clock | `clock:start` or tick payload | Clock bar, Clock Out, Cancel |
| Create issue modal | New Issue | Type, summary, description, optional worklog |
| Clock-out modal | Clock Out | Description, date, start/end, duration summary |
| Nag mode | `?mode=nag` | Compact centered card, hidden app rail/reminder bar, panic bar, snooze footer, reused issue picker and composer |

### Data Dependencies

| UI section | API methods |
| --- | --- |
| Settings bootstrap | `getSettings`, `getCredStatus` via `getSettings` payload |
| Projects/issues | `listIssues`, `listProjectIssues`, `searchProjects` |
| Favorites | `getFavorites`, `toggleFavoriteProject`, `toggleFavoriteIssue` |
| Issue creation | `getCreateIssueTypes`, `createIssue`, optional `createWorklog` |
| Work logging | `createWorklog` |
| Clock | `getClock`, `startClock`, `stopClock`, `onReminderTick` |
| Reminders | `getReminderStatus`, `snooze`, `nagSnooze`, `nagDismiss`, `onReminderTick` |
| Navigation | `openSettings`, `openTimesheet`, `openKanban`, `closeWindow` |

## Settings Schema

Renderer: `renderer/settings.html` and `renderer/settings.js`

### Sections

| Section | Controls | Persisted settings |
| --- | --- | --- |
| Demo mode | Local sample-data toggle | `demoMode` |
| Jira | Auth mode, base URL, email, API token, test button | `jiraAuthMode`, `jiraBaseUrl`, `jiraEmail`, keychain Jira token |
| Kanban Board | Board ID, test button | `kanbanBoardId` |
| Tempo | Auth mode, API base URL, API token, test button | `tempoAuthMode`, `tempoBaseUrl`, keychain Tempo token |
| Published calendar | ICS URL, test/clear, people/body privacy opt-ins | keychain ICS URL, `calendarIncludePeople`, `calendarIncludeBody` |
| Issue queries | Query CRUD, imported Jira filters, legacy JQL fallback | `jqlQueries`, `jql` |
| Filter import modal | Search saved filters, pick one | Uses Jira filter APIs before saving query rows |
| Reminders | Enabled, auto-open, notifications, launch at login, interval, default log hours, nag safety settings | `remindersEnabled`, `autoOpenOnReminder`, `reminderNotification`, `launchAtLogin`, `reminderMinutes`, `defaultLogMinutes`, `nagAutoDismissSeconds`, `nagEmergencySnoozeMinutes` |
| Working hours | Enabled, start/end, active weekdays | `workingHoursEnabled`, `workingHoursStart`, `workingHoursEnd`, `workingDays` |
| Idle and sleep | Idle threshold | `idleThresholdMinutes` |
| Native app | Theme, sandbox, global shortcuts, shortcut accelerators, deep-link reference | `themePreference`, `rendererSandboxEnabled`, `globalShortcutsEnabled`, `shortcuts` |
| Diagnostics | Refresh diagnostics, read-only output | `diagnostics:get` only |

### Primary Actions

| Action | API methods |
| --- | --- |
| Save | `setSettings(patch, secrets)` publishes connection settings and credential references together |
| Test Jira, Tempo, calendar or Kanban board | `testDraft` checks the current form without saving |
| Add/test/reorder/delete query | local state, `testDraft` |
| Recovery | `recovery` lists interrupted changes and older records. `recover` checks a saved request or confirms local ownership. |
| Import Jira filter | `listMyJiraFilters`, `getJiraFilter` |
| Diagnostics | `getDiagnostics` |

## Timesheet Schema

Renderer: `renderer/timesheet.html` and `renderer/timesheet.js`

### Layout

```text
.timesheet.app-shell
  .action-rail
    Log Work, Timesheet, Kanban, Settings
    range total, close
  .app-main
    .page-titlebar
      h1, subtitle
    .ts-controls
      from/to dates
      presets: today, this week, last week, this month
      view toggle: list, blocks
      refresh
    #ts-draft-review [when local MCP proposals exist]
    #ts-body
    #ts-status
#edit-modal
#delete-modal
```

### States

| State | Trigger | Visible surface |
| --- | --- | --- |
| Empty | No range or no entries | `.empty` / day empty rows |
| List mode | Default or List toggle | Days with entries, totals, row actions |
| Blocks mode | Blocks toggle | Time-grid by selected date range/day |
| Calendar hints | Published calendar configured | Read-only list rows or dashed timeline blocks with a draft action. |
| Staged proposal review | Local queue is non-empty | Editable, selected-by-default proposal rows with bulk log/dismiss actions. |
| Quick composer | Day log button, empty block click, block drag | Issue picker, start/duration, description |
| Edit modal | Editable own worklog in current month | Date, start, duration, description |
| Delete modal | Editable own worklog in current month | Destructive confirmation |

### Data Dependencies

| UI section | API methods |
| --- | --- |
| Worklog range | `listWorklogs` |
| Calendar hints | `listCalendarActivities` |
| Staged proposals | `listStagedTimesheetDrafts`, `updateStagedTimesheetDraft`, `dismissStagedTimesheetDrafts`, `acceptStagedTimesheetDrafts` |
| Issue picker | `listIssues` |
| Create worklog | `createWorklog` |
| Edit worklog | `updateWorklog` |
| Delete worklog | `deleteWorklog` |
| Navigation | `openLog`, `openKanban`, `openSettings`, `closeWindow` |

## Kanban Schema

Renderer: `renderer/kanban.html` and `renderer/kanban.js`

### Layout

```text
.kanban-window.app-shell
  .action-rail
    Log Work, Timesheet, Kanban, Settings, close
  .app-main
    .page-titlebar
      h1, subtitle, Refresh
    .kanban-toolbar
      board name, board metadata
    .kanban-board-wrap
      .kanban-board
        .kanban-column*
          title, issue count, mapped statuses
          .kanban-card*
    #status
  #worklog-modal
```

### States

| State | Trigger | Visible surface |
| --- | --- | --- |
| Setup required | Missing Jira credentials | Prompt with setup instructions |
| Board not configured | Missing board ID | Prompt with board ID instructions |
| Loading | Boot or refresh | Loading board empty state |
| Board loaded | Jira board config/issues loaded | Columns, counts, cards |
| Other column | Issue status not mapped to a board column | Unmapped fallback column |
| Worklog modal | Card click or keyboard activation | Issue, description, hours, date |
| Tempo token missing | Missing Tempo credential | Modal message and disabled submit |

### Data Dependencies

| UI section | API methods |
| --- | --- |
| Settings/credentials | `getSettings` |
| Board metadata | `getBoardConfig` |
| Board issues | `getBoardIssues` with `assignee: currentUser` |
| Worklog modal | `createWorklog` |
| External issue links | `openExternal` |
| Navigation | `openLog`, `openTimesheet`, `openSettings`, `closeWindow` |

## Preload API Surface

`preload.js` exposes the renderer contract as `window.api`.

| Group | Methods |
| --- | --- |
| Settings | `getSettings`, `getEditableSettings`, `setSettings`, `testDraft`, `recovery`, `recover` |
| Credentials | `getCredStatus` |
| Jira/Tempo | `testJira`, `testTempo`, `listIssues`, `searchProjects`, `listProjectIssues`, `getCreateIssueTypes`, `createIssue`, `listMyJiraFilters`, `getJiraFilter`, `testJql` |
| Calendar | `testCalendar`, `listCalendarActivities` |
| Kanban | `getBoardConfig`, `getBoardIssues` |
| Worklogs | `createWorklog`, `updateWorklog`, `deleteWorklog`, `listWorklogs` |
| Staged proposals | `listStagedTimesheetDrafts`, `updateStagedTimesheetDraft`, `dismissStagedTimesheetDrafts`, `acceptStagedTimesheetDrafts` |
| Favorites | `getFavorites`, `toggleFavoriteProject`, `toggleFavoriteIssue` |
| UI navigation | `openSettings`, `openLog`, `openTimesheet`, `openKanban`, `closeWindow`, `snooze`, `openExternal` |
| Reminder/nag | `getReminderStatus`, `testReminder`, `getDiagnostics`, `onReminderTick`, `nagDismiss`, `nagSnooze` |
| Clock | `getClock`, `startClock`, `stopClock` |
| Pet | `petOpenTimeEntry`, `petLogCalendarActivity`, `petClockAction`, `petDismiss`, `petSetInteractive`, `petDragBy` |
| Main-to-renderer events | `onFocusComposer`, `onTrayClockAction`, `onDeepLink`, `onCalendarDraft`, `onStagedTimesheetDraftsChanged`, `onStagedTimesheetDraftsProgress` |

## Persisted Settings Schema

The UI writes only keys accepted by `src/store.js`.

```js
{
  jiraBaseUrl: string,
  jiraEmail: string,
  tempoBaseUrl: string,
  jql: string,
  jqlQueries: Array<{
    id: string,
    name: string,
    jql: string,
    filterId?: string,
    enabled: boolean
  }>,
  reminderMinutes: number,
  defaultLogMinutes: number,
  remindersEnabled: boolean,
  autoOpenOnReminder: boolean,
  reminderNotification: boolean,
  nagAutoDismissSeconds: number,
  nagEmergencySnoozeMinutes: number,
  launchAtLogin: boolean,
  accountId: string,
  lastDisplayName: string,
  logWindowSize: { width: number, height: number },
  petVisible: boolean,
  petPosition: { x: number, y: number, windowWidth: number, windowHeight: number } | null,
  favoriteProjects: string[],
  favoriteIssues: string[],
  issueFilters: {
    statusCategories: Array<"new" | "indeterminate" | "done" | "undefined">,
    assignee?: "me" | "all"
  },
  kanbanBoardId: string,
  workingHoursEnabled: boolean,
  workingHoursStart: number,
  workingHoursEnd: number,
  workingDays: number[],
  idleThresholdMinutes: number,
  demoMode: boolean,
  calendarIncludePeople: boolean,
  calendarIncludeBody: boolean,
  themePreference: "system" | "light" | "dark",
  rendererSandboxEnabled: boolean,
  globalShortcutsEnabled: boolean,
  shortcuts: {
    openLog: string,
    openTimesheet: string,
    snooze: string,
    clockToggle: string
  },
  jiraAuthMode: "pat" | "oauth",
  tempoAuthMode: "token" | "oauth"
}
```

Secrets are not stored in this JSON settings object. Jira and Tempo tokens and
the published ICS URL are stored through `keytar`.

## UI Event Model

| Event source | Event | Consumers |
| --- | --- | --- |
| Main ticker | `reminder:tick` | Log header/reminder bar, clock bar, all windows that subscribe |
| Main show request | `focus-composer` | Log Work composer focus |
| Tray/context shortcut | `tray-clock-action` | Log Work clock-in/clock-out intent |
| Deep link router | `deep-link` | Log Work issue selection intent |
| Calendar draft handoff | `calendar-draft` | Log Work composer |
| Staged proposal queue | `staged-drafts-changed`, `staged-drafts-progress` | Timesheet review panel |
| Renderer buttons | `ipcRenderer.invoke(...)` | Main-process IPC handlers |
| External links | `ui:openExternal` | Sanitized shell open through `src/safeOpenExternal.js` |

## Validation Rules Reflected In UI

| Rule | Surface |
| --- | --- |
| Worklog time snaps to 15-minute increments | Log, Timesheet, Kanban |
| Calendar hints remain read-only until the user submits a prepared worklog | Log, Timesheet, Pet |
| MCP staging never writes to Tempo; only selected Timesheet rows can be submitted | MCP, Main, Timesheet |
| Worklog edit/delete is only shown for current user's current-month entries | Timesheet |
| Starred issues bypass Log Work filters | Log |
| Just-created issues stay visible even if filters would hide them | Log |
| Search bypasses issue filters in project view | Log |
| Kanban requires Jira credentials and a board ID before loading | Kanban |
| Kanban logging is disabled without a Tempo token | Kanban |
| Nag mode must be recoverable through timeout, shortcut, tray emergency item, or renderer crash handling | Main + Log nag mode |

## Ownership Map

| Concern | Primary files |
| --- | --- |
| Native shell, tray, reminders, deep links, IPC | `main.js` |
| Loopback MCP transport and tool schemas | `src/mcpServer.js` |
| Renderer bridge contract | `preload.js` |
| Persistent settings and credentials | `src/store.js` |
| Jira operations | `src/jira.js` |
| Tempo operations | `src/tempo.js` |
| Calendar fetch and normalization | `src/calendar.js` |
| Staged-proposal validation and acceptance | `src/timesheetDrafts.js`, `src/stagedDraftService.js`, `src/stagedDraftAcceptanceService.js` |
| Log/Nag UI | `renderer/index.html`, `renderer/index.js` |
| Settings UI | `renderer/settings.html`, `renderer/settings.js` |
| Timesheet UI | `renderer/timesheet.html`, `renderer/timesheet.js` |
| Kanban UI | `renderer/kanban.html`, `renderer/kanban.js` |
| Tempo pet UI | `renderer/pet.html`, `renderer/pet.js`, `renderer/pet.css` |
| Shared visual system | `renderer/styles.css` |
