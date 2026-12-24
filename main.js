'use strict';
const operations = { creatingIssue: false, updatingCredentials: false, checkpointReviewBusy: false, mcpStagingBusy: false };
const path = require('path');
const fs = require('fs');
const {
  app,
  BrowserWindow, WebContentsView,
  Tray,
  Menu,
  ipcMain,
  nativeImage,
  Notification,
  screen,
  shell,
  globalShortcut,
  powerMonitor,
  nativeTheme,
  systemPreferences,
  dialog
} = require('electron');

const PREVIEW_FORMS = process.argv.includes('--preview-forms');
if (PREVIEW_FORMS) process.env.WORKLOG_BUDDY_DEMO = '1';
const PREVIEW_REVIEW = process.argv.includes('--preview-review');
if (PREVIEW_REVIEW) process.env.WORKLOG_BUDDY_DEMO = '1';
const PREVIEW_NAG = process.argv.includes('--preview-nag');
if (PREVIEW_NAG) process.env.WORKLOG_BUDDY_DEMO = '1';
const CAPTURE_DEMO_SCREENSHOTS = process.argv.includes('--capture-demo-screenshots');
if (CAPTURE_DEMO_SCREENSHOTS) process.env.WORKLOG_BUDDY_DEMO = '1';
const forcedDemo = process.env.WORKLOG_BUDDY_DEMO === "1";

// Pin both development and packaged builds to the existing Worklog Buddy data
// directory before electron-store or keytar are initialized. This prevents a
// product-name/version change from silently starting with a second profile.
const { resolveStableUserDataPath } = require('./src/userDataMigration');
const captureProfile = (CAPTURE_DEMO_SCREENSHOTS || PREVIEW_NAG || PREVIEW_REVIEW || forcedDemo)
  ? fs.mkdtempSync(path.join(app.getPath('temp'), 'worklog-buddy-demo-'))
  : '';
app.setPath(
  'userData',
  PREVIEW_FORMS ? fs.mkdtempSync(path.join(app.getPath('temp'),'worklog-buddy-forms-')) : captureProfile
    ? path.resolve(captureProfile)
    : resolveStableUserDataPath(app.getPath('appData'))
);

// Single-instance lock so only one tray app runs.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const store = require('./src/store');
const petAppearance = require('./src/petAppearance').createPetAppearance(app.getPath('userData'), bytes => nativeImage.createFromBuffer(bytes));
const jira = require('./src/jira');
const tempo = require('./src/tempo');
const calendar = require('./src/calendar');
const demoData = require('./src/demoData');
const configViews = require('./src/configViews');
const issueDiscoveryService = require('./src/issueDiscoveryService');
const stagedDraftService = require('./src/stagedDraftService');
const dailyReview = require('./src/dailyReview');
const unifiedReview = require('./src/unifiedReview');
const { startMcpHttpServer } = require('./src/mcpServer');
const { openExternalSafe } = require('./src/safeOpenExternal');
const { parseTempoTrayUrl } = require('./src/deepLinks');
const { createAppWindow } = require('./src/windowFactory');
const { clampBounds, getAnchoredNagBounds, besideMascot } = require('./src/petPosition');
const reminderPolicy = require('./src/reminderPolicy');
// The app icon and tiny menu-bar mascot have different visual needs. Electron's
// runtime image loader uses the PNG; the generated .icns is reserved for the
// packaged macOS bundle.
const APP_ICON_PATH = path.join(__dirname, 'build', 'tempo-icon.png');
const TRAY_ICON_PATH = path.join(__dirname, 'tempobot.png');

let tray = null;
let appWindow = null;
let petWindow = null;
let reviewView = null;
let activeAppView = '';
const {allowed: topicAllowed}=require('./src/activityCaptures');
const {PromptController, choices, scope, registerChoices} = require('./src/promptController');
const {discover} = require('./src/promptDiscovery');
let lastCheckIn = null;
let reminderTimer = null;
let snoozeUntil = 0;
let dailyCompletionSnoozeUntil = 0;
let nextReminderAt = 0;       // wall-clock ms of the next scheduled reminder (0 if none)
let systemSuspended = false;  // true while the OS is sleeping / screen locked
let systemIdle = false;       // true while user idle beyond threshold
let todayLoggedSeconds = 0;    // cached worklog total for today
let lastTodayFetchAt = 0;      // last successful refresh ts (ms)
let lastTodayAttemptAt = 0;    // last refresh attempt ts (ms) — used to throttle retries
let lastTodayYmd = '';         // YYYY-MM-DD the cache belongs to
let tickTimer = null;          // 1s interval for tray title + renderer ticks
let issueListCache = null;     // shared Jira issue picker cache across windows
const issueListInflight = new Map();
let mcpHttpServer = null;

const TODAY_REFETCH_MS = 5 * 60 * 1000;
const TRAY_CLOCK_LABEL_MAX_CHARS = 46;
const SNOOZE_INCREMENT_MS = 15 * 60 * 1000;
const CUSTOM_PROTOCOL = 'worklogbuddy';
const PRELOAD_PATH = path.join(__dirname, 'preload.js');
const LEGACY_PET_WINDOW_SIZE = { width: 190, height: 245 };
const PET_WINDOW_SIZE = { width: 340, height: 470 };
const PET_SPRITE_BOUNDS = { width: 160, height: 202, right: 15, bottom: 0 };
const NAG_WINDOW_SIZE = { width: 384, height: 388 };
const APP_VIEWS = {
  log: {
    file: 'index.html',
    title: 'Worklog Buddy — Log Work',
    minWidth: 760,
    minHeight: 560
  },
  timesheet: {
    file: 'timesheet.html',
    title: 'Worklog Buddy — Timesheet',
    minWidth: 920,
    minHeight: 620
  },
  kanban: {
    file: 'kanban.html',
    title: 'Worklog Buddy — Kanban Board',
    minWidth: 920,
    minHeight: 620
  },
  settings: {
    file: 'settings.html',
    title: 'Worklog Buddy — Settings',
    minWidth: 780,
    minHeight: 620
  }
};

let shortcutStatus = { enabled: false, actions: {} };
let registeredShortcutAccelerators = new Set();
const pendingDeepLinks = [];

function openExternal(url) {
  return openExternalSafe(shell, url, store.getSettings());
}

function makeWindow(options = {}) {
  return createAppWindow(BrowserWindow, options, {
    preloadPath: PRELOAD_PATH,
    rendererSandboxEnabled: store.getSettings().rendererSandboxEnabled,
    openExternal
  });
}

function invalidateIssueListCache() {
  issueListCache = null;
  issueListInflight.clear();
}

function isDemoMode() {
  return demoData.isDemoMode(store.getSettings());
}

function getSettingsForRenderer() {
  return configViews.operationalSettings(store.getSettings());
}

function exitFullscreenThen(win, action) {
  if (!win || win.isDestroyed()) return;
  const isFullScreen = !!(win.isFullScreen && win.isFullScreen());
  const isSimpleFullScreen = !!(win.isSimpleFullScreen && win.isSimpleFullScreen());
  if (isFullScreen || isSimpleFullScreen) {
    let done = false;
    const runAfterFullscreen = () => {
      if (done) return;
      done = true;
      win.removeListener('leave-full-screen', runAfterFullscreen);
      if (!win.isDestroyed()) action();
    };
    win.once('leave-full-screen', runAfterFullscreen);
    if (isSimpleFullScreen && win.setSimpleFullScreen) win.setSimpleFullScreen(false);
    if (isFullScreen) win.setFullScreen(false);
    setTimeout(runAfterFullscreen, 1200);
    return;
  }
  action();
}

function hideWindowSafely(win) {
  exitFullscreenThen(win, () => {
    if (!win.isDestroyed()) win.hide();
  });
}

function applyNativeTheme() {
  const pref = store.getSettings().themePreference;
  nativeTheme.themeSource = ['light', 'dark', 'system'].includes(pref) ? pref : 'system';
}

// On macOS we act as an accessory app (no dock icon). Setting this BEFORE
// `whenReady` is the only reliable way to prevent the dock icon from appearing
// and bouncing at launch. `app.dock.hide()` alone races with startup.
if (process.platform === 'darwin') {
  // Equivalent to LSUIElement=1 in the bundled Info.plist.
  app.setActivationPolicy('accessory');
}

// ------------------------------------------------------------------
// Tray
// ------------------------------------------------------------------

function buildTrayImage() {
  // Load the tempobot mascot and downscale to menu-bar / tray size.
  // Non-template so the mascot keeps its color on macOS (template images
  // are forced monochrome by the system).
  const size = process.platform === 'darwin' ? 18 : 22;
  const img = nativeImage
    .createFromPath(TRAY_ICON_PATH)
    .resize({ width: size, height: size, quality: 'best' });
  if (process.platform === 'darwin') img.setTemplateImage(false);
  return img;
}

function createTray() {
  tray = new Tray(buildTrayImage());
  tray.setToolTip('Worklog Buddy — log work to Jira/Tempo');

  if (process.platform === 'darwin') {
    // Initial placeholder; the ticker overwrites this with countdown + day status.
    tray.setTitle(' Tempo');
    tray.setIgnoreDoubleClickEvents(true);
    // IMPORTANT: do NOT call setContextMenu() on macOS — doing so makes
    // left-click open the menu instead of firing `click`. We pop the menu
    // manually on right-click below.
    tray.on('click', (_event, _bounds) => {
      console.log('[tray] left-click');
      toggleLogWindow();
    });
    tray.on('right-click', () => {
      console.log('[tray] right-click');
      tray.popUpContextMenu(buildContextMenu());
    });
  } else {
    // Windows/Linux: attach a persistent context menu for right-click, and
    // toggle the popover on left-click/double-click.
    tray.setContextMenu(buildContextMenu());
    tray.on('click', () => toggleLogWindow());
    tray.on('double-click', () => toggleLogWindow());
  }
}

function buildContextMenu() {
  const s = store.getSettings();
  const activeClock = store.getActiveClock();
  const template = [{ label: 'Check in now', click: () => showNagWindow(true) }];
  if (lastCheckIn && lastCheckIn.scope===prompts.context()) {
    template.push({ label: 'Saved locally · ' + lastCheckIn.key, enabled:false });
  }
  template.push(...timelineMenu(), { label: progressLabel(), enabled: false }, {type:'separator'});
  template.push(
    activeClock
      ? {
          label: `Clock Out${activeClock.issueKey ? ` (${activeClock.issueKey})` : ''}…`,
          click: () => showLogWindow({ clockAction: 'clock-out' })
        }
      : {
          label: 'Clock In…',
          click: () => showLogWindow({ clockAction: 'clock-in' })
        },
    { label: 'Log Work…', click: () => showLogWindow(true) },
    { label: 'Timesheet…', click: () => showTimesheetWindow() },
    { label: 'Review time (' + reviewProgress().count + ')…', click: () => showCheckpointReview() },
    { label: 'Kanban Board…', click: () => showKanbanWindow() },
    { type: 'separator' },
    {
      label: 'Reminders',
      submenu: [
        {
          label: s.remindersEnabled ? 'Pause Reminders' : 'Resume Reminders',
          click: () => {
            const next = !s.remindersEnabled;
            console.log(`[reminder] toggle via tray menu — remindersEnabled=${next}`);
            if (!next) dismissNag();
            store.setSettings({ remindersEnabled: next });
            scheduleReminder();
            rebuildContextMenu();
          }
        },
        { label: getSmartSnoozeLabel(), click: () => snoozeSmart() },
        { label: 'Snooze until next working day', click: () => snoozeUntilTomorrow() },
        { type: 'separator' },
        {
          label: 'Test Reminder Now',
          click: () => {
            console.log('[reminder] manual test fire from tray menu');
            // Bypass the snooze gate so the user can always validate.
            showNagWindow(true);
          }
        }
      ]
    },
    { label: 'Settings…', click: () => showSettingsWindow() },
    {
      label: petWindow && !petWindow.isDestroyed() && petWindow.isVisible()
        ? 'Hide pet'
        : 'Show pet',
      click: () => togglePetWindow()
    },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } }
  );
  return Menu.buildFromTemplate(template);
}

function rebuildContextMenu() {
  // The preview menu stays separate from normal tray commands.
  if (PREVIEW_NAG && tray) { updatePreviewTray(); return; }
  if (process.platform !== 'darwin' && tray) {
    tray.setContextMenu(buildContextMenu());
  }
}

// ------------------------------------------------------------------
// Windows
// ------------------------------------------------------------------

function createAppShellWindow() {
  const savedSize = store.getSettings().logWindowSize || {};
  const width = Math.max(1040, Number(savedSize.width) || 1100);
  const height = Math.max(640, Number(savedSize.height) || 720);
  appWindow = makeWindow({
    width,
    height,
    minWidth: 760,
    minHeight: 560,
    show: false,
    frame: true,
    resizable: true,
    movable: true,
    skipTaskbar: false,
    alwaysOnTop: false,
    fullscreenable: true,
    title: 'Worklog Buddy',
    icon: APP_ICON_PATH
  });
  appWindow.setMenuBarVisibility(false);
  appWindow.on('hide', releaseRailPrompt);
  appWindow.on('minimize', releaseRailPrompt);
  let sizeSaveTimer = null;
  appWindow.on('resize', () => {
    if (sizeSaveTimer) clearTimeout(sizeSaveTimer);
    sizeSaveTimer = setTimeout(() => {
      try {
        const [w, h] = appWindow.getSize();
        store.setSettings({ logWindowSize: { width:w, height:h } });
      } catch (_) { /* ignore */ }
    }, 300);
  });
  appWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      hideWindowSafely(appWindow);
    }
  });
  appWindow.on('closed', () => {
    closeReview();
    appWindow = null;
    activeAppView = '';
  });
}

function createInitialAppWindow() {
  if (!appWindow || appWindow.isDestroyed()) createAppShellWindow();
  if (!activeAppView) loadAppView('log', { show: false });
}

function getPetWindowBounds() {
  const saved = store.getSettings().petPosition || {};
  const hasSavedPosition = Number.isFinite(Number(saved.x)) && Number.isFinite(Number(saved.y));
  const display = hasSavedPosition
    ? screen.getDisplayNearestPoint({ x: Number(saved.x), y: Number(saved.y) })
    : screen.getPrimaryDisplay();
  const workArea = display.workArea;
  const savedWindowWidth = Number(saved.windowWidth) || LEGACY_PET_WINDOW_SIZE.width;
  const savedWindowHeight = Number(saved.windowHeight) || LEGACY_PET_WINDOW_SIZE.height;
  const preferred = hasSavedPosition
    ? {
        // Preserve Tempo's bottom-right visual anchor while migrating the
        // original compact window to the larger calendar panel.
        x: Number(saved.x) + savedWindowWidth - PET_WINDOW_SIZE.width,
        y: Number(saved.y) + savedWindowHeight - PET_WINDOW_SIZE.height,
        ...PET_WINDOW_SIZE
      }
    : {
        x: workArea.x + workArea.width - PET_WINDOW_SIZE.width - 24,
        y: workArea.y + workArea.height - PET_WINDOW_SIZE.height - 24,
        ...PET_WINDOW_SIZE
      };
  return clampBounds(preferred, workArea);
}

function createPetWindow() {
  if (petWindow && !petWindow.isDestroyed()) return petWindow;
  const bounds = getPetWindowBounds();
  petWindow = makeWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    title: 'Desktop Pet',
    icon: APP_ICON_PATH
  });
  petWindow.setMenuBarVisibility(false);
  try { petWindow.setAlwaysOnTop(true, 'floating'); } catch (_) { /* ignore */ }
  // Let clicks pass through the transparent parts of the pet window until the
  // renderer reports that the pointer is actually over Tempo or her controls.
  try { petWindow.setIgnoreMouseEvents(true, { forward: true }); } catch (_) { /* ignore */ }
  if (typeof petWindow.setVisibleOnAllWorkspaces === 'function') {
    try { petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (_) { /* ignore */ }
  }

  let positionSaveTimer = null;
  petWindow.on('move', () => {
    if (positionSaveTimer) clearTimeout(positionSaveTimer);
    positionSaveTimer = setTimeout(() => {
      if (!petWindow || petWindow.isDestroyed()) return;
      const { x, y } = prompts.active?.win.base || petWindow.getBounds();
      store.setSettings({
        petPosition: {
          x,
          y,
          windowWidth: PET_WINDOW_SIZE.width,
          windowHeight: PET_WINDOW_SIZE.height
        }
      });
    }, 180);
  });
  petWindow.on('close', (event) => {
    if (app.isQuitting) return;
    event.preventDefault();
    dismissPetWindow();
  });
  petWindow.on('closed', () => {
    petWindow = null;
  });
  petWindow.loadFile(path.join(__dirname, 'renderer', 'pet.html'));
  return petWindow;
}

function showPetWindow() {
  if (prompts.active?.win.base) return;
  const reopen = !!prompts.active && prompts.active.win.host !== appWindow;
  if (reopen) dismissNag();
  const win = createPetWindow();
  const bounds = getPetWindowBounds();
  try { win.setBounds(bounds, false); } catch (_) { /* ignore */ }
  win.showInactive();
  if (reopen) showNagWindow();
  store.setSettings({ petVisible: true });
  rebuildContextMenu();
}

function dismissPetWindow() {
  const reopen = !!prompts.active?.win.base;
  if (reopen) dismissNag();
  if (petWindow && !petWindow.isDestroyed()) petWindow.hide();
  store.setSettings({ petVisible: false });
  if (reopen) showNagWindow();
  rebuildContextMenu();
}

function togglePetWindow() {
  if (petWindow && !petWindow.isDestroyed() && petWindow.isVisible()) dismissPetWindow();
  else showPetWindow();
}

function getNagAnchorBounds() {
  if (!petWindow || petWindow.isDestroyed() || !petWindow.isVisible()) {
    const anchor = process.platform === 'linux' ? null : tray?.getBounds?.();
    if (anchor?.width && anchor?.height) return anchor;
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    return {x:area.x+area.width-1, y:area.y+area.height-1, width:1, height:1};
  }
  const bounds = petWindow && !petWindow.isDestroyed()
    ? (prompts.active?.win.base || petWindow.getBounds())
    : getPetWindowBounds();
  return {
    x: bounds.x + bounds.width - PET_SPRITE_BOUNDS.right - PET_SPRITE_BOUNDS.width,
    y: bounds.y + bounds.height - PET_SPRITE_BOUNDS.bottom - PET_SPRITE_BOUNDS.height,
    width: PET_SPRITE_BOUNDS.width,
    height: PET_SPRITE_BOUNDS.height
  };
}

function positionNagWindowNearTempo(win) {
  const petBounds = getNagAnchorBounds();
  const display = screen.getDisplayMatching(petBounds);
  const place = petWindow?.isVisible() ? besideMascot : getAnchoredNagBounds;
  const anchored = place(petBounds, display.workArea, nagSize());
  const { corner, ...bounds } = anchored;
  win.setBounds(bounds, false);
  console.log(`[nag] anchored to Tempo at ${corner}`);
}

function nagSize() {
  return { width: Math.max(NAG_WINDOW_SIZE.width, Number(store.getSettings().nagWindowSize?.width) || 0),
      height: Math.max(NAG_WINDOW_SIZE.height, Number(store.getSettings().nagWindowSize?.height) || 0) };
}

function releaseRailPrompt() {
  const p = prompts.active;
  if (!p || p.win.host !== appWindow) return;
  // A reminder must stay reachable even if the main window is hidden.
  dismissNag();
  if (p.kind === 'reminder' && !app.isQuitting) showNagWindow();
}

function sendToAppWindow(channel, payload) {
  if (!appWindow || appWindow.isDestroyed()) return;
  const send = () => {
    if (!appWindow || appWindow.isDestroyed()) return;
    appWindow.webContents.send(channel, payload);
  };
  if (appWindow.webContents.isLoading()) {
    appWindow.webContents.once('did-finish-load', send);
  } else {
    send();
  }
}

function sendToLogWindow(channel, payload) {
  if (activeAppView !== 'log') return;
  sendToAppWindow(channel, payload);
}

function showLoadedAppWindow() {
  if (!appWindow || appWindow.isDestroyed()) return;
  // On macOS accessory apps, app.focus({ steal: true }) is needed for the
  // window to actually come to the front and accept keyboard input.
  if (process.platform === 'darwin') app.focus({ steal: true });
  appWindow.show();
  appWindow.focus();
}

function loadAppView(view, options = {}) {
  if (reviewView && operations.checkpointReviewBusy) return showLoadedAppWindow();
  closeReview();
  const cfg = APP_VIEWS[view] || APP_VIEWS.log;
  if (!appWindow || appWindow.isDestroyed()) createAppShellWindow();
  try {
    appWindow.setMinimumSize(cfg.minWidth || 760, cfg.minHeight || 560);
    const [w, h] = appWindow.getSize();
    if (w < cfg.minWidth || h < cfg.minHeight) {
      appWindow.setSize(Math.max(w, cfg.minWidth), Math.max(h, cfg.minHeight), false);
    }
    appWindow.setTitle(cfg.title);
  } catch (_) { /* ignore */ }

  if (activeAppView !== view) {
    activeAppView = view;
    appWindow.loadFile(path.join(__dirname, 'renderer', cfg.file));
  }

  if (options.show !== false) showLoadedAppWindow();

  if (view === 'log') {
    if (options.focusComposer) sendToAppWindow('focus-composer');
    if (options.clockAction) sendToAppWindow('tray-clock-action', options.clockAction);
    else sendToAppWindow('tray-clock-action', 'clear');
    if (options.deepLink) sendToAppWindow('deep-link', options.deepLink);
  }
}

function showLogWindow(options = false) {
  const opts = (typeof options === 'object' && options !== null)
    ? options
    : { focusComposer: !!options };
  loadAppView('log', opts);
}

function showTimesheetWindow() {
  loadAppView('timesheet');
}

function embeddedView() {
  const view = new WebContentsView({webPreferences:{
    preload: PRELOAD_PATH, sandbox: true, nodeIntegration: false, contextIsolation: true
  }});
  view.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  view.webContents.on('will-navigate', event => event.preventDefault());
  return view;
}
function resizeReview() {
  const [width,height] = appWindow.getContentSize();
  reviewView.setBounds({x:0,y:0,width,height});
}
function closeReview() {
  if (!reviewView) return;
  const view = reviewView;
  reviewView = null;
  if (appWindow && !appWindow.isDestroyed()) {
    appWindow.off('resize', resizeReview);
    appWindow.contentView.removeChildView(view);
    appWindow.setMinimumSize(...view.previousMinimum);
    appWindow.webContents.focus();
  }
  if (!view.webContents.isDestroyed()) view.webContents.close();
}
function showCheckpointReview() {
  if (isNagVisible()) { dismissNag(); scheduleReminder(); }
  createInitialAppWindow();
  if (!reviewView) {
    const view = reviewView = embeddedView();
    view.previousMinimum = appWindow.getMinimumSize();
    appWindow.setMinimumSize(850,600);
    const [w,h] = appWindow.getSize();
    if (w<850 || h<600) appWindow.setSize(Math.max(w,850),Math.max(h,600));
    appWindow.contentView.addChildView(view);
    appWindow.on('resize', resizeReview);
    resizeReview();
    view.webContents.loadFile(path.join(__dirname,'renderer','checkpointReview.html'))
      .catch(() => { if (reviewView === view) closeReview(); });
  }
  showLoadedAppWindow();
  reviewView.webContents.focus();
}

function showKanbanWindow() {
  loadAppView('kanban');
}

function showSettingsWindow() {
  loadAppView('settings');
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForLoad(win) {
  if (!win || win.isDestroyed() || !win.webContents.isLoading()) return Promise.resolve();
  return new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
}

async function waitForRendererExpression(expression, timeoutMs = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const ok = await appWindow.webContents.executeJavaScript(`Boolean(${expression})`);
      if (ok) return true;
    } catch (_) {
      // The renderer may still be navigating.
    }
    await delay(100);
  }
  return false;
}

async function loadViewForCapture(view) {
  const previous = activeAppView;
  loadAppView(view, { show: false });
  if (previous !== view || appWindow.webContents.isLoading()) await waitForLoad(appWindow);
  appWindow.show();
  appWindow.focus();
  await delay(900);
}

async function saveWindowScreenshot(win, outputDir, fileName) {
  await delay(250);
  const image = await win.webContents.capturePage();
  const filePath = path.join(outputDir, fileName);
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(filePath, image.toPNG());
  console.log(`[screenshots] wrote ${filePath}`);
}

async function saveCurrentScreenshot(outputDir, fileName) {
  return saveWindowScreenshot(appWindow, outputDir, fileName);
}

async function captureDemoScreenshots() {
  const outputDir = String(process.env.WORKLOG_BUDDY_SCREENSHOT_DIR || '').trim()
    ? path.resolve(process.env.WORKLOG_BUDDY_SCREENSHOT_DIR)
    : path.join(__dirname, 'docs', 'screenshots');
  createAppShellWindow();
  appWindow.setSize(1280, 820, false);
  await refreshTodayLogged();

  await loadViewForCapture('settings');
  await waitForRendererExpression('document.querySelector("#demoMode")');
  await saveCurrentScreenshot(outputDir, 'settings-demo.png');

  createPetWindow();
  await waitForLoad(petWindow);
  petWindow.showInactive();
  const sample = showNagWindow(false, 'manual');
  await waitForLoad(sample.win);
  await delay(300);
  await saveWindowScreenshot(petWindow, outputDir, 'tempo-pet-demo.png');
  dismissNag();
  petWindow.hide();

  await loadViewForCapture('log');
  await waitForRendererExpression('document.querySelector(".calendar-issue-suggestion")');
  await appWindow.webContents.executeJavaScript(`
    (() => {
      document.querySelector('.calendar-issue-suggestion')?.click();
    })();
  `);
  await waitForRendererExpression(
    'document.querySelector("#composer").style.display !== "none"'
      + ' && document.querySelector("#description").value.includes("APP-101")'
  );
  await appWindow.webContents.executeJavaScript(`
    (() => {
    const desc = document.querySelector('#description');
    if (desc) desc.value = 'Reviewed onboarding checklist and updated acceptance notes.';
    })();
  `);
  await delay(500);
  await saveCurrentScreenshot(outputDir, 'log-work-demo.png');

  await appWindow.webContents.executeJavaScript(`
    (() => {
    const btn = document.querySelector('#btn-new-issue');
    if (btn) btn.click();
    })();
  `);
  await waitForRendererExpression('document.querySelector("#create-modal:not([hidden])")');
  await appWindow.webContents.executeJavaScript(`
    (() => {
    const summary = document.querySelector('#new-summary');
    const desc = document.querySelector('#new-description');
    const hours = document.querySelector('#new-hours');
    const worklog = document.querySelector('#new-worklog-desc');
    if (summary) summary.value = 'Draft demo-mode onboarding notes';
    if (desc) desc.value = 'Capture the guide screenshots and verify the main workflows.';
    if (hours) hours.value = '0.5';
    if (worklog) worklog.value = 'Prepared the demo issue for the user guide.';
    })();
  `);
  await delay(300);
  await saveCurrentScreenshot(outputDir, 'create-issue-demo.png');
  await appWindow.webContents.executeJavaScript(`
    (() => {
    const close = document.querySelector('#btn-create-close');
    if (close) close.click();
    })();
  `);
  await delay(300);

  await appWindow.webContents.executeJavaScript(`
    (() => {
    const clock = document.querySelector('#btn-clockin');
    if (clock) clock.click();
    })();
  `);
  await waitForRendererExpression('document.querySelector("#clock-bar:not([hidden])")');
  await appWindow.webContents.executeJavaScript(`
    (() => {
    const stop = document.querySelector('#btn-clock-stop');
    if (stop) stop.click();
    })();
  `);
  await waitForRendererExpression('document.querySelector("#clockout-modal:not([hidden])")');
  await appWindow.webContents.executeJavaScript(`
    (() => {
      const desc = document.querySelector('#clockout-desc');
      if (desc) desc.value = 'Timed demo work before logging to Tempo.';
      const start = document.querySelector('#clockout-start');
      const end = document.querySelector('#clockout-end');
      if (start) {
        start.value = '09:00';
        start.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (end) {
        end.value = '10:15';
        end.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })();
  `);
  await delay(300);
  await saveCurrentScreenshot(outputDir, 'clock-out-demo.png');
  await appWindow.webContents.executeJavaScript(`
    (() => {
    window.confirm = () => true;
    const discard = document.querySelector('#btn-clockout-discard');
    if (discard) discard.click();
    })();
  `);
  await delay(500);

  await loadViewForCapture('timesheet');
  await waitForRendererExpression('document.querySelector(".ts-calendar-entry")');
  await appWindow.webContents.executeJavaScript(`
    document.querySelector('.ts-calendar-entry')?.scrollIntoView({ block: 'center' });
  `);
  await delay(300);
  await saveCurrentScreenshot(outputDir, 'timesheet-demo.png');
  await appWindow.webContents.executeJavaScript(`
    (() => {
      const today = new Date();
      const pad = (value) => String(value).padStart(2, '0');
      const date = [today.getFullYear(), pad(today.getMonth() + 1), pad(today.getDate())].join('-');
      setStagedDrafts([
        {
          id: 'demo-mcp-draft-app-101',
          batchId: 'demo-guide',
          clientDraftId: 'onboarding-review',
          issueId: '10001',
          issueKey: 'APP-101',
          issueSummary: 'Design onboarding checklist for new workspace users',
          projectKey: 'APP',
          projectName: 'Worklog Buddy App',
          startDate: date,
          startTime: '10:30:00',
          timeSpentSeconds: 2700,
          description: 'Reviewed onboarding checklist and captured follow-up actions.'
        },
        {
          id: 'demo-mcp-draft-api-42',
          batchId: 'demo-guide',
          clientDraftId: 'token-permissions',
          issueId: '10004',
          issueKey: 'API-42',
          issueSummary: 'Document Tempo token permission requirements',
          projectKey: 'API',
          projectName: 'Jira + Tempo Integration',
          startDate: date,
          startTime: '11:00:00',
          timeSpentSeconds: 3600,
          description: 'Documented the required Tempo worklog permissions.'
        }
      ]);
      const status = document.querySelector('#ts-status');
      if (status) {
        status.textContent = status.textContent.replace(
          '0 staged draft(s)',
          '2 staged draft(s)'
        );
      }
      document.querySelector('#ts-draft-review')?.scrollIntoView({ block: 'start' });
    })();
  `);
  await waitForRendererExpression('document.querySelectorAll(".ts-draft-row").length === 2');
  await delay(300);
  await saveCurrentScreenshot(outputDir, 'timesheet-mcp-drafts-demo.png');
  await appWindow.webContents.executeJavaScript('setStagedDrafts([])');
  await appWindow.webContents.executeJavaScript(`
    document.querySelector('.ts-calendar-draft')?.click();
  `);
  await waitForRendererExpression(
    'document.querySelector(".ts-list-composer")'
      + ' && document.querySelector(".ts-list-composer [data-field=description]").value.length > 0'
  );
  await delay(300);
  await saveCurrentScreenshot(outputDir, 'timesheet-calendar-draft-demo.png');
  await appWindow.webContents.executeJavaScript(`
    document.querySelector('.ts-list-composer [data-act=cancel]')?.click();
  `);
  await appWindow.webContents.executeJavaScript(`
    document.querySelector('.ts-view-btn[data-view="blocks"]')?.click();
  `);
  await waitForRendererExpression('document.querySelector(".ts-calendar-block")');
  await delay(300);
  await saveCurrentScreenshot(outputDir, 'timesheet-calendar-blocks-demo.png');

  await loadViewForCapture('kanban');
  await waitForRendererExpression('document.querySelector(".kanban-card")');
  await saveCurrentScreenshot(outputDir, 'kanban-demo.png');
  await appWindow.webContents.executeJavaScript(`
    (() => {
    const card = document.querySelector('.kanban-card');
    if (card) card.click();
    })();
  `);
  await waitForRendererExpression('document.querySelector("#worklog-modal:not([hidden])")');
  await appWindow.webContents.executeJavaScript(`
    (() => {
    const desc = document.querySelector('#worklog-description');
    if (desc) desc.value = 'Logged time directly from the board card.';
    })();
  `);
  await delay(300);
  await saveCurrentScreenshot(outputDir, 'kanban-log-demo.png');

  app.isQuitting = true;
  app.quit();
}

function toggleLogWindow() {
  if (!appWindow || appWindow.isDestroyed()) { showLogWindow(); return; }
  if (appWindow.isVisible() && activeAppView === 'log') hideWindowSafely(appWindow);
  else showLogWindow();
}

// ------------------------------------------------------------------
// An automatic prompt never navigates or activates the main editor.
const prompts = new PromptController({
  context: () => scope(getSettingsForRenderer()),
  timeout: () => Number(store.getSettings().nagAutoDismissSeconds) * 1000,
  defer: () => {
    flagGap('Missed check-in. Verify the time since the previous check-in.');
    snooze(Number(store.getSettings().nagEmergencySnoozeMinutes) || 10);
  },
  create: (host) => {
    if (host || petWindow?.isVisible()) {
      const EmbeddedPrompt = require('./src/embeddedPrompt');
      const picker = new EmbeddedPrompt(host || petWindow, embeddedView(), screen,
        host ? null : getNagAnchorBounds);
      picker.once('closed', () => { if (petWindow?.isVisible()) broadcastTick(); });
      if (host) picker.setBounds(nagSize());
      else positionNagWindowNearTempo(picker);
      return picker;
    }
    if (petWindow && !petWindow.isDestroyed()) petWindow.destroy();
    const win = makeWindow({
      ...NAG_WINDOW_SIZE,
      minWidth: 340,
      minHeight: 320,
      frame: false,
      show: false,
      resizable: true,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: 'Worklog Buddy · Check in',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#19202c' : '#ffffff'
    });
    win.setMenuBarVisibility(false);
    if (PREVIEW_NAG && process.argv.includes('--snapshot-prompt')) {
      win.once('show', () =>
        saveWindowScreenshot(win, app.getPath('userData'), 'check-in.png').catch((err) =>
          console.warn('Preview screenshot unavailable', err.message)
        )
      );
    }
    positionNagWindowNearTempo(win);
    let collapsed;
    win.setDrawerHeight = height => {
      if (!height && !collapsed) return;
      collapsed ||= win.getBounds();
      const { drawerBounds } = require('./src/embeddedPrompt');
      const area = screen.getDisplayMatching(collapsed).workArea;
      win.setBounds(drawerBounds(collapsed, height, area), false);
      if (!height) collapsed = null;
    };
    win.on('resized', () => {
      if (collapsed) return;
      const [width, height] = win.getSize();
      store.setSettings({ nagWindowSize: { width, height } });
    });
    return win;
  }
});

function closeReminderNotification() {
  const prior = lastReminderNotification;
  lastReminderNotification = null;
  try {
    prior?.close();
  } catch (_) {
    /* already closed by the OS */
  }
}
function showNagWindow(focus = false, kind = 'reminder', host) {
  if (kind === 'reminder') closeReminderNotification();
  const prompt = prompts.open(focus, kind, host);
  if (host) {
    if (prompt.win.moveToApp) prompt.win.moveToApp(host);
    else {
      // A standalone reminder may already be open with the desktop pet hidden.
      const bounds = host.getContentBounds();
      prompt.win.setPosition(bounds.x + 92, bounds.y + 12);
    }
  }
  if (petWindow?.isVisible()) {
    if (!host) petWindow.moveTop();
    broadcastTick();
  }
  return prompt;
}
function isNagVisible() {
  return !!prompts.active;
}
function dismissNag() {
  closeReminderNotification();
  const wasVisible = isNagVisible();
  prompts.close();
  if (wasVisible && petWindow?.isVisible()) broadcastTick();
}
async function seedDemoTopic() {
  const { suggestions } = await issueDiscoveryService.getIssueSuggestions({ forCapture: true });
  const key = prompts.context();
  store.savePromptCache(key, suggestions);
  store.saveActivityCapture(suggestions.find((i) => i.key === 'DOC-18') || suggestions[0], key);
}
function updatePreviewTray() {
  if (process.platform === 'darwin') tray.setTitle(' Preview');
  tray.setToolTip('Worklog Buddy · Isolated preview');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Check in now', click: () => showNagWindow(true) },
      { label: 'Review time (' + reviewProgress().count + ')…', click: () => showCheckpointReview() },
      { label: 'Check-in settings…', click: () => { dismissNag(); showSettingsWindow(); } },
      ...timelineMenu(),
      { label: 'Quit preview', click: () => app.quit() }
    ])
  );
}
function timelineMenu() {
  const { paused, undoId, finishedUntil } = store.timelineStatus();
  const current = store.activeTopic();
  const context = store.context();
  const items = [];
  function add(label, type) {
    items.push({
      label,
      click: () => {
        try {
          store.assertContext(context);
          timelineAction(type, undoId);
        } catch (error) {
          dialog.showErrorBox('Review time', error.message);
        }
      }
    });
  }
  if (current) items.push({ label: 'Working on · ' + current.key, enabled: false });
  if (paused) add('Resume work', 'resume');
  else if (current || store.getActiveClock()) add('Pause work', 'pause');
  if (finishedUntil > Date.now()) items.push({ label: 'Finished for today', enabled: false });
  else add('Finish for today', 'finish');
  if (undoId) add('Undo last change', 'undo');
  return items;
}
function timelineChanged() {
  dismissNag();
  closeReminderNotification();
  reviewView?.webContents.send('review-sources-changed');
  rebuildContextMenu();
  scheduleReminder();
  broadcastTick();
}
function timelineAction(type, id) {
  if (operations.checkpointReviewBusy || writes.busy) throw Error('Wait for the current save to finish.');
  store.changeTimeline({ type, id, scope: prompts.context() });
  const status = store.timelineStatus();
  lastCheckIn =
    type === 'undo'
      ? null
      : {
          id: status.undoId,
          key: { pause: 'Paused', resume: 'Resumed', finish: 'Finished' }[type],
          at: Date.now(),
          undo: true,
          scope: prompts.context()
        };
  timelineChanged();
  if (type === 'finish') offerReview(true);
}
function flagGap(reason) {
  try {
    store.changeTimeline({ type: 'warning', reason });
  } catch (error) {
    console.error('Could not record gap', error.message);
  }
}

// Reminders
// ------------------------------------------------------------------

function fmtMs(ms) {
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h${rem}m` : `${h}h`;
}

// ------------------------------------------------------------------
// Working hours helpers
// ------------------------------------------------------------------

/**
 * Returns true if the current local time is within the configured working
 * hours window [start, end) on a configured working day.
 * When the gate is disabled every moment qualifies.
 */
function isWithinWorkingHours() {
  const { workingHoursEnabled, workingHoursStart, workingHoursEnd, workingDays } = store.getSettings();
  if (!workingHoursEnabled) return true;
  const rawStart = Number(workingHoursStart);
  const rawEnd = Number(workingHoursEnd);
  const startH  = Math.max(0, Math.min(23, Number.isFinite(rawStart) ? rawStart : 9));
  const endH    = Math.max(0, Math.min(24, Number.isFinite(rawEnd) ? rawEnd : 18));
  if (startH >= endH) return true; // misconfigured — don't block reminders
  const days    = Array.isArray(workingDays) && workingDays.length ? workingDays : [1,2,3,4,5];
  const now     = new Date();
  if (!days.includes(now.getDay())) return false;
  const h = now.getHours() + now.getMinutes() / 60;
  return h >= startH && h < endH;
}

/**
 * Returns how many milliseconds until the next working-hours window begins.
 * If already inside the window, returns 0.
 * Advances across non-working days as needed.
 */
function msUntilWorkingHoursStart() {
  const { workingHoursEnabled, workingHoursStart, workingHoursEnd, workingDays } = store.getSettings();
  if (!workingHoursEnabled) return 0;
  const rawStart = Number(workingHoursStart);
  const rawEnd = Number(workingHoursEnd);
  const startH = Math.max(0, Math.min(23, Number.isFinite(rawStart) ? rawStart : 9));
  const endH   = Math.max(0, Math.min(24, Number.isFinite(rawEnd) ? rawEnd : 18));
  if (startH >= endH) return 0;
  const days   = Array.isArray(workingDays) && workingDays.length ? workingDays : [1,2,3,4,5];
  if (isWithinWorkingHours()) return 0;
  // Walk forward day-by-day (max 8 iterations to avoid infinite loop if days=[]).
  const now  = new Date();
  const next = new Date(now);
  next.setSeconds(0, 0);
  next.setHours(startH, 0, 0, 0);
  // If today is a working day but we're past end (or before start hasn't been reached yet
  // after end), advance to tomorrow first.
  if (next <= now) next.setDate(next.getDate() + 1);
  for (let i = 0; i < 8; i++) {
    if (days.includes(next.getDay())) break;
    next.setDate(next.getDate() + 1);
  }
  return Math.max(0, next.getTime() - now.getTime());
}

// ------------------------------------------------------------------
// Idle / sleep detection helpers
// ------------------------------------------------------------------

/** Returns true if reminders should be suppressed due to idle or sleep. */
function isSystemPaused() {
  return systemSuspended || systemIdle;
}

function setSystemIdle(idle) {
  if (systemIdle === idle) return;
  systemIdle = idle;
  if(idle) flagGap('Extended idle time. Check for breaks.');
  console.log(`[idle] systemIdle=${idle}`);
  if (!idle) {
    // User came back — reschedule so the countdown resets from "now".
    scheduleReminder();
  }
  updateTrayTitle();
  broadcastTick();
}

function setSystemSuspended(suspended) {
  if (systemSuspended === suspended) return;
  systemSuspended = suspended;
  if(suspended) flagGap('Screen locked or Mac asleep. Verify the time away.');
  console.log(`[power] systemSuspended=${suspended}`);
  if (!suspended) {
    // Machine woke up — reschedule from now.
    scheduleReminder();
  }
  updateTrayTitle();
  broadcastTick();
}

/** Checks system idle time against the threshold setting; called every second. */
function checkIdleState() {
  const { idleThresholdMinutes } = store.getSettings();
  const thresholdSecs = Math.max(0, Number(idleThresholdMinutes) || 0) * 60;
  if (thresholdSecs <= 0) {
    // Threshold disabled — clear idle flag if set.
    if (systemIdle) setSystemIdle(false);
    return;
  }
  try {
    const idleSecs = powerMonitor.getSystemIdleTime();
    setSystemIdle(idleSecs >= thresholdSecs);
  } catch (_) { /* powerMonitor may not be available before app ready */ }
}

function getEffectiveSnoozeUntil() {
  return Math.max(snoozeUntil, dailyCompletionSnoozeUntil, store.timelineStatus().finishedUntil || 0);
}

function getTodayTargetState(nowMs = Date.now()) {
  return reminderPolicy.evaluateTodayTarget({
    nowMs,
    cacheDate: lastTodayYmd,
    confirmedSeconds: todayLoggedSeconds,
    settings: store.getSettings()
  });
}

// Reconcile only the current-day target signal. Staged drafts and a running
// timer are intentionally excluded; they are not confirmed Tempo worklogs.
// Any future backlog reminder must remain a separate reminder kind so a
// completed current day cannot hide a prior-day deficit.
function reconcileTodayCompletion(nowMs = Date.now()) {
  const state = getTodayTargetState(nowMs);
  const previous = dailyCompletionSnoozeUntil;
  if (state.complete) {
    dailyCompletionSnoozeUntil = state.nextWorkingStartMs;
    dismissNag();
    if (lastReminderNotification) {
      try { lastReminderNotification.close(); } catch (_) { /* ignore */ }
      lastReminderNotification = null;
    }
  } else if (state.cacheIsCurrent) {
    dailyCompletionSnoozeUntil = 0;
  }
  return {
    ...state,
    changed: previous !== dailyCompletionSnoozeUntil,
    effectiveSnoozeUntil: getEffectiveSnoozeUntil()
  };
}

function scheduleReminder() {
  if (reminderTimer) {
    clearTimeout(reminderTimer);
    reminderTimer = null;
  }
  const { remindersEnabled, reminderMinutes } = store.getSettings();
  if (store.timelineStatus().paused && remindersEnabled) {
    nextReminderAt=0;
    reminderTimer=setTimeout(scheduleReminder,Math.max(1000,new Date().setHours(24,0,0,0)-Date.now()));
    updateTrayTitle(); broadcastTick(); return;
  }
  if (!remindersEnabled) {
    nextReminderAt = 0;
    console.log('[reminder] disabled — not scheduling');
    updateTrayTitle();
    broadcastTick();
    return;
  }

  const completion = reconcileTodayCompletion();
  if (completion.complete) {
    const now = Date.now();
    const delay = Math.max(1000, completion.nextWorkingStartMs - now);
    nextReminderAt = completion.nextWorkingStartMs;
    console.log(
      `[reminder] confirmed daily target reached — next working day in ${fmtMs(delay)}`
    );
    reminderTimer = setTimeout(() => {
      dailyCompletionSnoozeUntil = 0;
      fireReminder();
      scheduleReminder();
    }, delay);
    updateTrayTitle();
    broadcastTick();
    return;
  }

  // Pause while the system is suspended or idle — reschedule when it wakes.
  if (isSystemPaused()) {
    nextReminderAt = 0;
    console.log(`[reminder] paused — systemSuspended=${systemSuspended} systemIdle=${systemIdle}`);
    updateTrayTitle();
    broadcastTick();
    return;
  }

  const minutes = Math.max(5, Number(reminderMinutes) || 60);
  const now = Date.now();
  const effectiveSnoozeUntil = getEffectiveSnoozeUntil();
  const snoozeDelay = effectiveSnoozeUntil > now ? (effectiveSnoozeUntil - now) : 0;
  const normalDelay = minutes * 60 * 1000;

  // If outside working hours, delay until the window opens (or the snooze
  // expires, whichever comes later).
  const hoursDelay = msUntilWorkingHoursStart();
  const delay = Math.max(snoozeDelay || normalDelay, hoursDelay);
  let reason;
  if (hoursDelay > 0 && hoursDelay >= (snoozeDelay || normalDelay)) {
    reason = `outside working hours — next window in ${fmtMs(hoursDelay)}`;
  } else if (snoozeDelay) {
    reason = `snoozed until ${new Date(effectiveSnoozeUntil).toISOString()}`;
  } else {
    reason = `every ${minutes}m`;
  }

  nextReminderAt = now + delay;
  console.log(`[reminder] scheduling in ${fmtMs(delay)} (${reason})`);
  reminderTimer = setTimeout(() => {
    fireReminder();
    scheduleReminder();
  }, delay);
  updateTrayTitle();
  broadcastTick();
}

function rescheduleReminderAfterWorklog(payload = {}) {
  const now = Date.now();
  const activeSnooze = snoozeUntil > now ? snoozeUntil : 0;
  const recordedDate = String(payload.startDate || '').trim() || ymd(new Date(now));

  // A worklog recorded for a future date must never postpone today's target
  // reminder. Current-day entries are counted after the live Tempo refresh;
  // if one completes today's target, the dedicated completion policy handles
  // suppression until the next configured working day.
  if (recordedDate === ymd(new Date(now)) && activeSnooze) {
    snoozeUntil = 0;
    console.log('[reminder] manual worklog landed inside the snooze window — clearing snooze');
  }

  scheduleReminder();
}

function formatSnoozeTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function getSmartSnoozeUntil(nowMs = Date.now()) {
  if (store.getActiveClock()) {
    const d = new Date(nowMs);
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d.getTime();
  }
  return Math.ceil(nowMs / SNOOZE_INCREMENT_MS) * SNOOZE_INCREMENT_MS + SNOOZE_INCREMENT_MS;
}

function getSmartSnoozeLabel(nowMs = Date.now()) {
  return `Snooze until ${formatSnoozeTime(getSmartSnoozeUntil(nowMs))}`;
}

function applySnoozeUntil(targetMs, reason) {
  dismissNag();
  snoozeUntil = targetMs;
  console.log(`[reminder] ${reason} (until ${new Date(snoozeUntil).toISOString()})`);
  scheduleReminder();
  return {
    snoozeUntil,
    label: `Snoozed until ${formatSnoozeTime(snoozeUntil)}`
  };
}

function snooze(minutes) {
  const mins = Math.max(1, Number(minutes) || 15);
  return applySnoozeUntil(Date.now() + mins * 60 * 1000, `snooze ${mins}m`);
}

function snoozeSmart() {
  return applySnoozeUntil(getSmartSnoozeUntil(), getSmartSnoozeLabel().toLowerCase());
}

function snoozeUntilTomorrow() {
  return applySnoozeUntil(
    reminderPolicy.nextWorkingStartMs(Date.now(), store.getSettings()),
    'snooze until next working day'
  );
}

// ------------------------------------------------------------------
// Native workflow shortcuts / deep links / diagnostics
// ------------------------------------------------------------------

const SHORTCUT_ACTIONS = {
  checkIn: () => showNagWindow(true),
  openLog: () => showLogWindow({ focusComposer: true }),
  openTimesheet: () => showTimesheetWindow(),
  snooze: () => snoozeSmart(),
  clockToggle: () => {
    const active = store.getActiveClock();
    showLogWindow({ clockAction: active ? 'clock-out' : 'clock-in' });
  }
};

function unregisterWorkflowShortcuts() {
  for (const accelerator of registeredShortcutAccelerators) {
    try {
      if (globalShortcut.isRegistered(accelerator)) globalShortcut.unregister(accelerator);
    } catch (_) { /* ignore */ }
  }
  registeredShortcutAccelerators = new Set();
}

function registerWorkflowShortcuts() {
  unregisterWorkflowShortcuts();
  const s = store.getSettings();
  shortcutStatus = { enabled: !!s.globalShortcutsEnabled, actions: {} };
  if (!s.globalShortcutsEnabled) return shortcutStatus;

  const shortcuts = {checkIn:'CommandOrControl+Shift+J', ...s.shortcuts};
  for (const [action, handler] of Object.entries(SHORTCUT_ACTIONS)) {
    const accelerator = String(shortcuts[action] || '').trim();
    const row = { accelerator, registered: false, error: '' };
    shortcutStatus.actions[action] = row;
    if (!accelerator) {
      row.error = 'No accelerator configured.';
      continue;
    }
    try {
      const ok = globalShortcut.register(accelerator, handler);
      row.registered = !!ok;
      if (ok) registeredShortcutAccelerators.add(accelerator);
      else row.error = 'Electron could not register this accelerator.';
    } catch (err) {
      row.error = err.message || String(err);
    }
  }
  return shortcutStatus;
}

function handleDeepLink(raw) {
  const parsed = parseTempoTrayUrl(raw);
  if (!parsed) return false;
  if (!app.isReady()) {
    pendingDeepLinks.push(raw);
    return true;
  }

  if (parsed.action === 'settings') showSettingsWindow();
  else if (parsed.action === 'timesheet') showTimesheetWindow();
  else if (parsed.action === 'kanban') showKanbanWindow();
  else if (parsed.action === 'snooze') snoozeSmart();
  else {
    showLogWindow();
    sendToLogWindow('deep-link', parsed);
  }
  return true;
}

function processPendingDeepLinks() {
  while (pendingDeepLinks.length) handleDeepLink(pendingDeepLinks.shift());
}

function registerDeepLinkProtocol() {
  try {
    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(CUSTOM_PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
    } else {
      app.setAsDefaultProtocolClient(CUSTOM_PROTOCOL);
    }
  } catch (err) {
    console.warn('[protocol] failed to register protocol:', err.message);
  }
}

function buildAppMenu() {
  const template = [
    ...(process.platform === 'darwin'
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { label: 'Settings...', accelerator: 'Command+,', click: () => showSettingsWindow() },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        }]
      : []),
    {
      label: 'Worklog Buddy',
      submenu: [
        { label: 'Check in now', accelerator:'CommandOrControl+J', click:()=>showNagWindow(true) },
        { label: 'Log Work...', accelerator: 'CommandOrControl+L', click: () => showLogWindow({ focusComposer: true }) },
        { label: 'Timesheet...', accelerator: 'CommandOrControl+T', click: () => showTimesheetWindow() },
        { label: 'Kanban Board...', accelerator: 'CommandOrControl+K', click: () => showKanbanWindow() },
        { type: 'separator' },
        { label: getSmartSnoozeLabel(), click: () => snoozeSmart() },
        { label: 'Settings...', click: () => showSettingsWindow() }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'close' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function getDiagnostics() {
  const settings = store.getSettings();
  const creds = forcedDemo ? demoData.credentials() : await store.credentialStatus();
  return {
    app: {
      name: app.getName(),
      version: app.getVersion(),
      packaged: app.isPackaged,
      path: app.getAppPath()
    },
    platform: {
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    },
    native: {
      notificationSupported: Notification.isSupported(),
      themePreference: settings.themePreference,
      shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
      accentColor: (() => {
        try { return systemPreferences.getAccentColor(); }
        catch (_) { return ''; }
      })(),
      displays: screen.getAllDisplays().map((d) => ({
        id: d.id,
        scaleFactor: d.scaleFactor,
        bounds: d.bounds,
        workArea: d.workArea
      }))
    },
    reminders: getReminderStatus(),
    shortcuts: shortcutStatus,
    configured: {
      jiraBaseUrl: !!settings.jiraBaseUrl,
      jiraEmail: !!settings.jiraEmail,
      tempoBaseUrl: settings.tempoBaseUrl || '',
      kanbanBoardId: !!settings.kanbanBoardId,
      publishedCalendarConfigured: !!creds.hasCalendarIcsUrl,
      calendarIncludePeople: !!settings.calendarIncludePeople,
      calendarIncludeBody: !!settings.calendarIncludeBody,
      rendererSandboxEnabled: !!settings.rendererSandboxEnabled,
      jiraAuthMode: settings.jiraAuthMode,
      tempoAuthMode: settings.tempoAuthMode
    }
  };
}

// Track the most recent reminder toast so we can replace it (instead of
// queuing another) on each fire. Without this, toasts pile up under DND /
// Focus modes that buffer rather than drop suppressed notifications.
let lastReminderNotification = null;

function fireReminder({ force = false } = {}) {
  const now = Date.now();
  const effectiveSnoozeUntil = getEffectiveSnoozeUntil();
  if (!force && (store.timelineStatus().paused || now < effectiveSnoozeUntil)) {
    console.log(`[reminder] fire skipped — still snoozed for ${fmtMs(effectiveSnoozeUntil - now)}`);
    return;
  }
  if (!force) {
    const completion = reconcileTodayCompletion(now);
    if (completion.shouldSuppressNag) {
      console.log('[reminder] fire skipped — confirmed daily target reached');
      return;
    }
  }
  if (isSystemPaused()) {
    console.log(
      `[reminder] fire skipped — systemSuspended=${systemSuspended} systemIdle=${systemIdle}`
    );
    return;
  }
  if (!isWithinWorkingHours()) {
    console.log('[reminder] fire skipped — outside working hours');
    return;
  }
  const { autoOpenOnReminder, reminderNotification } = store.getSettings();

  if (isNagVisible()) {
    if (prompts.active.kind !== 'reminder') showNagWindow();
    return;
  }
  if(lastReminderNotification) flagGap('Missed reminder. Verify the interval.');
  closeReminderNotification();
  // Prefer one visible popup when both notification channels are enabled.
  if (autoOpenOnReminder) {
    showNagWindow();
    return;
  }
  if (!reminderNotification || !Notification.isSupported()) return;
  const n = new Notification({
    title: 'What are you working on?',
    body: 'Choose a topic in Worklog Buddy.',
    actions: [
      { type: 'button', text: 'Check in' },
      { type: 'button', text: 'Snooze' }
    ]
  });
  const choose = () => {
    if (lastReminderNotification === n) showNagWindow(true);
  };
  n.on('click', choose);
  n.on('action', (_event, index) => {
    if (lastReminderNotification !== n) return;
    if (index === 0) choose();
    if (index === 1) snoozeSmart();
  });
  n.on('close', () => {
    if (lastReminderNotification === n) {
      lastReminderNotification = null;
      flagGap('Missed reminder. Verify the interval.');
    }
  });
  n.on('failed', () => {
    if (lastReminderNotification === n) {
      lastReminderNotification = null;
      flagGap('Missed reminder. Verify the interval.');
    }
  });
  lastReminderNotification = n;
  try {
    n.show();
  } catch (_) {
    closeReminderNotification();
  }
}

// Status ticker — tray title + renderer countdown
// ------------------------------------------------------------------

function ymd(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtHoursShort(seconds) {
  const h = Math.max(0, seconds) / 3600;
  // 1 decimal, but show whole hours without trailing .0
  const r = Math.round(h * 10) / 10;
  return Number.isInteger(r) ? `${r}h` : `${r.toFixed(1)}h`;
}

function fmtMinutesShort(ms) {
  const m = Math.max(0, Math.ceil(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h${rem}m` : `${h}h`;
}

function cleanTrayText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function truncateTrayText(value, maxChars = TRAY_CLOCK_LABEL_MAX_CHARS) {
  const text = cleanTrayText(value);
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - 3).trimEnd()}...`;
}

function formatClockIssueLabel(clock, { truncate = false } = {}) {
  const key = cleanTrayText(clock?.issueKey);
  const summary = cleanTrayText(clock?.issueSummary);
  const fallback = cleanTrayText(clock?.issueId);
  const label = key && summary
    ? `${key} · ${summary}`
    : (key || summary || fallback || 'Clocked in');
  return truncate ? truncateTrayText(label) : label;
}

async function refreshTodayLogged() {
  // Mark the attempt up front so a failure doesn't cause the 1s ticker to
  // hammer the API forever; the next attempt happens after TODAY_REFETCH_MS.
  lastTodayAttemptAt = Date.now();
  try {
    const s = getSettingsForRenderer();
    // Include yesterday for overlap accounting, keeping the Tempo daily target on its start date.
    const prior = new Date();
    prior.setDate(prior.getDate() - 1);
    if (isDemoMode()) {
      const today = ymd();
      const worklogs = demoData.listWorklogsForUser({ from: ymd(prior), to: today });
      todayLedger = worklogs;
      todayLoggedSeconds = worklogs.filter(w => w.startDate === today).reduce(
        (acc, w) => acc + (Number(w?.timeSpentSeconds) || 0),
        0
      );
      lastTodayFetchAt = Date.now();
      lastTodayYmd = today;
      rebuildContextMenu();
      const completion = reconcileTodayCompletion();
      if (completion.changed) scheduleReminder();
      else { updateTrayTitle(); broadcastTick(); }
      return;
    }
    if (!s.accountId) {
      // Lazy-fetch accountId so the daily counter works on first run.
      try {
        const version=store.context();
        const me = await jira.getMyself();
        store.assertContext(version);
        changeAccount({ accountId: me.accountId, lastDisplayName: me.displayName });
      } catch (err) {
        console.warn('[today] cannot fetch myself yet:', err.message);
        return;
      }
    }
    const today = ymd();
    const context=store.context();
    const worklogs = await tempo.listWorklogsForUser({ from: ymd(prior), to: today });
    store.assertContext(context);
    todayLedger = worklogs;
    todayLoggedSeconds = worklogs.filter(w => w.startDate === today).reduce(
      (acc, w) => acc + (Number(w?.timeSpentSeconds) || 0),
      0
    );
    lastTodayFetchAt = Date.now();
    lastTodayYmd = today;
    rebuildContextMenu();
    console.log(`[today] logged=${fmtHoursShort(todayLoggedSeconds)} (${todayLoggedSeconds}s) for ${today}`);
    const completion = reconcileTodayCompletion();
    if (completion.changed) scheduleReminder();
    else { updateTrayTitle(); broadcastTick(); }
  } catch (err) {
    console.warn('[today] refresh failed:', err.message);
  }
}

let todayLedger = [];
let reviewCache;
function reviewProgress() {
  const day = ymd();
  const key = day + '/' + store.reviewVersion() + '/' + lastTodayFetchAt;
  if (reviewCache?.key !== key) {
    const rows = unifiedReview.mergeMcpDrafts(store.getCheckpointReviewRows(), store.getStagedTimesheetDrafts());
    const value = dailyReview.summarize(rows, lastTodayYmd === day ? todayLedger : [], day);
    value.known = lastTodayYmd === day;
    reviewCache = { key, value };
  }
  return reviewCache.value;
}
function progressLabel() {
  const p = reviewProgress();
  return 'Today · ' + (p.known ? fmtHoursShort(p.loggedSeconds) : '—') + ' logged · ' +
    fmtHoursShort(p.pendingSeconds) + ' pending · ' + p.gaps + ' gaps';
}
let reviewNotice;
function offerReview(finished = false) {
  if (isDemoMode() || !Notification.isSupported()) return;
  const progress = reviewProgress();
  if (!dailyReview.shouldOffer(store.getSettings(), progress, store.lastReviewOffer(), new Date(), finished)) return;
  const context = store.context();
  if (!reviewView || !appWindow?.isVisible()) {
    reviewNotice = new Notification({ title: 'Review time', body: progress.count + ' entries awaiting review. ' + progressLabel() });
    reviewNotice.on('click', () => { if (store.context() === context) showCheckpointReview(); });
    reviewNotice.show();
  }
  store.recordReviewOffer(progress.day);
}

function getReminderStatus() {
  const { remindersEnabled, reminderMinutes, autoOpenOnReminder } = store.getSettings();
  const targetState = getTodayTargetState();
  return {
    nowMs: Date.now(),
    checkInOpen: isNagVisible(),
    remindersEnabled: !!remindersEnabled,
    reminderMinutes: Math.max(5, Number(reminderMinutes) || 60),
    autoOpenOnReminder: !!autoOpenOnReminder,
    nextReminderAt,
    snoozeUntil: getEffectiveSnoozeUntil(),
    reviewProgress: reviewProgress(),
    todayLoggedSeconds: targetState.cacheIsCurrent ? targetState.confirmedSeconds : 0,
    todayLoggedDate: targetState.cacheIsCurrent ? targetState.today : '',
    todayTargetComplete: targetState.complete,
    dailyTargetSeconds: targetState.targetSeconds,
    // Active clock state is broadcast on every tick so windows can keep an
    // elapsed-time pill in sync without polling. `null` when nothing is running.
    activeClock: store.getActiveClock(),
    currentTopic: store.activeTopic(),
    ...store.timelineStatus(),
    checkInFeedback: lastCheckIn && store.timelineStatus().undoId===lastCheckIn.id && Date.now()-lastCheckIn.at<12000 ?
      {key:lastCheckIn.key,undo:lastCheckIn.id}:null,
    // Idle / sleep / working-hours state
    systemSuspended,
    systemIdle,
    workingHoursActive: isWithinWorkingHours()
  };
}

function broadcastTick() {
  const payload = getReminderStatus();
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w || w.isDestroyed()) continue;
    try { w.webContents.send('reminder:tick', payload); } catch (_) { /* ignore */ }
  }
}

function updateTrayTitle() {
  if (!tray || PREVIEW_NAG) return;
  const { remindersEnabled, reminderMinutes } = store.getSettings();
  const activeClock = store.getActiveClock();
  const now = Date.now();
  const remainingMs = nextReminderAt > now ? (nextReminderAt - now) : 0;
  const intervalMs = Math.max(5, Number(reminderMinutes) || 60) * 60_000;
  const ratio = intervalMs > 0 ? Math.max(0, Math.min(1, remainingMs / intervalMs)) : 0;
  const targetState = getTodayTargetState(now);
  const confirmedToday = targetState.cacheIsCurrent ? targetState.confirmedSeconds : 0;
  const remainingDay = Math.max(0, targetState.targetSeconds - confirmedToday);

  let dayPart;
  if (targetState.complete) {
    dayPart = `✓ ${fmtHoursShort(confirmedToday)}`;
  } else {
    dayPart = `${fmtHoursShort(remainingDay)}/${fmtHoursShort(targetState.targetSeconds)} target`;
  }

  let leadPart;
  const work=store.timelineStatus();
  if(work.paused) leadPart='Paused';
  else if(work.finishedUntil>now) leadPart='Finished';
  else if (!remindersEnabled) {
    leadPart = '⏸';
  } else if (systemSuspended || systemIdle) {
    leadPart = '😴';
  } else if (!isWithinWorkingHours()) {
    leadPart = '🌙';
  } else if (getEffectiveSnoozeUntil() > now) {
    leadPart = `💤${fmtMinutesShort(getEffectiveSnoozeUntil() - now)}`;
  } else {
    const glass = ratio > 0.5 ? '⏳' : '⌛';
    leadPart = `${glass}${remainingMs > 0 ? fmtMinutesShort(remainingMs) : '0m'}`;
  }

  // macOS: setTitle renders next to the menu-bar icon. On other platforms
  // setTitle is a no-op but the tooltip still gives the same info on hover.
  const title = lastCheckIn && lastCheckIn.id===work.undoId && now-lastCheckIn.at < 5000
    ? ' ✓ ' + lastCheckIn.key
    : activeClock ? ` ${formatClockIssueLabel(activeClock, { truncate: true })}`
    : ` ${leadPart} · ${dayPart}`;
  if (process.platform === 'darwin') {
    try { tray.setTitle(title); } catch (_) { /* ignore */ }
  }
  try {
    const statusText = work.paused || work.finishedUntil>now ? leadPart+' · '+dayPart : `${leadPart.trim()} to next reminder · ${dayPart}`;
    const tooltip = activeClock
      ? `Worklog Buddy — Clocked in to ${formatClockIssueLabel(activeClock)} · ${statusText}`
      : `Worklog Buddy — ${statusText}`;
    tray.setToolTip(tooltip);
  } catch (_) { /* ignore */ }
}

let trayDay=ymd();
function tick() {
  if(trayDay!==ymd()){trayDay=ymd(); lastCheckIn=null; dismissNag(); rebuildContextMenu(); scheduleReminder();}
  checkIdleState();
  offerReview();
  updateTrayTitle();
  broadcastTick();
  // Auto-refresh today's logged total periodically, and when the day rolls over.
  // Throttle by `lastTodayAttemptAt` so a failing fetch (e.g. unconfigured
  // creds) doesn't retry every second.
  const today = ymd();
  const dayChanged = today !== lastTodayYmd;
  const dueByCache = Date.now() - lastTodayFetchAt > TODAY_REFETCH_MS;
  const okToAttempt = Date.now() - lastTodayAttemptAt > TODAY_REFETCH_MS;
  if ((dayChanged || dueByCache) && okToAttempt) {
    refreshTodayLogged();
  }
}

function startTicker() {
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = setInterval(tick, 1000);
  tick();
}

function getEffectiveIssueQueries(overrideTrim) {
  return overrideTrim
    ? [{ id: '__override__', name: 'Override', jql: overrideTrim, enabled: true }]
    : store.getEffectiveQueries();
}

function getIssueListCacheKey(overrideTrim) {
  const queries = getEffectiveIssueQueries(overrideTrim).map((q) => ({
    id: q.id,
    name: q.name,
    jql: q.jql,
    enabled: q.enabled !== false
  }));
  const favs = (store.getFavorites().issues || []).map(String).sort();
  return JSON.stringify({ context:store.context(),overrideTrim, queries, favs });
}

async function loadIssueListForRenderer(overrideTrim = '') {
  const result = await issueDiscoveryService.loadIssueCatalog(
    { overrideJql: overrideTrim, includeWorkTimes: true },
    { store, jira, tempo, demoData }
  );
  for (const warning of result.warnings) {
    console.warn('[jira:issues]', warning);
  }
  return result.issues.map(issue => ({
    ...issue,
    lastWorkedAt: result.latestWork?.has(String(issue.id))
      ? new Date(result.latestWork.get(String(issue.id))).toISOString() : null
  }));
}

function rankedLogIssues(issues) {
  const settings = store.getSettings();
  const context = {
    currentAccountId: settings.accountId,
    favoriteIssues: new Set(store.getFavorites().issues.map(String))
  };
  const catalog = issues.map(issue => ({
    ...issueDiscoveryService.publicIssue(issue, context),
    lastWorkedAt: issue.lastWorkedAt
  }));
  const ranked = choices(store.getActivityCaptures(), catalog, store.getActiveClock(), new Date(), {
    active: store.activeTopic(), filters: settings.issueFilters
  });
  const order = new Map(ranked.issues.map((issue, index) => [issue.id, index]));
  return issues.map(issue => ({ ...issue, topicRank: order.get(String(issue.id)) ?? null }));
}

const demoRemote = {
  listWorklogsForUser: demoData.listWorklogsForUser,
  getWorklog(id) {
    const row = demoData.listWorklogsForUser().find((r) => String(r.tempoWorklogId) === id);
    if (!row) throw Object.assign(Error('Demo worklog missing'), { status: 404 });
    return row;
  },
  ...Object.fromEntries(
    ['createWorklog', 'updateWorklog', 'deleteWorklog'].map((method) => [
      method,
      (input, hooks) => {
        hooks.beforeMutation();
        return demoData[method](input);
      }
    ])
  )
};
const writes = require('./src/worklogCoordinator').coordinator({
  store,
  account: () => {
    if (operations.updatingCredentials) throw Error('Wait for credentials to finish saving.');
    return getSettingsForRenderer().accountId;
  },
  remote: () => (isDemoMode() ? demoRemote : tempo),
  async confirmMissing({ kind, body, target }) {
    if (operations.checkpointReviewBusy) return false;
    const answer = await dialog.showMessageBox({
      type: 'warning',
      message: 'The previous change is still unconfirmed. Have you checked Tempo?',
      detail: [kind, target, body.startDate, body.startTime, body.description]
        .filter(Boolean)
        .join(' · '),
      buttons: ['Keep locked', 'I checked Tempo — unlock for retry'],
      defaultId: 0,
      cancelId: 0
    });
    return answer.response === 1;
  }
});
const { changeAccount, requireAccountIdle, registerHandlers: registerAccountHandlers, saveSettings } = require('./src/accountController').registerAccount({
  PREVIEW_NAG,
  accountChanged,
  calendar,
  configViews,
  demoData,
  dialog,
  forcedDemo,
  getAppWindow: () => appWindow,
  getSettingsForRenderer,
  ipcMain,
  isDemoMode,
  operations,
  path,
  refreshTodayLogged,
  scheduleReminder,
  store,
  writes
});

function accountChanged(version, next) {
  if (version !== store.context()) {
    lastCheckIn = null;
    todayLoggedSeconds = lastTodayFetchAt = lastTodayAttemptAt = 0;
    todayLedger = [];
    reviewNotice?.close();
    lastTodayYmd = '';
    dailyCompletionSnoozeUntil = 0;
    invalidateIssueListCache();
    dismissNag();
    closeReview();
    if (appWindow && activeAppView !== 'settings') appWindow.reload();
    petWindow?.reload();
    rebuildContextMenu();
    broadcastTick();
  }
  return next;
}
async function createWorklogAndTrack(payload = {}) {
  const res = await writes.run('create', payload);
  store.invalidateUndo();
  rescheduleReminderAfterWorklog(payload);
  refreshTodayLogged();
  closeReminderNotification();
  return res;
}

function notifyStagedDraftsChanged() {
  rebuildContextMenu();
  broadcastTick();
  reviewView?.webContents.send('review-sources-changed');
  sendToAppWindow('staged-drafts-changed', {
    count: store.getStagedTimesheetDrafts().length
  });
}

// ------------------------------------------------------------------
// IPC handlers
// ------------------------------------------------------------------

function registerIpc() {
  const fromSettings = event => event.sender === appWindow?.webContents && event.senderFrame?.url.endsWith('/settings.html');
  const fromPet = event => event.sender === petWindow?.webContents && event.senderFrame?.url.endsWith('/pet.html');
  const sendPetAppearance = appearance => {
    if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send('pet:appearanceChanged', appearance);
    return appearance;
  };
  ipcMain.handle('pet:getAppearance', event => {
    if (!fromSettings(event) && !fromPet(event)) throw Error('Open pet or Settings first.');
    return petAppearance.read();
  });
  ipcMain.handle('pet:rename', async (event, name) => {
    if (!fromSettings(event)) throw Error('Open Settings first.');
    return sendPetAppearance(await petAppearance.rename(name));
  });
  ipcMain.handle('pet:importAppearance', async (event, name) => {
    if (!fromSettings(event)) throw Error('Open Settings first.');
    const result = await dialog.showOpenDialog(appWindow, { title: 'Choose your pet image', properties: ['openFile'], filters: [{ name: 'Pet images', extensions: ['png', 'jpg', 'jpeg'] }] });
    if (result.canceled || !result.filePaths.length) return petAppearance.read();
    return sendPetAppearance(await petAppearance.import(result.filePaths[0], name));
  });
  ipcMain.handle('pet:resetAppearance', async event => {
    if (!fromSettings(event)) throw Error('Open Settings first.');
    return sendPetAppearance(await petAppearance.reset());
  });
  ipcMain.handle('profile:version', () => store.context());
  function scoped(channel, handler) {
    ipcMain.handle(channel, async (event, version, ...args) => {
      store.assertContext(version);
      const result = await handler(event, ...args);
      store.assertContext(version);
      return result;
    });
  }
  registerAccountHandlers();
  ipcMain.handle('config:set', async (_e, patch, secrets) => {
    if (_e.senderFrame.url.endsWith('/settings.html') && !secrets) secrets = {};
    if (secrets && !_e.senderFrame.url.endsWith('/settings.html')) throw Error('Open Settings first.');
    if (!_e.senderFrame.url.endsWith('/settings.html')) {
      if (!patch?.issueFilters) throw Error('Open Settings first.');
      patch = { issueFilters: patch.issueFilters };
    } else patch = configViews.editableSettings(patch);
    for (const [key,max] of [['maxDailyHours',24],['maxWeeklyHours',168]]) {
      if (Object.hasOwn(patch,key) && (!Number.isInteger(patch[key]*4) || patch[key]<0.25 || patch[key]>max))
        throw Error('Use quarter hours between 0.25 and '+max+'.');
    }
    requireAccountIdle();
    const togglePet = typeof patch?.petVisible === 'boolean' && patch.petVisible !== store.getSettings().petVisible;
    const applyPet = () => { if (togglePet) patch.petVisible ? showPetWindow() : dismissPetWindow(); };
    if (PREVIEW_NAG) {
      applyPet();
      store.setSettings({ nagExpandSeconds: patch?.nagExpandSeconds });
      return;
    }
    const next = await saveSettings(patch, secrets);
    applyPet();
    if (secrets && !next.accountId && next.jiraBaseUrl && next.jiraEmail) refreshTodayLogged();
    if (lastCheckIn?.scope !== prompts.context()) lastCheckIn = null;
    if (patch?.issueFilters) dismissNag();
    if (!next.remindersEnabled || (prompts.active && prompts.context() !== prompts.active.context))
      dismissNag();
    invalidateIssueListCache();
    applyNativeTheme();
    if (!forcedDemo) registerWorkflowShortcuts();
    buildAppMenu();
    scheduleReminder();
    rebuildContextMenu();
    if (!forcedDemo && process.platform !== 'linux') {
      app.setLoginItemSettings({ openAtLogin: !!next.launchAtLogin, openAsHidden: true });
    }
    return;
  });

  ipcMain.handle('creds:status', async () =>
    isDemoMode() ? demoData.credentials() : store.credentialStatus()
  );
  ipcMain.handle('jira:test', async (_e, options = {}) => {
    if (forcedDemo || configViews.shouldUseDemoConnection(store.getSettings(), options)) {
      const me = demoData.testJira();
      invalidateIssueListCache();
      return me;
    }
    return jira.testConnection();
  });

  scoped('kanban:getBoardConfig', async (_e, boardId) => {
    if (isDemoMode()) return demoData.getBoardConfiguration(boardId);
    return jira.getBoardConfiguration(boardId);
  });

  scoped('kanban:getBoardIssues', async (_e, boardId, opts) => {
    if (isDemoMode()) return demoData.getBoardIssues(boardId, opts || {});
    return jira.getBoardIssues(boardId, opts || {});
  });

  ipcMain.handle('tempo:test', async (_e, options = {}) => {
    if (forcedDemo || configViews.shouldUseDemoConnection(store.getSettings(), options)) {
      return demoData.testTempo();
    }
    return tempo.testConnection();
  });

  ipcMain.handle('calendar:test', async (_e, options = {}) => (
    forcedDemo || configViews.shouldUseDemoConnection(store.getSettings(), options)
      ? demoData.testCalendar()
      : calendar.testConnection()
  ));

  scoped('calendar:list', async (_e, range) => {
    const version = store.context();
    const settings = store.getSettings();
    const activities = isDemoMode()
      ? demoData.calendarActivities(range || {})
      : await calendar.listActivities(range || {}, {
          includePeople: !!settings.calendarIncludePeople,
          includeBody: !!settings.calendarIncludeBody,
          declinedAttendeeEmails: [settings.jiraEmail]
        });
    store.assertContext(version);
    const conversions = await require('./src/calendarConversions').verifiedLinks(
      activities,
      store.getCalendarConversions(),
      isDemoMode() ? demoRemote : tempo,
      getSettingsForRenderer().accountId,
      () => store.assertContext(version),
      (id) => store.invalidateWorklog(id, true)
    );
    // Keep converted events visible so renderers can show positive
    // reconciliation evidence instead of silently removing the hint.
    return activities.map((activity) => {
      const conversion = conversions.get(String(activity?.sourceId || ''));
      return conversion
        ? {
            ...activity,
            calendarConversion: {
              worklogId: conversion.worklogId,
              date: conversion.date
            }
          }
        : activity;
    });
  });
  scoped('jira:issues', async (_e, request) => {
    const opts = request && typeof request === 'object'
      ? request
      : { overrideJql: typeof request === 'string' ? request : '' };
    const overrideTrim = String(opts.overrideJql || opts.jql || '').trim();
    const forceRefresh = !!opts.forceRefresh;
    const cacheKey = getIssueListCacheKey(overrideTrim);
    const present = issues => opts.ranked ? rankedLogIssues(issues) : issues;

    if (!forceRefresh && issueListCache?.key === cacheKey) {
      return present(issueListCache.issues);
    }

    if (issueListInflight.has(cacheKey)) {
      return present(await issueListInflight.get(cacheKey));
    }

    const requestPromise = loadIssueListForRenderer(overrideTrim)
      .then((issues) => {
        issueListCache = {
          key: cacheKey,
          issues,
          loadedAt: Date.now()
        };
        return issues;
      })
      .finally(() => {
        issueListInflight.delete(cacheKey);
      });
    issueListInflight.set(cacheKey, requestPromise);
    return present(await requestPromise);
  });

  scoped('jira:projectIssues', async (_e, { projectKey, query, maxResults } = {}) => {
    if (isDemoMode()) return demoData.searchProjectIssues({ projectKey, query, maxResults });
    return jira.searchProjectIssues({ projectKey, query, maxResults });
  });

  scoped('jira:projects', async (_e, { query, maxResults } = {}) => {
    if (isDemoMode()) return demoData.searchProjects({ query, maxResults });
    return jira.searchProjects({ query, maxResults });
  });

  scoped('jira:createIssueTypes', async (_e, projectKey) => {
    if (isDemoMode()) return demoData.getCreateIssueTypes(projectKey);
    return jira.getCreateIssueTypes(projectKey);
  });

  const checkpointReview = require('./src/checkpointReview');
  const resolveCheckpointIssues = ids => isDemoMode()
    ? Promise.resolve(demoData.getIssuesFullByIds(ids)) : jira.getIssuesFullByIds(ids);
  const listCheckpointWorklogs = range => isDemoMode()
    ? Promise.resolve(demoData.listWorklogsForUser(range)) : tempo.listWorklogsForUser(range);
  const { reviewReservations, checkReservations } = require('./src/worklogController').registerWorklog({
    changeAccount,
    createWorklogAndTrack,
    demoData,
    dismissNag,
    getReviewView: () => reviewView,
    invalidateIssueListCache,
    isDemoMode,
    jira,
    listCheckpointWorklogs,
    operations,
    prompts,
    refreshTodayLogged,
    requireAccountIdle,
    scoped,
    sendToAppWindow,
    store,
    tempo,
    topicAllowed,
    unifiedReview,
    writes,
    ymd
  });

  ipcMain.handle('jira:myFilters', async () => {
    if (isDemoMode()) return demoData.getMyFilters();
    return jira.getMyFilters();
  });

  ipcMain.handle('jira:getFilter', async (_e, id) => {
    if (isDemoMode()) return demoData.getFilterById(id);
    return jira.getFilterById(id);
  });

  // Smoke-test a JQL string without committing it to the chain. Returns the
  // hit count so the Settings UI can show "N issues" next to the entry.
  ipcMain.handle('jira:testJql', async (_e, jqlStr) => {
    const jql = String(jqlStr || '').trim();
    if (!jql) throw new Error('JQL is empty.');
    if (isDemoMode()) return demoData.testJql(jql);
    const issues = await jira.searchIssues({ jql, maxResults: 50 });
    return { count: issues.length, sample: issues.slice(0, 5).map((i) => ({ key: i.key, summary: i.summary })) };
  });

  scoped('timesheetDrafts:list', async () => (
    stagedDraftService.getStagedTimesheetDrafts()
  ));
  // Legacy mutation endpoints cannot bypass the unified review/approval flow.
  for (const channel of ['timesheetDrafts:update', 'timesheetDrafts:dismiss', 'timesheetDrafts:accept']) {
    ipcMain.handle(channel, () => { throw new Error('Open Review time to edit, discard or approve staged drafts.'); });
  }

  require('./src/reviewController').registerReview({
    broadcastTick,
    checkReservations,
    checkpointReview,
    clearCheckIn: () => { lastCheckIn = null; },
    closeReview,
    createWorklogAndTrack,
    dailyReview,
    dialog,
    getAppWindow: () => appWindow,
    getReviewView: () => reviewView,
    getSettingsForRenderer,
    ipcMain,
    isSuspended: () => systemSuspended,
    listCheckpointWorklogs,
    makeWindow,
    notifyStagedDraftsChanged,
    operations,
    prompts,
    rebuildContextMenu,
    resolveCheckpointIssues,
    reviewReservations,
    scoped,
    screen,
    showCheckpointReview,
    store,
    timelineChanged,
    unifiedReview,
    writes
  });

  scoped('favorites:get', async () => store.getFavorites());
  scoped('favorites:toggleProject', async (_e, key) => {
    const result = store.toggleFavoriteProject(key);
    invalidateIssueListCache();
    return result;
  });
  scoped('favorites:toggleIssue', async (_e, id) => {
    const result = store.toggleFavoriteIssue(id);
    invalidateIssueListCache();
    return result;
  });

  ipcMain.handle('ui:openSettings', async () => { showSettingsWindow(); });
  ipcMain.handle('ui:openLog', async () => { showLogWindow(); });
  ipcMain.handle('ui:openTimesheet', async () => { showTimesheetWindow(); });
  ipcMain.handle('ui:openKanban', async () => { showKanbanWindow(); });
  ipcMain.handle('ui:close', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    hideWindowSafely(win);
  });
  ipcMain.handle('ui:snooze', async () => snoozeSmart());
  ipcMain.handle('reminder:status', async () => getReminderStatus());
  ipcMain.handle('diagnostics:get', async () => getDiagnostics());
  ipcMain.handle('reminder:test', () => {
    showNagWindow(true);
  });
  ipcMain.handle('pet:picker', (event, preview) => {
    const page = reviewView?.webContents || appWindow?.webContents;
    if (!preview && event.sender === page && appWindow?.isVisible()) {
      showNagWindow(true, 'manual', appWindow);
      return;
    }
    if (event.sender !== petWindow?.webContents || !petWindow.isVisible()) return;
    if (preview && prompts.active) return;
    showNagWindow(!preview, preview ? 'peek' : 'manual');
  });
  ipcMain.on('nag:editing', (event, id, editing) => {
    const p = prompts.active;
    if (!p || p.id !== id || p.win.webContents !== event.sender) return;
    p.editing = editing === true;
    clearTimeout(p.timer);
    if (!p.editing && p.kind === 'reminder') prompts.arm(p);
  });
  ipcMain.on('nag:drawer', (event, id, height) => {
    const p = prompts.active;
    if (!p || p.id !== id || p.win.webContents !== event.sender) return;
    if (Number.isInteger(height) && height >= 0 && height <= 200) p.win.setDrawerHeight(height);
  });
  ipcMain.on('nag:pin', (event, id) => {
    const p = prompts.active;
    if (p && p.id === id && p.win.webContents === event.sender) prompts.promote('manual');
  });
  ipcMain.handle('nag:local', (event, id) => {
    const p = prompts.require(event, id);
    const captures = store.getActivityCaptures();
    const clock = store.getActiveClock();
    const pins = new Set(store.getFavorites().issues.map(String));
    const cached = store
      .readPromptCache(p.context)
      .map((i) => ({ ...i, favoriteIssue: pins.has(String(i.id)) }));
    p.local = { captures, clock };
    const result = choices(captures, cached, clock, new Date(), {
      active: store.activeTopic(),
      filters: store.getSettings().issueFilters
    });
    registerChoices(p, result.issues);
    p.ranked = result.issues;
    return {
      kind: p.kind,
      withPet: !!petWindow?.isVisible(),
      progress: reviewProgress(),
      demoMode: isDemoMode(),
      undo: store.timelineStatus().undoId,
      issues: p.ranked.slice(0, 4),
      total: p.ranked.length,
      currentId: result.currentId,
      currentSince: result.currentSince,
      expandSeconds: store.getSettings().nagExpandSeconds,
      clock,
      paused: store.timelineStatus().paused,
      snoozeLabel: getSmartSnoozeLabel()
    };
  });
  ipcMain.handle('nag:page', async (event, id, offset, searchAll) => {
    const p = prompts.require(event, id);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Invalid topic offset');
    const pages = p.pages;
    if (pages?.length && (searchAll || offset + 20 >= p.ranked.length)) {
      // Ordinary scrolling fetches a page at a time. Explicit search drains the cursors.
      await discover(async () => {
        do {
          const page = pages[0];
          const items = await page();
          pages.shift();
          prompts.require(event,id);
          if (p.pages !== pages) return;
          const filters = store.getSettings().issueFilters;
          for (const item of items) {
            if (!topicAllowed(item,filters)) {
              p.candidates.delete(item.id);
              p.excluded.add(item.id);
            } else if (!p.excluded.has(item.id) && !p.candidates.has(item.id)) {
              registerChoices(p,[item]);
              p.ranked.push(item);
            }
          }
        } while (pages.length && (searchAll || offset >= p.ranked.length));
      }, p.abort.signal);
    }
    const items = p.ranked.slice(offset, searchAll ? undefined : offset+20);
    return {items, total:p.ranked.length, more:!!pages?.length, removed:[...(p.excluded || [])]};
  });
  ipcMain.handle('nag:refresh', async (event, id) => {
    const p = prompts.require(event, id);
    let result;
    const pages = [];
    const recentIds = [...new Set((p.local?.captures || []).slice(-40).map(c => c.issueId).filter(Boolean))];
    try {
      result = await discover(
        () => issueDiscoveryService.getIssueSuggestions({ forCapture: true }, null, {pages, recentIds}),
        p.abort.signal
      );
    } catch {
      return { issues: [], partial: true };
    }
    if (prompts.active !== p || p.context !== prompts.context()) return { issues: [], partial: true };
    const filters = store.getSettings().issueFilters;
    // Retain known status on recent topics absent from a partial refresh.
    const returned = new Set([...result.suggestions, ...(result.completed || [])].map(i => String(i.id)));
    const retained = store
      .readPromptCache(p.context)
      .filter((i) => !returned.has(String(i.id)) && !topicAllowed(i, filters));
    const catalog = [...result.suggestions, ...retained, ...(result.completed || [])];
    const ranked = choices(p.local?.captures || [], catalog, p.local?.clock, new Date(), {
      active: store.activeTopic(),
      filters
    });
    const excluded = catalog.filter((i) => !topicAllowed(i, filters)).map((i) => String(i.id));
    p.pages = pages;
    p.excluded = new Set(excluded);
    for (const key of excluded) p.candidates.delete(key);
    registerChoices(p, ranked.issues);
    const recent = new Set(recentIds);
    const cache = catalog.filter(
      (item, index) => index < 40 || item.favoriteIssue || recent.has(String(item.id))
    );
    try {
      store.savePromptCache(p.context, cache);
    } catch (_) {
      /* current session remains usable */
    }
    if (!result.warnings?.length || ranked.issues.length || excluded.length) {
      p.ranked = ranked.issues;
    }
    return {
      issues: p.ranked.slice(0, 4),
      total: p.ranked.length,
      currentId: ranked.currentId,
      currentSince: ranked.currentSince,
      excluded, more: !!pages.length,
      partial: !!result.warnings?.length
    };
  });
  ipcMain.handle('nag:action', (event, id, action, key) => {
    const p = prompts.require(event, id);
    if (action === 'close') {
      if (p.kind === 'reminder') return snoozeSmart();
      prompts.close();
      return;
    }
    if (action === 'undo') return timelineAction('undo', key);
    if (action === 'hidePet' && petWindow?.isVisible()) {
      if (p.kind !== 'reminder') dismissNag();
      dismissPetWindow();
      return;
    }
    if (action === 'clock') {
      dismissNag();
      return showLogWindow({clockAction:store.getActiveClock()?'clock-out':'clock-in'});
    }
    if (action === 'snooze') return snoozeSmart();
    if (['pause', 'resume', 'finish'].includes(action)) return timelineAction(action);
    if (action === 'review') return showCheckpointReview();
    if (action === 'manual') {
      dismissNag();
      scheduleReminder();
      return showLogWindow(store.getActiveClock() ? { clockAction: 'clock-out' } : {});
    }
    if (action !== 'capture') throw Error('Unknown check-in action');
    const item = p.candidates.get(key);
    if (!item) return { failed: true, message: 'Topic no longer available. Choose another.' };
    try {
      if (operations.updatingCredentials || operations.checkpointReviewBusy || writes.busy) throw Error('Wait for the current save to finish.');
      if (!topicAllowed(item, store.getSettings().issueFilters))
        throw Error('Topic no longer available. Choose another.');
      if (store.getActiveClock()?.startedAt !== p.local?.clock?.startedAt)
        throw Error('Timer changed. Reopen Check in now.');
      const saved = store.saveActivityCapture(item, p.context);
      lastCheckIn = { id: saved.id, key: item.key, at: Date.now(), undo: true, scope: p.context };
    } catch (error) {
      clearTimeout(p.timer);
      return { failed: true, message: error.message };
    }
    timelineChanged();
  });
  scoped('timeline:undo', (_e, id) => timelineAction('undo', id));

  ipcMain.handle('ui:openExternal', async (_e, url) => {
    if (url && typeof url === 'string') {
      await openExternal(url);
    }
  });

  ipcMain.handle('pet:logCalendarActivity', async (event, activity, issueId, promptId) => {
    const p = prompts.require(event, promptId);
    const issue = p.candidates.get(issueId);
    if (!issue || issue.kind === 'project' || !topicAllowed(issue, store.getSettings().issueFilters))
      throw Error('Issue no longer available.');
    if (!activity || typeof activity !== 'object' || !activity.start || !activity.end) return;
    dismissNag();
    showLogWindow();
    sendToLogWindow('calendar-draft', {
      issue: { id: issue.id, key: issue.key, summary: issue.summary,
        projectKey: issue.project.key, projectName: issue.project.name },
      source: String(activity.source || ''),
      sourceId: String(activity.sourceId || ''),
      title: String(activity.title || '').slice(0, 500),
      start: String(activity.start),
      end: String(activity.end),
      allDay: !!activity.allDay
    });
  });
  ipcMain.on('pet:setInteractive', (event, interactive) => {
    if (event.sender !== petWindow?.webContents || !petWindow || petWindow.isDestroyed()) return;
    if (prompts.active?.win.base && prompts.active.win.attached) return;
    petWindow.setIgnoreMouseEvents(!interactive, { forward: true });
  });
  ipcMain.on('pet:dragBy', (event, delta = {}) => {
    if (event.sender !== petWindow?.webContents || !petWindow || petWindow.isDestroyed()) return;
    const current = prompts.active?.win.base || petWindow.getBounds();
    const proposed = {
      ...current,
      x: current.x + (Number(delta.dx) || 0),
      y: current.y + (Number(delta.dy) || 0)
    };
    const display = screen.getDisplayMatching(proposed);
    const next = clampBounds(proposed, display.workArea);
    if (prompts.active?.win.base) prompts.active.win.base = {...current,x:next.x,y:next.y};
    else petWindow.setPosition(next.x, next.y, false);
    if (prompts.active?.win.base) positionNagWindowNearTempo(prompts.active.win);
  });

  // Clock-in/out — track an active session against a single Jira issue.
}

// ------------------------------------------------------------------
// App lifecycle
// ------------------------------------------------------------------

app.on('second-instance', (_event, argv = []) => {
  if (PREVIEW_NAG) { showNagWindow(true); return; }
  const urlArg = argv.find((arg) => String(arg).startsWith(`${CUSTOM_PROTOCOL}://`));
  if (urlArg && handleDeepLink(urlArg)) return;
  showLogWindow();
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

app.whenReady().then(() => {
  if (!forcedDemo) registerDeepLinkProtocol();
  applyNativeTheme();
  buildAppMenu();
  // macOS dock icon.
  if (process.platform === 'darwin' && app.dock && typeof app.dock.setIcon === 'function') {
    try { app.dock.setIcon(nativeImage.createFromPath(APP_ICON_PATH)); } catch (_) { /* ignore */ }
  }

  // Sleep / wake / lock-screen detection.
  powerMonitor.on('suspend', () => setSystemSuspended(true));
  powerMonitor.on('resume',  () => setSystemSuspended(false));
  // macOS lock/unlock screen also counts as "away".
  powerMonitor.on('lock-screen',   () => setSystemSuspended(true));
  powerMonitor.on('unlock-screen', () => setSystemSuspended(false));

  registerIpc();
  if (PREVIEW_FORMS) {
    store.setSettings({...demoData.withDemoSettings(store.getSettings()), demoMode:true, petVisible:true});
    // The isolated forms preview has no prior check-ins. Include two editable
    // example drafts and a gap so Review can be tried immediately.
    const sampleDay = new Date();
    if (sampleDay.getHours() < 9) sampleDay.setDate(sampleDay.getDate() - 1);
    const date = ymd(sampleDay);
    store.setCheckpointReviewRows(['07','08'].map((hour,index)=>{
      const issue = demoData.allIssues().find(item=>item.key===['APP-101','APP-129'][index]);
      return {
        id:'preview-'+hour, revision:1, source:'checkpoint', state:'pending',
        issueId:String(issue.id), issueKey:issue.key, issueSummary:issue.summary,
        projectKey:issue.projectKey, projectName:issue.projectName, description:issue.summary,
        startDate:date, endDate:date, startTime:hour+':00', endTime:hour+':30'
      };
    }));
    applyNativeTheme();
    createTray();
    showPetWindow();
    scheduleReminder();
    startTicker();
    refreshTodayLogged();
    showLogWindow();
    return;
  }
  if (PREVIEW_REVIEW) {
    store.setSettings({ ...demoData.withDemoSettings(store.getSettings()), themePreference: 'light' });
    applyNativeTheme(); showCheckpointReview(); return;
  }
  if (PREVIEW_NAG) {
    store.setSettings({
      ...demoData.withDemoSettings(store.getSettings()),
      nagAutoDismissSeconds: 0,
      themePreference: 'light'
    });
    applyNativeTheme();
    // The review build has its own tray and never starts the local MCP server.
    tray = new Tray(buildTrayImage());
    updatePreviewTray();
    if (store.getSettings().petVisible !== false) showPetWindow();
    if (process.argv.includes('--sample-topic') && !store.getActivityCaptures().length) {
      seedDemoTopic()
        .then(() => showNagWindow())
        .catch((error) => {
          console.error(error);
          app.exit(1);
        });
    } else showNagWindow();
    return;
  }
  if (CAPTURE_DEMO_SCREENSHOTS) {
    captureDemoScreenshots().catch((err) => {
      console.error('[screenshots] failed:', err);
      app.isQuitting = true;
      app.quit();
    });
    return;
  }
  startMcpHttpServer({
    context: store.context,
    getStagedTimesheetDrafts: () => (
      stagedDraftService.getStagedTimesheetDrafts()
    ),
    stageTimesheetDrafts: async (args) => {
      if (operations.updatingCredentials || operations.checkpointReviewBusy || operations.mcpStagingBusy) throw new Error('Review or staging is in progress. Try again shortly.');
      require('./src/history').requireIdentity(store.getSettings());
      unifiedReview.assertCanStage(store.getCheckpointReviewRows(), args);
      operations.mcpStagingBusy = true;
      try {
        const result = await stagedDraftService.stageTimesheetDrafts(args);
        notifyStagedDraftsChanged();
        return result;
      } finally { operations.mcpStagingBusy = false; }
    }
  }).then((server) => {
    mcpHttpServer = server;
    console.log(`[mcp] Worklog Buddy listening at ${server.url}`);
  }).catch((error) => {
    console.error('[mcp] failed to start:', error?.message || error);
  });
  createTray();
  registerWorkflowShortcuts();
  createInitialAppWindow();
  if (store.getSettings().petVisible !== false) showPetWindow();
  scheduleReminder();
  startTicker();
  // Fire-and-forget — the ticker will retry on its own cadence.
  refreshTodayLogged();

  // If the user hasn't configured anything yet, open Settings on first run.
  const s = store.getSettings();
  if (!s.jiraBaseUrl || !s.jiraEmail) {
    showSettingsWindow();
  }
  if (!isDemoMode() && s.accountId && !store.migrationNotice()) {
    try {
      if (store.legacyRecords().length) {
        dialog.showMessageBox({
          message:'Older Worklog Buddy records are available',
          detail:'Records without a verified owner were kept separate. Open Settings → Recovery to review them individually.',
          buttons:['Open Settings','Later'], cancelId:1
        }).then(({response}) => {
          store.acknowledgeMigration();
          if (response === 0) showSettingsWindow();
        }).catch(err => console.warn('Migration notice:',err.message));
      }
    } catch { console.warn('Check Settings → Recovery for unreadable history.'); }
  }
  const initialUrl = process.argv.find((arg) => String(arg).startsWith(`${CUSTOM_PROTOCOL}://`));
  if (initialUrl) handleDeepLink(initialUrl);
  processPendingDeepLinks();
  if (process.argv.includes('--show-nag')) showNagWindow();
  if (process.argv.includes('--review-checkpoints')) showCheckpointReview();
});

app.on('window-all-closed', (e) => {
  // Keep app alive in the tray.
  e.preventDefault();
});

app.on('before-quit', () => { app.isQuitting = true; dismissNag(); });

app.on('will-quit', () => {
  if (mcpHttpServer) {
    mcpHttpServer.close().catch(() => {});
    mcpHttpServer = null;
  }
  unregisterWorkflowShortcuts();
});
