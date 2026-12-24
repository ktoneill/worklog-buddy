# Worklog Buddy Features

This is the current feature catalog. See [README.md](README.md) for download
and setup instructions, [USER_GUIDE.md](USER_GUIDE.md) for workflows, and
[OVERVIEW.md](OVERVIEW.md) for architecture and trust boundaries.

## Work Logging

- Browse issues from one or more configurable JQL queries.
- Browse and search within Jira projects.
- Filter by status category or assignee, with favorites kept reachable.
- Log hours in validated quarter-hour increments.
- Start a persistent issue clock, then review its date, times, duration, and
  description before submitting.
- Create a Jira issue with an optional initial Tempo worklog.
- Open trusted Jira issue links in the system browser.

## Timesheet

- Review worklogs by custom range or Today, This week, Last week, and This
  month presets.
- Switch between grouped list and timeline-block views.
- Add worklogs from an empty day or timeline range.
- Edit or delete eligible worklogs owned by the current user in the current
  month, with confirmation before destructive actions.
- Display read-only published-calendar hints without counting them as logged
  time.
- Prepare a calendar event as an editable worklog draft. The source hint is
  reconciled only after successful logging.
- Review MCP-staged proposals in a compact queue with inline corrections,
  selection controls, and explicit `Log selected` or `Dismiss selected`
  actions.

## Jira Board And Discovery

- Display the current user's issues from one Jira board configured in Settings.
- Preserve the board's column/status mapping and place unmatched statuses in a
  fallback column.
- Log time directly from a board card.
- Rank worklog candidates from configured queries, board issues, recent Jira
  and Tempo activity, favorites, and optional work/calendar context.

## Calendar Context

- Read a published HTTPS ICS subscription without automating Outlook or another
  calendar UI.
- Expand recurring events and show upcoming context in Log Work, Timesheet, and
  the Tempo desktop pet.
- Keep organizer/attendee names and event descriptions disabled unless the user
  opts in separately.
- Redact email addresses embedded in event titles by default for MCP results.

## Native Desktop Experience

- System tray/menu bar lifecycle with no persistent macOS dock icon.
- One reusable app window for Log Work, Timesheet, Kanban, and Settings.
- Animated, draggable, dismissible Tempo desktop pet with upcoming calendar
  hints and quick Log Work or Clock actions.
- Pet-anchored reminder panels with timeout, emergency shortcut, tray recovery,
  and renderer-crash safety paths.
- Optional launch at login, system/light/dark theme, native notifications,
  global shortcuts, and `worklogbuddy://` deep links.
- Safe diagnostics snapshot that omits secrets.

## Guarded MCP Server

While the app is running, it exposes Streamable HTTP MCP at
`http://127.0.0.1:47832/mcp`.

Read-only tools provide:

- configured credential status without credential values;
- normalized Tempo worklogs and privacy-filtered calendar hints;
- bounded Jira issue suggestions, configured-board issues, and favorites;
- bounded project search and project-scoped issue search;
- the local staged-proposal queue.

`stage_timesheet_drafts` validates and idempotently stores up to 31 proposals
per batch. The complete local queue is capped at 100. MCP cannot create, edit,
or delete Jira issues or Tempo worklogs, accept arbitrary JQL, change the board
or assignee scope, or return raw API payloads, Jira comments or descriptions,
tokens, or the published calendar URL.

Register the local server with Codex:

```bash
codex mcp add worklog-buddy --url http://127.0.0.1:47832/mcp
```

## Credential And Runtime Security

- Jira tokens, Tempo tokens, and published ICS URLs are stored in the operating
  system keychain through `keytar`.
- Renderers use a narrow preload bridge rather than direct Node.js access.
- External renderer links are restricted to approved HTTPS hosts.
- The MCP endpoint binds to loopback and validates local host headers.
- Demo mode uses local sample data and does not call Jira or Tempo.

## Distribution

- macOS Apple Silicon DMG
- Windows NSIS installer
- Linux AppImage

Current public macOS and Windows builds are unsigned. See
[docs/MACOS_SIGNING.md](docs/MACOS_SIGNING.md) before installing or
redistributing them.

## Not Implemented

- Jira or Tempo OAuth flows; the current app uses Jira API tokens and Tempo
  bearer tokens.
- Multi-account switching.
- Jira custom-field entry when creating an issue.
- General Jira administration or unrestricted MCP proxying.
