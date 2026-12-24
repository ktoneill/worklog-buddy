# Worklog Buddy Troubleshooting

Start with the safe diagnostics panel in `Settings -> Diagnostics`. It reports
runtime, reminder, shortcut, display, and configured-security state without
showing tokens or the published calendar URL.

For development logs, run:

```bash
npm run dev
```

## Installation Warnings

### macOS says the app cannot be verified or is damaged

If you build a macOS DMG, it is unsigned because Worklog Buddy is not enrolled in the paid
Apple Developer Program. Download only from the official
[GitHub Releases](https://github.com/ktoneill/worklog-buddy/releases) page,
then follow [docs/MACOS_SIGNING.md](docs/MACOS_SIGNING.md).

### Windows SmartScreen warns about an unknown publisher

The public Windows installer is also unsigned. Confirm that you downloaded the
`.exe` from this repository's GitHub Releases page before choosing the
SmartScreen option to run it. Do not bypass the warning for a copy from another
source.

## App Does Not Start

For an installed build, quit any existing Worklog Buddy process and reopen the
app. Only one instance runs at a time.

For a development checkout:

```bash
node --version
npm ci
npm run dev
```

Node.js 22.12 or newer is required for development. On Debian/Ubuntu, install
the native keychain dependency with:

```bash
sudo apt install libsecret-1-dev
```

If `npm ci` reports that the lockfile and package manifest disagree, use
`npm install` intentionally and review the resulting `package-lock.json`
change. Do not delete the lockfile as a routine repair step.

## Tray Icon Or Window Is Missing

- macOS: look for the Tempo dog icon in the upper-right menu bar.
- Windows: inspect the system-tray overflow area and optionally pin Worklog Buddy.
- Linux: the desktop may require an AppIndicator extension; GNOME commonly
  uses `gnome-shell-extension-appindicator`.
- If the window was last used on a disconnected display, quit and reopen the
  app. Window and pet positions are clamped to an available display at launch.
- Tempo is a separate desktop companion. Restore her with `Show pet` in the
  tray menu if she was dismissed.

## Jira Connection Fails

1. Use a Jira Cloud URL such as `https://your-org.atlassian.net`.
2. Enter the Atlassian account email associated with the token.
3. Use a Jira API token, not the account password.
4. Remove accidental whitespace from copied values.
5. Click Jira `Test` in Settings. A successful test also caches the Jira
   account ID required for Tempo worklogs.

Jira browser login does not verify the API-token Basic-auth path used by Tempo
Tray, so use the in-app Test action and development logs for diagnosis.

## Tempo Connection Or Worklog Fails

- Confirm the regional API base URL:
  - US: `https://api.tempo.io`
  - EU: `https://api.eu.tempo.io`
- A `401` normally means the token is missing, expired, or copied incorrectly.
- A `403` normally means the token lacks Worklogs access with Manage
  permission.
- Test Jira before logging so the app can resolve the author account ID.
- Confirm that the Jira issue still exists and permits work logging.
- Durations must be positive quarter-hour increments.

A browser request does not reproduce Worklog Buddy's bearer-token authorization;
use Tempo `Test` in Settings instead.

## No Jira Issues Appear

- Check that at least one issue query is enabled in Settings.
- Test the query or temporarily simplify it to `assignee = currentUser()`.
- Check Log Work's assignee and status filters. Done issues are hidden by
  default.
- Try a shorter search term and refresh the issue list.
- Project search is intentionally bounded; MCP issue search also requires one
  validated project key.

## Published Calendar Is Missing

- Use an HTTPS published ICS subscription URL, not the normal browser URL for
  the calendar application.
- Click Calendar `Test` in Settings after pasting a new URL.
- Leave the field blank when saving if you want to retain an already stored
  URL; use `Clear` to remove it.
- Calendar rows are hints. They do not count as logged time and do not change
  the source calendar.
- Organizer/attendee names and descriptions remain omitted until their
  separate privacy options are enabled.

## MCP Tools Do Not Appear

Worklog Buddy must be running because its Electron main process hosts the local
server. Register it with Codex once:

```bash
codex mcp add worklog-buddy --url http://127.0.0.1:47832/mcp
codex mcp list
```

Then start a new Codex task or restart the client if an already-open task does
not discover the tools. If the server still fails:

- Confirm no other process is using TCP port `47832`.
- Run `npm run dev` and inspect lines prefixed with `[mcp]`.
- Keep the literal loopback URL; the server intentionally does not bind to a
  LAN interface.
- Do not replace `127.0.0.1` with a public hostname or proxy.

MCP can stage local proposals but cannot submit them to Tempo. Open Timesheet,
review the staged rows, and choose `Log selected` explicitly.

## Staged Proposals Cannot Be Logged

- Correct any inline validation error before retrying.
- Dates must use `YYYY-MM-DD`; start times and durations must align to 15-minute
  boundaries.
- Failed rows remain in the queue while successful rows disappear.
- Confirm Jira and Tempo tests pass and that each referenced issue still
  exists.
- `Dismiss selected` removes proposals locally and does not alter Tempo.

## Kanban Does Not Load

- Enter the numeric board ID from a Jira board URL such as `.../boards/4242`.
- Click the board `Test` action in Settings.
- Confirm that Jira credentials are configured.
- The Kanban view intentionally shows issues assigned to the current user from
  the one configured board.

## Reminder Does Not Fire

- Confirm periodic reminders are enabled.
- Check the reminder interval, working days, working hours, idle threshold, and
  snooze state in Settings or Diagnostics.
- System sleep and screen lock pause reminder timing.
- If notifications are disabled or suppressed by Focus/Do Not Disturb, enable
  auto-open or open the app from the tray.

## Reminder Panel Is Stuck

Any one of these recovery paths should dismiss the reminder panel and apply a
short snooze:

- macOS: `Cmd+Shift+Option+Esc`
- Windows/Linux: `Ctrl+Shift+Alt+Esc`
- Tray menu: `Dismiss Nag (Emergency)`
- Wait for the configured nag auto-dismiss timeout

If both the shortcut and tray are unresponsive, force quit Worklog Buddy and
relaunch it. Include `[nag]` log lines when reporting a reproducible failure.

## Keychain Access Is Denied

- macOS: open Keychain Access and inspect the `worklog-buddy` items.
- Windows: inspect Credential Manager.
- Linux: confirm a Secret Service provider and `libsecret` are available.

Deleting a keychain item removes the saved secret only; enter the corresponding
token or calendar URL again in Settings afterward.

## Reset Local Settings

Settings and credentials are separate. Before resetting, quit Worklog Buddy and
make a backup copy of the app's settings directory. Prefer renaming that
directory so it can be restored rather than deleting it immediately.

After a settings reset, keychain secrets may still exist. Remove those
separately only if the goal is a complete credential reset.

## Build Problems

- Build each installer on its target operating system.
- Use `npm run dist:mac`, `npm run dist:win`, or `npm run dist:linux`.
- Confirm enough free space exists for Electron and unpacked artifacts.
- The macOS target is DMG, Windows is NSIS, and Linux is AppImage.
- For signing context, use [docs/MACOS_SIGNING.md](docs/MACOS_SIGNING.md);
  adding an identity ad hoc to `package.json` is not a complete signing or
  notarization workflow.

## More Detail

- [README.md](README.md): download, setup, MCP tools, and build commands
- [USER_GUIDE.md](USER_GUIDE.md): complete end-user workflows
- [OVERVIEW.md](OVERVIEW.md): architecture and security boundaries
- [UI_SCHEMA.md](UI_SCHEMA.md): renderer and IPC surface map
