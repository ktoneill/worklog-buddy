const test = require('node:test');
const assert = require('node:assert/strict');
const { readSearchPages } = require('../src/jiraSearchPages');
test('all-page search follows server cursors and deduplicates overlapping pages', async () => {
  const calls = [];
  const result = await readSearchPages(async token => {
    calls.push(token);
    return token ? { issues: [{ id: '1' }, { id: '2' }], isLast: true }
      : { issues: [{ id: '1' }], nextPageToken: 'opaque' };
  }, { allPages: true });
  assert.deepEqual(calls, [undefined, 'opaque']);
  assert.deepEqual(result.map(i => i.id), ['1', '2']);
});
test('bounded callers still receive just their requested page', async () => {
  let calls = 0;
  const result = await readSearchPages(async () => { calls++; return { issues: [{ id: '1' }], nextPageToken: 'next' }; });
  assert.equal(calls, 1);
  assert.equal(result.length, 1);
});
test('broken pagination and failed pages surface errors instead of silently dropping data', async () => {
  await assert.rejects(readSearchPages(async () => ({ issues: [], nextPageToken: 'same' }), { allPages: true }), /repeated page cursor/);
  await assert.rejects(readSearchPages(async token => {
    if (token) throw new Error('Jira unavailable');
    return { issues: [], nextPageToken: 'next' };
  }, { allPages: true }), /Jira unavailable/);
});

test('deferred discovery returns the opaque cursor without following it',async()=>{
  const cursors = [];
  let requests = 0;
  await readSearchPages(async()=>{requests++;return {issues:[],nextPageToken:'next'};},
    {onNext:token=>cursors.push(token)});
  assert.deepEqual(cursors,['next']);
  assert.equal(requests,1);
});
