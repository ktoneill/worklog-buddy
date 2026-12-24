'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const fields = ['activityCaptures', 'checkpointReviewRows', 'audit'];
const size = 512;
const digest = (data) => createHash('sha256').update(data).digest('hex');

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

// One writer per profile. The atomic timeline.json rename publishes the clock,
// drafts, undo state and block references together. Old inline files remain readable.
class TimelineStorage {
  constructor(dir, atomic) {
    this.dir = path.join(dir, 'timeline-blocks');
    this.file = path.join(dir, 'timeline.json');
    this.atomic = atomic;
    this.backup = path.join(dir, 'timeline.previous.json');
    this.current = null;
    this.blocks = new Map();
  }
  blockPath(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id))
      throw Error('Invalid timeline block ID.');
    return path.join(this.dir, id + '.json');
  }
  load(fallback) {
    if (!fs.existsSync(this.file)) {
      if (fs.existsSync(this.backup))
        throw Error('Missing timeline. Check timeline.previous.json before continuing.');
      return fallback;
    }
    const json = fs.readFileSync(this.file, 'utf8');
    const blocks = new Map();
    const result = this.decode(JSON.parse(json), blocks);
    this.current = json;
    this.blocks = blocks;
    return result;
  }
  decode(data, blocks = new Map()) {
    const format = data?.timelineFormat;
    if (format === undefined && fields.every((field) => Array.isArray(data?.[field]))) return data;
    if (format !== 2 && format !== 3) throw Error('Unsupported timeline format.');
    if (format === 3) {
      const { checksum, ...manifest } = data;
      if (digest(JSON.stringify(manifest)) !== checksum)
        throw Error('Timeline manifest failed verification.');
    } else if (data.checksum || data.counts) throw Error('Invalid timeline format.');
    const result = { ...data.tail };
    for (const field of fields) {
      const ids = data.blocks?.[field];
      const tail = result[field];
      if (
        !Array.isArray(ids) ||
        !Array.isArray(tail) ||
        tail.length > size ||
        (format === 3 && data.counts?.[field] !== ids.length * size + tail.length)
      )
        throw Error('Incomplete timeline collection.');
      const rows = [];
      for (const id of ids) {
        const json = fs.readFileSync(this.blockPath(id), 'utf8');
        if (digest(json) !== id) throw Error('Timeline block failed verification.');
        const block = freeze(JSON.parse(json));
        if (!Array.isArray(block) || block.length !== size)
          throw Error('Incomplete timeline block.');
        blocks.set(id, block);
        rows.push(...block);
      }
      result[field] = rows.concat(tail);
    }
    return result;
  }
  ensureBlock(id, block) {
    const file = this.blockPath(id);
    try {
      if (digest(fs.readFileSync(file)) === id) return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const json = JSON.stringify(block);
    if (digest(json) !== id) throw Error('Cached timeline block failed verification.');
    this.atomic(file, json);
    if (digest(fs.readFileSync(file)) !== id) throw Error('Timeline repair failed verification.');
  }
  write(value) {
    if (!this.current) this.load(null);
    // Both generations must remain readable, including blocks an edit replaces.
    for (const [id, block] of this.blocks) this.ensureBlock(id, block);
    const tail = { ...value },
      blocks = {},
      next = new Map(),
      prefixes = {};
    const known = new Map([...this.blocks].map(([id, rows]) => [rows[0], id]));
    for (const field of fields) {
      const rows = value[field];
      blocks[field] = [];
      prefixes[field] = [];
      let i = 0;
      // Leave the newest records inline. Only reuse a frozen block when every
      // member is identical. Edits, undo and reordered rows can cross boundaries.
      for (; i + size < rows.length; i += size) {
        let id = known.get(rows[i]);
        let block = this.blocks.get(id);
        if (!block || !block.every((r, j) => r === rows[i + j])) {
          const json = JSON.stringify(rows.slice(i, i + size));
          id = digest(json);
          block = this.blocks.get(id);
          if (!block) {
            block = freeze(JSON.parse(json));
            this.ensureBlock(id, block);
          }
        }
        blocks[field].push(id);
        prefixes[field].push(...block);
        next.set(id, block);
      }
      tail[field] = rows.slice(i);
    }
    const counts = Object.fromEntries(fields.map((field) => [field, value[field].length]));
    const manifest = { timelineFormat: 3, counts, blocks, tail };
    const body = JSON.stringify(manifest);
    const json = JSON.stringify({ ...manifest, checksum: digest(body) });
    const result = JSON.parse(body).tail;
    for (const field of fields) result[field] = prefixes[field].concat(result[field]);

    // Publish the last known good manifest first. Never roll back automatically,
    // since a prior generation may still show a submitted worklog as pending.
    if (this.current) this.atomic(this.backup, this.current);
    this.atomic(this.file, json);
    this.current = json;
    try {
      if (fs.existsSync(this.dir)) {
        for (const name of fs.readdirSync(this.dir)) {
          if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
          const id = name.slice(0, -5);
          if (!next.has(id) && !this.blocks.has(id)) fs.unlinkSync(this.blockPath(id));
        }
      }
    } catch {
      /* Retry best-effort cleanup on the next commit. */
    }
    this.blocks = next;
    return result;
  }
}
module.exports = { TimelineStorage };
