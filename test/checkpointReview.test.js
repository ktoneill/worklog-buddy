const test = require('node:test');
const assert = require('node:assert/strict');
const { proposeIntervals, timingFor, prepareSubmission, submitApproved } = require('../src/checkpointReview');
const point = (id, hhmm, extra = {}) => ({ id, capturedAt: `2026-10-27T${hhmm}:00`, issueId:'1', issueKey:'APP-1', issueSummary:'Build app', projectKey:'APP', projectName:'App project', ...extra });
const now = new Date('2026-10-27T18:00:00');
const deps = () => ({ now, accountId:'me', resolveIssues: async () => [{ id:'1', key:'APP-1', summary:'Build app', projectKey:'APP', projectName:'App project' }], listWorklogs:async () => [] });
function ready() { return proposeIntervals([point('a','09:00'),point('b','10:00',{issueId:'2'})],[],{now})[0]; }

test('proposals keep exact evidence, round shared boundaries and propose an active end', () => {
  const rows = proposeIntervals([point('a','09:02'),point('b','10:13',{issueId:null,kind:'project'}),point('c','11:00')],[],{now});
  assert.equal(rows[0].startTime,'09:00'); assert.equal(rows[0].endTime,'10:15');
  assert.equal(rows[0].observedStartAt,'2026-10-27T09:02:00');
  assert.equal(rows[1].issueId,null); assert.equal(rows[1].startTime,'10:15');
  assert.equal(rows[2].endTime,'18:00'); assert.equal(rows[2].observedEndAt,null);
  assert.ok(rows[2].proposedThroughAt);assert.match(rows[2].notes.join(' '),/Provisional/);
});
test('overnight and long gaps are flagged; short spans retain visible endpoints', () => {
  assert.equal(proposeIntervals([point('a','23:00'),{...point('b','09:00'),capturedAt:'2026-10-28T09:00:00'}],[],{now})[0].endTime,'');
  assert.match(proposeIntervals([point('a','09:00'),point('b','13:00')],[],{now})[0].notes.join(' '),/Long gap/);
  const short=proposeIntervals([point('a','09:01'),point('b','09:02',{issueId:'2'})],[],{now})[0];
  assert.equal(short.startTime,'09:01');assert.equal(short.endTime,'09:02');assert.match(short.notes.join(' '),/Short interval/);
});
test('refresh holds its provisional snapshot unless requested and preserves edits and history', () => {
  const captures=[point('a','09:00')];const first=proposeIntervals(captures,[],{now:new Date('2026-10-27T10:07:00')});
  assert.equal(first[0].endTime,'10:00');
  assert.deepEqual(proposeIntervals(captures,first,{now}),first);
  assert.equal(proposeIntervals(captures,first,{now,refreshCurrent:true})[0].endTime,'18:00');
  const closed=proposeIntervals([...captures,point('b','10:00',{issueId:'2'})],first,{now});
  assert.equal(closed[0].endTime,'10:00');
  const edited={...first[0],endTime:'09:30',editedAt:'saved'};
  assert.equal(proposeIntervals([...captures,point('b','10:00')],[edited],{now})[0].endTime,'09:30');
  const submitted={...edited,state:'submitted',worklogId:'99'};
  assert.equal(proposeIntervals([...captures,point('b','11:00')],[submitted],{now})[0].worklogId,'99');
});
test('incomplete, future, reversed and off-grid intervals cannot be approved', () => {
  assert.throws(() => timingFor({...ready(),endTime:''},now),/end time/);
  assert.throws(() => timingFor({...ready(),endTime:'09:07'},now),/15-minute/);
  assert.throws(() => timingFor({...ready(),endTime:'08:00'},now),/at least/);
  assert.throws(() => timingFor({...ready(),endTime:'19:00'},now),/future/);
});
test('customer-only rows need a resolved issue; canonical Jira metadata used for approval', async () => {
  const row=ready();
  await assert.rejects(prepareSubmission([{...row,issueId:null}],[row.id],deps()),/choose a Jira issue/);
  const prepared=await prepareSubmission([{...row,issueKey:'FAKE-9'}],[row.id],deps());
  assert.equal(prepared[0].issueKey,'APP-1'); assert.equal(prepared[0].payload.timeSpentSeconds,3600);
  const d=deps();d.resolveIssues=async()=>[];
  await assert.rejects(prepareSubmission([row],[row.id],d),/could not resolve/);
});
test('overlapping selected intervals and existing Tempo time block approval', async () => {
  const a=ready(), b={...ready(),id:'checkpoint_b',startTime:'09:30',endTime:'10:30'};
  await assert.rejects(prepareSubmission([a,b],[a.id,b.id],deps()),/overlap/);
  const d=deps();d.listWorklogs=async()=>[{startDate:a.startDate,startTime:'09:30:00',timeSpentSeconds:3600}];
  await assert.rejects(prepareSubmission([a],[a.id],d),/existing Tempo/);
});
test('no remote write before approval; uncertain writes freeze and stop the batch', async () => {
  const row=ready();const prepared=await prepareSubmission([row],[row.id],deps());let writes=0;const saved=[];
  const dependencies={createWorklog:async()=>{writes++;throw new Error('network');},saveRow:r=>saved.push(r)};
  await assert.rejects(submitApproved(prepared,dependencies),/approval/);assert.equal(writes,0);
  const result=await submitApproved([...prepared,{...prepared[0],id:'other'}],{...dependencies,approved:true});
  assert.equal(writes,1);assert.equal(saved[0].state,'submitting');assert.equal(saved[1].state,'uncertain');
  assert.equal(result.failed[0].uncertain,true);
});
test('submission keeps a stable receipt identity and marks success once', async () => {
  const row=ready();const prepared=await prepareSubmission([row],[row.id],deps());const saved=[];
  const result=await submitApproved(prepared,{approved:true,saveRow:r=>saved.push(r),createWorklog:async payload=>{
    assert.equal(payload.submissionId,row.id);return {tempoWorklogId:123};
  }});
  assert.deepEqual(result.succeeded,[row.id]);assert.equal(saved.at(-1).worklogId,'123');
  assert.equal(saved.at(-1).state,'submitted');
});
test('an exact already-created worklog can reconcile through the safe write path', async () => {
  const row=ready(); const d=deps();
  d.listWorklogs=async()=>[{issueId:'1',authorAccountId:'me',startDate:row.startDate,startTime:'09:00:00',timeSpentSeconds:3600,description:row.description}];
  assert.equal((await prepareSubmission([row],[row.id],d)).length,1);
});
test('refresh preserves a failed or retry-locked submission snapshot and its error', () => {
  const row = {...ready(),lastError:'Period locked',approvedPayload:{issueId:'1'},retryLocked:true};
  const refreshed=proposeIntervals([point('a','09:00'),point('b','11:00')],[row]);
  assert.equal(refreshed[0].endTime,'10:00');
  assert.equal(refreshed[0].lastError,'Period locked');
  assert.equal(refreshed[0].retryLocked,true);
});
test('legacy untouched short continuation rows combine and receive usable end times', () => {
  const captures=[point('a','15:55'),point('b','16:04'),point('c','16:08',{issueId:'2',issueKey:'APP-2'})];
  const legacy=captures.map(p=>({id:`checkpoint_${p.id}`,sourceCaptureId:p.id,state:'pending',revision:0,editedAt:null,startDate:'2026-10-27',startTime:'16:00',endTime:'',observedStartAt:p.capturedAt}));
  const rows=proposeIntervals(captures,legacy,{now:new Date('2026-10-27T17:07:00')});
  assert.equal(rows.length,2);assert.deepEqual(rows[0].sourceCaptureIds,['a','b']);
  assert.equal(rows[0].startTime,'16:00');assert.equal(rows[0].endTime,'16:15');
  assert.equal(rows[1].startTime,'16:15');assert.equal(rows[1].endTime,'17:00');
  assert.equal(timingFor(rows[0],now).timeSpentSeconds,900);
  assert.equal(timingFor(rows[1],now).timeSpentSeconds,2700);
});
test('combined submitted groups do not regenerate their absorbed continuation rows', () => {
  const captures=[point('a','09:00'),point('b','10:00'),point('c','11:00',{issueId:'2'})];
  const first=proposeIntervals(captures,[],{now});first[0]={...first[0],state:'submitted',worklogId:'88'};
  const updated=proposeIntervals([...captures,point('d','12:00',{issueId:'2'})],first,{now});
  assert.equal(updated.length,2);assert.equal(updated[0].worklogId,'88');
  assert.equal(updated.some(r=>r.id==='checkpoint_b'),false);
});
