# Account history migration and recovery

On startup the single-instance owner copies the original settings.json byte
for byte to `settings-before-history-<SHA256>.json` in the same profile. Existing
Keychain entries stay in place. The migrator writes versioned collections under
history-v1, checks each record and the capture count, then atomically replaces
settings.json. A restart reuses matching files. A conflict stops migration.
The backup and history contain private data. Keep them local.

Captures and caches with known owners move to the corresponding scope.
Unknown records, including older favorites, timers, receipts, staged work
and review history, remain under history-v1/unassigned. They cannot approve
work or affect the current account automatically. Cached suggestions rebuild.
Open **Settings → Recovery** to inspect older records. Check the displayed Jira
account and site, choose **Review and restore**, then confirm ownership for
each record. This is local only. Finish active work first. Conflicting records
remain separate. Check recovered entries in Review time before submitting.

For an interrupted manual save, edit or deletion, choose **Recheck Tempo** in
Recovery. Rechecking sends no mutation. If the change is missing, verify the
result directly in Tempo before unlocking. Retry separately. For check-ins
and clock submissions use **Review time**.

## Offline alternative

For explicit recovery, first confirm the original owner and switch to that
profile in the app. Quit the app and preserve a copy of the entire profile.
Review the unassigned file locally. Prepare a private selection JSON with
collection, zero-based index (0 for the clock), and an owner object containing
demoMode, jiraBaseUrl and accountId. Run
`node scripts/assign-history.cjs PROFILE SELECTION.json`. After verifying the
row and account, add the printed fingerprint as the confirm property and
rerun with `--apply`. This assigns one record locally. Originals remain for
audit. Conflicting identities and reassignment to a second owner are blocked.
Recover related captures and review rows together before reopening the app.
Check all interrupted attempts in Tempo before approving any retry.

For rollback, quit the app and preserve the whole current profile separately.
Use a separate copy with the verified pre-migration backup as settings.json
and the earlier app version. New activity is absent from that backup. Reconcile
it against the preserved copy before returning to normal use. Migration tests
exercise interruptions after backup and after verification, a second run,
restoration and conflict detection with temporary fixtures.

## Large account timelines

Quit the app before copying a profile. Keep each account’s `timeline.json`,
`timeline.previous.json` and `timeline-blocks/` directory together. Earlier
releases cannot read the new format, even for small histories. Before
downgrading, preserve the current profile and use a separate pre-upgrade copy.

The app reads inline histories and format 2 partitions. On the next save it
writes format 3 with collection counts and a checksum covering the ordered block
references, clock, undo state, and newest records. Older records are stored in
blocks of 512. Each save checks block contents against the SHA-256 filenames and
repairs missing or damaged files from verified in-memory data when possible.
This detects accidental damage. Anyone able to rewrite the whole profile
could also replace its checksums.

Before publishing the next version, the app saves the last readable manifest
as `timeline.previous.json`. Only after the atomic rename does it remove
blocks unused by both versions. A failed save can leave extra files for later
cleanup. Both versions may refer to the same blocks, so keep independent
profile backups.

### If the timeline cannot be read

1. Quit the app. Preserve the complete profile, including damaged files.
2. Prefer restoring a consistent whole-account backup. If only the manifest
   was damaged, try copying `timeline.previous.json` over `timeline.json`
   in a separate copy with all its blocks. The app verifies it when opened.
3. Reconcile recently submitted entries and interrupted attempts against
   Tempo before approving anything. Restoring an older snapshot may bring
   back drafts already logged remotely. The app never rolls back automatically.

### Performance checks

Run `npm run benchmark:history -- --check` on an idle development machine.
Without `--check`, timings are informational. The fixtures use eight captures
per day, one audit event per capture and roughly 10% pending rows. The test
also checks that 100 simulated approvals survive an audit block rollover
and restart. Timings exclude Electron rendering and network calls.

| Local operation | Samples | p95 budget through five years | Ten years |
| --- | ---: | ---: | ---: |
| Fresh history load | 20 | 200 ms | 400 ms |
| Check-in and persisted draft | 30 | 100 ms | 200 ms |
| Check-in plus progress summary | 20 | 200 ms | 400 ms |
| Review replay and save | 5 | 600 ms | 1,200 ms |
| Cached topic or pending lookup | 1,000 | 1 ms | 1 ms |

The script reports total batch time, rollover time and process resident memory
separately. Resident memory includes fixture generation, previous runs and
temporary copies awaiting garbage collection. History still loads in full.
