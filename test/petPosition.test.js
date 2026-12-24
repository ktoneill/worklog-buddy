const test = require('node:test');
const assert = require('node:assert/strict');

const { clampBounds, getAnchoredNagBounds } = require('../src/petPosition');

const WORK_AREA = { x: 0, y: 24, width: 1440, height: 876 };

test('clampBounds keeps the pet fully within the display work area', () => {
  assert.deepEqual(
    clampBounds({ x: 1400, y: -20, width: 190, height: 245 }, WORK_AREA),
    { x: 1250, y: 24, width: 190, height: 245 }
  );
});

test('nag uses the open upper-left corner when the pet is bottom-right', () => {
  const result = getAnchoredNagBounds(
    { x: 1230, y: 640, width: 190, height: 245 },
    WORK_AREA,
    { width: 700, height: 560 }
  );
  assert.equal(result.corner, 'top-left');
  assert.deepEqual(
    { x: result.x, y: result.y, width: result.width, height: result.height },
    { x: 518, y: 68, width: 700, height: 560 }
  );
});

test('nag uses the open bottom-right corner when the pet is top-left', () => {
  const result = getAnchoredNagBounds(
    { x: 20, y: 40, width: 190, height: 245 },
    WORK_AREA,
    { width: 700, height: 560 }
  );
  assert.equal(result.corner, 'bottom-right');
  assert.equal(result.x, 222);
  assert.equal(result.y, 297);
});

test('check-in sits next to Tempo with feet aligned, on either side of a display', () => {
  const { besideMascot } = require('../src/petPosition');
  const size = { width: 384, height: 388 };
  for (const x of [20, 1250]) {
    const pet = { x, y: 640, width: 160, height: 202 };
    const popup = besideMascot(pet, WORK_AREA, size);
    assert.equal(popup.y + popup.height, pet.y + pet.height);
    assert.equal(x === 20 ? popup.x - x - pet.width : x - popup.x - popup.width, 6);
    assert.equal(popup.width, size.width);
  }
});

test('calendar grows above the picker and stays inside the display work area', () => {
  const { drawerBounds } = require('../src/embeddedPrompt');
  const picker = { x: 800, y: 420, width: 384, height: 388 };
  assert.deepEqual(drawerBounds(picker, 144, WORK_AREA), { ...picker, y: 276, height: 532 });
  assert.deepEqual(drawerBounds(picker, 0, WORK_AREA), picker);
  const nearTop = { ...picker, y: 32 };
  assert.deepEqual(drawerBounds(nearTop, 144, WORK_AREA), { ...picker, y: 24, height: 532 });
  const small = { ...WORK_AREA, y: -460, height: 460 };
  assert.deepEqual(drawerBounds({ ...picker, y: -410 }, 192, small), { ...picker, y: -460, height: 460 });
});
