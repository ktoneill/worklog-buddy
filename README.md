# Worklog Buddy

**A desktop companion for turning everyday work into accurate Jira-linked time entries.**

Worklog Buddy is an independent, cross-platform Electron application that makes time tracking a small part of your workflow instead of an end-of-day reconstruction. Built around Jira Cloud and Tempo Timesheets, it combines reminders, live timers, calendar hints, and a reviewable worklog ledger.

![Worklog Buddy reminder and Tempo beside an active editor window](docs/screenshots/desktop-reminder-demo.png)

*Actual Worklog Buddy reminder and pet, captured from an isolated demo and placed over a staged editor workspace. No customer data or personal desktop is shown.*

### Why I built it

I wanted to reduce the friction of logging time across many projects. Opening a browser, finding a Jira issue, matching a calendar entry, and reconstructing a work session are repetitive tasks. The goal was a desktop companion that makes work capture convenient while keeping real submissions explicitly under the user's control.

I conceived the product and directed its design, integration requirements, and iteration with substantial help from Codex. The interesting engineering work is not the amount of generated code: it is deciding when data is trustworthy, keeping credentials and accounts separate, handling interrupted writes, and verifying the result.

[Architecture](OVERVIEW.md) · [User guide](USER_GUIDE.md) · [Source and tests](#engineering-notes)

[User flow and screen responsibilities](docs/tempo-flow.md)


- Lives in the menu bar / system tray — no dock icon on macOS.
- Includes Tempo, a default animated desktop pet. Import a custom PNG or JPEG and choose your own name in Settings → Appearance.
- Click the tray icon → app window listing issues from a JQL query (defaults to
  your current sprint).
- Pick an issue, type a quick description, and adjust hours in quarter-hour
  steps. One click logs to Tempo against that Jira issue.
- Periodic configurable reminder (quick topic picker, notification or tray countdown).
- Snooze 15m / 1h / until tomorrow.
- Native desktop affordances: optional global shortcuts, deep links
  (`worklogbuddy://log?issue=ABC-123`), system theme support, and a diagnostics
  panel in Settings.
- Optional read-only published ICS calendar context with Jira issue suggestions
  and confirm-before-submit worklog drafts, without driving Outlook's UI.
- A loopback-only MCP endpoint for read-only LLM access to credential status,
  Tempo worklogs, privacy-filtered calendar hints, and guarded Jira issue
  discovery, plus local-only timesheet proposal staging.
- Credentials stored in the OS keychain (macOS Keychain, Windows Credential
  Vault, libsecret on Linux) via `keytar`.

> The current app authenticates with **Jira API tokens** (Basic auth) and
> **Tempo API tokens** (Bearer). OAuth modes are reserved for future work.

## Try it locally

This showcase is published as source. No older private installers are distributed here. Fresh cross-platform packages can be built using the commands below; macOS and Windows are unsigned unless signing is configured.

Run the app with synthetic data and an isolated temporary profile, without Jira or Tempo credentials:

```sh
npm ci
npm run demo
```

### A quick look at the workflow

**Check-in and calendar context**

<img src="docs/screenshots/reminder-demo.png" alt="Actual check-in with synthetic Jira topics" width="430" />

<img src="docs/screenshots/reminder-calendar-demo.png" alt="The check-in with synthetic calendar events" width="430" />

**Review or log a time entry**

![Log work with synthetic data](docs/screenshots/log-dialog.png)

![Calendar-based time review (synthetic data)](docs/screenshots/timesheet-calendar-blocks-demo.png)

The demo contains synthetic issues, calendar events and worklogs. Existing screenshots illustrate earlier versions of the same workflows.

![Customize your desktop pet in an isolated demo](docs/screenshots/custom-pet-demo.png)

## Engineering notes

- Electron main process owns native desktop operations and API credentials. Renderers use a scoped preload bridge.
- Jira issue discovery and Tempo worklogs are separate integrations. Calendar events supply hints, not automatic submissions.
- Worklog review, pending intents and receipt-based recovery reduce accidental duplicate writes. See [recovery design](docs/history-recovery.md).
- Local MCP offers bounded reads and stages proposals; a human reviews and approves writes in the app. Use only trusted local clients.
- Unit tests cover time ranges, API behavior, guarded MCP requests, history/recovery, and custom pet import. `npm test` runs locally without live customer accounts. `npm run smoke:pet` exercises image import, renderer updates, rename and reset in an isolated native Electron window.

The public project uses a separate profile, keychain service, deep-link scheme and MCP port from the original personal app. Custom pet images are resized and stored only in the local profile. The default character, Tempo, stays available.

## Prerequisites

- Node.js **22.12+** (Electron 42 bundles its own runtime for end users; Node is
  only needed during development/build).
- On Linux: `libsecret` is required by `keytar`. On Debian/Ubuntu:
  ```bash
  sudo apt install libsecret-1-dev
  ```

## Development setup

```bash
npm install
```

## Run in development

```bash
npm start
```

On first launch the app opens on the Settings tab. Fill in:

1. **Jira base URL** — e.g. `https://your-org.atlassian.net`.
2. **Atlassian account email**.
3. **Jira API token** — create one at
   [id.atlassian.com → API tokens](https://id.atlassian.com/manage-profile/security/api-tokens).
4. **Tempo API token** — in Jira: *Apps → Tempo → Settings → API integration*
   → *New Token*. Needs at least `View worklogs` + `Manage worklogs` scopes.
5. (optional) **Published ICS URL** — a read-only calendar subscription URL.
   Treat this as a bearer credential; Worklog Buddy stores it in the OS keychain.
   Organizer/attendee names and descriptions are separate opt-ins and are off
   by default.
6. (optional) **JQL** — default:
   ```
   assignee = currentUser() AND sprint in openSprints() ORDER BY updated DESC
   ```
7. Reminder interval, default worklog length, auto-open vs notification,
   launch-at-login.

Use **Settings → Connections → Preview check-in** to try sample topics without Jira.
**Test** uses the edited connection details and leaves them in the form.
**Save** applies changes. Supply a new token when changing the service address or Jira email.

Run `npm run preview:forms` to explore the full desktop UI in a new temporary demo profile.
This preview uses sample connections, never saves credentials and skips the MCP server,
global shortcuts and protocol registration. Use `npm run smoke:forms` for focused Electron checks.

## Usage

For a full end-user walkthrough, see [USER_GUIDE.md](USER_GUIDE.md).

- **Click the tray icon** (or right-click → *Log Work…*) to open the app on the Log Work tab.
- Scroll / filter issues in the list, click one to select.
- Type what you did, adjust hours in quarter-hour steps, click
  **Log to Tempo** (or press `⌘/Ctrl + Enter`).
- **Esc** hides the app window.

### Native app features

- Hover your pet to preview the check-in picker. Click to keep it open.
  Today’s calendar opens above the topic list on hover when suggestions are available.
  More contains manual logging, clock actions and Hide pet.
  Drag to reposition the pet. Position and visibility persist across launches.
- In Log Work, select an issue and open Time range. Drag a free interval or
  click the start and end. Use this time changes the draft only.
- Check in now opens a separate topic picker beside Tempo or the tray. The
  default optional global shortcut is Command/Ctrl+Shift+J.
- Optional global shortcuts can be enabled in Settings for opening the log
  popup, opening the timesheet, snoozing, and starting a clock action.
- Deep links are registered as `worklogbuddy://` URLs, including
  `worklogbuddy://log?issue=ABC-123`, `worklogbuddy://timesheet`,
  `worklogbuddy://kanban`, and `worklogbuddy://settings`.
- External links opened from renderers are restricted to trusted HTTPS Jira,
  Tempo, Atlassian, Electron, and configured site hosts.
- Settings includes a diagnostics snapshot with app, platform, display,
  reminder, shortcut, and security configuration details.

### MCP access

While Worklog Buddy is running, it hosts a Streamable HTTP MCP endpoint at:

```text
http://127.0.0.1:47832/mcp
```

Register it with Codex once:

```bash
codex mcp add worklog-buddy --url http://127.0.0.1:47832/mcp
```

The MCP surface is read-mostly and proposal-oriented:

- `get_status` returns configured/not-configured flags without returning tokens
  or the published calendar URL.
- `get_timesheet` returns normalized Tempo worklogs and optional calendar hints
  for an inclusive `YYYY-MM-DD` range of up to 93 days.
- `get_jira_issue_suggestions` ranks up to 25 candidates from the same sources
  used by Log Work: configured queries, the configured board, recent Jira and
  Tempo activity, favorite issues, and favorite projects. Optional work or
  calendar context affects ranking only.
- `get_jira_board` reads issues assigned to the current user from the one board
  selected in Settings.
- `get_jira_favorites` reads the projects and issues starred in Worklog Buddy.
- `search_jira_projects` performs a bounded project name/key search.
- `search_jira_issues` searches only inside a validated Jira project key.
- `get_staged_timesheet_drafts` reads the local proposal queue.
- `stage_timesheet_drafts` idempotently stores up to 31 Jira-validated,
  quarter-hour-aligned proposals for bulk review. It never writes to Tempo.

Calendar names and descriptions follow the Settings opt-ins. Email addresses
embedded in event titles are redacted by default. The endpoint binds only to
`127.0.0.1` and validates local host headers to protect against DNS rebinding.

The Jira tools are not a general Jira proxy. MCP callers cannot supply arbitrary
JQL, select another board or assignee, request raw API payloads, comments, or
descriptions, change favorites, or mutate Jira or Tempo. Result counts, date
ranges, and search text are bounded server-side.

**Review time** opens on Today with entries needing attention first. Choose
Older to catch up or All dates to see the full queue. Filter by Check-ins or
Imported drafts. Select Include history to inspect submitted and discarded work.
Under Needs attention, choose an issue, adjust the time, or confirm an
estimate if you worked the entire interval. Select all ready leaves unresolved
entries out. Edit opens the inline time and description controls. Overnight intervals keep an explicit end date.

Time edits are backed up locally for the current account. Refresh and filters
keep those edits. When both versions change the same field, compare the new
value with your input and choose Use latest or Keep my edits. Done applies the local edits without submitting. Select the rows you want to
submit and check the total. Retry submission applies to one failed row. Recheck an uncertain outcome in Tempo before retrying.

The tray, the pet's panel, Log Work and Timesheet show today's logged time,
pending time and entries with gaps. Pending minutes exclude overlap with each
other and the available Tempo ledger. Calendar hints never add hours.
Only confirmed Tempo time counts toward the daily goal. With reminders on,
Tempo offers Review once per day when work remains at the configured end of
working hours or when you choose Finish for today.

Both sources receive the same validation against each other and existing Tempo
worklogs, including work crossing midnight. **Submit selected** opens a preview showing the date range, total and
hours per project. Submission starts automatically after three seconds of
active countdown. Hover anywhere to show **PAUSED**. Moving away restarts all three seconds.
Click the middle button to hold the pause until you resume. Click **Submit now**
to skip the wait or choose **Cancel** or Escape
to leave the entries pending. Switching away pauses the countdown too.
MCP staging alone cannot start a countdown or authorize submission.
The former Timesheet `Log selected` path cannot submit drafts.

Successful MCP drafts leave the staging queue and remain in review history.
Failures remain reviewable; uncertain outcomes stay locked for reconciliation.
Stable draft identities and submission receipts protect retries. Attempted or
reviewed MCP identities cannot be restaged as new work; use a new
`clientDraftId` for a genuinely new proposal.

Consecutive same-topic checkpoints are combined into one proposed interval.
Switch boundaries use nearest-quarter rounding; very short spans retain visible
endpoints for correction. The current topic gets a **provisional** end at the
review snapshot, rounded down; opening or refreshing proposals advances that
snapshot. It is not a recorded stop or confirmation that the whole span was
worked. Edited and submitted rows are preserved. Details retains exact source
timestamps and constituent checkpoint IDs.

All time-entry forms share the **Time range** picker. Click the start and end or
drag on the day column. Use the boundary buttons to adjust one end, or use
the arrow keys and Enter. Times snap to 15 minutes. Shaded intervals are
unavailable. Scroll past midnight for an overnight end marked +1. **Fill gap**
uses the open interval on this date. **Use this time** updates the draft only.

Calendar hints leave the worked interval unconfirmed. In **New issue**, enable
**Log time with this issue** to add time. If Tempo fails after creation, reopen
the pending entry in Log Work and retry time only.

### Reminders

The pet sits beside the picker and gives a small hop when a check-in opens.
Drag the pet to reposition the pair. **Settings → Appearance → Show pet**
controls desktop visibility. Reduced motion disables the hop.

Automatic check-ins appear beside your pet. With the pet hidden, only the picker appears.
The picker starts with four ranked topics. Hover for three seconds or scroll
to load more in groups of 20. Change **Settings → Reminders → Show more
topics after (seconds)** to choose the delay. Zero expands immediately on
hover. Leaving early resets the timer. Once expanded the list stays open.
Click a topic to save a local checkpoint and close it. **Project** lists distinct projects by their highest-ranked topic. Choose one to
search its issues in the same order. Click × to clear the filter or press Escape
to return to projects. Only selecting an issue or **Choose issue later** records
a checkpoint. **Find topic** searches across projects. Review time handles corrections and approval.
With automatic popups disabled, an optional notification opens the picker on
click. Disable both for a tray-only countdown during presentations.

Choose Check in now from the tray or pet at any time. Snooze, Escape or
close defer the next reminder without changing your draft. Each selection
immediately updates a local interval. **Continue** keeps a running timer.
**Stop & switch** closes the timed interval for review and starts a local
draft on the new topic. Only **Log to Tempo** in Clock Out or explicit
approval in Review time submits those intervals.

Choose **Pause work** from More or the tray to exclude a break. Resume from
the tray or select a topic when you return. **Finish for today** closes the
session and defers reminders until the next working day. **Undo last change**
restores the previous session, including a running timer, until an edit,
submission or later event supersedes it.

In Review time, check estimated ends, missed check-ins and time away under
**Needs attention**. Use **Adjust time** to exclude breaks or confirm the
displayed duration if the entire interval was worked. Short intervals stay visible.
For overnight work, confirm the next-day end in the time picker.
See the [interface inventory](docs/interface-inventory.md) for the shared controls.

Use `npm run preview:prompt` for an isolated sample with a Preview tray
menu for reopening the picker, undoing a demo check-in or quitting.
Use `npm run preview:forms` for the full app with disposable demo data.

### Account history and interrupted saves

Demo and live history are separate. Each Jira site and account has its own
timers, check-ins, favorites, imported proposals, calendar links and submission
records. Connect Jira in Settings before logging time. Finish an approval or
save before switching accounts.

On first launch the app backs up the original settings file. Older entries
without a verifiable owner stay in a local unassigned folder. See the
[account history recovery guide](docs/history-recovery.md)
before restoring history.

If a save loses its connection, check Tempo before retrying. Use **Recheck**
in Review time for a batch entry. For a manual entry, submit the same details
to verify the original attempt. An exact match completes the operation.
If Tempo has no match, the app asks for confirmation before unlocking a
separate retry.

## Build installers

```bash
npm run dist:mac    # macOS DMG
npm run dist:win    # Windows NSIS installer
npm run dist:linux  # Linux AppImage
```

Artifacts land in `dist/`. `keytar` is a native module — build on the target
platform (or use GH Actions matrix).

The public macOS and Windows builds are currently unsigned. Gatekeeper and
SmartScreen installation instructions, plus the optional future macOS signing
configuration, are in
[`docs/MACOS_SIGNING.md`](docs/MACOS_SIGNING.md).

## Project layout

```
main.js                 Electron main: tray, app and pet windows, IPC, reminders, MCP lifecycle
preload.js              Bridge exposing a small API surface to renderers
src/
  store.js              electron-store settings + keytar-backed secrets
  jira.js               Jira REST v3 client (Basic auth)
  tempo.js              Tempo Cloud API v4 client (Bearer)
  calendar.js           Published ICS fetch, recurrence expansion, normalization
  timesheetService.js   Shared read-only worklog/calendar aggregation
  issueDiscoveryService.js Shared guarded Jira discovery and suggestion ranking
  timesheetDrafts.js    Persisted, validated, idempotent proposal model
  stagedDraftService.js Jira-resolved local draft staging for MCP
  stagedDraftAcceptanceService.js Sequential bulk submission/failure boundary
  mcpServer.js          Loopback Streamable HTTP MCP server and tools
  icon.js               Generates a template tray icon bitmap (no asset file)
renderer/
  index.html/.js        Log Work tab: issue list + composer
  settings.html/.js     Settings tab
  timesheet.html/.js    Worklog, calendar-hint, and staged-proposal review
  kanban.html/.js       Jira board with direct worklog composer
  pet.html/.js/.css     Persistent Tempo desktop companion
  styles.css            Shared styles (dark, native-ish)
```

## Notes / gotchas

- Tempo's `POST /4/worklogs` requires a numeric `issueId` (not the key) and an
  `authorAccountId`. The app fetches and caches the accountId via
  `/rest/api/3/myself` when refreshing the saved account.
- Log Work, Timesheet, Kanban, and Settings share one app window. The left rail
  switches tabs by loading the selected renderer into that window. Review opens
  inside the main panel, and Back restores the underlying form. The project
  totals and three-second approval countdown use a temporary popup.
- To move to **OAuth** later: add an OAuth authorization-code-with-PKCE flow
  in `main.js` (Electron's `BrowserWindow` can host the login flow), exchange
  codes for access/refresh tokens, and store them via `keytar` under new keys
  (e.g. `jira-oauth-access`, `jira-oauth-refresh`). The API clients in
  `src/jira.js` and `src/tempo.js` need only a tweak to their `authHeader`.

## License

MIT. See [LICENSE](LICENSE).

Worklog Buddy is independent and is not affiliated with Atlassian or Tempo. Jira and Tempo are the names of the services it integrates with.
