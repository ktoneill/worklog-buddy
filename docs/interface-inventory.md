# Worklog Buddy interface inventory

Review candidate, December 16, 2026. All eight app-rendered pages load the shared theme and button help. The table lists the intended destinations, including routes that deliberately open a full editor.

| Entry point | Owner | Behavior |
| --- | --- | --- |
| Tempo on the desktop | pet.html | Click or activate with the keyboard for quick check-in. Drag to move. Linger to preview the shared topic picker with today’s calendar suggestions above it. Pick an event to see Jira matches and search in the popup. Choose an issue to check in now or choose the actual interval with the shared picker and log directly from the popup. Open More for manual logging and clock controls. |
| Rail icon, pet click, Check in now, scheduled reminder | nag.html | One ranked picker, project filter, search, expanded results and snooze. The rail hosts the live picker over the current page. Desktop activation uses the pet surface if visible and the standalone reminder fallback otherwise. Selecting a topic records a check-in and closes the picker. The old Log Work nag mode is removed. |
| Tray, sidebar or explicit Log Work | index.html | Recommended and Projects in the main window. Selecting an issue opens a compact dialog for time entry or Clock In. Calendar hints expand on demand. New Issue and Clock Out keep their own dialogs. |
| Timesheet | timesheet.html | List and Blocks, drag to create, prepare a calendar draft, add, clone, edit and delete. Search results have a Select cue. A project filter alone never selects a Jira issue. |
| Kanban | kanban.html | Board and issue actions. The time editor uses the shared controls and availability checks. |
| Review time | checkpointReview.html | Review in the main window, preserving the underlying form. Select rows, change issue, adjust time and discard in context. Done checks the edited interval against the rest of the day. |
| Submit selected | submission.html | Separate compact confirmation with project totals, Cancel, Wait and Submit. Hover pauses, leaving restarts three seconds, Submit acts immediately. |
| Settings | settings.html | Connections, Reminders, Appearance and Advanced. Preview uses sample topics. Save errors stay in the panel. |
| OS integrations | main.js | Native tray menus and notifications. Two native warning dialogs retain explicit confirmation for unlocking uncertain writes after checking Tempo. |

## Time rules and review checks

- Free ranges use local 24-hour time. Logged time and pending, submitting or unresolved intervals reserve space. Calendar events are suggestions. An entry being edited and a timer being closed do not block themselves.
- Quarter-hour start choices fit the duration. End choices stop at the next reservation. Adjacent entries can meet. Overnight entries check the next date. Review and Clock Out also stop at the current time.
- Typed conflicts stay visible for correction and prevent saving. The optional Use shortcut offers the next fitting start on the selected date. It never saves automatically. Blocks drag waits for the week's reservations and stays inside one gap.
- Hover a disabled button for its current reason. In a calendar draft, choose a project, then select the actual issue. Check that the reason changes if the time is occupied.
- Compare clicking Tempo with a scheduled prompt. Check drag, hover, the hidden-pet fallback, light and dark appearances, and a midnight boundary on your display before accepting the candidate.
