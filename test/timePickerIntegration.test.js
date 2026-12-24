const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const dir=path.join(__dirname,'../renderer');
const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
test('all time-entry pages load one shared day grid and picker before their editor',()=>{
  for(const view of ['index','timesheet','kanban','checkpointReview','nag']){
    const html=read(view+'.html');
    let last=-1;
    for(const name of ['timeRangePicker.css','../src/timeRules.js','availability.js','timeGrid.js','timeRangePicker.js','worklogEditor.js',view+'.js']){
      assert.equal(html.split('"'+name+'"').length,2,view+' must load '+name+' once');
      const index=html.indexOf('"'+name+'"');
      assert.ok(index>last,view+' dependency order for '+name);
      last=index;
    }
  }
});
test('no screen creates a separate native time input or quarter-hour datalist',()=>{
  for(const file of fs.readdirSync(dir).filter(f=>/\.(js|html)$/.test(f))){
    assert.doesNotMatch(read(file),/\btype\s*[:=]\s*['"]time['"]|quarter-hours['"]|configureTime\(/i,file);
  }
});
