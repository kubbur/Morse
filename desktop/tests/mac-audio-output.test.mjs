import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { MacAudioOutput, playbackSink } from '../src/mac-audio-output.mjs';
import { MorseAudio, setPlaybackOutput } from '../website/public/js/audio.mjs';
import { KeyTone } from '../website/public/js/send-ui.mjs';

const mac={kind:'device',name:'MacBook Air Speakers',source:'Internal Speakers',transport:'Built-in'};
const pods={kind:'device',name:'Kristófer’s AirPods',transport:'Bluetooth'};
const device=(deviceId,label)=>({kind:'audiooutput',deviceId,label});
const outputs=[device('default','Default - External Headphones (Built-in)'),device('jack','External Headphones (Built-in)'),
  device('local','Internal Speakers (Built-in)'),device('pods',pods.name.normalize('NFD')+' (Bluetooth)')];

class Context extends EventTarget {
  state='suspended'; sinkId=''; currentTime=0; sampleRate=48000; destination={}; switches=[]; starts=[];
  async setSinkId(id) { this.switches.push(id); this.sinkId=id; }
  async resume() { this.state='running'; }
  async suspend() { this.state='suspended'; }
  createBuffer(){ return {}; }
  createBufferSource(){ return {connect(){},start(){},stop(){},disconnect(){}}; }
  createGain(){ return {connect(){},disconnect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){}}}; }
  createOscillator(){ return {frequency:{},connect:x=>x,start:()=>this.starts.push(this.sinkId),stop(){},disconnect(){}}; }
}
function fixture() {
  const devices=new EventTarget(), issues=[];
  devices.enumerateDevices=async()=>outputs;
  const router=new MacAudioOutput(devices,message=>issues.push(message));
  return {router,devices,issues};
}

test('Mac output matches the localized data source or device name and rejects aliases and ambiguity',()=>{
  assert.equal(playbackSink(mac,outputs),'local');
  assert.equal(playbackSink(pods,outputs),'pods');
  assert.equal(playbackSink(mac,[device('local',mac.name)]),'local');
  assert.equal(playbackSink(pods,[device('default',pods.name),device('bad',pods.name+' 2'),{...device('mic',pods.name),kind:'audioinput'}]),null);
  assert.equal(playbackSink(pods,[...outputs,device('second',pods.name+' (Bluetooth)')]),null);
});

test('RX, TX, Shack and the keyboard tone follow one selection before audio starts and while active',async t=>{
  const {router,devices}=fixture();
  let scans=0;
  devices.enumerateDevices=async()=>{ scans++; return outputs; };
  const original=Object.getOwnPropertyDescriptor(globalThis,'AudioContext');
  Object.defineProperty(globalThis,'AudioContext',{configurable:true,value:Context});
  setPlaybackOutput(router);
  const players=[new MorseAudio(),new MorseAudio(),new MorseAudio()], key=new KeyTone();
  t.after(async()=>{
    key.release(); await Promise.all(players.map(p=>p.release())); setPlaybackOutput(null);
    if(original) Object.defineProperty(globalThis,'AudioContext',original); else delete globalThis.AudioContext;
  });
  router.select(null);
  const start=Promise.all([...players.map(p=>p.unlock()),key.set(true)]);
  assert.equal(key.context.starts.length,0);
  router.select(mac);
  await start;
  assert.deepEqual(key.context.starts,['local']);
  const contexts=[...players.map(p=>p.context),key.context];
  assert.ok(contexts.every(c=>c.sinkId==='local'));
  await players[1].release();
  router.select(pods);
  await settle();
  assert.deepEqual(contexts.map(c=>c.sinkId),['pods','local','pods','pods']);
  assert.equal(players[1].context.state,'suspended');
  await players[1].unlock();
  assert.equal(players[1].context.sinkId,'pods');
  const before=scans;
  router.select({...pods}); await players[0].unlock();
  assert.equal(scans,before);
  router.select({kind:'default'}); await settle();
  assert.ok(contexts.every(c=>c.sinkId===''));
});

test('a missing explicit output never falls back to the converter and can reconnect with a new browser ID',async()=>{
  const {router,devices,issues}=fixture(), ctx=new Context();
  router.select(pods); await router.resume(ctx);
  router.select({kind:'unavailable'}); await settle();
  assert.deepEqual(ctx.sinkId,{type:'none'});
  await assert.rejects(router.resume(ctx),/Audio output unavailable/);
  devices.enumerateDevices=async()=>[];
  router.select(pods); await settle();
  assert.match(issues.at(-1),/unavailable/);
  devices.enumerateDevices=async()=>[device('new-id',pods.name)];
  ctx.state='suspended';
  devices.dispatchEvent(new Event('devicechange')); await settle();
  assert.equal(ctx.state,'running'); assert.equal(ctx.sinkId,'new-id'); assert.equal(issues.at(-1),'');
  assert.ok(!ctx.switches.includes('') && !ctx.switches.includes('jack'));
  await router.suspend(ctx);
});

test('a pending device switch cannot override a newer choice or restart released audio',async()=>{
  const {router,devices}=fixture(), ctx=new Context();
  let done;
  devices.enumerateDevices=()=>new Promise(resolve=>{done=resolve;});
  router.select(mac);
  const starting=router.resume(ctx);
  devices.enumerateDevices=async()=>outputs; router.select(pods);
  done(outputs); await starting;
  assert.deepEqual(ctx.switches,['pods']);
  devices.enumerateDevices=()=>new Promise(resolve=>{done=resolve;});
  router.select(mac); await router.suspend(ctx); done(outputs); await settle();
  assert.equal(ctx.state,'suspended'); assert.deepEqual(ctx.switches,['pods']);
});

test('a late browser device list recovers on replay and a helper restart keeps the chosen sink',async()=>{
  const {router,devices}=fixture(), ctx=new Context();
  devices.enumerateDevices=async()=>[];
  router.select(pods); await assert.rejects(router.resume(ctx),/unavailable/);
  devices.enumerateDevices=async()=>outputs;
  await router.resume(ctx);
  router.select(undefined); router.select(null); await settle();
  assert.equal(ctx.sinkId,'pods'); assert.ok(!ctx.switches.includes(''));
  await router.suspend(ctx);
});
