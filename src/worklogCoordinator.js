'use strict';
const { createHash } = require('node:crypto');
const {
  worklogFingerprint,
  validateWorklogTiming,
  localYmd,
  isUncertainWriteError
} = require('./worklogSafety');
const { overlap, historicalTiming } = require('./timeRules');
const digest = (data) => createHash('sha256').update(data).digest('hex');
const idOf = (row) => String(row?.tempoWorklogId || row?.worklogId || row?.id || '');
function rangeFor(body) {
  const start = new Date(body.startDate + 'T' + body.startTime);
  const end = new Date(start.getTime() + body.timeSpentSeconds * 1000);
  start.setDate(start.getDate() - 1);
  return { from: localYmd(start), to: localYmd(end), authorAccountId: body.authorAccountId };
}
function conflict(message) {
  return Object.assign(Error(message), { status: 409 });
}
function uncertain() {
  return Object.assign(
    Error('Unconfirmed Tempo change. Open Settings → Recovery or Review time to recheck it.'),
    { code: 'WORKLOG_OUTCOME_UNCERTAIN' }
  );
}

// Each operation includes the full read/decide/write cycle. The main process
// holds the account fixed until the last queued operation has completed.
function coordinator({ store, account, remote, confirmMissing }) {
  const inFlight = new Map();
  let tail = Promise.resolve();
  function run(kind, input, { verifyOnly = false, recover = false } = {}) {
    const version = store.context();
    const authorAccountId = account();
    if (!authorAccountId || (input.authorAccountId && input.authorAccountId !== authorAccountId))
      throw conflict('Connect the correct Jira account before logging work.');
    const target = kind === 'create' ? '' : String(input.worklogId || '');
    if (kind !== 'create' && !/^\d+$/.test(target)) throw conflict('Invalid worklog id.');
    const body =
      kind === 'delete'
        ? { worklogId: target, authorAccountId }
        : {
            ...(recover && verifyOnly ? historicalTiming(input) : validateWorklogTiming(input)),
            issueId: String(input.issueId || ''),
            description: String(input.description || '').trim(),
            authorAccountId,
            ...(target ? { worklogId: target } : {})
          };
    if (kind !== 'delete' && !/^\d+$/.test(body.issueId)) throw conflict('Invalid Jira issue id.');
    const source = String(input.calendarSourceId || '');
    if (source && (!input.confirmedByUser || !/^[A-Za-z0-9.:_-]{1,160}$/.test(source)))
      throw conflict('Confirm the calendar entry before logging work.');
    const fingerprint = digest(worklogFingerprint(body));
    const intent =
      kind === 'create'
        ? String(input.submissionId || (source ? 'calendar:' + source : 'manual:' + fingerprint))
        : kind + ':' + target;
    if (
      !/^[A-Za-z0-9._:-]{1,240}$/.test(intent) ||
      (kind === 'create' && /^(delete|update):/.test(intent))
    )
      throw conflict('Invalid submission identity.');
    const key = JSON.stringify([version, kind, intent, source, fingerprint, verifyOnly, recover]);
    if (inFlight.has(key)) return inFlight.get(key);
    const task = tail.then(() =>
      execute({ version, kind, body, target, intent, fingerprint, source, verifyOnly, recover })
    );
    tail = task.catch(() => {});
    inFlight.set(key, task);
    task.then(
      () => inFlight.delete(key),
      () => inFlight.delete(key)
    );
    return task;
  }
  async function execute(operation) {
    try {
      return await decide(operation);
    } catch (error) {
      if (!operation.started && error.code !== 'WORKLOG_OUTCOME_UNCERTAIN')
        error.beforeWrite = true;
      throw error;
    }
  }
  async function decide(operation) {
    const { version, kind, body, target, intent, fingerprint, source, verifyOnly, recover } =
      operation;
    const guard = () => store.assertContext(version);
    guard();
    const api = remote();
    const exact = (row) => idOf(row) && digest(worklogFingerprint(row)) === fingerprint;
    async function lookup(id) {
      try {
        const row = await api.getWorklog(id);
        guard();
        if (
          idOf(row) !== id ||
          (row.authorAccountId || row.author?.accountId) !== body.authorAccountId
        )
          throw conflict('Tempo returned a different worklog or account.');
        return row;
      } catch (e) {
        guard();
        if (e.status === 404) return null;
        throw e;
      }
    }
    const attempts = store.getAttempts();
    const prior = attempts.find(
      (a) =>
        a.intent === intent ||
        (target && a.target === target) ||
        (source && source === a.source) ||
        overlap(a.body, body)
    );
    const clear = () => store.saveAttempts(store.getAttempts().filter((a) => a.intent !== intent));
    function finish(result) {
      guard();
      const worklogId = idOf(result);
      if (
        !worklogId ||
        (target && target !== worklogId) ||
        (kind !== 'delete' && result.startDate && !exact(result))
      )
        throw uncertain();
      if (kind === 'create') {
        store.recordWorklogSubmissionReceipt({
          id: intent,
          worklogId,
          date: body.startDate,
          fingerprint
        });
        if (source)
          store.recordCalendarConversion({ sourceId: source, worklogId, date: body.startDate });
      } else store.invalidateWorklog(target, kind === 'delete');
      clear();
      return result;
    }
    if (
      prior &&
      (prior.intent !== intent || prior.fingerprint !== fingerprint || prior.source !== source)
    )
      throw uncertain();
    if (recover && !prior) throw conflict('Already resolved. Refresh Recovery.');
    async function resolveMissing() {
      if (prior && confirmMissing && (await confirmMissing(prior))) {
        guard();
        clear();
        if (recover) return { unlocked: true };
        throw conflict('Unlocked. Review your entry and submit again to retry.');
      }
      throw uncertain();
    }
    if (kind === 'create') {
      const receipt = store.getWorklogSubmissionReceipt(intent);
      const link = source && store.getCalendarConversions().find((c) => c.sourceId === source);
      let verified;
      for (const id of new Set([receipt?.worklogId, link?.worklogId].filter(Boolean))) {
        const row = await lookup(id);
        if (!row) {
          store.invalidateWorklog(id, true);
          continue;
        }
        if (!exact(row) || (receipt?.fingerprint && receipt.fingerprint !== fingerprint))
          throw conflict(
            'This submission already exists with different details. Review the existing worklog.'
          );
        if (verified) throw conflict('Multiple worklogs are linked to this entry. Check Tempo.');
        verified = row;
      }
      if (verified) return finish({ ...verified, duplicatePrevented: true, reconciled: true });
    }
    if (target) {
      const existing = await lookup(target);
      if (!existing && kind === 'delete') return finish({ deleted: true, worklogId: target });
      if (!existing && recover) return resolveMissing();
      if (!existing) throw conflict('This worklog no longer exists.');
      if (kind === 'update' && exact(existing)) return finish(existing);
    }
    if (kind !== 'delete') {
      const logs = await api.listWorklogsForUser(rangeFor(body));
      guard();
      const existing = kind === 'create' && logs.find(exact);
      if (existing) return finish({ ...existing, duplicatePrevented: true, reconciled: true });
      if (recover) return resolveMissing();
      if (logs.some((r) => (!target || idOf(r) !== target) && overlap(body, r)))
        throw conflict('Overlaps a Tempo worklog. Review the times before saving.');
    }
    if (recover) return resolveMissing();
    if (verifyOnly) throw uncertain();
    if (prior) return resolveMissing();
    function beforeMutation() {
      guard();
      store.saveAttempts([...attempts, { intent, fingerprint, source, target, kind, body }]);
      operation.started = true;
    }
    let result;
    try {
      result = await api[kind + 'Worklog'](kind === 'delete' ? target : body, { beforeMutation });
    } catch (e) {
      guard();
      if (operation.started && isUncertainWriteError(e)) throw uncertain();
      if (operation.started) clear();
      throw e;
    }
    return finish(result);
  }
  return {
    recover(attempt) {
      return run(
        attempt.kind,
        {
          ...attempt.body,
          submissionId: attempt.intent,
          calendarSourceId: attempt.source,
          confirmedByUser: true
        },
        { verifyOnly: true, recover: true }
      );
    },
    run,
    get busy() {
      return inFlight.size > 0;
    }
  };
}
module.exports = { coordinator, rangeFor };
