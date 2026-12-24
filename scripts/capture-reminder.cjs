// Capture the real check-in window using a disposable, forced-demo profile.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'worklog-buddy-reminder-shot-'));
for (const name of ['src','renderer','build','tempobot.png','preload.js','node_modules','package.json']) {
  fs.symlinkSync(fs.realpathSync(path.join(root,name)),path.join(tmp,name),['preload.js','tempobot.png','package.json'].includes(name)?'file':'junction');
}
async function captureReminder() {
  const assert = require('node:assert/strict');
  assert.ok(PREVIEW_NAG && forcedDemo && path.basename(app.getPath('userData')).startsWith('worklog-buddy-demo-'));
  await refreshTodayLogged();
  const prompt = showNagWindow(true);
  const wc = prompt.win.webContents;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (await wc.executeJavaScript("!!document.querySelector('.capture-issue')").catch(() => false)) { ready=true; break; }
    await delay(150);
  }
  assert.ok(ready,'No synthetic issues rendered.');
  const text = await wc.executeJavaScript('document.body.innerText');
  assert.match(text,/What are you working on\?/);
  assert.match(text,/(APP-|DOC-|API-|OPS-)/);
  assert.doesNotMatch(text, /Kurmi|Brown University|USA\d{3,}|@kurmi|ZZZPC/i);
  await delay(400);
  const output = process.env.WORKLOG_BUDDY_REMINDER_SHOT;
  const image = await wc.capturePage();
  assert.ok(!image.isEmpty());
  fs.writeFileSync(output, image.toPNG());
  if (process.env.WORKLOG_BUDDY_PET_SHOT) {
    const petImage = await petWindow.webContents.capturePage();
    fs.writeFileSync(process.env.WORKLOG_BUDDY_PET_SHOT, petImage.toPNG());
  }
  if (process.env.WORKLOG_BUDDY_CALENDAR_SHOT) {
    await wc.executeJavaScript("document.querySelector('#calendar-toggle').click()");
    let ready = false;
    for (let i=0;i<50;i++) {
      if (await wc.executeJavaScript("!!document.querySelector('#pet-calendar-list .pet-calendar-event')")) { ready=true; break; }
      await delay(100);
    }
    assert.ok(ready,'No synthetic calendar events rendered.');
    await delay(300);
    const agendaText=await wc.executeJavaScript('document.body.innerText');
    assert.match(agendaText,/Today.s calendar/);
    assert.doesNotMatch(agendaText,/Kurmi|Brown University|USA\d{3,}|@kurmi|ZZZPC/i);
    fs.writeFileSync(process.env.WORKLOG_BUDDY_CALENDAR_SHOT,(await wc.capturePage()).toPNG());
  }
  console.log('Captured actual reminder with synthetic topics.');
}
const source = fs.readFileSync(path.join(root,'main.js'),'utf8');
const anchor = '.then(() => showNagWindow())';
if(!source.includes(anchor)) throw Error('Missing isolated preview entry');
fs.writeFileSync(path.join(tmp,'main.js'),source.replace(anchor,'.then(async () => { await ('+captureReminder.toString()+')(); app.exit(0); })'));
try {
 const args = [path.join(tmp,'main.js'),'--preview-nag','--sample-topic'];
 const result=spawnSync(require('electron'),args,{env:{...process.env,WORKLOG_BUDDY_REMINDER_SHOT:process.env.WORKLOG_BUDDY_REMINDER_SHOT||path.join(root,'docs','screenshots','reminder-demo.png')},stdio:'inherit',timeout:45000});
 if(result.error)throw result.error;
 process.exitCode=result.status??1;
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
