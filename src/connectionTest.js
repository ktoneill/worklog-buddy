function endpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {}
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw Error('Enter an HTTPS service address without credentials, query or fragment.');
  return url.href.replace(/\/+$/, '');
}

async function testDraft(kind, input, { store, calendar, demo, request = fetch }) {
  if (demo) {
    switch (kind) {
      case 'calendar':
        return demo.testCalendar();
      case 'jira':
        return demo.testJira();
      case 'tempo':
        return demo.testTempo();
      case 'board':
        return demo.getBoardConfiguration(input.boardId);
      case 'jql':
        return demo.testJql(input.jql);
      default:
        throw Error('Unknown test.');
    }
  }
  if (kind === 'calendar') {
    const url = input.url ?? (await store.getCalendarIcsUrl());
    if (!url) throw Error('Enter a published calendar URL.');
    try {
      return await calendar.testConnection({ url });
    } catch {
      throw Error('Could not read the published calendar. Check its URL and sharing settings.');
    }
  }
  const tempo = kind === 'tempo';
  const base = endpoint(input.base);
  const saved = store.getSettings();
  const previous = tempo ? saved.tempoBaseUrl : saved.jiraBaseUrl;
  let token = input.token?.trim();
  if (!token && previous && endpoint(previous) === base && (tempo || input.email === saved.jiraEmail))
    token = await (tempo ? store.getTempoToken() : store.getJiraToken());
  if (!token) throw Error('Enter a token for this connection first.');
  if (!tempo && !input.email) throw Error('Enter your Jira email.');
  let route, body;
  switch (kind) {
    case 'jira':
      route = '/rest/api/3/myself';
      break;
    case 'tempo':
      route = '/4/worklogs?limit=1';
      break;
    case 'board':
      if (!/^\d+$/.test(input.boardId)) throw Error('Enter a numeric board ID.');
      route = '/rest/agile/1.0/board/' + input.boardId + '/configuration';
      break;
    case 'jql':
      route = '/rest/api/3/search/jql';
      body = JSON.stringify({ jql: input.jql, fields: ['summary'], maxResults: 50 });
      break;
    default:
      throw Error('Unknown test.');
  }
  const Authorization = tempo
    ? 'Bearer ' + token
    : 'Basic ' + Buffer.from(input.email + ':' + token).toString('base64');
  let response, data;
  try {
    response = await request(base + route, {
      headers: { Authorization, Accept: 'application/json', 'Content-Type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    });
    if (response.ok) data = await response.json();
  } catch {
    throw Error('Connection failed. Check the service address and network.');
  }
  if (!response.ok)
    throw Error('Test failed (HTTP ' + response.status + '). Check credentials and permissions.');
  if (kind === 'jira' && data?.accountId)
    return { displayName: data.displayName, emailAddress: data.emailAddress };
  if (kind === 'tempo' && Array.isArray(data?.results)) return { ok: true };
  if (kind === 'board' && data?.columnConfig?.columns)
    return { name: data.name, columns: data.columnConfig.columns };
  if (kind === 'jql' && Array.isArray(data?.issues))
    return { count: data.issues.length, sample: data.issues.slice(0, 3).map(({ key }) => ({ key })) };
  throw Error('Unexpected response. Check the service address.');
}
module.exports = { testDraft, endpoint };
