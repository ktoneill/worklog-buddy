const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createPetAppearance, normalizeName, isRaster } = require('../src/petAppearance');

const png = Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
test('pet names are bounded and control characters removed', () => {
  assert.equal(normalizeName('  My\u0000 cat  '), 'My cat');
  assert.equal(normalizeName(''), 'Tempo');
  assert.equal(normalizeName('x'.repeat(80)).length, 40);
  assert.equal(isRaster(Buffer.from('<svg/>')), false);
});

test('import, restart, rename and restore are local and preserve image', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'worklog-buddy-pet-test-'));
  try {
    const file = path.join(root, 'sample.png');
    await fs.writeFile(file, png);
    let dimensions;
    const decode = () => ({ isEmpty: () => false, getSize: () => ({width: 1024, height: 512}), resize: size => { dimensions = size; return {toPNG: () => png}; } });
    const service = createPetAppearance(root, decode);
    assert.deepEqual(await service.read(), {name:'Tempo', imageDataUrl:null});
    const imported = await service.import(file, 'Milo');
    assert.equal(dimensions.width,512);
    assert.equal(dimensions.height,256);
    assert.match(imported.imageDataUrl, /^data:image\/png;base64,/);
    const reopened = createPetAppearance(root, decode);
    assert.deepEqual(await reopened.read(), imported);
    assert.deepEqual(await reopened.rename('Mimi'), {...imported, name:'Mimi'});
    await fs.writeFile(file, 'not an image');
    await assert.rejects(reopened.import(file, 'Other'), /valid PNG or JPEG/);
    assert.equal((await reopened.read()).name, 'Mimi');
    assert.deepEqual(await reopened.reset(), {name:'Tempo', imageDataUrl:null});
  } finally { await fs.rm(root, {recursive:true,force:true}); }
});
