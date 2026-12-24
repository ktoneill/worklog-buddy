'use strict';
const $ = (s) => document.querySelector(s);
const model = new ReviewEdits(),
  selected = new Set(),
  expanded = new Set();
let rows = [],
  busy = false,
  stale = false,
  range = 'today',
  picker = null,
  ledger = [],
  ledgerKey = '',
  overlaps = new Map();
const today = () => new Date().toLocaleDateString('sv-SE');
const duration = (m) =>
  [m >= 60 ? Math.floor(m / 60) + 'h' : '', m % 60 ? (m % 60) + 'm' : ''].filter(Boolean).join(' ') ||
  '0m';
const time = (t) =>
  t ? new Date('2000-01-01T' + t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—';
const date = (d) =>
  new Date(d + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
const bridge = window.api;
function element(tag, cls, text) {
  const el = document.createElement(tag);
  el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function button(label, action, cls = '') {
  const b = element('button', cls, label);
  b.onclick = action;
  return b;
}
function message(text, error = false) {
  $('#message').textContent = text;
  $('#message').className = error ? 'error' : '';
}
function inRange(day) {
  return (
    range === 'all' ||
    (range === 'older' ? day < today() : day === (range === 'today' ? today() : $('#date').value))
  );
}
function visibleRows() {
  return rows.filter(
    (r) =>
      inRange(r.startDate) &&
      ($('#source').value === 'all' || (r.source || 'checkpoint') === $('#source').value) &&
      ($('#history').checked || model.drafts.has(r.id) || !['submitted', 'discarded'].includes(r.state))
  );
}
function state(row) {
  if (model.conflict(row.id))
    return {
      kind: 'conflict',
      label: 'Conflict',
      reason: 'This entry changed while you were editing it.'
    };
  if (model.drafts.has(row.id))
    return {
      kind: 'editing',
      label: 'Editing',
      reason: timeProblem(model.display(row)) || 'Finish your changes before submitting.'
    };
  return reviewState(row, overlaps.get(row.id));
}
function readyRows() {
  return visibleRows().filter((r) => state(r).kind === 'ready');
}
function checkedIds() {
  return readyRows()
    .filter((r) => selected.has(r.id))
    .map((r) => r.id);
}
let previousBuffer = '[]';
function persistEdits() {
  const buffer = model.snapshot();
  const serialized = JSON.stringify(buffer);
  if (serialized === previousBuffer) return;
  previousBuffer = serialized;
  window.api.saveReviewBuffer(buffer).catch((error) => {
    previousBuffer = null;
    message('Unable to back up edits locally. ' + error.message, true);
  });
}
// The trigger reflects the draft state before the popover opens and during its exit.
function choosingTime() {
  return !!document.querySelector('#rows .tr-trigger[aria-expanded="true"]');
}
function summary() {
  persistEdits();
  const ready = readyRows(),
    chosen = ready.filter((r) => selected.has(r.id));
  const sum = (list) => duration(list.reduce((n, r) => n + minutesOf(r), 0));
  $('#ready-total').textContent = sum(ready);
  const count = visibleRows().filter((r) => !['ready', 'history'].includes(state(r).kind)).length;
  $('#attention-total').textContent = count + (count === 1 ? ' entry' : ' entries');
  const adjusting = choosingTime();
  $('#summary').textContent = adjusting ? 'Apply or cancel the time range first.' : chosen.length + ' selected · ' + sum(chosen);
  const unavailable = busy ? 'Wait for the current review action to finish.'
    : adjusting ? 'Apply or cancel the time range first.'
    : !ready.length ? count ? 'Resolve an entry that needs attention first.' : 'No ready entries match these filters.'
    : null;
  const reason = unavailable || (!chosen.length && 'Select at least one ready entry by clicking its row.');
  ButtonHelp.setDisabled($('#approve'), reason);
  ButtonHelp.setDisabled($('#discard'), reason);
  $('#select-all').checked = !!ready.length && chosen.length === ready.length;
  $('#select-all').indeterminate = chosen.length > 0 && chosen.length < ready.length;
  ButtonHelp.setDisabled($('#select-all'), unavailable);
}
function editor(original, card) {
  const row = model.display(original),
    id = row.id;
  const edit = element('div', 'editor'),
    fields = element('div', 'fields worklog-time');
  const locked = model.conflict(id) || row.state !== 'pending' || row.retryLocked || row.runningTimer;
  const date = element('input','');
  date.type='date';
  date.value=row.startDate||'';
  if (locked) {
    fields.textContent=[row.startDate,row.startTime,'–',row.endDate!==row.startDate?row.endDate:'',row.endTime].filter(Boolean).join(' ');
  } else {
    const label=element('label','','Date');
    label.append(date);
    fields.append(label);
  }
  const desc = element('textarea', '');
  desc.value = row.description || '';
  desc.rows = 2;
  desc.maxLength = 500;
  desc.disabled = !!locked;

  const wrap = element('label', '', 'Description');
  wrap.append(desc);
  const foot = element('div', 'edit-foot'),
    status = element('span', '');
  foot.append(status);
  function update(patch) {
    for(const [key,value] of Object.entries(patch))model.change(original,key,value);
    selected.delete(id);
    const check = card.querySelector('input[type=checkbox]');
    if (check) {
      check.checked = false;
      ButtonHelp.setDisabled(check, model.drafts.has(id) ? 'Finish your edits before selecting this entry.' : null);
    }
    const current = model.display(original);
    const m = minutesOf(current);

    card.querySelector('.length').textContent = m > 0 ? duration(m) : '—';
    card.querySelector('.when').textContent = time(current.startTime) + ' – ' + time(current.endTime);
    status.textContent = timeProblem(current) || 'Changes backed up locally';
    const badge = card.querySelector('.badge');
    badge.textContent = 'Editing';
    overlaps = findOverlaps(
      rows.map((r) => model.display(r)),
      ledger
    );
    const cards = new Map(
      Array.from(document.querySelectorAll('.review-row'), (c) => [c.dataset.id, c])
    );
    for (const other of visibleRows()) {
      if (other.id === id) continue;
      const box = cards.get(other.id)?.querySelector('input[type=checkbox]');
      if (box) {
        ButtonHelp.setDisabled(box, state(other).kind !== 'ready' ? 'Resolve this entry’s review warning first.' : null);
        if (box.disabled) {
          box.checked = false;
          selected.delete(other.id);
        }
      }
    }
    for (const other of document.querySelectorAll('.review-row .editor')) other.checkTime?.();
    summary();
  }
  desc.oninput=()=>update({description:desc.value});
  date.oninput=()=>{
    const current=model.display(original);
    const overnight=current.endDate && current.endDate>current.startDate;
    const endDate=date.value && overnight
      ? WorklogEditor.ymd(new Date(TimeBounds.midnight(date.value,1)))
      : date.value;
    update({startDate:date.value,endDate,endInstant:''});
  };
  edit.append(fields, wrap, foot);
  const evidence = element('details', 'evidence');
  evidence.append(
    element('summary', '', 'Technical details'),
    element(
      'p',
      '',
      [
        row.source === 'mcp'
          ? 'Import batch ' + row.batchId
          : 'Check-in ' +
            (row.observedStartAt ? new Date(row.observedStartAt).toLocaleString() : row.startDate),
        row.observedEndAt ? 'Ended ' + new Date(row.observedEndAt).toLocaleString() : '',
        row.worklogId ? 'Tempo worklog ' + row.worklogId : '',
        ...(row.notes || []),
        row.lastError
      ]
        .filter(Boolean)
        .join(' · ')
    )
  );
  edit.append(evidence);
  if (!locked) {
    foot.append(
      button('Change issue', () => chooseIssue(original)),
      button('Discard entry', () => discard([id]), 'quiet'),
      button(
        'Revert edits',
        () => {
          model.drafts.delete(id);
          expanded.delete(id);
          render();
        },
        'quiet'
      )
    );
  }
  if (!model.conflict(id)) {
    const done = button(locked ? 'Close' : 'Done', () => finish(original), 'primary');
    foot.append(done);
    if (!locked) {
      const apply = (from,to) => {
        if(busy||!edit.isConnected||model.conflict(id))return;
        const start=new Date(from),end=new Date(to);
        update({startDate:WorklogEditor.ymd(start),startTime:WorklogEditor.hm(start),
          endDate:WorklogEditor.ymd(end),endTime:WorklogEditor.hm(end),endInstant:end.toISOString()});
      };
      const bounds = TimeBounds.attach({
        date,apply,container:edit,pastOnly:true,ignore:()=>({rowId:id}),
        pending:()=>rows.map(r=>model.display(r)),onRefresh:()=>edit.checkTime()
      });
      fields.after(edit.querySelector('.available-time'));
      const picker=TimeRangePicker.mount({group:fields,date,bounds,apply,refresh:()=>edit.checkTime()});
      let wasExpanded = false;
      edit.checkTime=()=>{
        const current=model.display(original);
        const from=Date.parse(current.startDate+'T'+current.startTime);
        const to=TimeRules.reviewEnd(current);
        const unavailable=bounds.check({from,to,endDay:current.endDate});
        picker.update({from,to,blocked:unavailable,disabled:date.value?'':'Choose a date.'});
        const problem = timeProblem(current) || unavailable;
        const why = picker.expanded ? 'Finish choosing a time or cancel the adjustment.' : problem;
        status.textContent=problem || (model.drafts.has(id)?'Changes backed up locally':'');
        status.classList.toggle('error',!!problem);
        ButtonHelp.setDisabled(done,why);
        if (wasExpanded !== picker.expanded) {
          wasExpanded = picker.expanded;
          summary();
        }
        return why;
      };
      edit.checkTime();
    }
  }
  return edit;
}
async function finish(row) {
  if (!model.drafts.has(row.id) || model.conflict(row.id)) {
    expanded.delete(row.id);
    render();
    return;
  }
  return run(async () => {
    const card = Array.from(document.querySelectorAll('.review-row')).find(el=>el.dataset.id===row.id);
    const problem = card?.querySelector('.editor')?.checkTime?.() || timeProblem(model.display(row));
    if (problem) throw Error((row.issueKey || row.projectKey) + ' · ' + problem);
    await save([row.id]);
    expanded.delete(row.id);
    message('Changes saved locally.');
  });
}
async function discard(ids) {
  const chosen=selection(ids);
  const label=ids.length===1?'1 entry':ids.length+' entries';
  if (!await confirmDiscard('Discard '+label+'?', 'These entries will stay in your history. Nothing will be sent to Tempo.', 'Discard'))return;
  run(async () => {
    await bridge.discardCheckpointIntervals(chosen);
    ids.forEach((id) => {
      model.drafts.delete(id);
      expanded.delete(id);
    });
    message('Discarded locally.');
  });
}
function renderRow(original) {
  const row = model.display(original),
    id = row.id;
  const { kind, label, reason } = state(original);
  const card = element('article', 'review-row ' + (kind === 'issue' ? 'needs-issue' : kind));
  card.dataset.id = id;
  const line = element('div', 'line');
  if (!['ready','history'].includes(kind)) {
    card.classList.add('attention');
    const icon=element('span','attention-icon','!');
    icon.setAttribute('role','img');
    icon.setAttribute('aria-label','Needs attention');
    line.append(icon);
  }
  if (kind === 'ready') {
    const check = element('input', '');
    check.type = 'checkbox';
    check.checked = selected.has(id);
    check.setAttribute('aria-label', 'Select ' + row.issueKey + ' at ' + row.startTime);
    check.onchange = () => {
      check.checked ? selected.add(id) : selected.delete(id);
      summary();
    };
    // Keep native keyboard and pointer selection on the same checkbox change path.
    card.addEventListener('click', (event) => {
      if (busy || check.disabled || event.target.closest('input, button, a, label, .editor')) return;
      check.click();
    });
    line.append(check);
  }
  const topic = element('div', 'topic');
  topic.append(
    element('strong', '', row.issueKey || row.projectKey),
    document.createTextNode(row.issueSummary || row.projectName || row.description || '')
  );
  const meta = [
    row.issueKey ? row.projectName : '',
    row.source === 'mcp' ? 'Imported draft' : 'Check-in'
  ];
  if (range !== 'today' || row.startDate !== today()) meta.push(date(row.startDate));
  topic.append(element('div', 'meta', meta.filter(Boolean).join(' · ')));
  const when = element('div', 'when', time(row.startTime) + ' – ' + time(row.endTime));
  if (row.endDate && row.endDate !== row.startDate)
    when.append(element('small', '', 'Ends ' + date(row.endDate)));
  const length = minutesOf(row) > 0 ? duration(minutesOf(row)) : '—';
  const status = ['adjust', 'issue', 'description'].includes(kind) ? 'Needs attention' : label;
  line.append(topic, when, element('span', 'length', length), element('span', 'badge', status));
  const open = expanded.has(id) || model.drafts.has(id);
  const toggle = button(
    open ? 'Close' : 'Edit',
    () => {
      if (open) finish(original);
      else {
        expanded.add(id);
        render();
      }
    },
    'quiet'
  );
  if (['history', 'locked', 'recheck'].includes(kind)) toggle.textContent = open ? 'Close' : 'Details';
  if (
    kind !== 'conflict' &&
    (open || row.retryLocked || !['adjust', 'description', 'overlap'].includes(kind))
  )
    line.append(toggle);
  card.append(line);
  const response = element('div', 'response');
  if (reason) response.append(element('p', 'reason', reason));
  const actions = element('div', 'actions');
  if (kind === 'conflict') {
    const item = model.drafts.get(id);
    const diff = item.locked
      ? 'The original entry is closed or removed.'
      : Array.from(item.conflicts, (k) => k + ' changed to ' + original[k]).join(', ');
    card.append(element('p', 'reason', diff));
    actions.append(
      button('Use latest', () =>
        run(() => {
          model.drafts.delete(id);
          expanded.delete(id);
        })
      )
    );
    if (!item.locked)
      actions.append(
        button('Keep my edits', () => {
          item.conflicts.clear();
          render();
        })
      );
  } else if (!open) {
    if (kind === 'confirm')
      actions.append(
        button(
          'Confirm ' + length,
          () =>
            run(async () => {
              await bridge.updateCheckpointIntervals([{ id, revision: row.revision, verify: true }]);
              message((row.issueKey || row.projectKey) + ' · ' + length + ' confirmed locally.');
            }),
          'primary'
        )
      );
    if (kind === 'issue') actions.append(button('Choose issue', () => chooseIssue(original), 'primary'));
    if (kind === 'recheck')
      actions.append(
        button(
          'Recheck Tempo',
          () =>
            run(async () => {
              ledgerKey = '';
              message((await bridge.reconcileCheckpointInterval(id)).message);
            }),
          'primary'
        )
      );
    if (kind === 'retry') actions.append(button('Retry submission…', () => approve([id]), 'primary'));
    if (['confirm', 'overlap', 'adjust', 'description'].includes(kind) && !row.retryLocked)
      actions.append(
        button(
          kind === 'description' ? 'Add description' : 'Adjust time',
          () => {
            expanded.add(id);
            render();
          },
          kind === 'confirm' ? '' : 'primary'
        )
      );
    if (row.state === 'pending' && !row.runningTimer && kind !== 'ready')
      actions.append(button('Discard', () => discard([id]), 'quiet'));
  }
  if (actions.childElementCount) response.append(actions);
  if (response.childElementCount) card.append(response);
  if (open) card.append(editor(original, card));
  return card;
}
function render() {
  overlaps = findOverlaps(
    rows.map((r) => model.display(r)),
    ledger
  );
  const visible = visibleRows();
  const list = $('#rows');
  list.replaceChildren();
  const ready = readyRows();
  selected.forEach((id) => {
    if (!ready.some((r) => r.id === id)) selected.delete(id);
  });
  const attention = visible.filter((r) => !['ready', 'history'].includes(state(r).kind));
  const history = visible.filter((r) => state(r).kind === 'history');
  if(visible.length){
    const group=element('section','group');
    group.setAttribute('aria-label','Time entries, needs attention first');
    const byTime=(a,b)=> (a.startDate+'T'+a.startTime).localeCompare(b.startDate+'T'+b.startTime);
    for(const row of [...attention.sort(byTime),...ready.sort(byTime),...history.sort(byTime)])
      group.append(renderRow(row));
    list.append(group);
  }
  if (!visible.length)
    list.append(element('p', 'empty', 'Nothing to review here. Choose All dates to see other days.'));
  const pending = rows.filter((r) => ['pending', 'uncertain', 'submitting'].includes(r.state));
  for (const b of document.querySelectorAll('[data-range]')) {
    const k = b.dataset.range;
    b.setAttribute('aria-pressed', String(range === k));
    if (k !== 'all')
      b.textContent =
        (k === 'older' ? 'Older' : 'Today') +
        ' (' +
        pending.filter((r) => (k === 'older' ? r.startDate < today() : r.startDate === today())).length +
        ')';
  }
  summary();
}
function merge(next) {
  for (const r of next) {
    const prior = rows.find((x) => x.id === r.id);
    if (prior?.revision !== r.revision || r.state !== 'pending') selected.delete(r.id);
  }
  model.merge(next);
  rows = model.rows;
}
async function save(ids) {
  const patches = model.patches(ids);
  if (!patches.length) return;
  const result = await window.api.updateCheckpointIntervals(patches);
  for (const p of patches) model.drafts.delete(p.id);
  merge(result);
}
async function loadLedger() {
  const days = visibleRows()
    .flatMap((r) => [r.startDate, r.endDate])
    .filter(Boolean)
    .sort();
  const day = range === 'date' ? $('#date').value : today();
  const first = range === 'today' || range === 'date' ? day : days[0];
  const last = days.at(-1) || day;
  $('#logged-label').textContent =
    range === 'today'
      ? 'Logged today'
      : range === 'date'
        ? 'Logged on ' + date(day)
        : 'Logged on listed days';
  if (!first) {
    ledger = [];
    ledgerKey = '';
    $('#logged').textContent = '—';
    return;
  }
  const before = new Date(first + 'T12:00');
  before.setDate(before.getDate() - 1);
  const from = before.toLocaleDateString('sv-SE'),
    to = last < first ? first : last;
  const key = from + '/' + to;
  if (ledgerKey !== key) {
    try {
      ledger = await bridge.listWorklogs({ from, to });
      ledgerKey = key;
    } catch (error) {
      ledger = [];
      ledgerKey = '';
      message('Could not check existing Tempo time. Refresh to try again.', true);
    }
  }
  const dates = new Set(range === 'today' || range === 'date' ? [day] : days);
  const total = ledger.filter((w) => dates.has(w.startDate)).reduce((n, w) => n + w.timeSpentSeconds, 0);
  $('#logged').textContent = ledgerKey ? duration(Math.round(total / 60)) : '—';
}
async function run(action, options = {}) {
  if (busy) return;
  busy = true;
  $('.review-shell').inert = true;
  try {
    await action();
  } catch (error) {
    message(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), true);
  }
  try {
    stale = false;
    merge(await bridge.listCheckpointIntervals(options));
    await loadLedger();
  } catch (error) {
    message(error.message, true);
  } finally {
    busy = false;
    $('.review-shell').inert = false;
    render();
    syncIfIdle();
  }
}
function chooseIssue(row) {
  $('#issue-dialog').showModal();
  $('#picker-message').textContent = '';
  picker?.destroy();
  let saving = false;
  picker = TempoIssuePicker.mount({
    root: $('#issue-picker'),
    api: bridge,
    initialIssue: row.issueId
      ? {
          id: row.issueId,
          key: row.issueKey,
          summary: row.issueSummary,
          projectKey: row.projectKey,
          projectName: row.projectName
        }
      : null,
    onChange: async (issue) => {
      if (!issue || saving) return;
      saving = true;
      try {
        const patch = { id: row.id, revision: row.revision, issueId: String(issue.id) };
        if (
          !model.drafts.get(row.id)?.patch.description &&
          (!row.description ||
            row.description === row.issueSummary ||
            row.description === 'Work on ' + row.projectName)
        )
          patch.description = issue.summary;
        const updated = await bridge.updateCheckpointIntervals([patch]);
        $('#issue-dialog').close();
        merge(updated);
        render();
        message(issue.key + ' selected.');
      } catch (error) {
        $('#picker-message').textContent = error.message;
      } finally {
        saving = false;
      }
    }
  });
  picker.beginChange();
  if (row.projectKey) picker.openProject({ key: row.projectKey, name: row.projectName });
  picker.focus();
}
$('#issue-dialog').onclose = () => {
  picker?.destroy();
  picker = null;
};
$('#close-picker').onclick = () => $('#issue-dialog').close();
$('#refresh').onclick = () =>
  run(
    () => {
      ledgerKey = '';
      message('');
    },
    { refreshCurrent: true }
  );
function filter() {
  selected.clear();
  message('');
  run(() => {});
}
for (const b of document.querySelectorAll('[data-range]'))
  b.onclick = () => {
    range = b.dataset.range;
    $('#date').value = '';
    filter();
  };
for (const id of ['date', 'source', 'history'])
  $('#' + id).onchange = () => {
    if (id === 'date') range = $('#date').value ? 'date' : 'all';
    filter();
  };
$('#select-all').onchange = (e) => {
  selected.clear();
  if (e.target.checked) readyRows().forEach((r) => selected.add(r.id));
  render();
};
function selection(ids) {
  return ids.map((id) => ({ id, revision: rows.find((r) => r.id === id).revision }));
}
$('#discard').onclick = () => discard(checkedIds());
function approve(ids) {
  if (!ids.length || choosingTime()) return;
  run(async () => {
    const result = await bridge.approveCheckpointIntervals(selection(ids));
    if (result.cancelled) {
      message('Submission cancelled.');
      return;
    }
    ledgerKey = '';
    selected.clear();
    const logged = rows.filter((row) => result.succeeded.includes(row.id));
    const minutes = logged.reduce((sum, row) => sum + minutesOf(row), 0);
    const success = logged.length
      ? '✓ ' + logged.length + (logged.length === 1 ? ' entry' : ' entries') + ' logged successfully · ' + duration(minutes)
      : '';
    const warning = result.failed.length ? 'Check the highlighted entries at the top of the list.' : '';
    message([success, warning].filter(Boolean).join('  '), !logged.length && !!warning);
  });
}
$('#approve').onclick = () => approve(checkedIds());
function syncIfIdle() {
  if (
    !stale ||
    busy ||
    document.querySelector('dialog[open]') ||
    document.activeElement?.closest('.editor')
  )
    return;
  run(() => {});
}
window.api.onReviewSourcesChanged(() => {
  stale = true;
  ledgerKey = '';
  message('Time entries changed. Check updated entries before approval.');
  syncIfIdle();
});
document.addEventListener('focusout', () => setTimeout(syncIfIdle, 100));
document
  .querySelectorAll('dialog')
  .forEach((d) => d.addEventListener('close', () => setTimeout(syncIfIdle, 100)));
run(
  async () => {
    const buffer = await window.api.loadReviewBuffer();
    model.restore(buffer);
    previousBuffer = JSON.stringify(buffer);
    if (buffer.length)
      message('Recovered local edits. Choose All dates to check edits from other days.');
  },
  { refreshCurrent: true }
);
document.getElementById('back').onclick = () => window.api.closeReview();
