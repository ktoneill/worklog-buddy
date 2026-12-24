'use strict';
const { randomUUID } = require('node:crypto');
const { currentTopic, rankCaptureIssues, allowed } = require('./activityCaptures');

function scope(settings) {
  return JSON.stringify([
    !!settings.demoMode,
    settings.jiraBaseUrl,
    settings.accountId,
    settings.jiraEmail
  ]);
}

// Follow only linked continuations so returning to a topic starts a fresh count.
function selectedSince(captures, current) {
  let index = captures.length - 1;
  let point = captures[index];
  if (point?.capturedAt !== current.capturedAt) return Date.parse(current.capturedAt);
  while (index > 0 && point.action === 'continue' && !point.newSession) {
    const prior = captures[--index];
    if (!prior.id || prior.id !== point.previousCaptureId || prior.closed || prior.stopAt) break;
    point = prior;
  }
  return Date.parse(point.capturedAt);
}

function choices(captures, cached, clock, now = new Date(), options = {}) {
  const recent = new Map();
  for (const c of [...captures].reverse()) {
    const item = currentTopic([c]);
    if (!recent.has(item.id)) recent.set(item.id, item);
    if (recent.size >= 20) break;
  }
  const last = Object.hasOwn(options, 'active') ? options.active : currentTopic(captures);
  const current = clock
    ? {
        id: String(clock.issueId),
        key: clock.issueKey,
        summary: clock.issueSummary || clock.issueKey,
        project: { key: clock.projectKey, name: clock.projectKey },
        timer: true
      }
    : last && new Date(last.capturedAt).toDateString() === now.toDateString()
      ? last
      : null;
  const byId = new Map();
  for (const item of [current, ...recent.values(), ...cached]) {
    if (!item) continue;
    const id = String(item.id);
    byId.set(id, { ...byId.get(id), ...item, id });
  }
  const issues = rankCaptureIssues(
    [...byId.values()].filter((i) => allowed(i, options.filters)),
    current?.id,
    now
  );
  const currentId = current && issues[0]?.id === current.id ? current.id : null;
  const currentSince = currentId ? (clock?.startedAt ?? selectedSince(captures, current)) : null;
  return { issues, currentId, currentSince };
}

// Every pending action, including background discovery, belongs to exactly one window.
class PromptController {
  constructor({ create, defer, timeout, context }) {
    Object.assign(this, { create, defer, timeout, context });
    this.active = null;
  }
  open(focus = false, kind = 'reminder', host) {
    if (this.active && this.active.context !== this.context()) this.close();
    if (this.active) {
      this.promote(kind);
      if (focus) this.active.win.focus();
      return this.active;
    }
    const id = randomUUID();
    const win = this.create(host);
    const p = (this.active = {
      id,
      kind,
      win,
      context: this.context(),
      candidates: new Map(),
      abort: new AbortController()
    });
    const defer = () => {
      if (this.active !== p) return;
      if (p.kind === 'reminder') this.defer();
      else this.close();
    };
    win.on('close', (event) => {
      if (this.active === p) {
        event.preventDefault();
        defer();
      }
    });
    win.once('closed', defer);
    win.once('unresponsive', defer);
    win.webContents.once('render-process-gone', defer);
    p.defer = defer;
    if (kind === 'reminder') this.arm(p);
    win.on('presence', (inside) => {
      if (p.kind !== 'peek' || this.active !== p) return;
      if (inside) {
        clearTimeout(p.leave);
        p.leave = null;
      } else if (!p.leave) p.leave = setTimeout(defer, 380);
    });
    win.once('ready-to-show', () => {
      if (this.active !== p) return;
      if (focus) win.show();
      else win.showInactive();
    });
    win
      .loadFile(require('node:path').join(__dirname, '../renderer/nag.html'), { query: { prompt: id } })
      .catch(defer);
    return p;
  }
  arm(p) {
    if (p.editing) return;
    const ms = this.timeout();
    if (ms > 0) p.timer = setTimeout(p.defer, ms);
  }
  promote(kind) {
    const p = this.active;
    if (!p || p.kind === 'reminder' || kind === 'peek' || p.kind === kind) return;
    clearTimeout(p.leave);
    p.kind = kind;
    if (kind === 'reminder') this.arm(p);
    p.win.webContents.send('nag:mode', kind);
  }
  require(event, id) {
    const p = this.active;
    if (!p || p.id !== id || p.win.webContents !== event.sender || p.context !== this.context())
      throw Error('This check-in has expired. Open Check in now again.');
    return p;
  }
  close() {
    const p = this.active;
    if (!p) return;
    this.active = null;
    clearTimeout(p.leave);
    clearTimeout(p.timer);
    p.abort.abort();
    if (!p.win.isDestroyed()) p.win.destroy();
  }
}

function registerChoices(p, issues) {
  for (const item of issues) {
    const key = item.project?.key;
    if (!key) continue;
    p.candidates.set(String(item.id), item);
    const id = 'project:' + key;
    p.candidates.set(id, {
      id,
      kind: 'project',
      key,
      summary: item.project.name || key,
      project: item.project
    });
  }
}

module.exports = { scope, choices, PromptController, registerChoices };
