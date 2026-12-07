import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { root } from '../scripts/stage.mjs';
import { targetFor, windowsIcon, debianLayout } from '../scripts/desktop-packages.mjs';

test('stable and Dev packages can be installed alongside each other',()=>{
  const stable=targetFor('1.1.9','linux'),dev=targetFor('1.1.9-dev.4','linux');
  assert.equal(stable.id,'kubbur-morse');
  assert.equal(dev.id,'kubbur-morse-dev');
  assert.equal(dev.debVersion,'1.1.9~dev.4');
  assert.equal(dev.file,'Morse-1.1.9-dev.4-debian-amd64.deb');
  assert.equal(targetFor('1.1.9','win32').executable,'Morse.exe');
  const win=targetFor('1.1.9-dev.4','win32');
  assert.equal(win.executable,'Morse Dev.exe');
  assert.equal(win.buildVersion,'1.1.9.4');
  assert.equal(win.file,'Morse-1.1.9-dev.4-windows-x64.zip');
  assert.throws(()=>targetFor('../bad','linux'));
});

test('Windows icon directory points to complete, distinct PNGs',async()=>{
  const icon=windowsIcon(await readFile(join(root,'assets/icon.icns')));
  assert.equal(icon.readUInt16LE(2),1);
  const widths=[];
  for(let i=0;i<icon.readUInt16LE(4);i++) {
    const p=6+16*i,offset=icon.readUInt32LE(p+12),size=icon.readUInt32LE(p+8);
    const png=icon.subarray(offset,offset+size);
    assert.equal(png.length,size);
    assert.equal(png.toString('ascii',1,4),'PNG');
    assert.equal(png.readUInt32BE(16),icon[p] || 256);
    widths.push(png.readUInt32BE(16));
  }
  assert.deepEqual(widths,[16,32,64,128,256]);
});

test('Debian launcher, desktop icon and package control agree',async t=>{
  const work=await mkdtemp(join(tmpdir(),'morse-deb-test-'));
  t.after(()=>rm(work,{recursive:true,force:true}));
  const input=join(work,'input'),base=join(work,'root');
  await mkdir(input,{mode:0o700});
  await mkdir(join(input,'resources'),{mode:0o700});
  await writeFile(join(input,'resources/app.asar'),'fixture',{mode:0o600});
  for (const version of ['1.1.9','1.1.9-dev.4']) {
    const target=targetFor(version,'linux');
    await writeFile(join(input,target.executable),'test');
    await debianLayout(base,input,target);
    const control=await readFile(join(base,'DEBIAN/control'),'utf8');
    const verifier=join(base,'usr/lib',target.id,'install-update');
    const source=await readFile(verifier,'utf8');
    assert.ok(source.includes("PACKAGE = '"+target.id+"'"));
    assert.ok(source.includes((await readFile(join(root,'assets/sparkle-public-key.txt'),'utf8')).trim()));
    assert.match(control,/Depends: .*pkexec/);
    assert.ok(control.includes('Package: '+target.id+'\nVersion: '+target.debVersion+'\nArchitecture: amd64\n'));
    const launcher=await readFile(join(base,'usr/share/applications',target.id+'.desktop'),'utf8');
    const exe=launcher.match(/^Exec=(.+)$/m)[1];
    assert.equal(exe,'/opt/'+target.id+'/'+target.executable);
    assert.equal(await readFile(join(base,exe),'utf8'),'test');
    if (process.platform!=='win32') {
      assert.equal((await stat(verifier)).mode&0o7777,0o755);
      for (const path of ['', 'opt', 'opt/'+target.id, 'opt/'+target.id+'/resources',exe])
        assert.equal((await stat(join(base,path))).mode&0o7777,0o755,path);
      assert.equal((await stat(join(base,'opt',target.id,'resources/app.asar'))).mode&0o7777,0o644);
    }
    assert.ok((await stat(join(base,'usr/share/icons/hicolor/1024x1024/apps',target.id+'.png'))).size>100);
  }
});

test('only Mac exposes hardware, all desktops expose updates, saves and sync',async()=>{
  const preload=await readFile(join(root,'src/preload.cjs'),'utf8');
  for(const platform of ['linux','win32','darwin']) {
    let bridge;
    const contextBridge={exposeInMainWorld:(name,api)=>{assert.equal(name,'morseMac');bridge=api;}};
    runInNewContext(preload,{require:()=>({contextBridge}),process:{isMainFrame:true,platform,argv:['--morse-build=dev']}});
    assert.equal(bridge.buildChannel,'dev');
    assert.equal(bridge.platform,platform);
    for (const key of ['paddle','onPaddle','setShackRadio','onShackKeys','requestShackKeys'])
      assert.equal(typeof bridge[key],platform==='darwin'?'function':'undefined',key);
    for (const key of ['update','onUpdate','loadSave','save','eraseLearner','exchange','openAccount']) assert.equal(typeof bridge[key],'function',key);
  }
});
