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
  assert.ok(
    PREVIEW_FORMS && isDemoMode() && path.basename(app.getPath('userData')).startsWith('worklog-buddy-forms-')
  );
  app.on('web-contents-created', (_, wc) =>
    wc.on('console-message', (_e, d) => {
      if (d.level === 'error') console.error(d.message, d.lineNumber);
    })
  );
  const js = async (code) => {
    const timer = setTimeout(() => console.error('Waiting on renderer', code.slice(0, 80)), 5000);
    try {
      return await appWindow.webContents.executeJavaScript(code);
    } finally {
      clearTimeout(timer);
    }
  };
  const interval = { date: '2024-01-02', start: '09:00', hours: 1.25 };
  const payload = { startDate: interval.date, startTime: '09:00:00', timeSpentSeconds: 4500 };
  const check = async (name) => {
    await js(name + '.set(' + JSON.stringify(interval) + ');' + name + '.ready().then(()=>true)');
    assert.deepEqual(await js(name + '.refresh()?.payload'), payload, name);
    assert.ok(await js(name + '.trigger.getClientRects().length>0'), name + ' visible');
    await js(name + ".trigger.scrollIntoView({block:'nearest'})");
    // Let the Blocks composer finish positioning after the test changes its date.
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const buttonRect = () => js(name + '.trigger.getBoundingClientRect().toJSON()');
    const before = await buttonRect();
    await js(name + '.trigger.click()');
    await delay(210);
    assert.deepEqual(await buttonRect(), before, name + ' button stays in place');
    assert.ok(await js(`(() => {
      const popup = document.querySelector('.tr-picker:popover-open');
      if (!popup || popup.matches('dialog,form,[role=dialog]') || popup.querySelector('form,.tr-actions')) return false;
      const p = popup.getBoundingClientRect();
      const b = popup.previousElementSibling.querySelector('.tr-trigger').getBoundingClientRect();
      return p.left >= 0 && p.top >= 0 && p.right <= innerWidth && p.bottom <= innerHeight &&
        Math.abs(p.top + p.height / 2 - Math.max(8 + p.height / 2,
          Math.min((b.top + b.bottom) / 2, innerHeight - p.height / 2 - 8))) < 1 &&
        Math.abs(p.left + p.width / 2 - Math.max(8 + p.width / 2,
          Math.min((b.left + b.right) / 2, innerWidth - p.width / 2 - 8))) < 1 &&
        getComputedStyle(popup).boxShadow !== 'none';
    })()`), name + ' popover anchored in the viewport');
    if (name === 'sessionEditor' || name === 'boardEditor') await shot(name + '-grid');
    await js(`(()=>{
      const pick=t=>Array.from(document.querySelectorAll('.tg-tick')).find(row=>row.textContent===t).click();
      pick('09:15');
      const end = Array.from(document.querySelectorAll('.tg-tick')).find(row => row.textContent==='10:00');
      end.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}));
      if (document.querySelector('.tr-picker:popover-open')) throw Error('Completed range stayed open');
    })()`);
    await delay(60);
    assert.deepEqual(
      await js(name + '.refresh()?.payload'),
      { ...payload, startTime: '09:15:00', timeSpentSeconds: 2700 },
      name + ' range applied'
    );
    await js(name + '.set(' + JSON.stringify(interval) + ');' + name + '.ready().then(()=>true)');
    console.log('PASS range applied', name);
  };
  const shot = async (name) => {
    if (!process.env.SHOTS) return;
    await delay(180);
    const pic = await appWindow.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), pic.resize({ width: 850 }).toPNG());
  };
  nativeTheme.themeSource = 'light';
  console.log('Checking Log Work in', app.getPath('userData'));
  appWindow.webContents.on('console-message', (_, entry) => {
    if (entry.level === 'error') console.log(entry.message, entry.lineNumber);
  });
  await waitForLoad(appWindow);
  // This disposable window drives native input and waits on animation frames.
  appWindow.webContents.setBackgroundThrottling(false);
  appWindow.show();
  appWindow.focus();

  assert.ok(await waitForRendererExpression("document.querySelector('.recommended-task')"),
    'Log Work recommendations did not load');
  await shot('recommended');
  const railClick = "document.querySelector('button.rail-brand').click()";
  const checkRail = async (page) => {
    const next = nextReminderAt, snooze = snoozeUntil;
    const before = appWindow.getBounds();
    const count = BrowserWindow.getAllWindows().length;
    await page.executeJavaScript(railClick);
    await delay(550);
    const picker = prompts.active;
    assert.equal(picker?.kind, 'manual');
    assert.ok(picker.win.host === appWindow && picker.win.attached);
    assert.ok(appWindow.contentView.children.at(-1) === picker.win.view);
    assert.ok(picker.win.webContents.getURL().includes('/nag.html'));
    assert.ok(await picker.win.webContents.executeJavaScript("!!document.querySelector('.capture-issue')"));
    assert.deepEqual(appWindow.getBounds(), before);
    assert.equal(BrowserWindow.getAllWindows().length, count);
    await page.executeJavaScript(railClick);
    assert.ok(prompts.active === picker);
    await picker.win.webContents.executeJavaScript("document.getElementById('close').click()");
    await delay(130);
    assert.ok(!prompts.active);
    assert.equal(nextReminderAt, next);
    assert.equal(snoozeUntil, snooze);
  };
  await checkRail(appWindow.webContents);
  await js("document.getElementById('browse-projects').click()");
  assert.ok(await js("projectBrowser && !document.querySelector('.recommended-task')"));
  await js("enterProject('DOC')");
  await delay(250);
  await js("filterEl.value='DOC-21';render();document.querySelector('.issue[data-id] .pick-task').click()");
  assert.ok(await js("composerEl.matches(':modal') && selected.key==='DOC-21'"));
  await shot('compact');
  await js("descriptionEl.value='Keep this';document.querySelector('#composer .tempo-issue-picker-change').click()");
  assert.ok(await js("descriptionEl.value==='Keep this' && btnLog.disabled"));
  appWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  appWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await delay(160);
  assert.ok(await js("!composerEl.open && selectedProjectKey==='DOC' && filterEl.value==='DOC-21' && !descriptionEl.value"));
  await shot('project');
  await js("exitProject();document.getElementById('recommended').click()");
  await js("document.querySelector('.recommended-task').click()");
  assert.ok(await js("composerEl.matches(':modal')"));
  await js("document.getElementById('entry-cancel').click()");
  assert.ok(await js("!composerEl.open && !selected"));
  await js('selectIssue(allIssues[0]);descriptionEl.value="Reviewed onboarding checklist"');
  await js(
    "logEditor.set({date:WorklogEditor.ymd(new Date()),start:'09:15',hours:0.5});logEditor.ready().then(()=>true)"
  );
  assert.ok(await js("btnLog.disabled && btnLog.ariaDescription.includes('Overlaps logged time')"));

  await shot('conflict');
  await js(`logEditor.set({date:WorklogEditor.ymd(new Date()),start:'08:30',hours:1});
    logEditor.ready().then(()=>true)`);
  await js('logEditor.trigger.click()');
  await delay(230);
  assert.ok(await js(`(() => {
    const panel = document.querySelector('.tr-picker:popover-open');
    const intact = () => !panel.querySelector('.tr-use').hidden &&
      panel.querySelector('.tr-fill').hidden && panel.querySelector('.tr-hint').textContent.includes('part');
    const key = key => document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles:true, cancelable:true }));
    if (!intact()) return false;
    key('ArrowDown');
    if (!intact()) return false;
    panel.querySelector('.tr-edge').click();
    key('Escape');
    if (!intact()) return false;
    panel.querySelector('.tr-use').click();
    return logEditor.refresh()?.minutes === 30;
  })()`));
  console.log('PASS partial range confirmation survives keyboard navigation and cancelled edits');
  await js("logEditor.set({date:WorklogEditor.ymd(new Date()),start:'09:15',hours:0.5});logEditor.ready().then(()=>true)");
  await js("document.querySelector('#log-time .free-slot').click()");
  assert.ok(
    await js(
      "!btnLog.disabled && logEditor.refresh().minutes===30 && logEditor.refresh().payload.startTime!=='09:15:00'"
    )
  );
  await js("document.querySelector('.tr-trigger').click()");
  await shot('range');
  await js("Promise.all(document.querySelector('.tr-picker:popover-open').getAnimations().map(a=>a.finished)).then(()=>true)");
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  const booked = await js(`(() => {
    const block = [...document.querySelectorAll('.tg-busy')].find(el => el.textContent.includes('APP-101 · Logged'));
    block.scrollIntoView({block:'center'});
    const r = block.getBoundingClientRect();
    return { x: Math.round(r.left + 55), y: Math.round(r.top + r.height / 2) };
  })()`);
  await delay(150);
  appWindow.webContents.sendInputEvent({ type:'mouseMove', ...booked });
  await waitForRendererExpression("!!document.querySelector('#button-help:popover-open')");
  const details = await js("document.querySelector('#button-help:popover-open')?.textContent");
  assert.match(details, /APP-101/);
  assert.match(details, /Mapped onboarding tasks/);
  assert.match(details, /09:00 – 10:30/);
  await shot('booked');
  console.log('PASS booked issue label, exact range and work description on hover');
  await js("logEditor.trigger.click()");
  assert.ok(await js("!document.querySelector('.tr-picker:popover-open') && composerEl.open"));
  await js("logEditor.trigger.click()");
  await delay(80);
  const pointOutside = await js("(()=>{const r=descriptionEl.getBoundingClientRect();return {x:Math.round(r.x+10),y:Math.round(r.y+10)}})()");
  for (const type of ['mouseDown','mouseUp'])
    appWindow.webContents.sendInputEvent({type, button:'left', clickCount:1, ...pointOutside});
  await delay(120);
  assert.ok(await js("!document.querySelector('.tr-picker:popover-open') && composerEl.open && !btnLog.disabled"));
  await js("logEditor.trigger.click()");
  await delay(160);
  const gridPoint = async (time) =>
    js(
      "(()=>{const row=Array.from(document.querySelectorAll('.tg-tick')).find(r=>r.textContent==='" +
        time +
        "'); const b=row.getBoundingClientRect();return {x:Math.round(b.x+100),y:Math.round(b.y+b.height/2)}})()"
    );
  const input = async (type, time) => {
    appWindow.webContents.sendInputEvent({
      type,
      button: 'left',
      modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [],
      clickCount: 1,
      ...(await gridPoint(time))
    });
    await delay(70);
  };
  await input('mouseDown', '12:30');
  await input('mouseMove', '11:30');
  await input('mouseUp', '11:30');
  assert.ok(await js("document.querySelector('.tg-selected').textContent.includes('12:00 – 12:30')"));
  assert.ok(await js("btnLog.disabled && document.querySelector('.tr-hint').textContent.includes('boundary')"));
  await input('mouseDown', '12:30');
  await input('mouseMove', '13:00');
  await input('mouseUp', '13:00');
  assert.ok(await js("!document.querySelector('.tr-picker:popover-open') && composerEl.open && logEditor.refresh().minutes===30 && logEditor.refresh().payload.startTime==='12:30:00'"));
  await js("logEditor.set({date:WorklogEditor.ymd(new Date()),start:'12:00',hours:0.5});logEditor.ready().then(()=>true)");
  await delay(80);
  await js("document.querySelector('.tr-trigger').click()");
  assert.ok(await js("document.querySelector('.tg-selected').textContent.includes('12:00')"));
  const tick = (time) =>
    "Array.from(document.querySelectorAll('.tg-tick')).find(x=>x.textContent==='" + time + "')";
  await js(tick('09:15') + '.click()');
  assert.ok(await js("document.querySelector('.tg-selected').textContent.includes('12:00')"));
  await js(tick('12:15') + '.click()');
  assert.ok(await js("btnLog.disabled && !!document.querySelector('.tr-picker:popover-open')"));
  await js(tick('13:00') + '.click()');
  assert.ok(await js("!document.querySelector('.tr-picker:popover-open')"));
  assert.ok(
    await js("logEditor.refresh().payload.startTime==='12:15:00' && logEditor.refresh().minutes===45")
  );
  await check('logEditor');
  await shot('log');
  assert.equal(
    await js("getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()"),
    '#fff'
  );
  nativeTheme.themeSource = 'dark';
  await delay(210);
  assert.equal(
    await js("getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()"),
    '#19202c'
  );
  await shot('log-dark');
  nativeTheme.themeSource = 'light';
  await js("document.getElementById('rail-review').click()");
  await delay(650);
  if (process.env.SHOTS) {
    const image = await reviewView.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.SHOTS, 'review.png'), image.resize({ width: 850 }).toPNG());
  }
  await checkRail(reviewView.webContents);
  assert.equal(BrowserWindow.getAllWindows().length, 2);
  assert.ok(
    await reviewView.webContents.executeJavaScript(
      "Array.from(document.querySelectorAll('#approve,#discard')).every(b=>b.disabled && b.ariaDescription && !b.title)"
    )
  );
  assert.equal(
    await reviewView.webContents.executeJavaScript(
      "rows.filter(row=>row.id.startsWith('preview-')).length"
    ),
    2
  );
  const confirmation = require('./src/submissionPreview').showSubmissionPreview(
    appWindow,
    {
      context: 'Today · 2 entries',
      total: '1h 15m',
      projects: [
        { name: 'Worklog Buddy App', duration: '45m' },
        { name: 'Documentation', duration: '30m' }
      ]
    },
    { makeWindow, screen, suspended: () => false }
  );
  const popup = appWindow.getChildWindows()[0];
  await waitForLoad(popup);
  await delay(300);
  assert.equal(
    await popup.webContents.executeJavaScript("document.querySelectorAll('#projects li').length"),
    2
  );
  if (process.env.SHOTS)
    fs.writeFileSync(
      path.join(process.env.SHOTS, 'approval.png'),
      (await popup.webContents.capturePage()).resize({ width: 440 }).toPNG()
    );
  await popup.webContents.executeJavaScript(
    "setTimeout(()=>document.getElementById('cancel').click(),0);void 0"
  );
  assert.equal(await confirmation, false);
  await reviewView.webContents.executeJavaScript("document.getElementById('back').click()");
  await delay(180);
  assert.equal(!!reviewView, false);
  assert.equal(await js('descriptionEl.value'), 'Reviewed onboarding checklist');
  await js("logEditor.set({date:'2024-01-03',start:'09:00',hours:1});logEditor.ready().then(()=>{logEditor.refresh();return submitWorklog()})");
  assert.ok(await js("!composerEl.open && !selected && statusEl.textContent.includes('Logged')"));
  await waitForLoad(petWindow);
  const base = petWindow.getBounds();
  const priorReminder = nextReminderAt;
  const priorSnooze = snoozeUntil;
  await petWindow.webContents.executeJavaScript(
    "document.body.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));document.getElementById('pet-sprite-wrap').dispatchEvent(new PointerEvent('pointermove',{bubbles:true}))"
  );
  for (let i = 0; i < 30 && !prompts.active; i++) await delay(50);
  assert.equal(prompts.active?.kind, 'peek');
  const peek = prompts.active;
  const hold = setInterval(() => peek.win.emit('presence', true), 50);
  try {
    await delay(800);
    const peekJS = code => peek.win.webContents.executeJavaScript(code);
    assert.equal(await peekJS("document.querySelectorAll('#agenda:not([hidden]) .pet-calendar-event').length"), 2);
    assert.ok(await peekJS("document.querySelector('#agenda').getBoundingClientRect().bottom <= document.querySelector('header').getBoundingClientRect().top"));
    assert.ok(peek.win.getBounds().height > peek.win.bounds.height);
    if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'agenda.png'),
      (await peek.win.webContents.capturePage()).resize({width: 400}).toPNG());
  } finally {
    clearInterval(hold);
  }
  peek.win.emit('presence', false);
  await delay(440);
  assert.equal(prompts.active, null);
  assert.equal(nextReminderAt, priorReminder);
  assert.equal(snoozeUntil, priorSnooze);
  await petWindow.webContents.executeJavaScript("document.getElementById('pet-sprite-wrap').click()");
  assert.equal(activeAppView, 'log');
  await delay(800);
  assert.equal(BrowserWindow.getAllWindows().length, 2);
  assert.ok(
    await prompts.active.win.webContents.executeJavaScript("!!document.querySelector('.capture-issue')")
  );
  assert.ok(petWindow.getBounds().width > base.width);
  assert.equal(prompts.active.kind, 'manual');
  const pinned = prompts.active;
  const popupJS = (code) => pinned.win.webContents.executeJavaScript(code);
  assert.ok(await popupJS("document.getElementById('agenda').hidden"));
  await popupJS("document.getElementById('calendar-toggle').click()");
  await delay(350);
  assert.ok(await popupJS("!!document.querySelector('.pet-calendar-event')"));
  if (process.env.SHOTS)
    fs.writeFileSync(
      path.join(process.env.SHOTS, 'extras.png'),
      (await pinned.win.webContents.capturePage()).resize({ width: 400 }).toPNG()
    );
  await popupJS("document.getElementById('agenda-close').click()");
  await delay(220);
  assert.deepEqual(pinned.win.getBounds(), pinned.win.bounds);
  const contents = pinned.win.webContents;
  await js(railClick);
  await delay(150);
  assert.ok(prompts.active === pinned && pinned.win.webContents === contents && pinned.win.host === appWindow);
  assert.deepEqual(petWindow.getBounds(), base);
  console.log('PASS rail over Log Work and Review, same live pet picker, unchanged schedule');
  showNagWindow();
  assert.equal(prompts.active, pinned);
  await delay(180);
  assert.ok(await popupJS("!document.getElementById('snooze').hidden"));
  if (process.env.SHOTS) {
    const nag = await prompts.active.win.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.SHOTS, 'nag.png'), nag.resize({ width: 400 }).toPNG());
  }
  await prompts.active.win.webContents.executeJavaScript("document.getElementById('snooze').click()");
  await delay(300);
  assert.ok(!prompts.active);
  assert.deepEqual(petWindow.getBounds(), base);
  console.log('PASS review preserves main editor and pet shares reminder window');
  // The pet may retain macOS activation after the reminder is dismissed.
  appWindow.show();
  app.focus();
  appWindow.focus();
  appWindow.webContents.focus();
  assert.ok(await waitForRendererExpression('document.hasFocus()'), 'Log Work did not regain focus');
  const create = demoData.createIssue;
  let issues = 0,
    posts = 0;
  demoData.createIssue = (fields) => {
    issues++;
    return create(fields);
  };
  const run = writes.run;
  writes.run = async (kind, body) => {
    posts++;
    for (const key of Object.keys(payload)) assert.equal(body[key], payload[key]);
    if (posts === 1) throw Error('Simulated rejection');
    return { id: 'demo' };
  };
  await js("selectedProjectKey='APP';openCreateModal()");
  await js("newSummaryEl.value='Test retry';addTime.click()");
  await check('newEditor');
  await shot('new');
  await js('submitCreateIssue()');
  console.log(await js('createMsgEl.textContent'));
  assert.equal(store.issueTimeDrafts().length, 1);
  await loadViewForCapture('settings');
  await loadViewForCapture('log');
  assert.ok(await js("!$('#resume-entry').hidden"));
  await js("$('#resume-entry').click();newEditor.ready().then(()=>true)");
  assert.equal(await js('btnCreateSubmit.textContent'), 'Retry time only');
  await js('submitCreateIssue()');
  assert.equal(issues, 1);
  assert.equal(posts, 2);
  assert.equal(store.issueTimeDrafts().length, 0);
  writes.run = run;
  const originalCreate = demoRemote.createWorklog;
  let creates = 0;
  demoRemote.createWorklog = (body,hooks) => {
    creates++;
    originalCreate(body,hooks);
    throw Error('Simulated response lost after write');
  };
  await js("selectedProjectKey='APP';openCreateModal()");
  await js("newSummaryEl.value='Verify interrupted save';addTime.click();newEditor.set({date:'2024-01-06',start:'11:00',hours:1});newEditor.ready().then(()=>true)");
  await js('submitCreateIssue()');
  assert.equal(await js('btnCreateSubmit.textContent'), 'Recheck Tempo');
  assert.equal(store.getAttempts().length,1);
  await loadViewForCapture('settings');
  await js("showPage('Recovery')");
  await delay(200);
  assert.match(await js("$('#recovery-attempts').textContent"),/Recheck Tempo/);
  await loadViewForCapture('log');
  await js("$('#resume-entry').click()");
  await js('submitCreateIssue()');
  assert.equal(store.getAttempts().length,0);
  assert.equal(store.issueTimeDrafts().length,0);
  assert.equal(issues,2);
  assert.equal(creates,1);
  demoRemote.createWorklog = originalCreate;
  console.log('PASS recovered uncertain issue time without a second create');
  // Keep the clock fixture consistent with background reminder ticks.
  const getClock = store.getActiveClock;
  const clockFixture = {issueId:'10001', issueKey:'APP-101', startedAt:Date.now()-3600000};
  store.getActiveClock = () => clockFixture;
  try {
    await js("setActiveClockState(" + JSON.stringify(clockFixture) + ");openClockoutModal()");
    await js(`sessionEditor.set(TimeRules.clockProposal(
      new Date('2024-01-02T12:30:24'), new Date('2024-01-02T14:09:15')));
      sessionEditor.ready().then(()=>true)`);
    for (const [edge, target, start, seconds] of [
      ['14:00', '13:30', '12:30:00', 3600],
      ['12:30', '12:45', '12:45:00', 2700]
    ]) {
      await js("sessionEditor.trigger.click()");
      await delay(250);
      const x = await js(`(() => {
        const grid = document.querySelector('.tr-picker:popover-open .tg-grid');
        const block = grid.querySelector('.tg-selected:not([hidden])').getBoundingClientRect();
        const view = grid.getBoundingClientRect();
        if (block.top < view.top || block.bottom > view.bottom) throw Error('Timer edges offscreen');
        return Math.round(block.left + block.width / 2);
      })()`);
      if (edge === '14:00') await shot('clock-proposal');
      for (const type of ['mouseDown', 'mouseMove', 'mouseUp']) {
        const { y } = await gridPoint(type === 'mouseDown' ? edge : target);
        appWindow.webContents.sendInputEvent({ type, x, y, button:'left', clickCount:1,
          modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [] });
        await delay(70);
      }
      assert.ok(await js("!document.querySelector('.tr-picker:popover-open')"));
      assert.deepEqual(await js('sessionEditor.refresh()?.payload'),
        { ...payload, startTime:start, timeSpentSeconds:seconds });
    }
    console.log('PASS clock proposal visible and adjustable from both edges');
    await check('sessionEditor');
    await shot('clock');
    await js("setClockoutMode({ needsBreakReview: true })");
    assert.equal(await js('btnClockoutSubmit.textContent'), 'Stop & review');
    const checkFooter = async () => assert.ok(await js(`(()=>{
      const msg = clockoutMsgEl.getBoundingClientRect();
      const buttons = btnClockoutDiscard.parentElement.getBoundingClientRect();
      return msg.width >= buttons.width - 1 && msg.bottom <= buttons.top &&
        msg.height > 0 && buttons.bottom <= innerHeight;
    })()`), 'Clock-out guidance has its own row above all actions');
    await checkFooter();
    await shot('clock-break');
    await js(`clockoutMsgEl.textContent=clockoutError(new Error("Error invoking remote method 'clock:out': Error: Check possible breaks in Review time. Pause work first."))`);
    assert.equal(await js('clockoutMsgEl.textContent'),'Check possible breaks in Review time. Pause work first.');
    await checkFooter();
    console.log('PASS clock-out guidance and clean errors above actions');
  } finally {
    store.getActiveClock = getClock;
  }
  await loadViewForCapture('kanban');
  await shot('kanban');
  await checkRail(appWindow.webContents);
  await js('openWorklogModal(boardIssues[0])');
  await check('boardEditor');
  await shot('board');
  assert.deepEqual(await js('boardEditor.refresh()?.payload'), payload);
  await loadViewForCapture('timesheet');
  await shot('timesheet');
  await checkRail(appWindow.webContents);
  await js("document.querySelector('.ts-day-empty').click()");
  assert.ok(await js("!!document.querySelector('.ts-list-composer:modal')"));
  await shot('empty-day');
  await js("document.querySelector('.ts-list-composer .tr-trigger').click()");
  await delay(200);
  await shot('fill-gap');
  await js("document.querySelector('.tr-fill').click()");
  assert.ok(await js("!document.querySelector('.tr-picker:popover-open') && document.querySelector('.ts-list-composer .tr-trigger').textContent.includes('8h')"));
  await js("closeListComposer()");
  await js(
    "window.item={issueId:'10001',issueKey:'APP-101',startDate:'2024-01-02',startTime:'09:00',timeSpentSeconds:4500};openEditModal(item)"
  );
  await check('editEditor');
  await shot('edit');
  await js(
    "closeEditModal(); const original=WorklogEditor.bind; WorklogEditor.bind=opts=>window.currentEditor=original(opts);const placeholder=document.querySelector('.ts-day-header'); openListComposer(item.startDate,placeholder,placeholder,{cloneSource:item})"
  );
  await check('currentEditor');
  await js(
    "closeListComposer();openComposer({dayYmd:item.startDate,startSec:32400,endSec:36900,draftEl:placeholder.appendChild(document.createElement('div')),columnEl:placeholder});composerState.chosenIssue={id:item.issueId}"
  );
  await check('currentEditor');
  await js(
    "closeComposer();openListComposer(item.startDate,placeholder,placeholder,{calendarActivity:{title:'All day',start:'2024-01-02T00:00',end:'2024-01-03T00:00',allDay:true}})"
  );
  assert.equal(await js('currentEditor.trigger.textContent'), 'Choose time…');
  assert.ok(await js("listComposerState.el.querySelector('[data-act=log]').disabled"));
  await js('listComposerState.issuePicker.ready');
  await js("listComposerState.issuePicker.openProject({key:'OPS',name:'Operations'})");
  await js(
    "currentEditor.set({date:item.startDate,start:'09:30',hours:5});window.logAction=listComposerState.el.querySelector('[data-act=log]')"
  );
  await js('currentEditor.ready().then(()=>true)');
  assert.ok(await js("logAction.disabled && logAction.ariaDescription.includes('Select a Jira issue')"));
  await js("logAction.scrollIntoView({block:'nearest'})");
  await delay(140);
  const point = await js(
    '(()=>{const r=logAction.getBoundingClientRect();return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}})()'
  );

  appWindow.webContents.sendInputEvent({ type: 'mouseMove', ...point });
  await delay(310);

  assert.ok(
    await js(
      "document.querySelector('#button-help:popover-open')?.textContent.includes('Select a Jira issue')"
    )
  );
  await shot('disabled-help');
  await js("listComposerState.el.querySelector('.tempo-issue-picker-issue').click()");
  assert.ok(
    await js(
      "listComposerState.chosenIssue.key==='OPS-9' && !logAction.disabled && !logAction.ariaDescription.includes('Select a Jira issue')"
    )
  );
  await js("currentEditor.set({date:item.startDate,start:'09:30',hours:0})");
  await js('currentEditor.ready().then(()=>true)');
  assert.ok(await js("logAction.disabled && logAction.ariaDescription.includes('greater than zero')"));
  appWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await delay(80);
  assert.ok(await js("!document.querySelector('#button-help:popover-open')"));
  console.log('PASS disabled hover, issue selection and refreshed validation reason');
  console.log('PASS same normalized time across forms and one Jira issue after retry');
  await loadViewForCapture('settings');
  await shot('settings');
  await checkRail(appWindow.webContents);
  assert.ok(
    await js(
      "document.querySelector('.q-up:disabled')?.ariaDescription.includes('first') && document.querySelector('.q-down:disabled')?.ariaDescription.includes('last')"
    )
  );
  await js("showPage('Reminders')");
  await shot('reminders');
  await js("showPage('Connections')");
  assert.equal(await js("document.querySelectorAll('[data-settings]').length"), 5);
  await js("showPage('Recovery')");
  await delay(200);
  assert.ok(await js("$('#recovery-records').textContent.includes('Nothing to recover')"));
  await js("showPage('Connections')");
  await js("$('#preview-picker').click();$('#sample-picker button').click()");
  await delay(100);
  assert.ok(await js("$('#sample-result').textContent.includes('APP-101')"));
  const before = store.getSettings();
  await js(
    "$('#jiraToken').value='dummy';$('#jiraBaseUrl').value='https://test.invalid';checkConnection('jira')"
  );
  assert.equal(await js("$('#jiraToken').value"), 'dummy');
  assert.equal(store.getSettings().jiraBaseUrl, before.jiraBaseUrl);
  await js("$('#nagExpandSeconds').value='6';$('#maxDailyHours').value='7.5';$('#maxWeeklyHours').value='35.5';saveChanges()");
  assert.equal(store.getSettings().nagExpandSeconds, 6);
  assert.equal(store.getSettings().maxDailyHours, 7.5);
  assert.equal(store.getSettings().maxWeeklyHours, 35.5);
  console.log('PASS sample picker, unsaved connection fields and explicit Save');

  await loadViewForCapture('log');
  const logCount = demoData.listWorklogsForUser().length;
  const captureCount = store.getActivityCaptures().length;
  showNagWindow(true, 'manual', appWindow);
  await delay(500);
  const agendaJS = code => prompts.active.win.webContents.executeJavaScript(code);
  await agendaJS("document.getElementById('calendar-toggle').click()");
  await delay(400);
  const title = await agendaJS(`(() => {
    const button = document.querySelector('button.pet-calendar-event');
    const label = button.querySelector('.pet-calendar-title');
    const text = label.textContent;
    label.click();
    return text;
  })()`);
  await delay(500);
  assert.equal(await js('pendingCalendarDraft'), null);
  assert.equal(await agendaJS("document.querySelector('#event-title').textContent"), title);
  assert.match(await agendaJS("document.querySelector('#issues .capture-issue')?.textContent"), /APP-101/);
  const agendaShot = async name => {
    if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'),
      (await prompts.active.win.webContents.capturePage()).resize({ width: 400 }).toPNG());
  };
  await agendaShot('matches');
  await agendaJS("document.querySelector('#search').value='API-42';document.querySelector('#search').dispatchEvent(new Event('input'))");
  assert.match(await agendaJS("document.querySelector('#issues .capture-issue').textContent"), /API-42/);
  await agendaJS("document.querySelector('#event-back').click()");
  assert.ok(await agendaJS("!document.querySelector('#agenda').hidden"));
  await agendaJS("document.querySelector('.pet-calendar-event').click()");
  await delay(250);
  await agendaJS("document.querySelector('#issues .capture-issue').click()");
  await delay(400);
  await agendaShot('chosen-match');
  assert.equal(demoData.listWorklogsForUser().length, logCount);
  assert.equal(store.getActivityCaptures().length, captureCount);
  assert.equal(await js('pendingCalendarDraft'), null);
  await agendaJS("document.querySelector('#more').click()");
  await delay(320);
  await agendaJS("document.querySelector('#event-draft').click()");
  await delay(550);
  assert.equal(prompts.active, null);
  assert.equal(await js('activeCalendarDraft?.title'), title);
  assert.equal(await js('selected?.key'), 'APP-101');
  assert.equal(demoData.listWorklogsForUser().length, logCount);
  assert.equal(store.getActivityCaptures().length, captureCount);
  console.log('PASS popup Jira suggestions, search, return and explicit preselected draft');

  showNagWindow(true, 'manual', appWindow);
  await delay(500);
  await agendaJS("document.getElementById('calendar-toggle').click()");
  await delay(350);
  await agendaJS("document.querySelectorAll('.pet-calendar-event')[1].click()");
  await delay(300);
  assert.match(await agendaJS("document.querySelector('.capture-issue').textContent"), /API-42/);
  await agendaJS("document.querySelector('.capture-issue').click()");
  assert.equal(store.getActivityCaptures().length, captureCount);
  await agendaJS("document.querySelector('#event-checkin').click()");
  await delay(300);
  assert.equal(prompts.active, null);
  assert.equal(store.getActivityCaptures().length, captureCount + 1);
  assert.equal(store.getActivityCaptures().at(-1).issueKey, 'API-42');
  assert.equal(demoData.listWorklogsForUser().length, logCount);
  assert.equal(await js('activeCalendarDraft?.title'), title);
  console.log('PASS explicit check-in preserves the open draft and creates no worklog');
  showNagWindow(true, 'manual', appWindow);
  await delay(450);
  await agendaJS("document.querySelector('#calendar-toggle').click()");
  await delay(400);
  await agendaJS("document.querySelector('.pet-calendar-event').click()");
  await delay(350);
  await agendaJS("document.querySelector('.capture-issue').click()");
  await delay(400);
  assert.ok(await agendaJS("document.querySelector('#event-log').disabled"));
  await agendaJS("document.querySelector('#event-range .tr-trigger').click()");
  await delay(350);
  await agendaShot('calendar-picker');
  assert.ok(await agendaJS("!!document.querySelector('.tr-picker:popover-open')"));
  await agendaJS(`(() => {
    const tick = time => [...document.querySelectorAll('.tg-tick')].find(el => el.textContent === time);
    tick('15:00').click();
    tick('15:30').click();
  })()`);
  await delay(350);
  await agendaShot('calendar-ready');
  assert.ok(await agendaJS("!document.querySelector('#event-log').disabled && !document.querySelector('.tr-picker:popover-open')"));
  assert.equal(demoData.listWorklogsForUser().length, logCount);
  await agendaJS("document.querySelector('#event-log').click();document.querySelector('#event-log').click()");
  await delay(900);
  if (prompts.active) {
    await agendaShot('calendar-error');
    throw Error(await agendaJS("document.body.innerText"));
  }
  const saved = demoData.listWorklogsForUser();
  assert.equal(saved.length, logCount + 1);
  assert.ok(saved.some(log => log.startTime === '15:00:00' && log.timeSpentSeconds === 1800 &&
    log.description === title && String(log.issue.id) === '10001'));
  assert.ok(store.getCalendarConversions().some(link => link.sourceId === 'demo-calendar-app-101'));
  assert.equal(store.getActivityCaptures().length, captureCount + 1);
  assert.equal(await js('activeCalendarDraft?.title'), title);
  console.log('PASS popup logs only the selected time once, preserves the editor and links the event');

  const list = demoData.listWorklogsForUser;
  const resolve = demoData.getIssuesFullByIds;
  const clock = await js(`window.api.startClock({ issueId:'10001', issueKey:'APP-101',
    issueSummary:'Offline test', projectKey:'APP' })`);
  try {
    demoData.listWorklogsForUser = () => { throw Error('Tempo offline'); };
    demoData.getIssuesFullByIds = () => { throw Error('Jira offline'); };
    await js(`setActiveClockState(${JSON.stringify(clock)}); openClockoutModal();
      sessionEditor.set(${JSON.stringify(interval)}); sessionEditor.ready().then(()=>true)`);
    assert.ok(await waitForRendererExpression(
      "btnClockoutSubmit.textContent === 'Stop & review' && !btnClockoutSubmit.disabled"));
    assert.ok(await js("clockoutMsgEl.textContent.includes('Tempo unavailable')"));
    const retryTempo = async () => {
      demoData.listWorklogsForUser = list;
      await js(`document.querySelector('#session-time .available-time button:last-child').click();
        sessionEditor.ready().then(()=>true)`);
      assert.ok(await waitForRendererExpression(
        "!btnClockoutSubmit.disabled && !clockoutMsgEl.textContent.includes('Tempo unavailable')"));
      assert.deepEqual(await js('sessionEditor.refresh()?.payload'), payload);
    };
    const loseTempo = async () => {
      demoData.listWorklogsForUser = () => { throw Error('Tempo offline'); };
      await js('sessionEditor.invalidate(); sessionEditor.refresh(); sessionEditor.ready().then(()=>true)');
      assert.ok(await waitForRendererExpression("clockoutMsgEl.textContent.includes('Tempo unavailable')"));
    };
    await retryTempo();
    assert.ok(await js("btnClockoutSubmit.textContent === 'Log to Tempo' && !clockoutMsgEl.textContent"));
    assert.equal(store.getActiveClock().startedAt, clock.startedAt);
    // Jira is still offline. A second Tempo outage must not erase that warning.
    await js('submitClockout()');
    assert.ok(await js("clockoutMsgEl.textContent.includes('Jira unavailable')"));
    await loseTempo();
    await retryTempo();
    assert.ok(await js("btnClockoutSubmit.textContent === 'Stop & review' && clockoutMsgEl.textContent.includes('Jira unavailable')"));
    await js('setClockoutMode({ needsBreakReview: true })');
    await loseTempo();
    await retryTempo();
    assert.ok(await js("btnClockoutSubmit.textContent === 'Stop & review' && clockoutMsgEl.textContent.includes('Possible break')"));
    console.log('PASS Retry restores direct logging and preserves independent Jira and break warnings');
    await loseTempo();
    await js('submitClockout()');
    assert.equal(store.getActiveClock(), null);
    assert.ok(reviewView);
    const row = store.getCheckpointReviewRows().find(r => r.timerStartedAt === clock.startedAt);
    assert.equal(row.state, 'pending');
    assert.equal(row.needsVerification, true);
    assert.equal(row.issueKey, 'APP-101');
    assert.equal(row.startTime, interval.start);
    assert.equal(row.approvedPayload, undefined);
  } finally {
    demoData.listWorklogsForUser = list;
    demoData.getIssuesFullByIds = resolve;
  }
  assert.equal(list().length, saved.length);
  console.log('PASS offline Clock out opens Review with a local draft and no Tempo write');
}
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const entry = main.indexOf('  if (PREVIEW_FORMS) {');
const end = main.indexOf('    return;', entry);
if (entry < 0 || end < 0 || !main.slice(entry, end).includes('showLogWindow();'))
  throw Error('Missing forms preview.');
fs.writeFileSync(
  path.join(tmp, 'main.js'),
  "process.on('uncaughtException',error=>{console.error(error);process.exit(1)});process.on('unhandledRejection',error=>{console.error(error);process.exit(1)});\n" +
    main.slice(0, end) +
    '(' +
    drive.toString() +
    ')().then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});\n  }\n});'
);
const result = spawnSync(require('electron'), [path.join(tmp, 'main.js'), '--preview-forms', ...process.argv.slice(2)], {
  env: process.env,
  stdio: 'inherit',
  killSignal: 'SIGKILL',
  timeout: 90000
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
