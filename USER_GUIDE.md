# Worklog Buddy User Guide

Worklog Buddy is a desktop menu bar / system tray app for logging Jira work to
Tempo without opening Jira for every entry. It can remind you on a schedule,
show the Jira issues you care about, start a live clock session, and review or
adjust your recent Tempo worklogs.

## Check-in at a glance

<img src="docs/screenshots/reminder-demo.png" alt="Reminder with demo topics" width="420" />

Choose the current topic to continue, switch to another topic, or snooze. Open Calendar for synthetic calendar hints in demo mode.

## Install Worklog Buddy

The showcase starts as source. Install Node.js 22.12+, then use `npm ci` and `npm run demo` for a synthetic, isolated session. Use `npm start` to configure a real account. Fresh installers can be built using the README instructions.

## Customize your pet

In **Settings → Appearance**, enter a name, then save it or choose a PNG/JPEG up to 5 MB. Custom artwork uses a static image; Restore Tempo returns to the original animated character. Images stay on your computer.

## Before You Start

You need:

- A Jira Cloud site URL, such as `https://your-org.atlassian.net`.
- Your Atlassian account email.
- A Jira API token from
  [id.atlassian.com -> API tokens](https://id.atlassian.com/manage-profile/security/api-tokens).
- A Tempo API token from Tempo's API integration settings.
- A Tempo API base URL:
  - US: `https://api.tempo.io`
  - EU: `https://api.eu.tempo.io`

Your Jira and Tempo tokens are stored in your operating system keychain, not in
the app's normal settings file.

## Open The App

After Worklog Buddy starts, look for the tray icon:

- macOS: menu bar at the top-right.
- Windows: system tray at the bottom-right, possibly in the overflow menu.
- Linux: system tray or app indicator area, depending on your desktop.

Click the tray icon to open the app. Right-click the tray icon to open the
native menu for Log Work, Timesheet, Kanban Board, Reminders, Settings, and
Quit.

On first launch, Worklog Buddy opens Settings automatically.

## Tempo Desktop Pet

Tempo stays on the desktop as a small animated companion:

- Click Tempo on the desktop or at the top of the left rail for the same quick check-in. The rail opens it over your current page. Closing a manual check-in leaves the reminder schedule alone.
- Hover over Tempo to see today’s unlogged calendar events above the topic list. Use **Calendar** to reopen or collapse the drawer. Click an event or press Enter or Space to see suggested Jira issues in the popup. Select a match or search by key or title.
- Choose **Time range** in the popup, select the interval you worked, edit the description if needed and click **Log to Tempo**. The event supplies a starting point. You choose the duration. You can also use **Check in now** before choosing a range or **More → Draft in Log Work** to start a separate draft. Use Escape to go back. Clock controls remain under **More**.
- Drag your pet to a new position. The app remembers that position.
- Use More → Hide pet to hide your pet. Use Show pet in the tray to restore it.
- Click **Time range** to expand the picker from the center of the button. Shaded time is reserved. Hover a block to see its issue, exact times, duration and notes.
- Drag a free range, choose two times with clicks or arrow keys and Enter, or select **Fill gap**. Completing a range closes the dropdown. To adjust one boundary, select the start or end at the top and choose a new time.
- If a drag stops at a reservation or the range reaches midnight, review the result and select **Use range**. Click outside to keep the original interval. Applying a range only changes the form.

![Tempo desktop pet with upcoming calendar events](docs/screenshots/tempo-pet-demo.png)

When a configured reminder opens a nag panel, the panel chooses the best
available corner beside Tempo and remains within the current display.

## Demo Mode

Use demo mode when you want to explore the app or capture screenshots without
connecting real Jira and Tempo accounts.

1. Open `Settings`.
2. Enable `Use demo data`.
3. Click `Save`.
4. Open `Log Work`, `Timesheet`, or `Kanban`.

Demo mode uses local sample projects, issues, board columns, and worklogs. It
does not call Jira or Tempo, and worklog edits only affect the current app
session.

To refresh the demo screenshots in this guide, run:

```bash
npm run screenshots:demo
```


## First-Time Setup

1. Open `Settings`.
2. In `Jira`, enter:
   - `Base URL`: your Jira Cloud site, for example `https://your-org.atlassian.net`.
   - `Atlassian account email`: your Atlassian login email.
   - `API token`: your Jira API token.
3. Click `Test` in the Jira section. This verifies the connection and caches
   your Jira account ID for Tempo worklogs.
4. In `Tempo`, enter:
   - `API base URL`: `https://api.tempo.io` or `https://api.eu.tempo.io`.
   - `API token`: your Tempo token.
5. Click `Test` in the Tempo section.
6. Optional: in `Published calendar`, paste a read-only HTTPS ICS subscription
   URL and click `Test`. The URL is stored in your OS keychain. Organizer and
   attendee names and event descriptions remain disabled unless you opt in.
7. Optional: enter a `Kanban Board` ID if you want to use the Kanban view.
   You can usually find it in a Jira board URL like `.../boards/4242`.
8. Configure `Issue queries`, `Reminders`, `Working hours`, and `Native app`
   preferences as needed.

## Choose Which Issues Appear

Worklog Buddy uses Jira queries to decide what appears in Log Work.

The default query is:

```text
assignee = currentUser() AND sprint in openSprints() ORDER BY updated DESC
```

In `Settings -> Issue queries`, you can:

- Add multiple JQL queries.
- Import saved Jira filters.
- Enable or disable individual query rows.
- Test a query before relying on it.

When multiple query rows are enabled, Worklog Buddy shows the union of all matching
issues and removes duplicates.

## Log Work

See the [user flow and screen responsibilities](docs/tempo-flow.md).

1. Click the tray icon or choose `Log Work...` from the tray menu.
2. If calendar hints are configured, choose a suggested Jira issue beside an
   event or click `Choose issue...`. This prepares a draft only.
3. Choose a task from **Recommended** or switch to **Projects** to browse by project.
4. Select an issue to open the compact dialog. Change issue keeps your time and description.
5. Review the date, time range and description.
6. Click `Log to Tempo`.

![Compact Log Work dialog](docs/screenshots/log-dialog.png)

You can also press `Cmd+Enter` on macOS or `Ctrl+Enter` on Windows/Linux to
submit the selected worklog.

Escape closes the time picker first, then cancels the dialog. Your project and search stay in place.

## Find And Filter Work

In the Log Work view:

- Use the search field to filter projects, project names, issue keys, and issue
  summaries.
- Click the filter button to choose assignee and status filters.
- Use `Assigned to me` for your own issues, or `Anyone` to see broader project
  work.
- Done issues are hidden by default.
- Star projects or issues to keep them easy to reach.
- Starred issues remain visible even when normal filters would hide them.

Search bypasses the issue filters so matching issues can still be found.

## Create A Jira Issue

1. Open `Log Work`.
2. Click a project.
3. Click `+ New Issue`.
4. Choose an issue type.
5. Enter a summary and optional description.
6. To log time, enable **Log time with this issue** and choose a date and time range.
7. Click `Create`.

![Create issue dialog with optional worklog fields](docs/screenshots/create-issue-demo.png)

The new issue appears in the current project list after creation.

## Clock In And Clock Out

Use the clock when you want Worklog Buddy to time a live work session.

1. Open `Log Work`.
2. Select an issue.
3. Click `Clock In`.
4. Work as normal. A clock banner shows the current issue and elapsed time.
5. Click `Clock Out` or select the same issue and click `Stop`.
6. Review the date, time range, calculated duration and description.
7. Click `Log to Tempo`.

![Clock-out dialog with editable session details](docs/screenshots/clock-out-demo.png)

You can discard a clock session from the clock banner or clock-out modal if you
do not want to log it.

Only one clock session can run at a time. The active session survives closing
the window and restarting the app.

## Use The Timesheet

Open `Timesheet` from the app rail or tray menu to review logged work.

1. Choose a date range or use a preset such as `Today`, `This week`, `Last week`,
   or `This month`.
2. Choose `List` or `Blocks` view.
3. Click `Refresh`.

![Timesheet with demo worklogs](docs/screenshots/timesheet-demo.png)

Calendar rows are read-only and do not count toward logged totals. Click
`Draft worklog` to copy the event date, start time, rounded duration, and title
into the existing worklog composer. Suggested issues are ordered first, but you
must select an issue and click `Add worklog` before Tempo is changed.
After the worklog is created, its source calendar hint is retired so the
timesheet shows one item rather than the hint beside the new Tempo entry. If
you delete that worklog, its calendar hint becomes available again.

Choose **Review time** on the left rail to see imported proposals and check-ins in one list.
Highlighted entries come first. Follow the action on each row to resolve it.
Only ready entries can be selected for submission.

In Timesheet, click **No work logged** to open that day's editor.
**Fill gap** uses the remaining daily and weekly allowance after logged and pending time.
Change the defaults of 8 hours per day and 40 per Monday–Sunday week in Settings under Reminders.
These limits apply to automatic filling. You can still select a longer free interval manually.
Click **Edit** to adjust a date or time range, then **Done** to keep the edit
locally. Select ready rows to submit. Logged and pending time blocks other entries.
The row you are editing leaves its own interval available.

![MCP-staged proposals ready for bulk review](docs/screenshots/timesheet-mcp-drafts-demo.png)

![Calendar event prepared as a worklog draft](docs/screenshots/timesheet-calendar-draft-demo.png)

In `Blocks` view, calendar hints use dashed blue blocks while logged Tempo
worklogs retain their project colors.

![Calendar hints alongside logged blocks](docs/screenshots/timesheet-calendar-blocks-demo.png)

Depending on the worklog and date, you can edit or delete your own current-month
worklogs from this view. Worklog Buddy shows confirmation dialogs before changing
or deleting a Tempo worklog.

## Use The Kanban Board

The Kanban view shows assigned work from a configured Jira board and lets you
log time directly against cards.

1. Open `Settings`.
2. Enter a `Kanban Board` ID.
3. Click `Test`.
4. Open `Kanban`.
5. Click a card to open the worklog modal.
6. Enter a description and choose a date and time range.
7. Click `Log to Tempo`.

![Kanban board with demo issues](docs/screenshots/kanban-demo.png)

![Kanban worklog dialog opened from a card](docs/screenshots/kanban-log-demo.png)

If Kanban shows a setup message, check Jira credentials and the board ID in
Settings.

## Reminders And Snooze

Worklog Buddy can remind you to log work on a schedule.

In `Settings -> Reminders`, configure:

- Whether periodic reminders are enabled.
- Whether reminders automatically open the app.
- Whether reminders also show system notifications.
- Reminder interval.
- Default worklog length.
- Launch at login.
- Full-screen nag safety timeout.
- Emergency snooze length.

In `Settings -> Working hours`, configure the days and hours when reminders are
allowed to run. Outside working hours, reminders pause automatically.

In `Settings -> Idle & sleep detection`, configure how long the system can be
idle before reminders pause. Sleep and screen lock are detected automatically.

Use the tray menu or app buttons to snooze reminders. Available options include
smart snooze and snooze until tomorrow.

## Keyboard Shortcuts

Inside the app:

- `Cmd+Enter` / `Ctrl+Enter`: submit the active worklog form.
- `Esc`: close or hide the active window or modal.

Optional global shortcuts can be enabled in `Settings -> Native app`. Defaults:

- `CommandOrControl+Shift+L`: open Log Work.
- `CommandOrControl+Shift+T`: open Timesheet.
- `CommandOrControl+Shift+S`: snooze.
- `CommandOrControl+Shift+K`: clock action.

If a global shortcut does not work, another app may already be using it. Change
the accelerator in Settings and save again.

## Deep Links

Worklog Buddy registers `worklogbuddy://` links:

- `worklogbuddy://log`
- `worklogbuddy://log?issue=ABC-123`
- `worklogbuddy://timesheet`
- `worklogbuddy://kanban`
- `worklogbuddy://settings`
- `worklogbuddy://snooze`

These links are useful from scripts, launchers, calendar entries, or other local
automation.

## Diagnostics

Open `Settings -> Diagnostics` when you need a safe snapshot for
troubleshooting. Diagnostics include app, platform, display, reminder, shortcut,
and security configuration details. Secrets are not displayed.

For more detailed logs while developing or debugging, run:

```bash
npm run dev
```

## Use Worklog Buddy From An LLM

Worklog Buddy hosts a local MCP endpoint while the tray app is running:

```text
http://127.0.0.1:47832/mcp
```

For Codex, register it once:

```bash
codex mcp add worklog-buddy --url http://127.0.0.1:47832/mcp
```

Start or restart Codex after first registration if the tools do not appear in
an already-open task. The available tools are:

- `get_status`: confirm whether Jira, Tempo, and the published calendar are
  configured without exposing any credential.
- `get_timesheet`: read Tempo worklogs and optional privacy-filtered calendar
  hints for a date range of up to 93 days.
- `get_jira_issue_suggestions`: rank likely worklog issues from configured Jira
  queries, the configured board, recent Jira and Tempo activity, and your
  starred projects/issues. Give it optional calendar or work context to improve
  the ranking.
- `get_jira_board`: read your issues from the board selected in Settings.
- `get_jira_favorites`: read your starred Jira projects and issues.
- `search_jira_projects`: find Jira projects by a required name/key fragment.
- `search_jira_issues`: find issues inside one validated Jira project key.
- `get_staged_timesheet_drafts`: inspect proposals waiting in Worklog Buddy.
- `stage_timesheet_drafts`: store an idempotent, Jira-validated proposal batch
  for bulk review. This tool cannot submit the proposals to Tempo.

For example, ask Codex: “Use Worklog Buddy to suggest Jira issues for my calendar
meetings today and stage the proposed timesheet. Do not log anything.”

The Jira and timesheet query tools are read-only. The staging tool changes only
Worklog Buddy's local proposal queue. No MCP tool can submit arbitrary JQL, select
a different board or assignee, read comments or descriptions, change
favorites, or create, edit, or delete Jira issues or Tempo worklogs.
Worklog Buddy must remain running because the Electron main process owns the OS
keychain access and hosts the loopback server.

## Common Problems

### Jira Test Fails

- Confirm the Jira base URL is your Atlassian Cloud URL.
- Use your Atlassian account email, not a Jira username.
- Use a Jira API token, not your account password.
- Remove extra spaces or newlines from the token.

### Tempo Test Fails

- Confirm the Tempo API base URL matches your region.
- Confirm the token has Worklogs access with Manage permissions.
- Remove extra spaces or newlines from the token.

### No Issues Appear

- Check the enabled JQL queries in Settings.
- Try a simpler query such as `assignee = currentUser()`.
- Check the Log Work status filters.
- Switch the assignee filter from `Assigned to me` to `Anyone`.
- Refresh the issue list.

### Worklog Creation Fails

- Test Jira first so the app can cache your account ID.
- Confirm the selected issue still exists.
- Confirm you have permission to log work on that Jira issue.
- Use a positive time value.
- Use dates in `YYYY-MM-DD` format where a text date field is shown.

### Full-Screen Reminder Is Stuck

Use any one of these recovery options:

- macOS: press `Cmd+Shift+Option+Esc`.
- Windows/Linux: press `Ctrl+Shift+Alt+Esc`.
- Open the tray menu and choose `Dismiss Nag (Emergency)`.
- Wait for the configured nag auto-dismiss timeout.
- If the whole app is unresponsive, force quit Worklog Buddy or Electron and start
  it again.

## Recover time

Open **Settings → Recovery** to recheck an interrupted manual save, edit or
deletion. Rechecking never submits work. If you created a Jira issue with time,
you can also reopen the pending entry in Log Work and choose **Recheck Tempo**.
Only unlock after checking Tempo directly. Review check-ins in **Review time**.

After an upgrade, older entries without a verified owner stay separate.
Check the account and site in Recovery before restoring a record locally.

## Quit Worklog Buddy

Right-click the tray icon and choose `Quit`.
