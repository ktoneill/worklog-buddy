const test = require('node:test');
const assert = require('node:assert/strict');
const { latestWorklogTimes, createCapture, rankCaptureIssues } = require('../src/activityCaptures');
const issue = (id, extra = {}) => ({ id, key: `APP-${id}`, summary: 'Work', project: { key: 'APP' }, status: { category: 'indeterminate' }, assignee: { isCurrentUser: true }, sources: [], ...extra });
test('capture records resolved issue and exact timestamp without duration or worklog', () => {
  const capture = createCapture(issue('1'), new Date('2026-10-27T14:42:00Z'));
  assert.equal(capture.capturedAt, '2026-10-27T14:42:00.000Z');
  assert.equal(capture.issueId, '1');
  assert.equal(capture.state, 'unreviewed');
  assert.equal(capture.duration, undefined);
  assert.equal(capture.worklogId, undefined);
  assert.notEqual(capture.id, createCapture(issue('1')).id);
  assert.throws(() => createCapture(issue('bad')));
});
test('distinct actual starts outrank pins, assignments and Jira edits, excluding future and done', () => {
  const now = new Date('2026-12-16T12:00:00');
  const times = latestWorklogTimes(['09:00','10:30','08:00','13:00'].map((startTime,i)=>({
    issue:{id:[1,2,2,3][i]}, startDate:'2026-12-16', startTime
  })), now);
  assert.equal(times.size,2);
  const result = rankCaptureIssues([
    issue('1', {lastWorkedAt:new Date(times.get('1')).toISOString()}),
    issue('2', {lastWorkedAt:new Date(times.get('2')).toISOString(), assignee:{isCurrentUser:false}, status:{category:'new'}}),
    issue('3',{favoriteIssue:true,assignee:{isCurrentUser:false}}),
    issue('4',{sources:['activity']}),
    issue('5',{status:{category:'done'}}),
    issue('6',{capturedAt:'2026-12-16T10:00:00'}),
    issue('7',{lastWorkedAt:'2026-10-01T10:00:00',assignee:{isCurrentUser:false}})
  ],null,now);
  assert.deepEqual(result.map(i=>i.id),['2','6','1','3','4','7']);
});
test('current topic survives reload and continue/switch link checkpoints', () => {
  const { currentTopic } = require('../src/activityCaptures');
  assert.equal(currentTopic([]), null);
  const first = createCapture(issue('1'));
  const continued = createCapture(issue('1'), new Date(), first);
  const switched = createCapture(issue('2'), new Date(), continued);
  assert.equal(continued.action, 'continue');
  assert.equal(continued.previousCaptureId, first.id);
  assert.equal(switched.action, 'switch');
  assert.equal(switched.previousCaptureId, continued.id);
  const restored = JSON.parse(JSON.stringify([first, continued, switched]));
  assert.equal(currentTopic(restored).id, '2');
  assert.equal(currentTopic([first]).id, '1');
});
test('project checkpoints leave issue unresolved and can later switch to an issue', () => {
  const { currentTopic } = require('../src/activityCaptures');
  const project = { kind: 'project', project: { key: 'DEMO100', name: 'Demo / Installation' } };
  const first = createCapture(project);
  assert.equal(first.issueId, null);
  assert.equal(first.needsIssue, true);
  assert.equal(first.projectName, project.project.name);
  const restored = currentTopic(JSON.parse(JSON.stringify([first])));
  assert.equal(restored.id, 'project:DEMO100');
  assert.equal(createCapture(restored, new Date(), first).action, 'continue');
  const detailed = createCapture(issue('1'), new Date(), first);
  assert.equal(detailed.action, 'switch');
  assert.equal(detailed.previousCaptureId, first.id);
  assert.equal(detailed.needsIssue, false);
  assert.throws(() => createCapture({ kind: 'project', project: { key: 'X' } }));
});
