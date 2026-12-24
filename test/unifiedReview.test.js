const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeMcpDrafts, reviewId, removableDraftIds, assertCanStage } = require('../src/unifiedReview');
const { proposeIntervals, prepareSubmission, submitApproved, overlap } = require('../src/checkpointReview');
const draft = (patch={}) => ({ id:'draft1',batchId:'batch',clientDraftId:'one',issueId:'1',issueKey:'APP-1',issueSummary:'Build',projectKey:'APP',projectName:'App',startDate:'2026-10-26',startTime:'09:00:00',timeSpentSeconds:3600,description:'Build',confirmedByUser:true,...patch });
const deps = () => ({now:new Date('2026-10-27T18:00:00'),accountId:'me',resolveIssues:async()=>[{id:'1',key:'APP-1',summary:'Build',projectKey:'APP',projectName:'App'}],listWorklogs:async()=>[]});
const checkpoint = () => proposeIntervals([
  {id:'a',capturedAt:'2026-10-26T10:00:00',issueId:'1',issueKey:'APP-1',issueSummary:'Build',projectKey:'APP',projectName:'App'},
  {id:'b',capturedAt:'2026-10-26T11:00:00',issueId:'2',projectKey:'APP',projectName:'App'}
])[0];

test('MCP staging confirmation is not submission approval; imported rows are pending', async () => {
  const rows=mergeMcpDrafts([], [draft()]);
  assert.equal(rows[0].source,'mcp');assert.equal(rows[0].state,'pending');
  assert.equal(rows[0].startTime,'09:00');assert.equal(rows[0].endTime,'10:00');
  const prepared=await prepareSubmission(rows,[rows[0].id],deps());let writes=0;
  await assert.rejects(submitApproved(prepared,{createWorklog:()=>{writes++;},saveRow:()=>{}}),/approval/);
  assert.equal(writes,0);
});
test('import is idempotent across restarts and regenerated draft record ids', () => {
  const first=mergeMcpDrafts([], [draft()]);
  const again=mergeMcpDrafts(JSON.parse(JSON.stringify(first)),[draft({id:'new-record-id'})]);
  assert.equal(again.length,1);assert.equal(again[0].id,first[0].id);
  assert.notEqual(reviewId(draft({batchId:'a:b',clientDraftId:'c'})),reviewId(draft({batchId:'a',clientDraftId:'b:c'})));
});
test('upstream changes refresh untouched drafts but preserve user edits with a notice', () => {
  const original=mergeMcpDrafts([], [draft()]);
  const updated=mergeMcpDrafts(original,[draft({description:'Revised'})]);
  assert.equal(updated[0].description,'Revised');assert.equal(updated[0].revision,1);
  const edited=[{...original[0],description:'My edit',editedAt:'saved'}];
  const kept=mergeMcpDrafts(edited,[draft({description:'Remote edit'})]);
  assert.equal(kept[0].description,'My edit');assert.match(kept[0].notes[0],/preserved/);
});
test('only terminal reviewed source versions are removed from the staging queue', () => {
  const row=mergeMcpDrafts([], [draft()])[0];
  assert.deepEqual(removableDraftIds([row],[draft()]),[]);
  assert.deepEqual(removableDraftIds([{...row,state:'submitted',worklogId:'42'}],[draft()]),['draft1']);
  assert.deepEqual(removableDraftIds([{...row,state:'discarded'}],[draft({description:'Different'})]),[]);
  assert.deepEqual(removableDraftIds([{...row,state:'uncertain'}],[draft()]),[]);
});
test('terminal or attempted source identities cannot be restaged into another submission', () => {
  const row=mergeMcpDrafts([], [draft()])[0];const input={batchId:'batch',drafts:[draft()]};
  assert.doesNotThrow(()=>assertCanStage([row],input));
  assert.throws(()=>assertCanStage([{...row,state:'submitted'}],input),/new clientDraftId/);
  assert.throws(()=>assertCanStage([{...row,approvedPayload:{}}],input),/new clientDraftId/);
});
test('nag and MCP rows can be approved together and share one overlap gate', async () => {
  const cp=checkpoint();const rows=mergeMcpDrafts([cp],[draft()]);
  const prepared=await prepareSubmission(rows,rows.map(r=>r.id),deps());assert.equal(prepared.length,2);
  const overlapping=mergeMcpDrafts([cp],[draft({startTime:'10:30:00'})]);
  await assert.rejects(prepareSubmission(overlapping,overlapping.map(r=>r.id),deps()),/Selected intervals overlap/);
});
test('overnight MCP drafts preserve duration and overlap checks include previous-day work', async () => {
  const rows=mergeMcpDrafts([], [draft({startTime:'23:30:00',timeSpentSeconds:7200})]);const row=rows[0];
  assert.equal(row.endDate,'2026-10-27');assert.equal(row.endTime,'01:30');
  const d=deps();const prepared=await prepareSubmission(rows,[row.id],d);assert.equal(prepared[0].payload.timeSpentSeconds,7200);
  assert.equal(overlap(prepared[0].payload,{startDate:'2026-10-27',startTime:'00:30:00',timeSpentSeconds:3600}),true);
  d.listWorklogs=async range=>{ assert.equal(range.from,'2026-10-25');return [{startDate:'2026-10-26',startTime:'22:30:00',timeSpentSeconds:7200}]; };
  await assert.rejects(prepareSubmission(rows,[row.id],d),/existing Tempo/);
});
test('MCP calendar conversion identity is retained through shared approval', async () => {
  const rows=mergeMcpDrafts([], [draft({calendarSourceId:'calendar:source'})]);
  const [row]=await prepareSubmission(rows,[rows[0].id],deps());
  assert.equal(row.payload.calendarSourceId,'calendar:source');assert.equal(row.payload.submissionId,rows[0].id);
});
test('failed or uncertain MCP work is frozen if an outside source version changes', async () => {
  const row=mergeMcpDrafts([], [draft()])[0];
  const merged=mergeMcpDrafts([{...row,approvedPayload:{},lastError:'Failed'}],[draft({description:'Changed'})]);
  assert.equal(merged[0].description,'Build');assert.equal(merged[0].sourceConflict,true);
  await assert.rejects(prepareSubmission(merged,[row.id],deps()),/MCP source changed/);
});

test('mixed daily review survives partial approval, history restart and failed-only retry', async () => {
  const { History } = require('../src/history');
  const { editInterval } = require('../src/checkpointReview');
  const { ReviewEdits } = require('../renderer/reviewModel');
  const fs = require('node:fs');
  const folder = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'daily-review-'));
  const history = new History(folder, 'review-test');
  const project = { ...checkpoint(), issueId: null, issueKey: '', description: 'Project work' };
  await assert.rejects(prepareSubmission([project], [project.id], deps()), /issue/);
  const fixed = editInterval(project, { issueId: '1', issueKey: 'APP-1' });
  const imported = draft({ calendarSourceId: 'confirmed-by-user' });
  const other = { ...fixed, id: 'unrelated', startTime: '12:00', endTime: '13:00' };
  const edits = new ReviewEdits();
  edits.change(other, 'endTime', '13:15');
  history.set('reviewBuffer', edits.snapshot());
  const rows = mergeMcpDrafts([fixed, other], [imported]);
  const planned = await prepareSubmission(rows, [fixed.id, reviewId(imported)], deps());
  let calls = 0;
  const result = await submitApproved(planned, {
    approved: true,
    createWorklog: async payload => {
      if (++calls === 1) return { worklogId: 'saved' };
      assert.equal(payload.calendarSourceId, 'confirmed-by-user');
      throw Object.assign(Error('Rejected'), { status: 400 });
    },
    saveRow: r => {
      rows[rows.findIndex(x => x.id === r.id)] = r;
      history.set('checkpointReviewRows', rows);
    }
  });
  assert.deepEqual(result.succeeded, [fixed.id]);
  const reopened = new History(folder, 'review-test');
  const replay = mergeMcpDrafts(reopened.get('checkpointReviewRows'), [imported]);
  const restored = new ReviewEdits();
  restored.restore(reopened.get('reviewBuffer'));
  restored.merge(replay);
  assert.equal(restored.display(other).endTime, '13:15');
  assert.equal(replay.find(x => x.id === fixed.id).state, 'submitted');
  const retry = replay.filter(x => x.state === 'pending' && x.lastError).map(x => x.id);
  assert.deepEqual(retry, [reviewId(imported)]);
  const prepared = await prepareSubmission(replay, retry, deps());
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].payload.submissionId, planned[1].payload.submissionId);
});
