'use strict';
// Synthetic documents only. No Electron profile, keychain or network.
const { History } = require('../src/history');
const { createCapture } = require('../src/activityCaptures');
const fs = require('node:fs');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tempo-bench-'));
const issue = {
  id: '123',
  key: 'WORK-1',
  summary: 'Example',
  project: { key: 'WORK', name: 'Example project' }
};
const { summarize } = require('../src/dailyReview');
const { mergeMcpDrafts } = require('../src/unifiedReview');
const { localYmd } = require('../src/timeRules');
const { proposeIntervals, submitApproved } = require('../src/checkpointReview');
async function run(years) {
  const captures = [],
    rows = [];
  for (let i = 0; i < 365 * years * 8; i++) {
    const capture = createCapture(
      { ...issue, id: String(123 + (i % 2)), key: 'WORK-' + (1 + (i % 2)) },
      new Date(Date.UTC(2014, 0, 1 + Math.floor(i / 8), 9 + (i % 8))),
      captures.at(-1)
    );
    captures.push(capture);
    const start = new Date(capture.capturedAt);
    const end = new Date(+start + 3600000);
    const hm = (d) => d.toTimeString().slice(0, 5);
    rows.push({
      startDate: localYmd(start),
      endDate: localYmd(end),
      startTime: hm(start),
      endTime: hm(end),
      observedEndAt: end.toISOString(),
      revision: 0,
      notes: [],
      description: issue.summary,
      ...capture,
      id: 'checkpoint_' + capture.id,
      sourceCaptureId: capture.id,
      observedStartAt: capture.capturedAt,
      sourceCaptureIds: [capture.id],
      state: i % 10 ? 'submitted' : 'pending'
    });
  }
  function measure(name, n, budget, fn) {
    const times = [];
    for (let i = 0; i < n; i++) {
      const start = performance.now();
      fn();
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(n * 0.95) - 1];
    if (p95 > budget && process.argv.includes('--check')) process.exitCode = 1;
    console.log(
      name,
      'ms median',
      times[Math.floor(n / 2)].toFixed(3),
      'p95',
      p95.toFixed(3),
      'budget',
      budget,
      p95 > budget ? 'OVER' : 'OK'
    );
  }
  const { initialize, transition } = require('../src/timeline');
  const h = new History(root, String(years));
  const snapshot = initialize(captures, rows, null, {});
  snapshot.audit = captures.map((capture) => ({
    id: capture.id,
    at: capture.capturedAt,
    type: 'capture',
    capture
  }));
  h.set('timeline', snapshot);
  console.log(
    years,
    'years',
    captures.length,
    'events',
    Buffer.byteLength(JSON.stringify(snapshot)),
    'logical bytes'
  );
  const scale = years > 5 ? 2 : 1;
  measure('cold timeline', 20, 200 * scale, () =>
    new History(root, String(years)).load('timeline')
  );
  measure('cached topic', 1000, 1, () => h.topic);
  measure('pending lookup', 1000, 1, () => h.pendingRow(rows[0].id));
  measure('atomic check-in and draft', 30, 100 * scale, () =>
    h.set('timeline', transition(h.load('timeline'), { type: 'capture', issue }))
  );

  measure('check-in with progress', 20, 200 * scale, () => {
    h.set('timeline', transition(h.load('timeline'), { type: 'capture', issue }));
    summarize(mergeMcpDrafts(h.get('checkpointReviewRows'), []), [], localYmd(new Date()));
  });
  measure('review replay and save', 5, 600 * scale, () => {
    const state = h.load('timeline');
    const intervals = proposeIntervals(
      structuredClone(state.activityCaptures),
      h.get('checkpointReviewRows')
    );
    h.set('timeline', { ...state, checkpointReviewRows: mergeMcpDrafts(intervals, []) });
  });
  const batch = h
    .get('checkpointReviewRows')
    .filter((r) => r.state === 'pending' && r.endTime)
    .slice(0, 100)
    .map((r) => ({
      ...r,
      payload: {
        issueId: r.issueId,
        startDate: r.startDate,
        startTime: r.startTime,
        timeSpentSeconds: 3600
      }
    }));
  const begin = performance.now();
  const result = await submitApproved(batch, {
    approved: true,
    saveRow: (row) => h.saveCheckpointRow(row),
    createWorklog: async () => ({ id: 'demo' })
  });
  if (result.succeeded.length !== 100) throw Error('Incomplete local approval batch');
  console.log('100 approvals with simulated writes ms', Math.round(performance.now() - begin));
  const state = h.load('timeline');
  const audit = state.audit.slice(0, Math.floor(state.audit.length / 512) * 512);
  h.set('timeline', { ...state, audit });
  const rollover = performance.now();
  h.set('timeline', transition(h.load('timeline'), { type: 'capture', issue }));
  const restored = new History(root, String(years)).load('timeline');
  if (
    restored.audit.length !== audit.length + 1 ||
    batch.some(
      (item) =>
        !restored.checkpointReviewRows.some((r) => r.id === item.id && r.state === 'submitted')
    )
  )
    throw Error('Rollover lost history');
  console.log(
    'block rollover and restart ms',
    Math.round(performance.now() - rollover),
    'process RSS MiB',
    Math.round(process.memoryUsage().rss / 1048576)
  );
}
async function main() {
  try {
    for (const years of [1, 3, 5, 10]) await run(years);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
