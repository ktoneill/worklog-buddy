(() => {
  const button = document.getElementById('daily-review');
  const undo = document.getElementById('daily-undo');
  const active = document.getElementById('daily-active');
  const callout = document.getElementById('ts-draft-review');
  function duration(seconds) {
    const minutes = Math.round(seconds / 60);
    return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '');
  }
  window.daySummary = (p) =>
    'Today · ' +
    (p.known ? duration(p.loggedSeconds) : '—') +
    ' logged · ' +
    duration(p.pendingSeconds) +
    ' pending';
  if (!button) return;
  button.onclick = () => window.api.openCheckpointReview();
  function render(status) {
    const p = status.reviewProgress;
    if (!p) return;
    const text = window.daySummary(p) + ' · ' + p.gaps + ' gap' + (p.gaps === 1 ? '' : 's');
    button.textContent = button.closest('.page-titlebar') && document.getElementById('log-time')
      ? (p.known ? duration(p.loggedSeconds) + ' logged today' : 'Review time')
      : text;
    if (callout) {
      callout.hidden = !p.count;
      document.getElementById('ts-draft-title').textContent =
        'Pending across all dates · ' +
        (p.count - p.imported) +
        ' check-ins · ' +
        p.imported +
        ' imported drafts · ' +
        p.older +
        ' older';
    }
    if (active) {
      active.textContent =
        status.activeClock?.issueKey || status.currentTopic?.key || (status.paused ? 'Paused' : '');
      undo.hidden = !status.undoId;
      undo.onclick = () =>
        window.api.undoTimeline(status.undoId).catch((error) => {
          active.textContent = error.message;
        });
    }
  }
  window.api.onReminderTick(render);
  window.api
    .getReminderStatus()
    .then(render)
    .catch(() => {});
})();
