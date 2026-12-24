const BUILT_IN_ALLOWED_HOSTS = new Set([
  'id.atlassian.com',
  'developer.atlassian.com',
  'support.atlassian.com',
  'apidocs.tempo.io',
  'help.tempo.io',
  'www.electronjs.org',
  'electronjs.org'
]);

function hostFromUrl(raw) {
  try {
    return new URL(String(raw || '')).hostname.toLowerCase();
  } catch (_) {
    return '';
  }
}

function allowedHostsFromSettings(settings = {}) {
  const hosts = new Set(BUILT_IN_ALLOWED_HOSTS);
  const jiraHost = hostFromUrl(settings.jiraBaseUrl);
  const tempoHost = hostFromUrl(settings.tempoBaseUrl);
  if (jiraHost) hosts.add(jiraHost);
  if (tempoHost) hosts.add(tempoHost);
  return hosts;
}

function isAllowedExternalUrl(raw, settings = {}) {
  let url;
  try {
    url = new URL(String(raw || ''));
  } catch (_) {
    return false;
  }
  if (url.protocol !== 'https:') return false;

  const host = url.hostname.toLowerCase();
  if (!host) return false;

  const allowed = allowedHostsFromSettings(settings);
  if (allowed.has(host)) return true;

  // Jira Cloud issue icons and user-entered Jira base URLs usually live under
  // atlassian.net. We still require HTTPS and do not allow arbitrary schemes.
  if (host.endsWith('.atlassian.net')) return true;
  return false;
}

async function openExternalSafe(shell, raw, settings = {}) {
  if (!isAllowedExternalUrl(raw, settings)) {
    throw new Error(`Blocked external URL: ${String(raw || '').slice(0, 160)}`);
  }
  await shell.openExternal(String(raw));
}

module.exports = {
  isAllowedExternalUrl,
  openExternalSafe,
  allowedHostsFromSettings
};
