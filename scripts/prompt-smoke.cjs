// Run the regular Electron entry point in a disposable app directory and profile.
// Insert the driver only in the temporary copy, never in the packaged application.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tempo-smoke-'));
for (const name of ['src', 'renderer', 'build', 'tempobot.png', 'preload.js', 'node_modules']) {
  fs.symlinkSync(
    fs.realpathSync(path.join(root, name)),
    path.join(tmp, name),
    ['tempobot.png', 'preload.js'].includes(name) ? 'file' : 'junction'
  );
}
async function drive() {
  const assert = require('node:assert/strict');
  assert.ok(isDemoMode() && path.basename(app.getPath('userData')).startsWith('worklog-buddy-demo-'));
  const baseline = process.argv.includes('--baseline');
  const popup = () => prompts.active?.win ||
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/nag.html'));
  async function until(fn) {
    for (let i = 0; i < 150; i++) {
      if (await fn()) return;
      await delay(40);
    }
    throw Error('Timed out: ' + String(fn));
  }
  const js = (code) => popup().webContents.executeJavaScript(code);
  const ready = () => until(() => popup() && js("!!document.querySelector('.capture-issue')"));
  createAppShellWindow();
  await loadViewForCapture('settings');
  const field = "document.querySelector('#defaultLogHours').value";
  await appWindow.webContents.executeJavaScript(field + "='7.75'");
  dismissPetWindow();
  const bounds = appWindow.getBounds();
  showNagWindow();
  await ready();
  await js("document.querySelector('.capture-issue').click()");
  await until(() => !popup() && activeAppView === 'settings');
  await delay(650);
  const value = await appWindow.webContents.executeJavaScript(field);
  assert.equal(value, baseline ? '1' : '7.75');
  assert.equal(store.getSettings().petVisible, baseline);
  if (!baseline) assert.deepEqual(appWindow.getBounds(), bounds);
  console.log(
    baseline
      ? 'KNOWN #1 editor reset and pet reopened'
      : 'PASS #1 editor, geometry and hidden pet preserved'
  );
  const captures = store.getActivityCaptures();
  assert.equal(captures.length, 1);
  if (!baseline) assert.equal(store.getCheckpointReviewRows()[0].sourceCaptureId, captures[0].id);
  if (baseline) {
    const sample = {
      issueId: captures[0].issueId,
      description: 'Demo',
      startDate: ymd(),
      startTime: '08:00:00',
      timeSpentSeconds: 900,
      calendarSourceId: 'audit',
      confirmedByUser: true
    };
    const first = await createWorklogAndTrack(sample);
    demoData.deleteWorklog(first.tempoWorklogId);
    store.removeCalendarConversionForWorklog(first.tempoWorklogId);
    const again = await createWorklogAndTrack(sample);
    assert.equal(again.tempoWorklogId, first.tempoWorklogId);
    assert.ok(
      !demoData
        .listWorklogsForUser({ from: ymd(), to: ymd() })
        .some((w) => w.tempoWorklogId === again.tempoWorklogId)
    );
    console.log('KNOWN #2 receipt points to deleted worklog');
    const original = store.getSettings().accountId;
    store.setSettings({ accountId: 'other-demo-account' });
    assert.equal(store.getActivityCaptures()[0].id, captures[0].id);
    store.setSettings({ accountId: original });
    console.log('KNOWN #7 account switch retains global capture history');
  }
  appWindow.hide();
  issueDiscoveryService.getIssueSuggestions = () => new Promise(() => {});
  showNagWindow();
  await until(() => !!popup());
  await delay(500);
  if (!baseline) {
    assert.equal(await js("document.querySelector('.is-current .elapsed').textContent"), '<1m');
    await saveWindowScreenshot(popup(), app.getPath('userData'), 'current.png');
    const point = await js(`(() => {
      const r = document.querySelector('.is-current .elapsed').getBoundingClientRect();
      return {x: Math.round(r.right - 10), y: Math.round(r.top + r.height / 2)};
    })()`);
    popup().webContents.sendInputEvent({type:'mouseMove', ...point});
    await delay(650);
    const startedAt = new Date(captures[0].capturedAt).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});
    assert.equal(await js("document.querySelector('#button-help:popover-open')?.textContent"), 'Started at ' + startedAt);
    await saveWindowScreenshot(popup(), app.getPath('userData'), 'started.png');
  }
  console.log('Profile', app.getPath('userData'));
  assert.equal(await js("!!document.querySelector('.capture-issue')"), !baseline);
  console.log(
    baseline
      ? 'KNOWN #8 stalled discovery blocks local topic'
      : 'PASS #8 local choice during stalled discovery'
  );
  if (baseline) return;
  await js("document.querySelector('.capture-issue').click()");
  await until(() => !popup());
  assert.equal(store.getActivityCaptures()[1].action, 'continue');
  assert.equal(appWindow.isVisible(), false);
  showNagWindow();
  await ready();
  await js("document.querySelector('#snooze').click()");
  await until(() => !popup());
  assert.ok(snoozeUntil > Date.now());
  assert.equal(store.getActivityCaptures().length, 2);
  console.log('PASS continue, hidden shell, snooze');
  showNagWindow();
  await ready();
  const save = store.saveActivityCapture;
  store.saveActivityCapture = () => {
    throw Error('Disk unavailable');
  };
  await js("document.querySelectorAll('.capture-issue')[1].click()");
  await until(() => js("!document.getElementById('retry').hidden"));
  assert.equal(store.getActivityCaptures().length, 2);
  store.saveActivityCapture = save;
  await js("document.getElementById('retry').click()");
  await until(() => !popup());
  assert.equal(store.getActivityCaptures().at(-1).action, 'switch');
  timelineAction('undo', store.timelineStatus().undoId);
  assert.equal(store.getActivityCaptures().length, 2);
  console.log('PASS failed save stays open, retry, switch and demo Undo');
  showNagWindow();
  await ready();
  await js(
    "document.getElementById('find').click();document.querySelector('[data-view=projects]').click()"
  );
  assert.match(await js("document.querySelector('.capture-issue').textContent"), /View issues|›/);
  await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}))");
  assert.equal(await js("document.activeElement.classList.contains('capture-issue')"), true);
  await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await until(() => !popup());
  console.log('PASS project mode, keyboard and Escape');
  const fake = require('node:events').EventEmitter;
  const oldNotification = (lastReminderNotification = new fake());
  oldNotification.close = () => oldNotification.emit('close');
  showNagWindow();
  await ready();
  assert.equal(lastReminderNotification, null);
  popup().close();
  await until(() => !popup());
  const prior = snoozeUntil;
  await delay(50);
  assert.equal(snoozeUntil, prior);
  store.setSettings({ nagAutoDismissSeconds: 0.5, nagEmergencySnoozeMinutes: 3 });
  showNagWindow();
  await until(() => !prompts.active);
  assert.ok(Math.abs(snoozeUntil - Date.now() - 180000) < 3000);
  assert.equal(store.getActivityCaptures().length, 2);
  console.log('PASS close, notification invalidation and timeout');
  store.setSettings({
    workingHoursEnabled: false,
    autoOpenOnReminder: false,
    reminderNotification: true,
    nagAutoDismissSeconds: 0
  });
  fireReminder({ force: true });
  const toast = lastReminderNotification;
  assert.ok(toast && !popup());
  toast.emit('click');
  await ready();
  const active = prompts.active;
  SHORTCUT_ACTIONS.checkIn();
  assert.equal(prompts.active, active);
  SHORTCUT_ACTIONS.snooze();
  toast.emit('click');
  assert.equal(prompts.active, null);
  fireReminder({ force: true });
  lastReminderNotification.emit('action', {}, 1);
  assert.equal(lastReminderNotification, null);
  store.setSettings({ reminderNotification: false });
  fireReminder({ force: true });
  assert.equal(prompts.active, null);
  assert.equal(lastReminderNotification, null);
  store.setSettings({ reminderNotification: true, autoOpenOnReminder: true });
  fireReminder({ force: true });
  await ready();
  assert.equal(lastReminderNotification, null);
  assert.equal(appWindow.isVisible(), false);
  dismissNag();
  console.log('PASS simulated notification, stale click, shortcut, tray-only and combined modes');

  const sample = Array.from({ length: 163 }, (_, i) => ({
    id: String(20000 + i),
    key: 'WORK-' + (i + 1),
    summary: 'Sample topic ' + i,
    project: { key: 'WORK', name: 'Sample' },
    status: { category: 'new' }
  }));
  issueDiscoveryService.getIssueSuggestions = async () => ({ suggestions: sample, warnings: [] });
  const count = () => js("document.querySelectorAll('.capture-issue').length");
  const hover = () => js("document.body.dispatchEvent(new MouseEvent('mouseenter'))");
  const leave = () => js("document.body.dispatchEvent(new MouseEvent('mouseleave'))");
  const openList = async () => {
    showNagWindow();
    await until(() => prompts.active.ranked?.length === 164);
    await until(async () => (await count()) >= 4);
  };
  await openList();
  await leave();
  await hover();
  await delay(550);
  await leave();
  await delay(2600);
  assert.equal(await count(), 4);
  const top = await js("Array.from(document.querySelectorAll('.capture-issue'),b=>b.dataset.topic)");
  await hover();
  await delay(2600);
  assert.equal(await count(), 4);
  await until(async () => (await count()) === 24);
  assert.deepEqual(
    await js("Array.from(document.querySelectorAll('.capture-issue'),b=>b.dataset.topic).slice(0,4)"),
    top
  );
  for (let n = 44; n <= 164; n += 20) {
    await js("document.querySelector('main').scrollTop=999999");
    await until(async () => (await count()) === n);
  }
  assert.equal(
    await js("new Set(Array.from(document.querySelectorAll('.capture-issue'),b=>b.dataset.topic)).size"),
    164
  );
  await js("document.querySelector('main').lastElementChild.click()");
  await until(() => !popup());
  assert.equal(store.getActivityCaptures().at(-1).issueKey, 'WORK-163');
  timelineAction('undo', store.timelineStatus().undoId);
  console.log(
    'PASS hover cancellation, three seconds, four stable topics, 20-row pages through 164 and last-row capture'
  );

  await openList();
  await js("document.querySelector('main').dispatchEvent(new WheelEvent('wheel',{deltaY:120}))");
  await until(async () => (await count()) === 24);
  await js("document.getElementById('find').click()");
  await until(async () => (await count()) === 164);
  await js("document.getElementById('find').click();document.getElementById('project').click()");
  const ids = () => js("Array.from(document.querySelectorAll('.capture-issue'),b=>b.dataset.topic)");
  const ranked = prompts.active.ranked;
  assert.deepEqual(await ids(), [...new Set(ranked.map((i) => 'project:' + i.project.key))]);
  await js("document.querySelector('[data-topic$=WORK]').click()");
  assert.deepEqual(
    await ids(),
    ranked.filter((i) => i.project.key === 'WORK').map((i) => String(i.id))
  );
  assert.equal(store.getActivityCaptures().length, 2);
  await js(
    "document.getElementById('search').value='WORK-163';document.getElementById('search').dispatchEvent(new Event('input'))"
  );
  assert.equal(await count(), 1);
  await js("document.getElementById('clear-project').click()");
  assert.equal(await count(), 164);
  console.log('PASS distinct projects, scoped ranking, search and clear without capture');
  dismissNag();
  console.log('PASS immediate wheel expansion and complete search');
  const settingsJS = (code) => appWindow.webContents.executeJavaScript(code);
  const input = "document.getElementById('nagExpandSeconds')";
  assert.equal(await settingsJS(input + '.value'), '3');
  await settingsJS(input + ".value='0'; document.getElementById('btn-save').click()");
  await until(() => store.getSettings().nagExpandSeconds === 0);
  await until(async () => (await settingsJS(input + '.value')) === '0');
  await openList();
  await hover();
  await delay(250);
  assert.equal(await count(), 24);
  dismissNag();
  console.log('PASS Settings save, zero delay on next prompt');
  const setPet = async (visible) => {
    await settingsJS(
      "document.getElementById('petVisible').checked=" +
        visible +
        "; document.getElementById('btn-save').click()"
    );
    await until(
      () => petWindow && petWindow.isVisible() === visible && store.getSettings().petVisible === visible
    );
  };
  await setPet(true);
  await openList();
  const petJS = (code) => petWindow.webContents.executeJavaScript(code);
  await until(() => petJS("document.querySelector('#pet')?.classList.contains('checking-in')"));
  const mascot = getNagAnchorBounds(),
    panel = popup().getBounds();
  assert.ok(panel.x + panel.width <= mascot.x || panel.x >= mascot.x + mascot.width);
  assert.equal(await petJS("document.getElementById('pet-actions')"),null);
  dismissNag();
  await until(() => petJS("!document.querySelector('#pet').classList.contains('checking-in')"));
  assert.ok(petWindow.isVisible());
  await setPet(false);
  await openList();
  // The fallback owns the reminder window and can release the hidden mascot.
  assert.equal(!!petWindow?.isVisible(), false);
  assert.equal(popup().base, undefined);
  assert.ok(popup().webContents.getURL().includes('/nag.html'));
  dismissNag();
  console.log(
    'PASS mascot visibility preference, adjacent popup, clear controls, stays visible after dismissal'
  );
  const clockInput = {
    issueId: captures[0].issueId,
    issueKey: captures[0].issueKey,
    projectKey: captures[0].projectKey,
    issueSummary: captures[0].issueSummary
  };
  const started = await settingsJS('window.api.startClock(' + JSON.stringify(clockInput) + ')');
  const countBefore = demoData.listWorklogsForUser().length;
  showNagWindow();
  await ready();
  assert.equal(await js("document.querySelector('.is-current .elapsed').textContent"), '<1m');
  await js("document.querySelector('.is-current').click()");
  await until(() => !popup());
  assert.equal(store.getActiveClock().startedAt, started.startedAt);
  showNagWindow();
  await ready();
  await until(() => js("!!document.querySelector('.capture-issue:not(.is-current)')"));
  await js("document.querySelector('.capture-issue:not(.is-current)').focus()");
  await delay(300);
  await saveWindowScreenshot(popup(), app.getPath('userData'), 'timer-switch.png');
  assert.match(
    await js("document.querySelector('.capture-issue:not(.is-current)').ariaLabel"),
    /Stop timer and switch to/
  );
  await js("document.querySelector('.capture-issue:not(.is-current)').click()");
  await until(() => !popup());
  assert.equal(store.getActiveClock(), null);
  assert.equal(store.getCheckpointReviewRows().filter((r) => r.timerStartedAt).length, 1);
  assert.equal(demoData.listWorklogsForUser().length, countBefore);
  timelineAction('undo', store.timelineStatus().undoId);
  assert.equal(store.getActiveClock().startedAt, started.startedAt);
  timelineAction('pause');
  assert.equal(store.getActiveClock(), null);
  timelineAction('resume');
  assert.equal(store.getActiveClock().issueId, started.issueId);
  timelineAction('finish');
  assert.ok(store.timelineStatus().finishedUntil > Date.now());
  assert.equal(store.activeTopic(), null);
  console.log('PASS timer acknowledgement, local switch, undo, pause, resume and finish');
  const newClock = await settingsJS(
    'window.api.startClock(' +
      JSON.stringify({ ...clockInput, issueId: '10001', issueKey: 'API-42' }) +
      ')'
  );
  const clockOut = {
    startedAt: newClock.startedAt,
    issueId: '10001',
    startDate: '2024-01-03',
    endDate: '2024-01-03',
    startTime: '09:00',
    endTime: '09:15',
    description: 'Explicit clock out'
  };
  const logged = await settingsJS('window.api.clockOut(' + JSON.stringify(clockOut) + ')');
  assert.equal(logged, 900);
  assert.equal(store.getActiveClock(), null);
  assert.equal(
    store.getCheckpointReviewRows().find((r) => r.timerStartedAt === newClock.startedAt).state,
    'submitted'
  );
  assert.equal(store.timelineStatus().undoId, null);
  console.log('PASS main-process explicit clock-out and submission lock');
  const finalCaptureCount = store.getActivityCaptures().length;
  const worklog = {
    issueId: '10001',
    description: 'Demo',
    startDate: clockOut.startDate,
    startTime: '08:00:00',
    timeSpentSeconds: 900,
    calendarSourceId: 'audit',
    confirmedByUser: true
  };
  const submit = 'window.api.createWorklog(' + JSON.stringify(worklog) + ')';
  const first = await settingsJS('Promise.all([' + submit + ',' + submit + '])');
  assert.equal(first[0].tempoWorklogId, first[1].tempoWorklogId);
  assert.equal(demoData.listWorklogsForUser().filter((r) => r.description === 'Demo').length, 1);
  await settingsJS("window.api.deleteWorklog('" + first[0].tempoWorklogId + "')");
  assert.equal(store.getCalendarConversions().length, 0);
  const second = await settingsJS(submit);
  assert.notEqual(second.tempoWorklogId, first[0].tempoWorklogId);
  demoData.deleteWorklog(second.tempoWorklogId);
  const third = await settingsJS(submit);
  assert.notEqual(third.tempoWorklogId, second.tempoWorklogId);
  console.log('PASS simultaneous IPC, deletion, receipt invalidation and external deletion');
  await loadViewForCapture('timesheet');
  // The pet may still own keyboard focus after the timer scenarios.
  appWindow.show();
  appWindow.focus();
  appWindow.webContents.focus();
  await until(() => settingsJS('document.hasFocus()'));
  await until(() =>
    settingsJS("document.querySelector('#daily-review').textContent.includes('pending')")
  );
  await settingsJS(
    "document.querySelector('[data-preset=today]').click(); document.querySelector('[data-view=blocks]').click()"
  );
  await until(() => settingsJS("currentView==='blocks' && selectedBlockDay===todayYmd()"));
  assert.equal(
    await settingsJS(`(()=> {
    const b=buildWorklogBlock({startTime:'10:15',startDate:todayYmd(),timeSpentSeconds:900,issueKey:'TEST-1'},0,1,7);
    document.body.append(b);b.focus();
    return b.tabIndex===0 && document.querySelector('.block-focus-detail')?.textContent.includes('TEST-1');
  })()`),
    true
  );
  console.log('PASS Timesheet progress, Today in Blocks and keyboard detail for short worklogs');
  await loadViewForCapture('kanban');
  await until(() => settingsJS("!!document.querySelector('.kanban-card')"));
  let dispatches = 0;
  const originalRun = writes.run;
  writes.run = (...args) => {
    dispatches++;
    return originalRun(...args);
  };
  await settingsJS(`
    document.querySelector('.kanban-card').click();
    boardEditor.set({date:WorklogEditor.ymd(new Date()),start:'05:00',hours:0.25});
    worklogDescriptionEl.value = 'Simultaneous input test';
  `);
  await until(()=>settingsJS("!btnModalSubmit.disabled"));
  await settingsJS(`
    btnModalSubmit.click();
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true}));
  `);
  const simultaneous = () =>
    demoData.listWorklogsForUser().filter((r) => r.description === 'Simultaneous input test');
  await until(() => simultaneous().length && !writes.busy);
  assert.equal(simultaneous().length, 1);
  assert.equal(dispatches, 1);
  writes.run = originalRun;
  console.log('PASS Kanban click plus Cmd+Enter sent one request and created one demo worklog');
  store.setSettings({ accountId: '' });
  assert.equal(getSettingsForRenderer().accountId, demoData.DEMO_ACCOUNT_ID);
  const row = {
    id: 'verify',
    revision: 1,
    source: 'mcp',
    state: 'pending',
    issueId: '10001',
    description: 'Test',
    startDate: '2024-01-02',
    endDate: '2024-01-02',
    startTime: '08:00',
    endTime: '08:15'
  };
  const estimate = {
    ...row,
    id: 'estimate',
    issueKey: 'APP-101',
    startTime: '07:00',
    endTime: '07:30',
    needsVerification: true
  };
  const project = {
    ...row,
    id: 'project',
    startTime: '06:00',
    endTime: '06:30',
    issueId: null,
    projectKey: 'APP',
    projectName: 'Worklog Buddy App'
  };
  store.setCheckpointReviewRows([row, estimate, project]);
  showCheckpointReview();
  await until(() => reviewView && !reviewView.webContents.isLoading());
  const reviewJS = (code) => reviewView.webContents.executeJavaScript(code);
  await until(() => reviewJS("!busy && rows.some(r=>r.id==='verify')"));
  assert.equal(await reviewJS('checkedIds().length'), 0);
  const waitReview = () => until(() => reviewJS('!busy'));
  await reviewJS("document.querySelector('[data-range=older]').click()");
  await waitReview();
  assert.equal(await reviewJS("document.querySelectorAll('#rows .group').length"), 1);
  assert.ok(await reviewJS("document.querySelector('.group > :first-child').classList.contains('attention')"));
  assert.ok(await reviewJS("!document.querySelector('.attention input[type=checkbox], .ready ~ .attention')"));
  if (process.env.SHOTS) require('node:fs').writeFileSync(
    require('node:path').join(process.env.SHOTS, 'attention.png'),
    (await reviewView.webContents.capturePage()).resize({width:850}).toPNG()
  );
  assert.equal(
    await reviewJS("document.querySelector('[data-id=estimate] .primary').textContent"),
    'Confirm 30m'
  );
  assert.equal(
    await reviewJS("document.querySelector('[data-id=project] .primary').textContent"),
    'Choose issue'
  );
  const clickReady = selector => reviewJS(
    `document.querySelector('[data-id=verify]${selector}').click()`
  );
  await reviewJS("document.querySelector('[data-id=estimate] .topic').click()");
  assert.deepEqual(await reviewJS('checkedIds()'), []);
  await clickReady(' .topic');
  assert.deepEqual(await reviewJS('checkedIds()'), ['verify']);
  assert.equal(await reviewJS("document.querySelector('#select-all').checked"), true);
  await clickReady(' .when');
  assert.deepEqual(await reviewJS('checkedIds()'), []);
  await clickReady(' .length');
  await clickReady(' .line button');
  await clickReady(' .editor textarea');
  assert.deepEqual(await reviewJS('checkedIds()'), ['verify']);
  await clickReady(' .line button');
  await clickReady(' input[type=checkbox]');
  assert.deepEqual(await reviewJS('checkedIds()'), []);
  await clickReady('');
  await clickReady(' .topic strong');
  assert.deepEqual(await reviewJS('checkedIds()'), []);
  console.log('PASS ready row, text and checkbox toggles with independent editing and exceptions');
  await reviewJS("document.querySelector('#select-all').click()");
  assert.deepEqual(await reviewJS('checkedIds()'), ['verify']);
  await reviewJS("document.querySelector('[data-id=estimate] .primary').click()");
  await waitReview();
  assert.equal(store.pendingRow('estimate').needsVerification, false);
  assert.equal(await reviewJS("!!document.querySelector('[data-id=estimate].ready')"), true);
  console.log('PASS inline confirmation and ready-only selection');
  await reviewJS("document.querySelector('[data-id=project] .primary').click()");
  await until(() =>
    reviewJS("!!document.querySelector('#issue-dialog[open] .tempo-issue-picker-issue')")
  );
  await reviewJS("document.querySelector('#issue-dialog .tempo-issue-picker-issue').click()");
  await until(() =>
    reviewJS(
      "!document.querySelector('dialog[open]') && !!document.querySelector('[data-id=project].ready')"
    )
  );
  assert.ok(store.pendingRow('project').issueId);
  console.log('PASS project-only correction through the shared picker');
  async function pickReviewRange(id,start,end){
    const card='[data-id='+id+']';
    await reviewJS("document.querySelector('"+card+" .line button').click()");
    await until(()=>reviewJS("!!document.querySelector('"+card+" .tr-trigger:enabled')"));
    await reviewJS("document.querySelector('"+card+" .tr-trigger').scrollIntoView({block:'center'})");
    await reviewJS("document.querySelector('"+card+" .tr-trigger').click()");
    assert.ok(await reviewJS("!!document.querySelector('"+card+" .tr-picker:popover-open')"));
    assert.ok(await reviewJS(`(() => {
      const panel = document.querySelector('.tr-picker');
      const p = panel.getBoundingClientRect();
      const b = panel.previousElementSibling.querySelector('.tr-trigger').getBoundingClientRect();
      return getComputedStyle(panel).boxShadow !== 'none' && Math.abs((b.left+b.right-p.left-p.right)/2) < 1;
    })()`));
    const tick=t=>"Array.from(document.querySelectorAll('.tg-tick')).find(el=>el.textContent==='"+t+"')";
    assert.equal(await reviewJS(tick('07:15')+".getAttribute('aria-disabled')"),'true');
    await reviewJS(tick(start)+'.click()');
    assert.ok(await reviewJS("document.querySelector('#approve').disabled && document.querySelector('#summary').textContent.includes('Apply or cancel')"));
    if(process.env.SHOTS) {
      await delay(100);
      fs.writeFileSync(path.join(process.env.SHOTS,'review-range.png'),(await reviewView.webContents.capturePage()).resize({width:850}).toPNG());
    }
    await reviewJS(tick(end)+'.click()');
    await until(()=>reviewJS("!document.querySelector('.tr-picker')"));
  }
  await pickReviewRange('verify','08:00','08:45');
  for (const selector of ['[data-range=today]', '[data-range=older]', '#refresh']) {
    await reviewJS("document.querySelector('" + selector + "').click()");
    await waitReview();
  }
  await until(() => reviewJS('!busy'));
  assert.equal(
    await reviewJS("model.display(rows.find(r=>r.id==='verify')).endTime"),
    '08:45'
  );
  await until(() => store.reviewBuffer().length === 1);
  closeReview();
  showCheckpointReview();
  await until(() => reviewView && !reviewView.webContents.isLoading());
  await until(() => reviewJS("!busy && model.drafts.has('verify')"));
  await reviewJS("document.querySelector('[data-range=older]').click()");
  await waitReview();
  assert.equal(
    await reviewJS("model.display(rows.find(r=>r.id==='verify')).endTime"),
    '08:45'
  );
  console.log('PASS local edit recovery in a new Review window');
  const changed = store
    .getCheckpointReviewRows()
    .map((r) => (r.id === 'verify' ? { ...r, revision: 2, endTime: '08:30' } : r));
  store.setCheckpointReviewRows(changed);
  reviewView.webContents.send('review-sources-changed');
  await until(() => reviewJS("!busy && model.conflict('verify')"));
  assert.equal(await reviewJS("!document.querySelector('[data-id=verify] input[type=checkbox]')"), true);
  await reviewJS("document.querySelector('[data-id=verify] .actions button').click()");
  await waitReview();
  assert.equal(await reviewJS("rows.find(r=>r.id==='verify').endTime"), '08:30');
  console.log('PASS reserved time, range draft recovery, date filters and concurrent review conflict');
  const preview = () =>
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/submission.html'));
  const previewJS = (code) => preview().webContents.executeJavaScript(code);
  const waitPreview = () => until(() => preview()?.isVisible() && preview().isFocused());
  await reviewJS(
    "document.querySelector('[data-id=verify] input[type=checkbox]').click();document.querySelector('#approve').click()"
  );
  await waitPreview();
  assert.throws(() => changeAccount({ demoMode: false }), /Finish/);
  // Wait for the native sheet to settle before sending mouse input.
  await delay(600);
  const pointer = await previewJS(`(() => {
    const rect = document.querySelector('#submit').getBoundingClientRect();
    return {x:Math.round(rect.left+rect.width/2), y:Math.round(rect.top+rect.height/2)};
  })()`);
  preview().webContents.sendInputEvent({type: 'mouseMove', x: 40, y: 45});
  await until(() => previewJS("document.querySelector('#wait').textContent === 'PAUSED'"));
  preview().webContents.sendInputEvent({type: 'mouseMove', ...pointer});
  await until(() => previewJS("document.querySelector('#submit').textContent === 'Submit now'"));
  await previewJS("document.querySelector('#wait').click(); document.documentElement.dispatchEvent(new PointerEvent('pointerleave'))");
  await delay(3250);
  assert.equal(await previewJS("document.querySelector('#wait').textContent"), 'Resume');
  await previewJS("document.querySelector('#wait').click()");
  assert.equal(await previewJS("document.querySelector('#wait').getAttribute('aria-pressed')"), 'false');
  await previewJS("document.querySelector('#cancel').click();void 0");
  await waitReview();
  // Allow the macOS sheet dismissal to finish before opening another preview.
  await delay(650);
  appWindow.focus();
  console.log('PASS countdown pauses on hover and Cancel preserves pending rows');
  assert.equal(store.pendingRow('verify').state, 'pending');
  // Drive a separate row through the actual renderer and disposable demo ledger.
  const approvalSample = { ...row, id: 'sample', startTime: '13:00', endTime: '13:15' };
  store.setCheckpointReviewRows([...store.getCheckpointReviewRows(), approvalSample]);
  reviewView.webContents.send('review-sources-changed');
  await until(() => reviewJS("!busy && !!document.querySelector('[data-id=sample]')"));
  await reviewJS('selected.clear(); render()');
  await pickReviewRange('sample','13:00','13:45');
  await until(()=>reviewJS("!!document.querySelector('[data-id=sample] .edit-foot .primary:enabled')"));
  await reviewJS(`
    document.querySelector('[data-id=sample] .edit-foot .primary').click();
  `);
  await waitReview();
  // A saved edit also emits a source refresh. Select only once the updated
  // row is ready, and test the enabled submission action in the same turn.
  await until(() => reviewJS(`(() => {
    if (busy || stale) return false;
    const check = document.querySelector('[data-id=sample].ready input[type=checkbox]:enabled');
    if (!check) return false;
    if (!check.checked) check.click();
    const submit = document.querySelector('#approve');
    if (submit.disabled) return false;
    submit.click();
    return true;
  })()`));
  await waitPreview();
  assert.equal(await previewJS("document.querySelector('#total').textContent"), '45m');
  assert.equal(await previewJS("document.querySelectorAll('#projects li').length"), 1);
  await previewJS("document.querySelector('#submit').click();void 0");
  await waitReview();
  assert.equal(
    await reviewJS("document.querySelector('#message').textContent"),
    '✓ 1 entry logged successfully · 45m'
  );
  assert.equal(store.getCheckpointReviewRows().find((r) => r.id === 'sample').state, 'submitted');
  assert.equal(
    demoData
      .listWorklogsForUser({ from: row.startDate, to: row.startDate })
      .filter((w) => w.startTime.startsWith('13:00') && w.timeSpentSeconds === 2700).length,
    1
  );
  console.log('PASS selected edit, project preview and Submit now and single demo ledger write');
  closeReview();
  await assert.rejects(settingsJS('window.api.getClock()'), /account changed/);
  // Only switch stores. Never start a live client or read credentials.
  delete process.env.WORKLOG_BUDDY_DEMO;
  store.setSettings({ demoMode: false, accountId: demoData.DEMO_ACCOUNT_ID });
  assert.equal(store.getActivityCaptures().length, 0);
  assert.equal(store.getCheckpointReviewRows().length, 0);
  assert.equal(store.getCalendarConversions().length, 0);
  store.setSettings({ demoMode: true });
  assert.equal(store.getActivityCaptures().length, finalCaptureCount);
  assert.equal(store.pendingRow('verify').state, 'pending');
  console.log('PASS fresh demo approval, blocked profile change, stale IPC and colliding account IDs');
}
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const entry = main.lastIndexOf('  if (PREVIEW_NAG) {');
const prefix = main
  .slice(0, main.indexOf('    applyNativeTheme();', entry))
  .replace('  Notification,', '  Notification: NativeNotification,')
  .replace(
    'const PREVIEW_REVIEW =',
    "class Notification extends require('node:events').EventEmitter { static isSupported(){return true} show(){} close(){this.emit('close')} }\nconst PREVIEW_REVIEW ="
  );
if (
  !prefix.endsWith('\n') ||
  !prefix.includes('class Notification extends') ||
  !prefix.includes('nagAutoDismissSeconds: 0')
)
  throw Error('Preview entry missing');
fs.writeFileSync(
  path.join(tmp, 'main.js'),
  "process.on('uncaughtException',e=>{console.error(e);process.exit(1)});process.on('unhandledRejection',e=>{console.error(e);process.exit(1)});\n" +
    prefix.replace('  registerDeepLinkProtocol();', '') +
    '(' +
    drive.toString() +
    ')().then(()=>app.exit(0),e=>{console.error(e); app.exit(1)});\n  }\n});'
);
const result = spawnSync(
  require('electron'),
  [path.join(tmp, 'main.js'), '--preview-nag', ...process.argv.slice(2)],
  {
    env: process.env,
    stdio: 'inherit',
    timeout: 65000
  }
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
