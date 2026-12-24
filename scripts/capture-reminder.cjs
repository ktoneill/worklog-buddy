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
  if (process.env.WORKLOG_BUDDY_DESKTOP_SHOT) {
    // The backdrop is explicitly fictional. The reminder and pet pixels are
    // captured from the actual, simultaneously running demo app.
    const fullPet = await petWindow.webContents.capturePage();
    const { width, height } = fullPet.getSize();
    const bitmap = fullPet.toBitmap();
    let left=width, top=height, right=-1, bottom=-1;
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      if(bitmap[(y*width+x)*4+3] > 14) {
        left=Math.min(left,x); top=Math.min(top,y); right=Math.max(right,x); bottom=Math.max(bottom,y);
      }
    }
    assert.ok(right>left && bottom>top,'Pet did not render.');
    const pet = fullPet.crop({x:left,y:top,width:right-left+1,height:bottom-top+1});
    const desktop = new BrowserWindow({width:1240,height:760,show:false,frame:false,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}});
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;overflow:hidden;width:1240px;height:760px;font:15px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#dbe6f2;background:radial-gradient(ellipse at 18% 20%,#557991,#243f59 62%,#182b41)}
    .bar{height:31px;display:flex;align-items:center;justify-content:space-between;padding:0 20px;background:#172b3bc4;color:#e5edf4;font-size:12px;letter-spacing:.01em}
    .bar span{margin-right:21px}.bar .right{margin:0;color:#c3d6e6}
    .editor{position:absolute;top:58px;left:35px;width:1150px;height:650px;background:#1d2730;border:1px solid #4b5a69;border-radius:11px;overflow:hidden;box-shadow:0 24px 55px #0b182c80}
    .titlebar{height:41px;background:#2a3744;display:flex;align-items:center;justify-content:center;font-size:13px;color:#e0e7ef;position:relative}
    .dots{position:absolute;left:15px;display:flex;gap:7px}.dots i{height:11px;width:11px;border-radius:50%}.dots i:nth-child(1){background:#ee6a60}.dots i:nth-child(2){background:#f7bf4c}.dots i:nth-child(3){background:#61ca62}
    .sidebar{position:absolute;top:41px;bottom:27px;width:224px;background:#17212b;border-right:1px solid #354552;padding:19px 12px;font-size:13px;line-height:1.9;color:#a5b7c9}
    .tree-head{font-size:11px;letter-spacing:.1em;color:#c9d6e5;font-weight:700;margin:5px 8px 13px}
    .section{font-weight:650;color:#cad8e5;margin:5px 6px}.file{padding:3px 12px}.selected{background:#32495d;border-radius:4px;color:white}
    .edit{position:absolute;left:224px;top:41px;right:0;bottom:27px}.tabs{height:38px;background:#17212b;display:flex;align-items:center;font-size:12px}.tab{padding:12px 18px;color:#9eb2c5}.tab.active{background:#263543;border-top:2px solid #64c8c2;color:#e5eef5}
    .breadcrumb{font:12px -apple-system;color:#9db0c2;padding:13px 18px 0}.content{padding:16px 28px;line-height:1.65;font:14px/1.7 Menlo,Consolas,monospace;color:#b9cddd}
    h1{font-size:23px;margin:0 0 12px;color:#ecf4fb;letter-spacing:-.7px}h2{font-size:14px;color:#94d6cc;margin:19px 0 7px}.comment{color:#7e9faf}.mark{color:#a6df89}.code{color:#8fdacf}.muted{color:#8a9fb0}
    .status{position:absolute;bottom:0;width:100%;height:27px;background:#28435a;display:flex;justify-content:space-between;padding:5px 14px;font:11px -apple-system;color:#c8dced}.reminder{position:absolute;top:211px;right:168px;width:390px;filter:drop-shadow(0 12px 25px #071422a0);border-radius:12px;overflow:hidden}.reminder img{width:100%;display:block}
    .pet{position:absolute;width:148px;height:auto;right:31px;bottom:76px;filter:drop-shadow(0 9px 10px #071322a0)}
    .notice{position:absolute;bottom:21px;left:40px;font-size:11px;letter-spacing:.06em;color:#e9f1f7;background:#253b4fc9;border:1px solid #7e9fb277;padding:5px 10px;border-radius:6px}
    </style></head><body>
    <div class="bar"><div><span><b>Code Editor</b></span><span>File</span><span>Edit</span><span>View</span><span>Terminal</span></div><span class="right">Sample workspace &nbsp; • &nbsp; Active work</span></div>
    <div class="editor"><div class="titlebar"><div class="dots"><i></i><i></i><i></i></div>screenshot-guide.md — Sample Project</div>
      <div class="sidebar"><div class="tree-head">EXPLORER</div><div class="section">⌄ SAMPLE PROJECT</div><div class="file">⌄ docs</div><div class="file selected">▤ screenshot-guide.md</div><div class="file">▤ acceptance-notes.md</div><div class="file">⌄ src</div><div class="file">◇ summarize.ts</div><div class="file">◇ validate.ts</div><div class="file">▤ README.md</div></div>
      <div class="edit"><div class="tabs"><div class="tab active">▤ screenshot-guide.md</div><div class="tab">◇ summarize.ts</div></div><div class="breadcrumb">docs › screenshot-guide.md</div><div class="content">
      <h1># User guide screenshots</h1><div class="comment">Sample documentation project · DOC-18</div><h2>## Capture checklist</h2><div><span class="mark">[x]</span> Confirm isolated demo</div><div><span class="mark">[x]</span> Verify synthetic worklogs</div><div><span class="mark">[ ]</span> Review reminder layout</div><div><span class="mark">[ ]</span> Export guide screenshots</div><h2>## Verification</h2><div>Capture the synthetic preview:</div><div class="code">$ npm run screenshots:reminder</div><div class="muted">› Demo preview ready</div><h2>## Next steps</h2><div>Review images before publication.</div></div></div>
      <div class="status"><span>● main &nbsp; ✓ Demo preview ready</span><span>Markdown &nbsp; UTF-8 &nbsp; Ln 14, Col 8</span></div></div>
    <div class="reminder"><img src="${image.toDataURL()}" alt="Actual synthetic reminder window"></div><img class="pet" src="${pet.toDataURL()}" alt="Actual default desktop pet">
    <div class="notice">STAGED WORKSPACE · SYNTHETIC DEMO DATA</div></body></html>`;
    await desktop.loadURL('data:text/html;base64,'+Buffer.from(html).toString('base64'));
    await desktop.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');
    await delay(400);
    const hero = await desktop.webContents.capturePage();
    assert.ok(!hero.isEmpty());
    fs.writeFileSync(process.env.WORKLOG_BUDDY_DESKTOP_SHOT,hero.toPNG());
    desktop.destroy();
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
