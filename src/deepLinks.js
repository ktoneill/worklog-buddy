const VALID_ACTIONS = new Set(['log', 'settings', 'timesheet', 'kanban', 'snooze']);

function parseTempoTrayUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || ''));
  } catch (_) {
    return null;
  }
  if (url.protocol !== 'worklogbuddy:') return null;

  const action = (url.hostname || url.pathname.replace(/^\/+/, '') || 'log').toLowerCase();
  if (!VALID_ACTIONS.has(action)) return null;

  const issue = (url.searchParams.get('issue') || url.searchParams.get('key') || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');

  return {
    action,
    issueKey: issue,
    raw: String(raw)
  };
}

module.exports = {
  parseTempoTrayUrl
};
