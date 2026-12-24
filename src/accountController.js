'use strict';
function registerAccount({
  PREVIEW_NAG,
  accountChanged,
  calendar,
  configViews,
  demoData,
  dialog,
  forcedDemo,
  getAppWindow,
  getSettingsForRenderer,
  ipcMain,
  isDemoMode,
  operations,
  path,
  refreshTodayLogged,
  scheduleReminder,
  store,
  writes
}) {
  function requireAccountIdle() {
    if (
      operations.creatingIssue ||
      operations.updatingCredentials ||
      writes.busy ||
      operations.mcpStagingBusy ||
      operations.checkpointReviewBusy
    )
      throw Error('Finish the current submission or review before changing accounts.');
  }
  function changeAccount(patch) {
    requireAccountIdle();
    const version = store.context();
    return accountChanged(version, store.setSettings(patch));
  }
  function registerHandlers() {
    ipcMain.handle('config:get', async (event) => {
      const version = store.context();
      const settings = getSettingsForRenderer();
      const creds = isDemoMode() ? demoData.credentials() : await store.credentialStatus();
      store.assertContext(version);
      return {
        settings: configViews.forView(settings, path.basename(event.senderFrame.url)),
        creds
      };
    });

    // Settings must always edit the values actually stored by the user. The
    // normal config:get projection intentionally overlays private-free demo
    // account values for operational screens, which must never leak back into
    // the editable form.
    function requireSettings(event) {
      if (
        event.sender !== getAppWindow()?.webContents ||
        !event.senderFrame.url.endsWith('/settings.html')
      )
        throw Error('Open Settings first.');
    }
    function manualAttempts() {
      const owned = new Set(store.getCheckpointReviewRows().map((r) => r.submissionId || r.id));
      return store.getAttempts().filter((a) => !owned.has(a.intent));
    }
    ipcMain.handle('recovery:list', (event) => {
      requireSettings(event);
      requireAccountIdle();
      const { accountId, jiraBaseUrl, jiraEmail } = getSettingsForRenderer();
      if (!accountId) throw Error('Connect Jira and refresh to identify the account.');
      return {
        version: store.context(),
        account: [jiraEmail || accountId, jiraBaseUrl].join(' · '),
        records: store.legacyRecords(),
        attempts: manualAttempts().map(({ intent, fingerprint, kind, target, body }) => ({
          intent,
          fingerprint,
          label: [
            kind,
            target,
            body.startDate,
            body.startTime,
            body.issueId && 'Issue ' + body.issueId,
            body.timeSpentSeconds && body.timeSpentSeconds / 60 + ' min',
            body.description
          ]
            .filter(Boolean)
            .join(' · ')
        }))
      };
    });
    ipcMain.handle('recovery:resolve', async (event, version, item) => {
      requireSettings(event);
      store.assertContext(version);
      requireAccountIdle();
      if (item.intent) {
        const attempt = manualAttempts().find(
          (a) => a.intent === item.intent && a.fingerprint === item.fingerprint
        );
        if (!attempt) throw Error('Entry changed. Refresh Recovery.');
        const result = await writes.recover(attempt);
        if (result.unlocked) return 'Unlocked. Review the time before trying again.';
        store.saveIssueTimeDrafts(store.issueTimeDrafts().filter((d) => d.id !== item.intent));
        refreshTodayLogged();
        return 'Verified in Tempo. No additional change was sent.';
      }
      const record = store.legacyRecords().find((r) => r.confirm === item.confirm);
      if (!record) throw Error('Record changed. Refresh Recovery.');
      const s = store.getSettings();
      const answer = await dialog.showMessageBox(getAppWindow(), {
        message: 'Restore this record to ' + (s.jiraEmail || s.accountId) + '?',
        detail: [
          s.jiraBaseUrl,
          s.accountId,
          record.label,
          'Confirm only if this belongs to your account. Nothing will be sent to Tempo.'
        ].join('\n'),
        buttons: ['Cancel', 'Restore locally'],
        defaultId: 0,
        cancelId: 0
      });
      if (answer.response !== 1) return 'Record kept separate.';
      requireSettings(event);
      store.assertContext(version);
      requireAccountIdle();
      const result = store.restoreRecord(record);
      accountChanged(version, s);
      scheduleReminder();
      return result;
    });
    ipcMain.handle('config:getEditable', async (event) => {
      if (!event.senderFrame.url.endsWith('/settings.html')) throw Error('Open Settings first.');
      return {
        promptPreview: PREVIEW_NAG,
        forcedDemo,
        settings: configViews.editableSettings(store.getSettings()),
        // Screenshot capture is headless and must not prompt for keychain access.
        creds: forcedDemo ? demoData.credentials() : await store.credentialStatus()
      };
    });
    ipcMain.handle('config:testDraft', async (event, kind, input) => {
      if (!event.senderFrame.url.endsWith('/settings.html')) throw Error('Open Settings first.');
      return require('./connectionTest').testDraft(kind, input, {
        store,
        calendar,
        demo: forcedDemo && demoData
      });
    });
  }
  async function saveSettings(patch, secrets) {
    requireAccountIdle();
    let next;
    if (secrets && !forcedDemo) {
      const previous = store.getSettings();
      const { endpoint } = require('./connectionTest');
      const updates = [];
      for (const service of ['Jira', 'Tempo']) {
        const key = service.toLowerCase() + 'BaseUrl';
        const token = secrets[service]?.trim();
        if (patch[key] && (token || patch[key] !== previous[key]))
          patch[key] = endpoint(patch[key]);
        const changed =
          previous[key] !== patch[key] ||
          (service === 'Jira' && previous.jiraEmail !== patch.jiraEmail);
        if (token || changed) updates.push([service + 'Token', token || '']);
        if (service === 'Jira' && token)
          Object.assign(patch, { accountId: '', lastDisplayName: '' });
      }
      if (secrets.calendar !== undefined) {
        if (secrets.calendar) calendar.validateCalendarUrl(secrets.calendar);
        updates.push(['CalendarIcsUrl', secrets.calendar]);
      }
      operations.updatingCredentials = true;
      const version = store.context();
      try {
        next = await store.saveConnections(patch, updates);
      } finally {
        operations.updatingCredentials = false;
      }
      accountChanged(version, next);
    } else next = changeAccount(patch || {});
    return next;
  }
  return { changeAccount, requireAccountIdle, registerHandlers, saveSettings };
}
module.exports = { registerAccount };
