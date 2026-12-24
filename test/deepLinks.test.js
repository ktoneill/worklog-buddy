const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTempoTrayUrl } = require('../src/deepLinks');

test('parses log deep links with issue keys', () => {
  assert.deepEqual(parseTempoTrayUrl('worklogbuddy://log?issue=abc-123'), {
    action: 'log',
    issueKey: 'ABC-123',
    raw: 'worklogbuddy://log?issue=abc-123'
  });
});

test('parses native view deep links', () => {
  assert.equal(parseTempoTrayUrl('worklogbuddy://timesheet').action, 'timesheet');
  assert.equal(parseTempoTrayUrl('worklogbuddy://kanban').action, 'kanban');
  assert.equal(parseTempoTrayUrl('https://example.com'), null);
});
