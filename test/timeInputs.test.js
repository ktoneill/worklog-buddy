const test=require('node:test');
const assert=require('node:assert/strict');
const controls=require('../renderer/timeInputs');
test('shared hours increments preserve quarter-hour semantics',()=>{
  assert.equal(controls.snapHours(1.12),1);
  assert.equal(controls.snapHours(1.13),1.25);
  assert.equal(controls.snapHours(.25),.25);
});
