'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { credentialSlots } = require('../src/credentialSlots');
const updates = [
  ['JiraToken', 'newJ'],
  ['TempoToken', 'newT'],
  ['CalendarIcsUrl', 'newC']
];
function fixture(failure) {
  const keys = new Map([
    ['jira-api-token', 'oldJ'],
    ['tempo-api-token', 'oldT'],
    ['calendar-ics-url', 'oldC']
  ]);
  const keytar = {
    getPassword: async (_, key) => keys.get(key),
    setPassword: async (_, key, value) => {
      if (value === failure) throw Error('write failed');
      keys.set(key, value);
    },
    deletePassword: async (_, key) => keys.delete(key)
  };
  return { keys, keytar, credentials: credentialSlots(keytar, 'test') };
}
for (const failure of ['newJ', 'newT', 'newC', 'preferences']) {
  test('failed connection change preserves every original credential at ' + failure, async () => {
    const { keys, credentials } = fixture(failure);
    const before = new Map(keys);
    await assert.rejects(
      credentials.save(updates, () => {
        throw Error('write failed');
      }),
      /write failed/
    );
    assert.deepEqual(keys, before);
    assert.equal(await credentials.read('TempoToken'), 'oldT');
  });
}
test('credential rotation blocks concurrent readers and publishes only key names', async () => {
  const { keytar, credentials } = fixture();
  let saved;
  const stale = credentials.read('JiraToken');
  const job = credentials.save(updates, (slots) => {
    saved = slots;
  });
  await Promise.all([
    assert.rejects(stale, /changed/),
    assert.rejects(credentials.read('TempoToken'), /Wait/),
    job
  ]);
  assert.ok(!JSON.stringify(saved).includes('newJ'));
  const reopened = credentialSlots(keytar, 'test', saved);
  for (const [name, value] of updates) assert.equal(await reopened.read(name), value);
});
