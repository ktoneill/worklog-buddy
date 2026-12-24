const test = require('node:test');
const assert = require('node:assert/strict');

const picker = require('../renderer/issuePicker');

test('recognizes exact Jira issue keys and derives their project key', () => {
  assert.equal(picker.isIssueKey('ptm-42'), true);
  assert.equal(picker.projectKeyFromIssueKey('ptm-42'), 'PTM');
  assert.equal(picker.isIssueKey('delivery engine'), false);
  assert.equal(picker.projectKeyFromIssueKey('delivery engine'), '');
});

test('matches issues by key, summary, project key, or project name', () => {
  const issue = {
    id: '10001',
    key: 'PTM-4',
    summary: 'Delivery Engine planning',
    projectKey: 'PTM',
    projectName: 'Platform Management'
  };
  assert.equal(picker.issueMatches(issue, 'ptm-4'), true);
  assert.equal(picker.issueMatches(issue, 'engine'), true);
  assert.equal(picker.issueMatches(issue, 'platform'), true);
  assert.equal(picker.issueMatches(issue, 'unrelated'), false);
});

test('merges issue sources by numeric id and preserves source priority', () => {
  const preferred = { id: '10001', key: 'PTM-4', summary: 'Preferred' };
  const duplicate = { id: '10001', key: 'PTM-4', summary: 'Duplicate' };
  const additional = { id: '10002', key: 'CID-90', summary: 'Additional' };
  assert.deepEqual(picker.mergeIssues([preferred], [duplicate, additional]), [preferred, additional]);
});

test('derives a unique sorted project catalog from issues', () => {
  const projects = picker.projectsFromIssues([
    { id: '2', projectKey: 'ZZZ', projectName: 'Internal' },
    { id: '1', projectKey: 'PTM', projectName: 'Delivery Engine' },
    { id: '3', projectKey: 'PTM', projectName: 'Delivery Engine' }
  ]);
  assert.deepEqual(projects, [
    { key: 'PTM', name: 'Delivery Engine' },
    { key: 'ZZZ', name: 'Internal' }
  ]);
});
