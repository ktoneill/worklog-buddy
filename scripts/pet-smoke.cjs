// Native Electron smoke test, with a disposable profile and synthetic image.
// The file chooser is stubbed only in the disposable copy; decoding, storage,
// IPC and the renderer are the actual application paths.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname,'..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'worklog-buddy-pet-smoke-'));
for (const name of ['src','renderer','build','tempobot.png','preload.js','node_modules','package.json'])
  fs.symlinkSync(fs.realpathSync(path.join(root,name)),path.join(tmp,name),['preload.js','tempobot.png','package.json'].includes(name)?'file':'junction');

async function drivePet() {
  const assert = require('node:assert/strict');
  assert.ok(PREVIEW_FORMS && forcedDemo && path.basename(app.getPath('userData')).startsWith('worklog-buddy-forms-'));
  await waitForLoad(appWindow);
  showSettingsWindow();
  await waitForLoad(appWindow);
  const wc = appWindow.webContents;
  assert.ok(await waitForRendererExpression("document.querySelector('#btn-pet-import')"));
  const js = code => wc.executeJavaScript(code);
  await js("document.querySelector('[data-page=Appearance]').click()");
  await js("document.querySelector('#pet-name').value = 'Demo Fox'");
  // Select a bundled, synthetic test image. No private profile or data is read.
  dialog.showOpenDialog = async () => ({canceled:false,filePaths:[path.join(__dirname,'build','tempo-icon.png')]});
  await js("document.querySelector('#btn-pet-import').click()");
  assert.ok(await waitForRendererExpression("document.querySelector('#pet-appearance-status').textContent === 'Custom image saved.'"));
  const imported = await petAppearance.read();
  assert.equal(imported.name,'Demo Fox');
  assert.match(imported.imageDataUrl,/^data:image\/png;base64,/);
  assert.ok(petWindow && !petWindow.isDestroyed());
  const pjs = code => petWindow.webContents.executeJavaScript(code);
  for(let i=0;i<30;i++) {
    if(await pjs("document.querySelector('#pet-sprite').classList.contains('custom-appearance')")) break;
    await delay(100);
  }
  assert.equal(await pjs("document.querySelector('#pet-sprite').classList.contains('custom-appearance')"),true);
  assert.match(await pjs("document.querySelector('#pet-sprite-wrap').getAttribute('aria-label')"),/Demo Fox/);
  await js("document.querySelector('#pet-name').value = 'Demo Buddy'; document.querySelector('#btn-pet-rename').click()");
  for(let i=0;i<30;i++) { if((await petAppearance.read()).name==='Demo Buddy') break; await delay(100); }
  assert.equal((await petAppearance.read()).name,'Demo Buddy');
  if(process.env.WORKLOG_BUDDY_PET_SHOT) {
    const shot=await wc.capturePage();
    fs.writeFileSync(process.env.WORKLOG_BUDDY_PET_SHOT,shot.toPNG());
  }
  await js("document.querySelector('#btn-pet-reset').click()");
  assert.ok(await waitForRendererExpression("document.querySelector('#pet-appearance-status').textContent === 'Default animated pet.'"));
  assert.deepEqual(await petAppearance.read(),{name:'Tempo',imageDataUrl:null});
  console.log('PASS: synthetic image import, live pet rendering, rename, and default reset in isolated preview.');
}

const source=fs.readFileSync(path.join(root,'main.js'),'utf8');
const anchor='    showLogWindow();\n    return;\n  }\n  if (PREVIEW_REVIEW)';
if(!source.includes(anchor)) throw Error('Missing preview entry');
fs.writeFileSync(path.join(tmp,'main.js'),source.replace(anchor,'    showLogWindow();\n    ('+drivePet.toString()+')().then(()=>app.exit(0),e=>{console.error(e);app.exit(1)});\n    return;\n  }\n  if (PREVIEW_REVIEW)'));
try {
  const result=spawnSync(require('electron'),[path.join(tmp,'main.js'),'--preview-forms'],{env:process.env,stdio:'inherit',timeout:45000});
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }
