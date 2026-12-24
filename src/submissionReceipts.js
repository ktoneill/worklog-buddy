'use strict';

const MAX_RECEIPTS = 500;

function cleanId(value) {
  const id = String(value || '').trim().slice(0, 240);
  if (!id || !/^[A-Za-z0-9._:-]+$/.test(id)) throw new Error('Invalid worklog submission id.');
  return id;
}

function normalize(value) {
  if (!Array.isArray(value)) return [];
  const byId = new Map();
  for (const entry of value.slice(-MAX_RECEIPTS)) {
    try {
      const id = cleanId(entry?.id);
      const worklogId = String(entry?.worklogId || '').trim().slice(0, 80);
      if (!worklogId) continue;
      byId.set(id, {
        id,
        ...(entry.fingerprint ? {fingerprint:entry.fingerprint} : {}),
        worklogId,
        date: String(entry?.date || '').slice(0, 10),
        createdAt: String(entry?.createdAt || '')
      });
    } catch (_) {
      // Ignore malformed legacy or partially-written receipt records.
    }
  }
  return Array.from(byId.values()).slice(-MAX_RECEIPTS);
}

function find(value, id) {
  const target = cleanId(id);
  return normalize(value).find((entry) => entry.id === target) || null;
}

function record(value, receipt, options = {}) {
  const entries = normalize(value).filter((entry) => entry.id !== cleanId(receipt?.id));
  entries.push({
    id: cleanId(receipt?.id),
    ...(receipt.fingerprint ? {fingerprint:receipt.fingerprint} : {}),
    worklogId: String(receipt?.worklogId || '').trim().slice(0, 80),
    date: String(receipt?.date || '').slice(0, 10),
    createdAt: String(options.now || new Date().toISOString())
  });
  if (!entries.at(-1).worklogId) throw new Error('worklogId is required for a submission receipt.');
  return entries.slice(-MAX_RECEIPTS);
}

module.exports = { MAX_RECEIPTS, normalize, find, record };
