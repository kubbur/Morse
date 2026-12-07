import test from 'node:test';
import { alphabet, sanitizeShack, purchase, equip } from '../website/public/js/shack-model.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root, stageApp } from '../scripts/stage.mjs';
import { sanitizeSettings, newProfile, newState, importState, STORAGE_KEY } from '../website/public/js/progress.mjs';
import { previousSounds, nativeSound } from '../website/public/js/shared-sound.mjs';
import { PracticeStorage } from '../website/public/js/practice-storage.mjs';
import { syncProfile } from '../website/public/js/sync-data.mjs';
import { observeReview } from '../website/public/js/review.mjs';
import { KeyTone } from '../website/public/js/send-ui.mjs';
import { envelopeAt, rampGain } from '../website/public/js/morse.mjs';

function oldSave() {
  const state=newState(), p=state.profiles[0];
  delete p.soundVersion;
  delete p.settings.sendWpm;
  p.settings={...p.settings,courseLevel:20,tone:574};
  Object.assign(p.sending.settings,{wpm:24,farnsworth:18,keyer:'b'});
  p.sending.level=9; p.stats.xp=70; p.guidance.welcomed=true;
  const other=newProfile('Old save'); other.stats.xp=11; state.profiles.push(other);
  return state;
}

test('old speeds remain selectable after repeated imports and private sync omits the local choice',()=>{
  const original=oldSave(), state=importState(JSON.stringify(original)), p=state.profiles[0];
  assert.deepEqual(importState(JSON.stringify(state)),state);
  assert.deepEqual(p.previousTiming,{wpm:24,farnsworth:18});
  assert.equal(p.settings.tone,550);
  const options=previousSounds(p,{hasTone:true,hasVolume:true,wpm:80,spacing:1,pitch:1777,rise:1,fall:30,curve:2,volume:0});
  assert.deepEqual(options.map(x=>x.label),['Listen','Send','Paddle']);
  assert.deepEqual(nativeSound({...options[2].settings,keyer:'b'}),{wpm:80,farnsworth:1,keyer:'b',pitch:1800,rise:1,fall:30,curve:2,volume:0});
  assert.equal(syncProfile(p).previousTiming,undefined);
  assert.equal(previousSounds(p,{hasTone:false,hasVolume:false}).length,2);
  assert.equal(state.profiles.length,2); assert.equal(p.stats.xp,70);
});

test('the original learner data survives a failed pre-migration backup and is backed up once on retry',()=>{
  const original=oldSave(), raw=JSON.stringify({...original,delivery:{version:1,learners:{}}});
  const values=new Map([[STORAGE_KEY,raw]]); let blocked=true;
  const store=new PracticeStorage({ getItem:key=>values.get(key) || null,
    setItem(key,value){if(blocked && key.endsWith('before-shared-sound')) throw Error('full');values.set(key,value);} });
  const migrated=JSON.stringify(importState(JSON.stringify(original)));
  assert.throws(()=>store.setItem(STORAGE_KEY,migrated),/full/);
  assert.equal(values.get(STORAGE_KEY),raw);
  blocked=false;store.setItem(STORAGE_KEY,migrated);
  const backup=values.get(STORAGE_KEY+'.before-shared-sound');
  assert.deepEqual(JSON.parse(backup),original);
  store.setItem(STORAGE_KEY,migrated); assert.equal(values.get(STORAGE_KEY+'.before-shared-sound'),backup);
});

test('keyboard sidetone uses the selected pitch and envelope and releases from the level reached on a short tap',async t=>{
  const events=[], pitches=[];
  class Context {
    currentTime=0; destination={};
    async resume(){} async suspend(){}
    createOscillator(){const frequency={};pitches.push(frequency);return {frequency,connect(x){return x;},start(){},stop(){},disconnect(){}};}
    createGain(){return {connect(){},disconnect(){},gain:{cancelScheduledValues(){},setValueAtTime(value,at){events.push({value,at});},
      linearRampToValueAtTime(value,at){events.push({value,at});}}};}
  }
  const saved=Object.getOwnPropertyDescriptor(globalThis,'AudioContext');
  Object.defineProperty(globalThis,'AudioContext',{configurable:true,value:Context});
  t.after(()=>saved ? Object.defineProperty(globalThis,'AudioContext',saved) : delete globalThis.AudioContext);
  for(const curve of ['smooth','linear','exponential']) {
    const note=new KeyTone(), settings={curve,rise:12,fall:6,volume:50,tone:800};
    await note.set(true,settings); assert.equal(pitches.at(-1).value,settings.tone);
    note.context.currentTime=.003; events.length=0;
    await note.set(false,settings);
    const amplitude=.115*rampGain(.25,curve);
    assert.ok(Math.abs(events[0].value-amplitude)<1e-10);
    assert.ok(Math.abs(events.at(-1).at-.009)<1e-10); assert.equal(events.at(-1).value,0);
    if(curve!=='linear') assert.ok(Math.abs(events[12].value-amplitude*rampGain(.5,curve))<1e-10);
    assert.equal(envelopeAt(.003,.05,12,6,curve),rampGain(.25,curve));
    note.release();
  }
});

test('Mac and browser settings, course reset and recovery controls in an offline WebKit view',{skip:process.platform!=='darwin',timeout:390000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'morse-settings-view-'));
  try {
    const binary=join(dir,'view'), fixtures=join(root,'tests/fixtures');
    execFileSync('xcrun',['clang','-fobjc-arc','-Wno-deprecated-declarations','-framework','WebKit','-framework','AppKit','-framework','Foundation',join(fixtures,'settings-view.m'),'-o',binary]);
    const staged=await stageApp(join(dir,'staged')), setup=await readFile(join(fixtures,'settings-bootstrap.js'),'utf8');
    const cases = [
      ...['browser','mac-local','mac-staging','mac-website','mac-dev'].map(mode => [mode, 'settings-scenario.js']),
      ...['browser','mac-website'].map(mode => [mode, 'sending-controls-scenario.js']),
      ['mac-website', 'sending-resume-scenario.js'],
      ['mac-website','fresh-mac-scenario.js'],
      ['browser','sending-feedback-scenario.js'],
      ['browser','leaderboard-visibility-scenario.js'],
      ['browser','stable-reset-scenario.js',390,844],
      ['browser','callsign-welcome-scenario.js',390,844],
      ['browser','callsign-welcome-scenario.js',1080,820],
      ['browser','shack-scenario.js'],
      ['browser','practice-update-scenario.js',1080,820],
      ['browser','practice-update-scenario.js',390,844],
      ['browser','practice-update-scenario.js',320,568],
      ...[[1080,820],[568,740],[390,844],[320,568]].map(size=>['browser','practice-controls-scenario.js',...size]),
      ['mac-dev','practice-controls-scenario.js',1200,900],
      ['browser','shack-audio-scenario.js'],
      ['mac-dev','mac-output-scenario.js'],
      ['mac-website','shack-scenario.js'],
    ];
    for(const [mode, scenario, width, height] of cases) await t.test([mode,scenario,width].filter(Boolean).join(' '),async()=>{
      const bootstrap=join(dir,mode+'.js');
      const state=oldSave(), listing=scenario==='leaderboard-visibility-scenario.js';
      const callsignWelcome=scenario==='callsign-welcome-scenario.js' && (width===390 ? 'returning' : 'confirmed');
      const stableBrowser=scenario==='stable-reset-scenario.js';
      if (callsignWelcome || stableBrowser) {
        state.activeId=(stableBrowser ? 'morse-main-' : 'morse-dev-')+'20261203-'+state.activeId;
        Object.assign(state.profiles[0],{id:state.activeId,callsign:'TEST1',leaderboard:false});
      }
      const resetFixture=scenario==='fresh-mac-scenario.js';
      if (resetFixture) {state.profiles[0].stats.xp=142616;state.profiles[0].callsign='TEST1';}
      if (scenario==='shack-scenario.js') {state.profiles[0].stats.xp=13333;state.profiles[0].callsign='TF3KBR';state.profiles[0].shack=sanitizeShack({copied:alphabet,sent:alphabet.replace('E','')});}
      if (scenario==='sending-controls-scenario.js') state.profiles[0].stats.xp=4990;
      if (['practice-update-scenario.js','practice-controls-scenario.js'].includes(scenario)) {
        const p=state.profiles[0];p.stats.xp=170000;p.callsign='TEST1';p.leaderboard=false;p.guidance.welcomed=true;
        if (scenario==='practice-controls-scenario.js') {
          observeReview(p.review,{target:'E',guess:'T',responses:[250]},Date.now());
          if (width===568) {
            Object.assign(p.stats,{total:317,solved:314,clean:285,bestStreak:31});
            Object.assign(p.sending,{attempts:1607,clean:805,activity:{[crypto.randomUUID()]:{first:808,clean:511,days:[]}}});
          }
        }
        p.shack=sanitizeShack({converted:p.stats.xp}); const gear=width>700?['kubbur-paddle','elecraft-kh1','2-0']:['0-0','1-0','2-0'];
        purchase(p.shack,gear,1);gear.forEach((id,slot)=>equip(p.shack,id,slot,2));
      }
      if (listing) Object.assign(state.profiles[0],{callsign:'TEST1',leaderboard:true});
      const savedInput=mode==='browser' && scenario==='shack-scenario.js'
        ? "localStorage.setItem('morse.send-input.v1','keyboard');localStorage.setItem('morse.keyboard-paddles.v1',JSON.stringify({dit:'z',dah:'x',showButtons:true}));\n" : '';
      await writeFile(bootstrap,'window.fixture='+JSON.stringify({mode,state,listing,callsignWelcome,stableBrowser,resetFixture,midi:scenario==='practice-update-scenario.js',output:scenario==='mac-output-scenario.js'})+';\n'+savedInput+setup);
      const base=mode==='browser' ? root : staged;
      const viewport=width ? [String(width),String(height)] : mode==='browser' && scenario==='shack-scenario.js' ? ['390'] : [];
      const timeout = scenario === 'settings-scenario.js' ? 105000 : 60000;
      execFileSync(binary,[join(base,'website/public'),bootstrap,join(fixtures,scenario),...viewport],{timeout,stdio:'pipe'});
    });
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('both daily targets start at 1000 signals and retain manual adjustments',()=>{
  assert.equal(newProfile().settings.goal,1000);
  assert.equal(sanitizeSettings({goal:10}).goal,1000);
  assert.equal(sanitizeSettings({goal:25}).goal,25);
  assert.equal(sanitizeSettings({...newProfile().settings,goal:10}).goal,10);
});
test('a running paddle audio context starts the next tone without awaiting another resume',async t=>{
  let starts=0;
  const tone=new KeyTone();
  const saved=Object.getOwnPropertyDescriptor(globalThis,'AudioContext');
  Object.defineProperty(globalThis,'AudioContext',{configurable:true,value:class {}});
  t.after(()=>saved ? Object.defineProperty(globalThis,'AudioContext',saved) : delete globalThis.AudioContext);
  tone.context={state:'running',currentTime:0,resume(){throw Error('unexpected resume');},
    createOscillator:()=>({frequency:{},connect:x=>x,start(){starts++;},stop(){}}),
    createGain:()=>({connect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){}}}),
    suspend:async()=>{}};
  void tone.set(true);
  assert.equal(starts,1);tone.release();
});
