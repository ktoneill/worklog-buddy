'use strict';
const { randomUUID } = require('node:crypto');
const legacy = {
  JiraToken: 'jira-api-token',
  TempoToken: 'tempo-api-token',
  CalendarIcsUrl: 'calendar-ics-url'
};

// Write new secrets under fresh names. Only the atomic preferences replacement
// publishes those names together with the matching URLs and account.
function credentialSlots(keytar, service, initial = {}) {
  let slots = { ...legacy, ...initial };
  let updating = false;
  async function read(name) {
    const current = slots;
    if (updating) throw Error('Wait for credentials to finish saving.');
    const value = current[name] ? await keytar.getPassword(service, current[name]) : '';
    if (updating || current !== slots) throw Error('Connection changed. Try again.');
    return value || '';
  }
  async function save(updates, commit) {
    if (updating) throw Error('Wait for credentials to finish saving.');
    updating = true;
    const next = { ...slots };
    const created = [],
      retired = [];
    try {
      for (const [name, value] of updates) {
        if (!Object.hasOwn(legacy, name)) throw Error('Unknown credential.');
        const old = slots[name] && (await keytar.getPassword(service, slots[name]));
        if (!value && old && name !== 'CalendarIcsUrl')
          throw Error('Enter a new token for the changed connection.');
        if (value === (old || '')) continue;
        next[name] = value ? legacy[name] + '-' + randomUUID() : null;
        if (value) {
          created.push(next[name]);
          await keytar.setPassword(service, next[name], value);
        }
        if (old) retired.push(slots[name]);
      }
      const result = commit(next);
      slots = next;
      return result;
    } finally {
      // An interrupted cleanup can only leave an unreferenced keychain entry.
      const unused = slots === next ? retired : created;
      for (const key of unused) {
        try {
          await keytar.deletePassword(service, key);
        } catch {
          console.warn('Could not retire an unused credential.');
        }
      }
      updating = false;
    }
  }
  return { read, save };
}
module.exports = { credentialSlots };
