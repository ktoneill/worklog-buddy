'use strict';
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const COUNTDOWN_MS = 3000;

function countdown() {
  let remaining = COUNTDOWN_MS;
  let previous = null;
  return (now, paused, reset = false) => {
    if (reset) {
      remaining = COUNTDOWN_MS;
      previous = null;
    }
    // Ignore time before focus, while paused and across sleep or a stalled event loop.
    if (!paused && previous !== null && now - previous < 500)
      remaining = Math.max(0, remaining - (now - previous));
    previous = paused ? null : now;
    return Math.ceil(remaining / 1000);
  };
}

function showSubmissionPreview(parent, summary, { makeWindow, screen, suspended }) {
  return new Promise((resolve, reject) => {
    const popup = makeWindow({
      parent,
      modal: true,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      fullscreenable: false,
      useContentSize: true,
      width: 440,
      height: 192 + Math.min(summary.projects.length, 7) * 38,
      title: 'Submit to Tempo',
      webPreferences: { sandbox: true, preload: path.join(__dirname, 'submissionPreload.js') }
    });
    const contents = popup.webContents;
    const advance = countdown();
    let finished = false,
      pausedByPage = false,
      resetByPage = false,
      timer,
      lastStatus;
    function finish(approve, error) {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      parent.removeListener('closed', cancel);
      if (!popup.isDestroyed()) popup.destroy();
      if (error) reject(error);
      else resolve(approve);
    }
    const cancel = () => finish(false);
    const active = () =>
      !parent.isDestroyed() &&
      parent.isVisible() &&
      !parent.isMinimized() &&
      popup.isVisible() &&
      popup.isFocused() &&
      !suspended();
    function tick() {
      if (finished) return;
      const bounds = popup.getBounds();
      const { x, y } = screen.getCursorScreenPoint();
      const hover =
        x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height;
      const reset = resetByPage || hover;
      const paused = pausedByPage || reset || !active();
      const seconds = advance(performance.now(), paused, reset);
      if (!seconds) return finish(true);
      const status = seconds + '/' + paused;
      if (lastStatus !== status) contents.send('submission:tick', seconds, paused);
      lastStatus = status;
    }
    parent.once('closed', cancel);
    popup.once('closed', cancel);
    contents.once('render-process-gone', cancel);
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.ipc.on('submission:cancel', cancel);
    contents.ipc.on('submission:now', () => {
      if (timer && active()) finish(true);
    });
    contents.ipc.on('submission:pause', (_, paused, reset) => {
      resetByPage = reset === true;
      pausedByPage = paused === true;
      if (timer) tick();
    });
    contents.on('before-input-event', (event, key) => {
      if (key.type === 'keyDown' && key.key === 'Escape') {
        event.preventDefault();
        cancel();
      }
    });
    popup
      .loadFile(path.join(__dirname, '../renderer/submission.html'))
      .then(() => {
        if (finished) return;
        contents.send('submission:preview', summary);
      })
      .catch((error) => finish(false, error));
    // Only start after the preview has actually rendered.
    contents.ipc.once('submission:ready', () => {
      if (finished) return;
      popup.show();
      popup.focus();
      timer = setInterval(tick, 50);
      tick();
    });
  });
}
module.exports = { countdown, showSubmissionPreview };
