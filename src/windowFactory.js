function createAppWindow(BrowserWindow, options = {}, deps = {}) {
  const {
    preloadPath,
    rendererSandboxEnabled = true,
    openExternal
  } = deps;

  const webPreferences = {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: !!rendererSandboxEnabled,
    ...(options.webPreferences || {})
  };

  const win = new BrowserWindow({
    ...options,
    webPreferences
  });

  if (typeof openExternal === 'function') {
    win.webContents.setWindowOpenHandler(({ url }) => {
      openExternal(url).catch((err) => console.warn('[shell] blocked external window:', err.message));
      return { action: 'deny' };
    });
  }

  return win;
}

module.exports = {
  createAppWindow
};
