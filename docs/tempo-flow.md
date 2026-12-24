# Worklog Buddy interaction spec

The default interaction takes one choice. A reminder asks **What are you working on?** Select a topic, save the check-in locally, and return to work. Opening a page or writing a worklog requires a separate user action.

![Three routes from work to a confirmed worklog](tempo-flow.svg)

## 1. Quick check-in

| Action | Result | Where the user lands |
| --- | --- | --- |
| Hover over Tempo | Preview the picker without rescheduling the reminder. | Leave to dismiss the preview. |
| Click Tempo on the rail or desktop, or respond to a reminder | Show the same ranked topics. Show the current topic first when eligible. | Stay in the popup. |
| Linger, search or choose Projects | Expand the scrollable results after the configured delay. A project filter keeps the ranking within that project. | Stay in the picker until a topic is chosen. |
| Pick a topic | Start the first interval, extend an uninterrupted matching topic, or close the old one and start the new one at the switch time. | Close after local save. The pet remains if enabled. |
| Snooze or let a reminder expire | Defer the prompt without inventing time. | Return to work. |
| Pause or finish | End the current interval. Resume starts a new interval. | Keep the break out of logged time. |
| Switch from a running timer | Label the switch explicitly. Preserve the timed segment for review. | Start the new topic locally. |

Keep the picker open with a retry action if local saving fails. Undo acts on the latest reversible change. Missing or uncertain time needs review before submission.

The rail icon brings the existing picker over the current page, including Review time. Reuse its search, project and topic state. A manual close leaves the schedule alone. A scheduled reminder retains its snooze behavior.

## 2. Main window and dialogs

The rail owns page navigation. A dialog handles one decision and returns to its origin. A separate popup is appropriate for a reminder or submission preview.

| Page | User goal | Primary route | Return or escape |
| --- | --- | --- | --- |
| Log Work | Record completed work | Recommended or Projects → issue → compact dialog → Log to Tempo | Success returns to the same search and project. Cancel or Escape discards the unsaved entry. A failed save keeps the draft open. |
| Log Work | Track from now | Issue → Clock In → active timer → Clock Out → review → Log to Tempo | Keep timing leaves the session running. Discard ends it without a worklog. |
| Review time | Resolve and submit pending time | Check-ins and imported drafts → highlighted rows first → fix or confirm → select ready rows → Submit selected | Back returns to the previous page. Canceling the preview leaves the rows pending. |
| Timesheet | Inspect actual worklogs | List or Blocks → day, free block, or existing worklog → add, edit or clone | No work logged and Log time use the same date. Return to the timesheet. |
| Kanban | Work from a board | Choose an issue and use its time action | Keep board context on return. |
| Settings | Configure the experience | Connections, Reminders, Appearance or Advanced → Save | Opening the sample picker never records work. |

**Calendar** is optional context. Hovering over Tempo opens today’s unlogged events above the topics when suggestions are available. The Calendar button toggles this drawer in every check-in view. Click, Enter or Space opens up to three ranked Jira matches and issue search inside the same popup. Selecting a match alone makes no change. The popup shows the shared date and range editor with the event start and description. The duration starts empty. Choose a free range and explicitly select Log to Tempo to save a linked worklog and dismiss the popup. Failed saves keep the entry editable. Before choosing a range, Check in now runs the usual topic action at the present time. More → Draft in Log Work opens a separate draft. Escape backs out one level at a time. **New Issue** is secondary inside a project. If issue creation succeeds and time logging fails, retry only the time.

## 3. Shared rules

- **Issue selection.** A reminder click records a local check-in. The same choice in Log Work opens an editable draft. Change issue preserves the date, range and description.
- **Availability.** The time picker shows bounds and reserved blocks together. Prevent overlaps with logged and pending intervals. Exclude the row under edit. Fill gap uses available quarter hours, defaults to 8 hours per local day and 40 per Monday–Sunday week, and stops at midnight. Manual overtime is allowed in free time.
- **Submission.** Only selected ready rows enter the project summary. Hover pauses the three-second countdown. Leaving resets it unless Wait holds it. Resume releases the hold. Submit now sends once. Cancel sends nothing. After an uncertain response, check Tempo before retrying.
- **Recovery.** Keep the user’s input on validation failures. Explain disabled buttons and offer a concrete fix. Calendar evidence, check-ins and timer starts never count as confirmed worklogs.

### Time range interactions

The shared Time range picker expands outward from the button, centered on it along both axes. It temporarily covers the button, shifting only to stay inside the window. The form keeps its size. Hover a reserved issue for its worklog details. Clicking outside dismisses the preview without applying it. Only a completed range changes the draft. The parent form owns the separate save action.

| Gesture | Outcome |
| --- | --- |
| Deliberate drag or edge resize within a free interval | Snap to quarter hours, apply on release and close the picker. Both drag directions work. |
| Drag beyond a reservation or allowed boundary | Stop at the boundary. Keep the shortened preview visible and offer Use range. |
| Cross midnight or end at midnight | Show the next-day indicator and require confirmation. |
| Single click, tiny movement or unchanged range | Keep editing. A single click can set a start without committing a range. |
| Two clicks, keyboard selection or Fill gap | Apply the completed range to the draft and close the dropdown. The midnight rule still applies. |
| Pointer canceled, capture lost or released outside the grid | Abandon the gesture. Leave the parent draft unchanged. |
| Escape | Cancel a boundary adjustment first, then close the picker before dismissing its parent. |
| Source date changes or editor closes | Drop the old selection. Never apply it to another date or entry. |

## Review checklist

1. Pick the same topic twice, then switch. Verify continuity, no overlapping boundary, and no main window opening.
2. Search for DOC-21 in Documentation. Open the dialog, change the issue, then cancel. Verify that the search and project survive.
3. Open a free day from Timesheet. Fill a gap and check the configured cap. Try to cross a reserved block.
4. In Review time, verify that Select all ready skips unresolved entries. Hover over the preview, leave it, then cancel before expiry.
5. In demo mode only, submit one ready entry. Verify it appears exactly once and the pending count drops.
