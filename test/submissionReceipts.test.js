'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const receipts = require('../src/submissionReceipts');

test('submission receipts are idempotent and contain no worklog content', () => {
  let state = receipts.record([], {
    id: 'mcp:batch-1:row-1',
    worklogId: '9001',
    date: '2026-10-10'
  }, { now: '2026-10-13T12:00:00.000Z' });
  state = receipts.record(state, {
    id: 'mcp:batch-1:row-1',
    worklogId: '9001',
    date: '2026-10-10'
  }, { now: '2026-10-13T12:01:00.000Z' });
  assert.equal(state.length, 1);
  assert.deepEqual(Object.keys(state[0]), ['id', 'worklogId', 'date', 'createdAt']);
  assert.equal(receipts.find(state, 'mcp:batch-1:row-1').worklogId, '9001');
});
