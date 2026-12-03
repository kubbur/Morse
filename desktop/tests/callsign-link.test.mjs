import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { Exchange } from '../website/lib/exchange.mjs';
import { Station } from '../website/public/js/station.mjs';
import { CallsignLink } from '../website/public/js/callsign-link.mjs';
import { PracticeStorage } from '../website/public/js/practice-storage.mjs';
import { newState, loadState, sanitizeSettings, STORAGE_KEY } from '../website/public/js/progress.mjs';
import { practiceKey } from '../website/public/js/lessons.mjs';
import { pairedProgress } from '../website/public/js/initial-merge.mjs';

function site(t) {
  const e=new Exchange(':memory:'); e.scores.callsignPractice=true;
  t.after(()=>e.close());
  return e;
}
function browser(e,state=newState()) {
  const p=state.profiles[0], rows=new Map([[STORAGE_KEY,JSON.stringify(state)]]), cookies=new Map();
  const storage=new PracticeStorage({getItem:k=>rows.get(k) ?? null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)});
  storage.setItem(STORAGE_KEY,JSON.stringify(state));
  const browser={p,storage,cookies,choices:[]};
  const post=async(action,{scope=p.id,body={}}={})=>{
    const data=Buffer.from(JSON.stringify({scope,body})),req=Readable.from([data]);
    Object.assign(req,{url:'/api/v2/'+action,method:'POST',headers:{'content-length':String(data.length),'content-type':'application/json',
      'x-morse-sync':'2','x-forwarded-proto':'https',cookie:[...cookies].map(([key,val])=>key+'='+val).join('; ')}});
    let status,value,credential;
    await e.handle(req,{setHeader:(_,v)=>{credential=v.split(';')[0].split('=');},writeHead:s=>{status=s;},end:s=>{value=JSON.parse(s);}});
    if (browser.lose && browser.lose===body.op) { browser.lose=null; throw Error('Response lost'); }
    if (credential) cookies.set(...credential);
    if (status!==200) throw Object.assign(Error(value.error),{status});
    return value;
  };
  const scoped=storage.forLearner(p.id);
  const station=new Station({storage:scoped,getProfile:()=>p,
    applyProfile:shared=>{Object.assign(p,{...shared,id:p.id,leaderboard:p.leaderboard});storage.setItem(STORAGE_KEY,JSON.stringify(state));},
    ready:()=>true,locks:{request:(_name,fn)=>fn()},backup(){},onStatus(){},transport:post});
  station.schedule=station.queueScores=()=>{};
  Object.assign(browser,{post,station,link:new CallsignLink(station,'Browser',(call,share)=>browser.choices.push([call,share]))});
  return browser;
}
const lessonKey=(settings,courseLevel)=>practiceKey(sanitizeSettings({...settings,courseLevel}));
function course(call,rx,tx,rxLevels,txLevels,xp) {
  const state=newState(), p=state.profiles[0]; p.callsign=call;
  p.settings.courseLevel=rx;p.sending.level=tx;p.stats.xp=xp;
  for (const level of rxLevels) {
    p.listening.records['flexible:'+level]={letters:6,passed:true,covered:['E']};
    p.stats.mastery[lessonKey(p.settings,level)]={unit:'letters',mastered:true,history:[true]};
  }
  for (const level of txLevels) p.sending.records[level]={attempts:4,good:4,mastered:true,history:[true]};
  return state;
}
async function show(b) {
  await b.post('scores/session');
  await b.post('scores/visibility',{body:{callsign:b.p.callsign,generation:1,revision:0,visible:true,xp:b.p.stats.xp,marks:{}}});
}
const counts=e=>e.private.get('SELECT (SELECT count(*) FROM saves) saves,(SELECT count(*) FROM devices) devices');
const totals=e=>Object.values(counts(e));

test('one confirmation covers the private account on every linked device, including a returning browser with only its selector and login',async t=>{
  const e=site(t),owner=browser(e,course('TEST1',8,5,[2],[3],80));
  await owner.station.start('Owner',{invite:false}); await show(owner);
  const {code}=await owner.station.request('recovery-code');
  const other=browser(e); await other.station.recover(code);
  assert.equal((await owner.link.check()).done,false);
  assert.equal((await owner.link.submit('TEST1',true)).state,'recognized');
  assert.equal((await other.link.check()).done,true);
  const restored=loadState({getItem:()=>null,setItem(){}},'morse_learner='+owner.p.id,{rememberDevice:true}).state;
  const returning=browser(e,restored);
  for (const [k,v] of owner.cookies) returning.cookies.set(k,v);
  await returning.link.check();
  assert.equal(returning.link.local.done,true);assert.equal(returning.p.settings.courseLevel,8);assert.equal(returning.p.sending.level,5);
  const empty=browser(e,loadState({getItem:()=>null,setItem(){}},'morse_learner='+owner.p.id,{rememberDevice:true}).state);
  assert.equal((await empty.link.check()).recognized,false);
  assert.deepEqual(totals(e),[1,2]);
});

test('an approved same-callsign merge keeps both groups, their courses, recovery methods and offline work exactly once',async t=>{
  const e=site(t),left=browser(e,course('TEST2',32,11,[1,4],[2,4],100)),right=browser(e,course('TEST2',19,45,[1,8],[2,9],100));
  await left.station.start('First',{invite:false}); await right.station.start('Second',{invite:false}); await show(left);
  const lc=(await left.station.request('recovery-code')).code,rc=(await right.station.request('recovery-code')).code;
  const extraA=browser(e), extraB=browser(e);
  await extraA.station.recover(lc);await extraB.station.recover(rc);
  const before=await extraB.station.request('status');
  assert.deepEqual(totals(e),[2,4]);
  assert.equal((await right.link.submit('test2',false)).state,'requested');
  assert.equal((await left.link.submit('TEST2',true)).state,'requested');
  const incoming=(await extraA.link.check()).incoming;
  assert.equal(incoming.sourceDevices,2);
  assert.equal((await right.link.poll()).code,incoming.code);
  assert.deepEqual(totals(e),[2,4]);
  await extraA.link.decide(incoming.id,true);
  right.lose='finish';
  await assert.rejects(right.link.poll(),/Response lost/);
  assert.equal((await right.link.poll()).state,'linked');
  assert.equal((await left.link.poll()).state,'linked');
  assert.deepEqual(right.choices,[['TEST2',false]]);
  assert.deepEqual(totals(e),[1,4]);
  for (const b of [left,right,extraA,extraB]) {
    const data=await b.station.request('status');
    assert.equal(data.devices.length,4);
    assert.equal(data.profile.settings.courseLevel,32); assert.equal(data.profile.sending.level,45);
    assert.deepEqual(Object.keys(data.profile.listening.records).sort(),['flexible:1','flexible:4','flexible:8']);
    for (const r of Object.values(data.profile.listening.records)) assert.equal(r.passed,true);
    for (const level of [1,4,8]) assert.equal(data.profile.stats.mastery[lessonKey(data.profile.settings,level)].mastered,true);
    assert.deepEqual(Object.keys(data.profile.sending.records),['2','4','9']);
    for (const r of Object.values(data.profile.sending.records)) assert.equal(r.mastered,true);
    assert.equal(data.profile.stats.xp,100);
  }
  const local=structuredClone(before.profile);local.settings.courseLevel=20;local.sending.level=12;
  const upload={epoch:before.epoch,seq:before.seq+1,base:before.profile,profile:local};
  const ack=await extraB.station.request('push',upload);
  assert.equal(ack.profile.settings.courseLevel,32);assert.equal(ack.profile.sending.level,45);
  assert.equal((await extraB.station.request('push',upload)).revision,ack.revision);
  for (const code of [lc,rc]) assert.equal((await browser(e).station.request('recover',{code})).profile.sending.level,45);
  await left.station.request('recovery-code');
  await assert.rejects(browser(e).station.request('recover',{code:rc}),/not accepted/);
  const current=await left.station.request('status');
  await left.station.request('push',{epoch:current.epoch,seq:current.seq+1,profile:current.profile,base:current.profile,replace:true,reason:'reset-listen'});
  const afterReset=await extraB.station.request('push',{...upload,seq:ack.seq+1});
  assert.equal(afterReset.profile.settings.courseLevel,1);assert.equal(afterReset.profile.sending.level,45);
  assert.deepEqual(afterReset.profile.listening.records,{});
});

test('combining current course records respects lessons both accounts previously reset',()=>{
  const old=course('TEST6',30,29,[1,4,8],[1,2,3],80).profiles[0];
  const a=course('TEST6',6,8,[1],[2],81).profiles[0], b=course('TEST6',14,3,[4],[3],82).profiles[0];
  const merged=pairedProgress(a,b,old,old).profile;
  assert.deepEqual(Object.keys(merged.sending.records),['2','3']);
  assert.deepEqual(Object.keys(merged.listening.records).sort(),['flexible:1','flexible:4']);
  assert.equal(merged.stats.mastery[lessonKey(a.settings,8)],undefined);
  assert.equal(merged.settings.courseLevel,14);assert.equal(merged.sending.level,8);
});

test('a fresh browser links once after one owner approval, with offline practice retained across a lost cookie response',async t=>{
  const e=site(t),owner=browser(e,course('TEST3',20,10,[3],[3],30)),joiner=browser(e,course('',5,22,[4],[4],20));
  await owner.station.start('Owner',{invite:false});await show(owner);
  const result=await joiner.link.submit('TEST3',false);assert.equal(result.state,'requested');
  const incoming=(await owner.link.check()).incoming;
  assert.equal((await joiner.link.poll()).code,incoming.code);
  assert.equal((await joiner.station.request('status')).connected,false);
  assert.equal((await owner.link.check()).done,false);
  await owner.link.decide(incoming.id,true);joiner.lose='finish';
  await assert.rejects(joiner.link.poll(),/Response lost/);
  joiner.p.stats.xp+=7;joiner.p.stats.total++;
  assert.equal((await joiner.link.poll()).state,'linked');
  assert.equal(joiner.p.stats.xp,37);assert.equal(joiner.p.settings.courseLevel,20);assert.equal(joiner.p.sending.level,22);
  await joiner.station.flush();
  assert.equal((await owner.station.request('status')).profile.stats.xp,37);
  assert.deepEqual(totals(e),[1,2]);
});

test('unknown and private names have identical public replies until approval; skip, decline and revocation preserve both accounts',async t=>{
  const e=site(t),owner=browser(e,course('PRIVATE4',9,3,[3],[3],40)),fresh=browser(e),unknown=browser(e);
  await owner.station.start('Owner',{invite:false});
  const quiet=await fresh.link.submit('PRIVATE4',false), absent=await unknown.link.submit('UNKNOWN4',true);
  assert.deepEqual(quiet,absent);
  assert.deepEqual(unknown.choices,[]);assert.deepEqual(fresh.choices,[]);
  assert.equal((await unknown.link.poll()).state,'waiting');
  assert.deepEqual(totals(e),[1,1]);
  let incoming=(await owner.link.check()).incoming;
  await assert.rejects(unknown.link.decide(incoming.id,true),/no longer available/);
  await owner.link.decide(incoming.id,false);
  assert.equal((await fresh.link.poll()).state,'closed');
  await fresh.link.submit('PRIVATE4',false);incoming=(await owner.link.check()).incoming;
  await owner.link.decide(incoming.id,true);
  await owner.station.disconnect();
  assert.equal((await fresh.link.poll()).state,'waiting');
  assert.deepEqual(totals(e),[1,0]);
  await unknown.link.skip();assert.equal(unknown.link.local.done,true);
  assert.equal(e.private.get('SELECT count(*) n FROM stations').n,0);
});

test('the original public-only publisher can back up its own progress, including after a lost first response',async t=>{
  const e=site(t),owner=browser(e,course('PUBLIC5',7,4,[3],[3],70));
  await show(owner);
  const other=browser(e);
  assert.equal((await other.link.submit('PUBLIC5',true)).state,'public');
  assert.deepEqual(totals(e),[0,0]);
  owner.lose='publisher';
  await assert.rejects(owner.link.submit('PUBLIC5',true),/Response lost/);
  assert.equal((await owner.link.poll()).state,'linked');
  assert.deepEqual(owner.choices,[['PUBLIC5',true]]);
  assert.deepEqual(totals(e),[1,1]);
  assert.equal((await owner.station.request('status')).profile.settings.courseLevel,7);
  assert.equal((await owner.link.check()).done,true);
  e.scores.callsignPractice=false;
  await assert.rejects(owner.link.check(),e=>e.status===404);
});
