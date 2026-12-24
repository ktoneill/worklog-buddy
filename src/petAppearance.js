'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_DIMENSION = 512;
const MAX_DATA_URL_LENGTH = 2 * 1024 * 1024;
const DEFAULT = Object.freeze({ name: 'Tempo', imageDataUrl: null });

function normalizeName(name) {
  return String(name ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || DEFAULT.name;
}

function isRaster(bytes) {
  return Buffer.isBuffer(bytes) && (
    (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ||
    (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
  );
}

function sanitize(saved) {
  return {
    name: normalizeName(saved?.name),
    imageDataUrl: typeof saved?.imageDataUrl === 'string' &&
      saved.imageDataUrl.length <= MAX_DATA_URL_LENGTH &&
      /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(saved.imageDataUrl)
      ? saved.imageDataUrl : null
  };
}

function createPetAppearance(root, decode) {
  const filename = path.join(root, 'pet-appearance.json');
  let queue = Promise.resolve();
  async function read() {
    try {
      if ((await fs.stat(filename)).size > MAX_DATA_URL_LENGTH + 1024) return { ...DEFAULT };
      return sanitize(JSON.parse(await fs.readFile(filename, 'utf8')));
    } catch {
      return { ...DEFAULT };
    }
  }
  function update(fn) {
    const operation = queue.then(async () => {
      const next = sanitize(await fn(await read()));
      await fs.mkdir(root, { recursive: true });
      const temporary = filename + '.tmp';
      await fs.writeFile(temporary, JSON.stringify(next), { mode: 0o600 });
      await fs.rename(temporary, filename);
      return next;
    });
    queue = operation.catch(() => {});
    return operation;
  }
  return {
    read,
    rename(name) { return update(current => ({ ...current, name })); },
    reset() { return update(() => DEFAULT); },
    import(file, name) {
      return update(async () => {
        if (!file || (await fs.stat(file)).size > MAX_FILE_BYTES)
          throw Error('Choose a PNG or JPEG image no larger than 5 MB.');
        const bytes = await fs.readFile(file);
        if (bytes.length > MAX_FILE_BYTES || !isRaster(bytes)) throw Error('Choose a valid PNG or JPEG image.');
        const image = decode(bytes);
        if (image.isEmpty()) throw Error('That image could not be opened.');
        const { width, height } = image.getSize();
        if (!width || !height) throw Error('That image has invalid dimensions.');
        const ratio = Math.min(1, MAX_DIMENSION / Math.max(width, height));
        const resized = image.resize({ width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)), quality: 'best' });
        const imageDataUrl = 'data:image/png;base64,' + resized.toPNG().toString('base64');
        if (imageDataUrl.length > MAX_DATA_URL_LENGTH) throw Error('That image could not be stored.');
        return { name, imageDataUrl };
      });
    }
  };
}

module.exports = { createPetAppearance, normalizeName, isRaster, MAX_FILE_BYTES, MAX_DIMENSION };
