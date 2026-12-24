'use strict';
// Follow Jira's opaque cursor rather than guessing how many issues fit a page.
async function readSearchPages(fetchPage, { allPages = false, nextPageToken, onNext } = {}) {
  const issues = new Map();
  const seen = new Set();
  let token = nextPageToken;
  while (true) {
    const data = await fetchPage(token);
    for (const issue of data.issues || []) issues.set(String(issue.id), issue);
    if (data.isLast === true || !data.nextPageToken) break;
    const next = data.nextPageToken;
    if (seen.has(next) || next === token) throw new Error('Jira search returned a repeated page cursor. Retry loading suggestions.');
    if (!allPages) { onNext?.(next); break; }
    seen.add(next);
    token = next;
  }
  return [...issues.values()];
}
module.exports = { readSearchPages };
