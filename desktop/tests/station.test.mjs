import test from 'node:test';
import { sanitizeShack, purchase, equip, equipmentSnapshot, sellBadge } from '../website/public/js/shack-model.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { siteOrigin, websiteClient } from '../src/website-client.mjs';
import { randomUUID, randomBytes } from 'node:crypto';
import { newProfile, newState, importState, mirrorSendingSpeed, resetListeningProgress, resetSendingProgress, sanitizeSettings, speedEdit, STORAGE_KEY } from '../website/public/js/progress.mjs';
import { PracticeStorage } from '../website/public/js/practice-storage.mjs';
import { Station } from '../website/public/js/station.mjs';
import { pairedProgress } from '../website/public/js/initial-merge.mjs';
import { syncProfile } from '../website/public/js/sync-data.mjs';
import { Exchange, cookieNames } from '../website/lib/exchange.mjs';
import { snapshot,restore } from '../scripts/backup.mjs';
import { LearnerDB } from '../src/learner-db.mjs';
import { recordSending } from '../website/public/js/sending.mjs';
import { practiceSessions } from '../website/public/js/sessions.mjs';

const memory = (rows = {}) => ({
  getItem:k=>rows[k] ?? null,setItem:(k,v)=>{rows[k]=v},removeItem:k=>{delete rows[k]},
});
function fixture(exchange, injected) {
  const state=newState(), p=state.profiles[0], storage=new PracticeStorage(memory());
  storage.setItem(STORAGE_KEY,JSON.stringify(state));
  const cookies={};
  const transport=async(action,{body})=>{
    const [kind,op]=action.split('/');
    if(action==='scores/session' || action==='scores/resume') cookies.scores ||= randomBytes(32).toString('base64url');
    if(action==='scores/session') return {ready:true};
    const result=kind==='scores' ? exchange.scores.request(op,cookies.scores,cookies.private,body) : exchange.private.request(op,cookies.private,body,cookies.scores);
    if(Object.hasOwn(result,'setToken')) {cookies.private=result.setToken;delete result.setToken;}
    return result;
  };
  const station=new Station({storage,getProfile:()=>p,applyProfile:shared=>{Object.assign(p,{...shared,id:p.id,leaderboard:p.leaderboard,callsign:p.callsign});storage.setItem(STORAGE_KEY,JSON.stringify(state));},
    locks:{request:(_key,fn)=>fn()},ready:()=>true,backup:()=>storage.setItem('recovery',JSON.stringify(state)),
    onStatus:()=>{},transport:(action,payload)=>injected ? injected(action,payload,transport) : transport(action,payload)});
  station.schedule=()=>{};station.queueScores=()=>{};
  function earn(xp=20) {p.stats.xp+=xp;p.stats.total++;storage.result(p,'listen',xp);storage.setItem(STORAGE_KEY,JSON.stringify(state));}
  function share(on){storage.atomic(()=>{storage.consent(p,'TEST1',on);storage.setItem(STORAGE_KEY,JSON.stringify(state));});}
  return {p,storage,station,earn,share,cookies,transport,state};
}

test('each combination of private linking and public consent uses only its own data path',async()=>{
 for(const linked of [false,true]) for(const shared of [false,true]){
   const e=new Exchange(':memory:'), payloads=[];
   try{
     const f=fixture(e,(a,p,next)=>{payloads.push([a,p]);return next(a,p)});
     if(linked)await f.station.start('Mac');
     f.share(shared);f.earn();await f.station.flushScores();
     if(linked)await f.station.flush();
     assert.equal(e.private.get('SELECT count(*) AS n FROM saves').n,+linked);
     const board=e.scores.request('leaderboard',null,null,{});assert.equal(board.entries.length,+shared);
     if(shared)assert.equal(board.entries[0].xp,20);
     assert.equal(payloads.some(([a])=>a.startsWith('private/')),linked);
     for(const [a,p] of payloads.filter(([a])=>a.startsWith('scores/'))) {
       assert.ok(!JSON.stringify(p).includes('settings'),a);assert.ok(!JSON.stringify(p).includes('profile'),a);
     }
   }finally{e.close();}
 }
});

test('lost public acknowledgement, pending consent, in-flight cancellation and stale retries',async()=>{
 const e=new Exchange(':memory:'); let fail=true,hold=null,resume=null;
 try{
   const f=fixture(e,async(a,p,next)=>{
     const result=await next(a,p);
     if(a==='scores/submit' && fail){fail=false;throw Error('response lost');}
     if(a==='scores/prepare' && hold){hold();await new Promise(r=>{resume=r;});}
     return result;
   });
   f.share(true);f.earn();await f.station.flushScores();
   assert.equal(f.storage.row().scores.length,1);await f.station.flushScores();
   assert.equal(e.private.get('SELECT sum(xp) AS xp FROM score_results').xp,20);
   f.earn();f.share(false);assert.equal(f.storage.row().scores.length,0);
   f.earn();f.share(true);f.earn();
   const started=new Promise(r=>{hold=r;});
   const pending=f.station.flushScores();await started;
   const old={generation:f.storage.row().generation,results:[...f.storage.row().scores]};
   f.share(false);resume();await pending;await f.station.flushScores();
   assert.throws(()=>e.scores.request('submit',f.cookies.scores,null,old),/Sharing changed/);
   assert.equal(e.private.get('SELECT sum(xp) AS xp FROM score_results').xp,20);
   const other=fixture(e);other.share(true);other.earn();await other.station.flushScores();
   assert.match(other.station.scoreError,/claimed/);assert.equal(e.private.get('SELECT count(*) AS n FROM saves').n,0);
 }finally{e.close();}
});

test('pairing keeps disjoint learning records, concurrent offline work and a lost private acknowledgement',async()=>{
 const e=new Exchange(':memory:'); let lose=false;
 try{
   const a=fixture(e), b=fixture(e,async(action,p,next)=>{const r=await next(action,p);if(lose && action==='private/push'){lose=false;throw Error('response lost');}return r;});
   a.p.listening.records['flexible:1']={letters:9,passed:true,covered:['E']};a.earn();
   b.p.listening.records['head:1']={letters:7,passed:true,covered:['T']};b.earn();
   const offer=await a.station.start('Browser');await b.station.join(offer.invitation,'Mac');
   const claim=(await a.station.request('status')).invite.claim;await a.station.approve(claim);
   await b.station.flush();await a.station.flush();
   assert.equal(a.p.stats.xp,40);assert.equal(b.p.stats.xp,40);assert.ok(a.p.listening.records['flexible:1'] && a.p.listening.records['head:1']);
   a.earn();b.earn();await a.station.flush();lose=true;await assert.rejects(b.station.flush(),/response lost/);
   await b.station.flush();await a.station.flush();assert.equal(a.p.stats.xp,80);assert.equal(b.p.stats.xp,80);
 }finally{e.close();}
});

test('a late offline push after pairing respects TX course order and a later reset clears replay and callsign mode',async t=>{
  const e=new Exchange(':memory:');
  t.after(()=>e.close());
  const a=fixture(e), b=fixture(e), offline=fixture(e);
  a.p.sending.level=1;
  b.p.sending.level=227; // Displayed much later than saved ID 228.
  const offer=await a.station.start('Browser');
  await offline.station.recover((await a.station.request('recovery-code')).code);
  const prior=structuredClone(offline.station.meta());
  await b.station.start('Mac');
  await b.station.join(offer.invitation,'Mac');
  await a.station.approve((await a.station.request('status')).invite.claim);
  offline.p.sending.level=228;
  const paired=await offline.station.request('push',{base:prior.base,profile:syncProfile(offline.p),seq:prior.seq+1,epoch:prior.epoch});
  assert.equal(paired.profile.sending.level,227);
  await a.station.flush();
  Object.assign(a.p,resetSendingProgress(a.p));
  a.station.replace('reset-send');
  await a.station.flush();
  Object.assign(offline.p.sending, {practice:{course:'callsigns'},records:{228:{mastered:true}},replay:{level:228,history:[true]}});
  const late=await offline.station.request('push',{base:paired.profile,profile:syncProfile(offline.p),seq:prior.seq+2,epoch:paired.epoch});
  assert.equal(late.profile.sending.level,1);
  assert.equal(late.profile.sending.practice?.course,undefined);
  assert.equal(late.profile.sending.replay,undefined);
  assert.deepEqual(late.profile.sending.records,{});
});

test('private recovery opens last synced profile in a clean device and revocation blocks the old credential',async()=>{
 const e=new Exchange(':memory:');
 try{
   const a=fixture(e),b=fixture(e);a.earn();await a.station.start('Mac');
   const {code}=await a.station.request('recovery-code');
   await assert.rejects(b.station.recover('TEST1'),/not accepted/);
   await b.station.recover(code);assert.equal(b.p.stats.xp,20);
   const old=(await b.station.request('status')).devices.find(d=>!d.current);
   await b.station.disconnect(old.id);a.earn();await assert.rejects(a.station.flush(),/no longer paired/);
   assert.equal((await b.station.request('status')).profile.stats.xp,20);
   assert.equal(e.private.get('SELECT count(*) AS n FROM stations').n,0);
 }finally{e.close();}
});

test('recovery from the earlier v2 website settles, preserves playback choices and resumes full sync after upgrade', async t => {
  const server = new Exchange(':memory:');
  t.after(() => server.close());
  const browser = fixture(server);
  browser.earn(40);
  await browser.station.start('Browser');
  const {code} = await browser.station.request('recovery-code');
  let legacy = true, pushes = 0, loseAck = false;
  const mac = fixture(server, async (action, payload, send) => {
    const result = await send(action, payload);
    if (legacy && result.profile) {
      delete result.profile.sending.settings.continueMode;
      delete result.profile.sending.settings.pauseSeconds;
    }
    if (action === 'private/push') {
      pushes++;
      if (loseAck) { loseAck = false; throw Error('Connection lost after commit'); }
    }
    return result;
  });
  const phases = [];
  mac.station.onStatus = status => phases.push(status.message);
  mac.p.sending.settings.pauseSeconds = 5;
  await mac.station.recover(code);
  assert.equal(mac.p.stats.xp, 40);
  assert.equal(mac.p.sending.settings.pauseSeconds, 5);
  assert.equal(mac.station.status.localPlaybackOnly, true);
  phases.length = 0;
  await mac.station.flush(); await mac.station.flush();
  assert.deepEqual([...new Set(phases)], ['Progress synced']);
  assert.equal(pushes, 0);

  mac.p.sending.settings.continueMode = 'manual';
  mac.earn(10); loseAck = true;
  await assert.rejects(mac.station.flush(), /Connection lost/);
  assert.ok(mac.station.meta().pending);
  // A newer edit while the original request awaits a receipt must survive replay.
  mac.p.sending.settings.pauseSeconds = 7;
  await mac.station.flush();
  assert.equal(mac.p.sending.settings.pauseSeconds, 7);
  assert.equal(mac.station.status.message, 'Changes waiting to upload');
  await mac.station.flush(); await mac.station.flush();
  assert.equal(pushes, 3);
  assert.equal(mac.station.status.message, 'Progress synced');
  assert.equal(mac.station.meta().base.sending.settings.pauseSeconds, undefined);
  assert.equal(mac.p.sending.settings.continueMode, 'manual');
  assert.equal((await browser.station.request('status')).profile.stats.xp, 50);

  legacy = false;
  browser.p.settings.goal = 25;
  await browser.station.flush();
  await mac.station.flush();
  assert.equal(mac.station.status.localPlaybackOnly, false);
  assert.equal(mac.p.settings.goal, 25);
  assert.equal(mac.p.sending.settings.pauseSeconds, 7);
  mac.p.sending.settings.pauseSeconds = 8;
  await mac.station.flush(); await browser.station.flush();
  assert.equal(browser.p.sending.settings.pauseSeconds, 8);
  assert.equal(browser.p.stats.xp, 50);
  assert.equal(mac.station.status.message, 'Progress synced');
});

test('an older website acknowledging a shared speed keeps separate local speeds without a sync loop', async t => {
  const server = new Exchange(':memory:');
  t.after(()=>server.close());
  let pushes = 0;
  const mac = fixture(server, (action,payload,next)=>{
    if (action === 'private/push') pushes++;
    const copy = structuredClone(payload);
    for (const profile of [copy.body.profile,copy.body.base,copy.body.foundation]) {
      if (!profile) continue;
      for (const field of ['sendFarnsworth','sendLinkSpeeds','shackWpm','shackFarnsworth','shackLinkSpeeds']) delete profile.settings[field];
      profile.sending.settings.farnsworth = profile.settings.farnsworth;
    }
    return next(action,copy);
  });
  await mac.station.start('Mac');
  for (const [mode,update] of [['rx',{wpm:29}],['tx',{wpm:20}],['tx',{linkSpeeds:false}],['tx',{farnsworth:13}],['shack',{wpm:26}]]) {
    mac.p.settings = sanitizeSettings({...mac.p.settings,...speedEdit(mac.p.settings,update,mode)});
    mirrorSendingSpeed(mac.p);
  }
  await mac.station.flush(); await mac.station.flush();
  mac.earn();
  await mac.station.flush(); await mac.station.flush();
  assert.equal(pushes,2);
  assert.equal(mac.p.settings.wpm,29);
  assert.equal(mac.p.sending.settings.wpm,20);
  assert.equal(mac.p.sending.settings.farnsworth,13);
  assert.equal(mac.p.settings.shackWpm,26);
  assert.equal(mac.station.status.message,'Progress synced');
});

test('legacy speed clamping preserves the chosen spacing across polls and restart, then accepts an explicit remote change', async t => {
  const server = new Exchange(':memory:');
  t.after(() => server.close());
  let pushes = 0;
  const mac = fixture(server, (action, payload, send) => {
    if (action === 'private/push') {
      pushes++;
      const body = structuredClone(payload);
      for (const settings of [body.body.profile.settings, body.body.profile.sending.settings]) {
        settings.farnsworth = Math.min(settings.farnsworth, settings.wpm);
      }
      return send(action, body);
    }
    return send(action, payload);
  });
  await mac.station.start('Mac');
  Object.assign(mac.p.settings, {wpm:20, farnsworth:42});
  await mac.station.flush(); await mac.station.flush();
  assert.equal(mac.station.meta().base.settings.farnsworth, 20);
  assert.equal(mac.p.settings.farnsworth, 42);
  assert.equal(mac.station.status.message, 'Progress synced');
  const restart = new PracticeStorage(memory({[STORAGE_KEY]: mac.storage.committed}));
  mac.station.storage = restart.forLearner(mac.p.id);
  await mac.station.flush();
  assert.equal(pushes, 1);
  const browser = fixture(server);
  const { code } = await mac.station.request('recovery-code');
  await browser.station.recover(code);
  browser.p.settings.farnsworth = 15;
  await browser.station.flush();
  await mac.station.flush(); await mac.station.flush();
  assert.equal(pushes, 1); assert.equal(mac.p.settings.farnsworth, 15);
  assert.equal(mac.station.meta().spacingPreference, undefined);
});

test('old websites can acknowledge Send results without erasing the fuller session history or triggering repeated uploads', async t => {
  const server = new Exchange(':memory:'); t.after(() => server.close());
  let pushes = 0;
  const mac = fixture(server, (action, payload, send) => {
    if (action === 'private/push') pushes++;
    const copy = structuredClone(payload);
    for (const p of [copy.body.profile, copy.body.base, copy.body.foundation]) if (p?.sending) delete p.sending.sessionHistory;
    return send(action, copy);
  });
  const grade = { valid:true, complete:true, passed:true, quality:100 };
  const first = recordSending(mac.p.sending, 'E', grade);
  await mac.station.start('Mac'); await mac.station.flush();
  recordSending(mac.p.sending, 'E', grade, { sessionId:first.sessionId });
  await mac.station.flush(); await mac.station.flush();
  assert.equal(pushes, 1);
  assert.equal(mac.station.meta().base.sending.sessionHistory, undefined);
  assert.equal(mac.p.sending.sessionHistory.fragments[0].answers, 2);
  assert.deepEqual(practiceSessions(mac.p).map(r => r.answers), [2]);
  assert.equal(mac.station.status.message, 'Progress synced');
});

test('independent sending speed survives a shared-speed server and follows explicit changes after upgrade', async t => {
  const server = new Exchange(':memory:');
  t.after(() => server.close());
  let legacy = true, pushes = 0;
  const mac = fixture(server, (action, payload, next) => {
    if (action === 'private/push') pushes++;
    if (!legacy) return next(action, payload);
    const copy = structuredClone(payload);
    for (const profile of [copy.body.profile, copy.body.base, copy.body.foundation]) {
      if (!profile) continue;
      delete profile.settings.sendWpm;
      profile.sending.settings.wpm = profile.settings.wpm;
    }
    return next(action, copy);
  });
  Object.assign(mac.p.settings, {wpm:34, sendWpm:18});
  mirrorSendingSpeed(mac.p);
  await mac.station.start('Mac');
  await mac.station.flush(); await mac.station.flush();
  assert.equal(mac.p.settings.sendWpm, 18);
  assert.equal(mac.station.meta().base.sending.settings.wpm, 34);
  assert.equal(pushes, 0);
  mac.p.settings.sendWpm = 21;
  mirrorSendingSpeed(mac.p);
  await mac.station.flush(); await mac.station.flush();
  assert.equal(mac.station.status.message, 'Progress synced');
  assert.equal(mac.p.sending.settings.wpm, 21);
  assert.equal(pushes, 1);

  const browser = fixture(server);
  const { code } = await mac.station.request('recovery-code');
  await browser.station.recover(code);
  assert.equal(browser.p.sending.settings.wpm, 34, 'recover the speed actually stored by the old website');
  legacy = false;
  browser.p.settings.sendWpm = 26;
  mirrorSendingSpeed(browser.p);
  await browser.station.flush(); await mac.station.flush(); await mac.station.flush();
  assert.equal(mac.p.settings.wpm, 34);
  assert.equal(mac.p.sending.settings.wpm, 26);
  assert.equal(mac.station.meta().localSendWpm, undefined);
  assert.equal(pushes, 1);
});

test('the shared leaderboard counts scaled Send and Listen awards once after a lost acknowledgement', async t => {
  const server = new Exchange(':memory:');
  t.after(() => server.close());
  let loseAck = true;
  const mac = fixture(server, async (action, payload, next) => {
    const result = await next(action, payload);
    if (action === 'scores/submit' && loseAck) {
      loseAck = false;
      throw Error('Response lost after commit');
    }
    return result;
  });
  mac.share(true);
  mac.earn(16);
  mac.p.stats.xp += 17;
  mac.storage.result(mac.p, 'send', 17);
  mac.storage.setItem(STORAGE_KEY, JSON.stringify(mac.state));
  await mac.station.flushScores();
  assert.equal(mac.storage.row().scores.length, 2);
  await mac.station.flushScores(); await mac.station.flushScores();
  assert.equal(mac.storage.row().scores.length, 0);
  assert.equal(server.scores.request('leaderboard', null, null, {}).entries[0].xp, 33);
});

test('enabling sharing publishes the next clean Send once and leaves earlier private XP out of the leaderboard', async t => {
  const server = new Exchange(':memory:'); t.after(() => server.close());
  const mac = fixture(server);
  let published = 0;
  mac.station.onScoresPublished = () => { published++; };
  const sendResult = () => {
    const award = recordSending(mac.p.sending, 'E', {valid:true, complete:true, passed:true, quality:100});
    mac.p.stats.xp += award.xp;
    mac.storage.result(mac.p, 'send', award.xp, award.id);
    mac.storage.setItem(STORAGE_KEY, JSON.stringify(mac.state));
  };
  await mac.station.start('Mac');
  mac.share(false); sendResult(); await mac.station.flush();
  mac.share(true); await mac.station.flushScores();
  const board = () => server.scores.request('leaderboard',null,null,{}).entries;
  assert.equal(board()[0]?.xp || 0, 0);
  sendResult(); await mac.station.flushScores(); await mac.station.flushScores(); await mac.station.flush();
  assert.equal(board()[0].xp, 10);
  assert.equal(published, 1, 'Refresh the leaderboard once for the acknowledged score');
  assert.equal(mac.p.stats.xp, 20);
  assert.equal(mac.station.meta().base.stats.xp, 20);
});

test('an existing 1.1.1 journal with missing playback defaults polls without a new upload', async t => {
  const server = new Exchange(':memory:');
  t.after(() => server.close());
  const f = fixture(server);
  await f.station.start('Mac');
  const journal = f.station.meta();
  delete journal.base.sending.settings.continueMode;
  delete journal.base.sending.settings.pauseSeconds;
  delete journal.localPlayback;
  f.station.save(journal);
  const requests = [];
  f.station.requestImpl = async (action, payload) => {
    requests.push(action);
    const answer = await f.transport(action, payload);
    delete answer.profile.sending.settings.continueMode;
    delete answer.profile.sending.settings.pauseSeconds;
    return answer;
  };
  await f.station.flush(); await f.station.flush();
  assert.deepEqual(requests, ['private/status','private/status']);
  assert.equal(f.station.status.message, 'Progress synced');
  assert.equal(f.station.status.localPlaybackOnly, true);
});
test('sqlite backup restores offline in a separate database after source changes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'morse-restore-'));
 const source=join(dir,'source.sqlite');
 let e=new Exchange(source),copy;
 try{
   const f=fixture(e);f.earn();await f.station.start('Browser');f.share(true);await f.station.flushScores();f.earn();await f.station.flush();await f.station.flushScores();
   const {code}=await f.station.request('recovery-code');
   const backup=await snapshot(source,join(dir,'snapshots'));
   f.earn();await f.station.flush();e.close();e=null;
   const recovered=await restore(backup,join(dir,'new-server'));copy=new Exchange(recovered);
   await assert.rejects(restore(backup,join(dir,'new-server')),{code:'EEXIST'});
   assert.equal(copy.private.get('PRAGMA integrity_check').integrity_check,'ok');
   assert.deepEqual(copy.private.all('PRAGMA foreign_key_check'),[]);
   const b=fixture(copy);await b.station.recover(code);
   assert.equal(b.p.stats.xp,40);assert.equal(copy.scores.request('leaderboard',null,null,{}).entries[0].xp,20);
 }finally{e?.close();copy?.close();await rm(dir,{recursive:true,force:true});}
});
test('all legacy learners migrate once and completed result plus outbox survive abrupt process exit',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'morse-learners-')),path=join(dir,'learner.sqlite');
 let db;
 try{
   const state=newState();state.profiles.push(newProfile('Other learner'));state.profiles[1].stats.xp=91;
   const legacy=JSON.stringify(state);db=new LearnerDB(path);
   assert.equal(db.load(legacy).raw,legacy);assert.equal(db.load(legacy).revision,1);
   const raw=JSON.parse(legacy);raw.profiles[0].stats.xp=20;const id=randomUUID();raw.delivery={version:1,learners:{[raw.activeId]:{scores:[{id,kind:'listen',xp:20}],generation:1}}};
   db.close();db=null;
   const module=new URL('../src/learner-db.mjs',import.meta.url).href;
   const code=`import { LearnerDB } from ${JSON.stringify(module)}; const db=new LearnerDB(process.argv[1]); db.save(process.argv[2],1); process.kill(process.pid,'SIGKILL');`;
   const child=spawnSync(process.execPath,['--input-type=module','-e',code,path,JSON.stringify(raw)]);
   assert.equal(child.signal,'SIGKILL');db=new LearnerDB(path);
   const saved=JSON.parse(db.load(legacy).raw);
   assert.equal(saved.profiles[1].stats.xp,91);assert.equal(saved.profiles[0].stats.xp,20);
   assert.equal(saved.delivery.learners[saved.activeId].scores[0].id,id);
   assert.equal(db.db.prepare('SELECT raw FROM originals').get().raw,legacy);
   assert.deepEqual(importState(legacy),importState(legacy));
   assert.throws(()=>db.save(legacy,1),/newer save/);
 }finally{db?.close();await rm(dir,{recursive:true,force:true});}
});

test('overlapping legacy baselines retain independent mastery and count subsequent work once',()=>{
 const a=newProfile(),b=newProfile();
 a.stats.xp=100;b.stats.xp=90;
 a.sending.records[1]={attempts:1,good:1,mastered:true,covered:['E']};
 b.sending.records[2]={attempts:1,good:1,mastered:true,covered:['T']};
 const afterA=structuredClone(a),afterB=structuredClone(b);
 afterA.stats.xp+=20;afterB.stats.xp+=8;
 const result=pairedProgress(afterA,afterB,a,b);
 assert.equal(result.profile.stats.xp,128);
 assert.ok(result.profile.sending.records[1].mastered && result.profile.sending.records[2].mastered);
});
test('offline practice after a pairing request is preserved even if approval changes the epoch',async()=>{
 const e=new Exchange(':memory:');try{
  const a=fixture(e),b=fixture(e);a.earn();b.earn();
  const offer=await a.station.start('Web');await b.station.join(offer.invitation,'Mac');
  b.earn();await a.station.approve((await a.station.request('status')).invite.claim);
  await b.station.flush();await a.station.flush();
  assert.equal(a.p.stats.xp,60);assert.equal(b.p.stats.xp,60);
 }finally{e.close();}
});
test('absolute file replacement is rejected and public historical import is one-time',async()=>{
 const e=new Exchange(':memory:');try{
  const f=fixture(e);f.share(true);await f.station.start('Mac');await f.station.flushScores();
  f.earn();await f.station.flush();await f.station.flushScores();
  assert.throws(()=>f.station.replace('import'),/Unknown replacement/);
  const before=await f.station.request('status');
  await assert.rejects(f.station.request('push',{seq:before.seq+1,epoch:before.epoch,base:before.profile,profile:before.profile,replace:true,reason:'import'}),/Unknown replacement/);
  assert.equal((await f.station.request('status')).profile.stats.xp,before.profile.stats.xp);
  assert.equal(e.scores.request('leaderboard',null,null,{}).entries[0].xp,20);
  const req={id:randomUUID(),xp:80,generation:f.storage.row().generation};
  const submit=body=>e.scores.request('history',f.cookies.scores,f.cookies.private,body);
  submit(req);submit(req);assert.throws(()=>submit({...req,id:randomUUID()}),/already imported/);
  assert.equal(e.scores.request('leaderboard',null,null,{}).entries[0].xp,100);
  f.share(false);await f.station.flushScores();assert.equal(e.scores.request('leaderboard',null,null,{}).entries[0].xp,100);
 }finally{e.close();}
});

test('an imported modern save and its original retain unique subsequent XP',async()=>{
 const e=new Exchange(':memory:');
 try {
   const a=fixture(e), b=fixture(e);
   a.earn();
   const copy=structuredClone(a.p);
   Object.assign(b.p,copy,{id:b.p.id});
   b.storage.row().foundation=syncProfile(copy);
   b.earn(); a.earn();
   const invite=await a.station.start('Original');
   await b.station.join(invite.invitation,'Restored copy');
   await a.station.approve((await a.station.request('status')).invite.claim);
   await b.station.flush(); await a.station.flush();
   assert.equal(a.p.stats.xp,60);
   assert.equal(b.p.stats.xp,60);
   assert.equal(Object.keys(a.p.credits).length,2);
 } finally { e.close(); }
});

test('disabling sharing fences a submit already sent and revocation blocks its publisher',async()=>{
 const e=new Exchange(':memory:');
 let sent, release;
 const started=new Promise(resolve=>{sent=resolve;});
 const blocked=new Promise(resolve=>{release=resolve;});
 try {
   const f=fixture(e,async(a,p,next)=>{
     if (a==='scores/submit') { sent(); await blocked; }
     return next(a,p);
   });
   f.share(true); f.earn();
   const task=f.station.flushScores();
   await started;
   f.share(false); f.station.consentChanged();
   release(); await task; await f.station.flushScores();
   assert.equal(e.private.get('SELECT count(*) AS n FROM score_results').n,0);
   await f.station.start('Mac'); f.share(true); await f.station.flushScores();
   const restored=fixture(e);
   await restored.station.recover((await f.station.request('recovery-code')).code);
   await restored.station.disconnect((await restored.station.request('status')).devices.find(x=>!x.current).id);
   f.earn(); await f.station.flushScores(); assert.match(f.station.scoreError,/revoked/);
 } finally { release(); e.close(); }
});

test('scoped journals keep two learners separate on a shared installation',()=>{
 const state=newState();const second=newProfile();
 state.profiles.push(second);
 const store=new PracticeStorage(memory());store.setItem(STORAGE_KEY,JSON.stringify(state));
 const a=store.forLearner(state.activeId), b=store.forLearner(second.id);
 const key='morse.devices.v1';
 a.setItem(key,'first'); b.setItem(key,'second');
 assert.equal(a.getItem(key),'first');assert.equal(b.getItem(key),'second');
 b.removeItem(key);assert.equal(a.getItem(key),'first');
 assert.equal(store.owner,state.activeId);
});

test('staging client, HTTP handler and encrypted credential boundary agree on both routes',async()=>{
 const e=new Exchange(':memory:'), db=new LearnerDB(':memory:');
 // Exercise the credential API contract with a disposable cipher. Keychain is a Mac acceptance test.
 const cipher={isAsyncEncryptionAvailable:async()=>true, encryptStringAsync:async s=>Buffer.from(s).map(n=>n^170),
   decryptStringAsync:async s=>({result:Buffer.from(s).map(n=>n^170).toString()})};
 const fetcher=async(url,options)=>{
   const bytes=Buffer.from(options.body);
   const req=Readable.from([bytes]);
   Object.assign(req,{url:new URL(url).pathname,method:options.method,headers:{'content-length':String(bytes.length),...Object.fromEntries(new Headers(options.headers))}});
   const headers=new Headers();let status,output;
   await e.handle(req,{setHeader:(k,v)=>headers.set(k,v),writeHead:(s,h)=>{status=s;for(const [k,v] of Object.entries(h))headers.set(k,v);},end:s=>{output=s;}});
   return new Response(output,{status,headers});
 };
 try {
   const client=websiteClient(db.db,cipher,'staging',fetcher);
   const p=newProfile(), scope=p.id;
   const call=(action,body={})=>client(action,{scope,body});
   assert.equal((await call('scores/session')).status,200);
   assert.equal((await call('scores/consent',{generation:1,callsign:'TEST1',enabled:true})).status,200);
   const record={id:randomUUID(),kind:'listen',xp:20,day:new Date().toISOString().slice(0,10)};
   assert.equal((await call('scores/submit',{generation:1,results:[record]})).status,200);
   assert.equal((await call('scores/leaderboard')).entries[0].xp,20);
   assert.equal(e.private.get('SELECT count(*) AS n FROM saves').n,0);
   assert.equal((await call('private/start',{profile:p,foundation:p,label:'Web'})).status,200);
   const status=await call('private/status');assert.equal(status.connected,true);
   assert.equal(status.setToken,undefined);
   assert.equal(db.db.prepare('SELECT count(*) AS n FROM credentials').get().n,2);
   assert.equal((await client('private/status',{scope:randomUUID(),body:{}})).connected,false);
 } finally {db.close();e.close();}
});

test('recovery at the device limit revokes only the device explicitly selected with ownership proof',async()=>{
 const e=new Exchange(':memory:');
 try {
   const owner=fixture(e);owner.earn();await owner.station.start('Original Mac');
   const {code}=await owner.station.request('recovery-code');
   for (let i=1;i<8;i++) await fixture(e).station.recover(code);
   const next=fixture(e),devices=await next.station.recover(code);
   assert.equal(devices.length,8);assert.equal(e.private.get('SELECT count(*) AS n FROM devices').n,8);
   const selected=devices.find(d=>d.label==='Original Mac');
   await assert.rejects(next.station.recover('X'.repeat(32),selected.id),/not accepted/);
   await next.station.recover(code,selected.id);
   assert.equal(next.p.stats.xp,20);
   assert.equal(e.private.get('SELECT count(*) AS n FROM devices').n,8);
   owner.earn();await assert.rejects(owner.station.flush(),/no longer paired/);
 } finally { e.close(); }
});

test('listening reset survives delayed sending work and a lost acknowledgement on the staging store', async()=>{
  const e=new Exchange(':memory:');
  try {
    const mac=fixture(e), web=fixture(e);
    mac.p.settings=sanitizeSettings({...mac.p.settings,courseLevel:20});
    mac.p.sending.level=12; mac.earn(30);
    await mac.station.start('Mac');
    await web.station.recover((await mac.station.request('recovery-code')).code);
    const oldBase=structuredClone(web.station.meta());
    Object.assign(mac.p,resetListeningProgress(mac.p)); mac.station.replace('reset-listen'); await mac.station.flush();
    web.p.sending.level=13; web.earn(10);
    const request={base:oldBase.base,profile:syncProfile(web.p),seq:oldBase.seq+1,epoch:oldBase.epoch};
    const first=await web.station.request('push',request), retry=await web.station.request('push',request);
    assert.equal(first.profile.settings.courseLevel,1); assert.equal(first.profile.sending.level,13);
    assert.equal(first.profile.stats.xp,40); assert.deepEqual(retry.profile,first.profile);
    await mac.station.flush();
    assert.equal(mac.p.sending.level,13); assert.equal(mac.p.stats.xp,40);
    // The other device can still reset sending across the old epoch. Its
    // stale listening cursor must not revive levels already reset on the Mac.
    const next={...request,seq:request.seq+1,replace:true,reason:'reset-send',profile:syncProfile(resetSendingProgress(web.p))};
    const last=await web.station.request('push',next);
    assert.equal(last.profile.settings.courseLevel,1); assert.equal(last.profile.sending.level,1);
    assert.equal(last.profile.stats.xp,40);
  } finally {e.close();}
});

test('offline listening and sending resets retain both scopes until acknowledged', async()=>{
  for (const order of [['reset-send','reset-listen'],['reset-listen','reset-send']]) {
    const e=new Exchange(':memory:');
    try {
      const f=fixture(e); f.p.settings=sanitizeSettings({...f.p.settings,courseLevel:15}); f.p.sending.level=9; f.earn(10);
      await f.station.start('Mac');
      for (const reason of order) {
        Object.assign(f.p,reason==='reset-listen' ? resetListeningProgress(f.p) : resetSendingProgress(f.p));
        f.station.replace(reason);
      }
      assert.equal(f.station.meta().replacementReason,'reset');
      await f.station.flush(); const {profile}=await f.station.request('status');
      assert.equal(profile.settings.courseLevel,1); assert.equal(profile.sending.level,1); assert.equal(profile.stats.xp,10);
    } finally {e.close();}
  }
});

test('recovery codes require a private connection and rotation retires the earlier code',async()=>{
  const e=new Exchange(':memory:');
  try {
    const a=fixture(e), b=fixture(e);
    a.share(true); a.earn(20); await a.station.flushScores();
    await assert.rejects(a.station.request('recovery-code'),/Link this device/);
    const linked=await a.station.start('Mac',{invite:false});
    assert.ok(linked.connected); assert.equal(linked.invitation,undefined); assert.ok(!linked.invite);
    const old=await a.station.request('recovery-code'), current=await a.station.request('recovery-code');
    await assert.rejects(b.station.recover(old.code),/not accepted/);
    await b.station.recover(current.code);
    assert.equal(b.state.profiles.length,1); assert.equal(b.p.stats.xp,20);
  } finally {e.close();}
});

function chooseVisibility(f, visible, call = 'TEST1') {
  f.storage.atomic(() => {
    f.storage.chooseListing(f.p,call,visible);
    f.storage.setItem(STORAGE_KEY,JSON.stringify(f.state));
  });
}
const ranks = e => e.scores.request('leaderboard',null,null,{}).entries;
test('verified browsers resume the shared listing, publish later XP once and follow opt-outs',async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  const a=fixture(e), b=fixture(e);
  const invitation=await a.station.start('Browser');
  await b.station.join(invitation.invitation,'Browser');
  await a.station.approve((await a.station.request('status')).invite.claim);
  await b.station.flush();
  const owner=e.private.device(a.cookies.private).save_id;
  e.private.run('INSERT INTO account_callsigns VALUES(?,?)','TEST1',owner);
  b.p.callsign='TEST1';
  await b.station.resumeSharing('TEST1');
  assert.equal(b.p.leaderboard,false);
  assert.equal(e.private.get('SELECT count(*) n FROM stations').n,0);
  chooseVisibility(a,true);await a.station.flushScores();
  await b.station.resumeSharing('TEST1');
  assert.equal(b.p.leaderboard,true);
  assert.equal(JSON.parse(b.storage.getItem(STORAGE_KEY)).profiles[0].leaderboard,true);
  assert.equal(b.storage.row().listings.TEST1.revision,1);
  assert.equal(b.storage.row().visibilityQueue?.length || 0,0);
  assert.equal(e.private.get('SELECT count(*) n FROM visibility_receipts').n,1);
  assert.equal(ranks(e)[0].xp,0);
  await b.station.flushScores();b.earn(20);await b.station.flushScores();
  await b.station.resumeSharing('TEST1');await b.station.flushScores();
  assert.equal(b.station.scoreError,null);assert.equal(ranks(e)[0].xp,20);
  chooseVisibility(a,false);await a.station.flushScores();
  await b.station.resumeSharing('TEST1');
  assert.equal(b.p.leaderboard,false);assert.deepEqual(ranks(e),[]);
  b.earn(20);await b.station.flushScores();assert.deepEqual(ranks(e),[]);
  assert.equal(e.private.get('SELECT count(*) n FROM visibility_receipts').n,2);
  chooseVisibility(a,true);await a.station.flushScores();
  await b.station.resumeSharing('TEST1');assert.equal(b.p.leaderboard,true);
  chooseVisibility(b,false);await b.station.resumeSharing('TEST1');
  assert.equal(b.p.leaderboard,false);assert.equal(b.storage.row().visibilityQueue[0].visible,false);
  await b.station.flushScores();assert.deepEqual(ranks(e),[]);
});

test('a delayed account lookup cannot undo a later local sharing decision',async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  let release;
  const a=fixture(e,async(action,payload,next)=>{
    const response=await next(action,payload);
    if(action==='scores/resume') await new Promise(resolve=>{release=resolve;});
    return response;
  });
  await a.station.start('Mac',{invite:false});
  e.private.run('INSERT INTO account_callsigns VALUES(?,?)','TEST1',e.private.device(a.cookies.private).save_id);
  chooseVisibility(a,true);await a.station.flushScores();
  const pending=a.station.resumeSharing('TEST1');await new Promise(resolve=>setImmediate(resolve));
  chooseVisibility(a,false);release();await pending;
  assert.equal(a.p.leaderboard,false);await a.station.flushScores();assert.deepEqual(ranks(e),[]);
});

test('returning Dev stations share queued rounds once and keep their own local progress', async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  e.scores.callsignPractice=true;
  const owner=fixture(e);
  await owner.station.start('Owner',{invite:false});
  owner.p.stats.xp=99976;
  chooseVisibility(owner,true); await owner.station.flushScores();
  assert.equal(ranks(e)[0].xp,99976);
  let lose=true;
  const calls=[];
  const returning=fixture(e,async(action,payload,next)=>{
    calls.push(action);
    const reply=await next(action,payload);
    if(action==='scores/practice'){
      assert.deepEqual(Object.keys(payload.body).sort(),['callsign','enabled','generation','results','revision']);
      if(lose){lose=false;throw Error('Lost acknowledgement');}
    }
    return reply;
  });
  returning.station.canScoreByCallsign=()=>true;
  chooseVisibility(returning,true); returning.earn(20);
  chooseVisibility(returning,true);
  assert.equal(returning.storage.row().scores.length,1,'Saving the same callsign keeps pending practice');
  await returning.station.flushScores();
  assert.equal(ranks(e)[0].xp,99996);
  assert.equal(returning.storage.row().scores.length,1);
  await returning.station.flushScores();
  assert.equal(returning.station.scoreError,null);
  assert.equal(returning.storage.row().scores.length,0);
  assert.equal(returning.storage.scoreTotal(returning.p),20);
  assert.equal(returning.storage.row().practice.xp,99996);
  // The browser can also lose just its publishing cookie and retain its save.
  delete returning.cookies.scores;
  for(let i=0;i<27;i++) returning.earn(20);
  await returning.station.flushScores(); await returning.station.flushScores();
  assert.equal(ranks(e)[0].xp,100536);
  assert.equal(returning.storage.row().scores.length,0);
  assert.ok(!calls.some(action=>['scores/visibility','scores/total','scores/station','scores/achievements'].includes(action)));
  chooseVisibility(returning,false); await returning.station.flushScores(); await returning.station.observeListing();
  assert.equal(returning.p.leaderboard,false); assert.equal(ranks(e)[0].xp,100536);
  assert.equal(e.private.get('SELECT count(*) n FROM saves').n,1);
  assert.equal(e.private.erase(null,returning.cookies.scores,{requirePublisher:true}).erased,true);
  assert.equal(ranks(e)[0].xp,100536);
  assert.equal(e.private.get('SELECT count(*) n FROM saves').n,1);
  // Older local saves retain their result-only choice and have no listing journal.
  const legacy=fixture(e); legacy.station.canScoreByCallsign=()=>true;
  legacy.share(true); legacy.earn(20); await legacy.station.flushScores();
  assert.equal(ranks(e)[0].xp,100556); assert.equal(legacy.storage.row().scores.length,0);
  chooseVisibility(owner,false); await owner.station.flushScores();
  legacy.earn(20); await legacy.station.flushScores();
  assert.deepEqual(ranks(e),[]); assert.equal(legacy.p.leaderboard,false);
  assert.equal(legacy.storage.row().practice.xp,0);
});
test('linking the actual owner resumes normal profile sharing and its authorized lifetime score', async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  e.scores.callsignPractice=true;
  const original=fixture(e), mac=fixture(e);
  await original.station.start('Web',{invite:false});
  original.earn(20); chooseVisibility(original,true); await original.station.flushScores();
  mac.station.canScoreByCallsign=()=>true;
  mac.p.stats.xp=1500;
  chooseVisibility(mac,true); mac.earn(20); await mac.station.flushScores();
  assert.equal(ranks(e)[0].xp,40);
  const offer=await original.station.start('Web');
  await mac.station.join(offer.invitation,'Mac');
  await original.station.approve((await original.station.request('status')).invite.claim);
  await mac.station.flush(); await mac.station.flushScores(); await mac.station.flushScores();
  assert.equal(mac.storage.row().practice,undefined);
  assert.equal(mac.station.scoreError,null);
  assert.equal(ranks(e)[0].xp,mac.p.stats.xp);
  assert.ok(ranks(e)[0].xp>=1520);
});
test('QSL XP adds to a higher public practice balance and stays idempotent across retries and consent changes',async t=>{
  const exchange=new Exchange(':memory:'); t.after(()=>exchange.close());
  let lose=false;
  const posted=[];
  const f=fixture(exchange,async(action,p,next)=>{
    if(action==='scores/achievements') posted.push(structuredClone(p.body));
    const receipt=await next(action,p);
    if(lose && action==='scores/achievements') {lose=false;throw Error('response lost');}
    return receipt;
  });
  f.earn(20); chooseVisibility(f,true); await f.station.flushScores();
  // This publisher has already earned more practice XP on another installation.
  exchange.private.run('UPDATE score_listings SET best=500 WHERE call=?','TEST1');
  await f.station.observeListing();
  const card={from:'OTHER',f:7026,at:10};
  f.p.shack=sanitizeShack({cards:{first:card,beacon:{...card,from:'RVK',beacon:true}}});
  assert.equal(f.storage.scoreTotal(f.p),700);
  lose=true;await f.station.flushScores();await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,700);
  assert.equal(ranks(exchange)[0].achievements.qsls,2);
  assert.ok(posted.every(body=>!JSON.stringify(body).includes('OTHER') && !JSON.stringify(body).includes('beacon')));
  chooseVisibility(f,false);await f.station.flushScores();assert.deepEqual(ranks(exchange),[]);
  chooseVisibility(f,true);await f.station.flushScores();await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,700);
  assert.equal(f.storage.scoreTotal(f.p),700);
  f.earn();await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,720);
  // An older imported log overlaps one published card but also contains a new one.
  f.p.shack=sanitizeShack({cards:{first:card,newCard:{...card,from:'NEW'}}});
  await f.station.flushScores();await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,820);assert.equal(f.storage.scoreTotal(f.p),820);
  assert.equal(exchange.private.get('SELECT count(*) n FROM qsl_receipts').n,3);
  assert.equal(exchange.private.get('SELECT count(*) n FROM saves').n,0);
});

test('erasure removes a paired save, pre-pairing revisions and public profile across restart; unrelated saves survive',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'morse-erase-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'fixture.sqlite');
  let exchange=new Exchange(path); t.after(()=>exchange.close());
  const a=fixture(exchange), b=fixture(exchange), other=fixture(exchange);
  a.earn(); const offer=await a.station.start('Owner');
  b.earn(); await b.station.start('Partner',{invite:false});
  const joiningId=exchange.private.device(b.cookies.private).save_id;
  b.earn();await b.station.flush();
  await b.station.join(offer.invitation,'Partner');
  await a.station.approve((await a.station.request('status')).invite.claim);
  await b.station.flush();await a.station.flush();
  chooseVisibility(a,true);await a.station.flushScores();a.earn();await a.station.flush();await a.station.flushScores();
  const code=(await a.station.request('recovery-code')).code;
  const id=exchange.private.device(a.cookies.private).save_id;
  other.earn();await other.station.start('Independent',{invite:false}); chooseVisibility(other,true,'OTHER');await other.station.flushScores();
  const unrelatedId=exchange.private.device(other.cookies.private).save_id;
  assert.ok(exchange.private.get('SELECT 1 FROM revisions WHERE save_id=?',joiningId));
  assert.throws(()=>exchange.private.erase(null,null,{requirePrivate:true}),/Restore access/);
  assert.throws(()=>exchange.private.erase(null,a.cookies.scores,{requirePrivate:true}),/Restore access/);
  assert.ok(exchange.private.device(a.cookies.private));
  b.earn();
  await a.station.erase({requirePrivate:true,requirePublisher:true});
  await b.station.flush();
  assert.equal(b.station.status.connected,false);
  assert.equal(exchange.private.erase(a.cookies.private,a.cookies.scores,{requirePrivate:true}).erased,true);
  exchange.close();exchange=new Exchange(path);
  for (const table of ['saves','devices','foundations','revisions','recovery_codes','epochs']) {
    const column=table==='saves'?'id':'save_id';
    assert.equal(exchange.private.get('SELECT count(*) n FROM '+table+' WHERE '+column+' IN (?,?)',id,joiningId).n,0,table);
  }
  for (const table of ['stations','score_results','score_counters','score_listings','operator_achievements','shack_stations','qsl_receipts'])
    assert.equal(exchange.private.get('SELECT count(*) n FROM '+table+' WHERE call=?','TEST1').n,0,table);
  assert.throws(()=>exchange.private.request('recover',null,{code,label:'New'}),/Recovery code/);
  assert.equal(exchange.private.request('status',b.cookies.private,{}).erased,true);
  assert.throws(()=>exchange.scores.request('consent',a.cookies.scores,null,{generation:99,callsign:'TEST1',enabled:true}),/revoked/);
  assert.equal(exchange.private.device(other.cookies.private).save_id,unrelatedId);
  assert.deepEqual(ranks(exchange).map(x=>x.callsign),['OTHER']);
});

test('local erasure removes only the selected learner from browser backups and native originals and respects newer saves',()=>{
  const state=newState(), id=state.activeId, other=newProfile('Other');
  state.profiles.push(other);
  const raw=JSON.stringify(state), next={...state,profiles:[other],activeId:other.id};
  const backup=STORAGE_KEY+'.before-shared-sound';
  const map=new Map([[STORAGE_KEY,raw],[backup,raw],['unrelated','retained']]);
  const browser={get length(){return map.size;},key:i=>[...map.keys()][i],getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const storage=new PracticeStorage(browser);
  storage.setItem(STORAGE_KEY,raw);
  storage.eraseLearner(id,next);
  for(const key of [STORAGE_KEY,backup]) {
    assert.deepEqual(JSON.parse(map.get(key)).profiles.map(p=>p.id),[other.id]);
    assert.ok(!map.get(key).includes(id));
  }
  assert.equal(map.get('unrelated'),'retained');
  const db=new LearnerDB(':memory:');
  try {
    const rev=db.load(raw).revision;
    const cookie=cookieNames(id).private, keep=cookieNames(other.id).private;
    for(const name of ['dev-website:'+cookie,'website:'+cookie,'dev-website:'+keep]) db.db.prepare('INSERT INTO credentials VALUES(?,?)').run(name,Buffer.from([1]));
    assert.throws(()=>db.eraseLearner(id,JSON.stringify(next),rev+1,'dev-website:'),/newer save/);
    assert.equal(db.db.prepare('SELECT raw FROM originals').get().raw,raw);
    db.eraseLearner(id,JSON.stringify(next),rev,'dev-website:');
    assert.equal(db.db.prepare('SELECT raw FROM originals').get().raw,JSON.stringify(next));
    assert.deepEqual(db.db.prepare('SELECT id FROM credentials ORDER BY id').all().map(x=>x.id),['dev-website:'+keep,'website:'+cookie]);
  } finally {db.close();}
});
test('visibility uses the higher total, keeps hidden work and survives retries without creating private saves', async t => {
  const exchange = new Exchange(':memory:'); t.after(()=>exchange.close());
  let lose = '', lastTotal;
  const f = fixture(exchange,async(a,p,next)=>{
    if(a === 'scores/total') lastTotal = structuredClone(p.body);
    const receipt = await next(a,p);
    if(a === lose) { lose=''; throw Error('lost response'); }
    return receipt;
  });
  f.earn(20); f.share(true); f.earn(20); await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,20);
  assert.equal(f.p.stats.xp,40);
  chooseVisibility(f,true); lose='scores/visibility';
  await f.station.flushScores(); await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,40);
  assert.equal(f.storage.row().listings.TEST1.revision,1);
  f.earn(20); lose='scores/total';
  await f.station.flushScores(); assert.equal(f.storage.row().scores.length,1);
  await f.station.flushScores(); assert.equal(ranks(exchange)[0].xp,60);
  assert.equal(f.storage.row().scores.length,0);
  assert.deepEqual(Object.keys(lastTotal).sort(),['activity','callsign','generation','marks','results','revision','xp']);
  assert.equal(lastTotal.activity.xp,20); assert.ok(Object.hasOwn(lastTotal.marks,lastTotal.activity.stream));
  assert.ok(Object.keys(lastTotal.marks).every(id=>/^[0-9a-f]{64}$/.test(id)));
  assert.ok(!JSON.stringify(lastTotal).includes(f.storage.row().stream));
  chooseVisibility(f,false); await f.station.flushScores(); assert.deepEqual(ranks(exchange),[]);
  assert.throws(()=>exchange.scores.request('total',f.cookies.scores,null,lastTotal),/sharing|visibility/i);
  f.earn(20); f.earn(20); await f.station.flushScores(); assert.deepEqual(ranks(exchange),[]);
  chooseVisibility(f,true); await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,100);
  assert.equal(f.storage.scoreTotal(f.p),100);
  assert.equal(exchange.private.get('SELECT count(*) n FROM saves').n,0);
  const impostor = fixture(exchange); chooseVisibility(impostor,true); await impostor.station.flushScores();
  assert.match(impostor.station.scoreError,/claimed/);
  assert.throws(()=>exchange.scores.request('visibility',impostor.cookies.scores,null,{callsign:'TEST1',generation:10,revision:3,visible:false}),/claimed/);
  assert.equal(ranks(exchange)[0].xp,100);
});
test('a higher historical public score governs future gains without creating private XP or adding overlapping totals', async t => {
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  const f=fixture(e); f.share(true); await f.station.flushScores();
  await f.station.exchange('scores/history',{generation:f.storage.row().generation,xp:500,id:randomUUID()});
  f.earn(20); chooseVisibility(f,true); await f.station.flushScores();
  assert.equal(ranks(e)[0].xp,500);
  assert.equal(f.storage.scoreTotal(f.p),500);
  f.earn(20); assert.equal(f.storage.scoreTotal(f.p),520);
  await f.station.flushScores(); assert.equal(ranks(e)[0].xp,520);
  assert.equal(f.p.stats.xp,40);
  chooseVisibility(f,false); await f.station.flushScores();
  f.earn(20); chooseVisibility(f,true); await f.station.flushScores();
  assert.equal(ranks(e)[0].xp,540);
  assert.equal(f.storage.scoreTotal(f.p),540);
});
test('concurrent owner devices retain each new result, fence stale visibility and reject a revoked publisher', async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  const a=fixture(e), b=fixture(e);
  const invitation=await a.station.start('Browser'); await b.station.join(invitation.invitation,'Mac');
  await a.station.approve((await a.station.request('status')).invite.claim);
  await b.station.flush();
  chooseVisibility(a,true); await a.station.flushScores();
  chooseVisibility(b,true); await b.station.flushScores();
  assert.equal(b.storage.row().listings.TEST1.revision,1);
  a.earn(20); b.earn(20);
  await Promise.all([a.station.flushScores(),b.station.flushScores()]);
  assert.equal(ranks(e)[0].xp,40);
  a.earn(20); chooseVisibility(b,false); await b.station.flushScores();
  await a.station.flushScores();
  assert.deepEqual(ranks(e),[]); assert.equal(a.p.leaderboard,false);
  const stale={callsign:'TEST1',generation:20,revision:1,visible:true,xp:999,marks:{}};
  assert.throws(()=>e.scores.request('visibility',a.cookies.scores,a.cookies.private,stale),/another device/);
  chooseVisibility(a,true); await a.station.flushScores();
  assert.equal(ranks(e)[0].xp,60);
  await b.station.observeListing(); assert.equal(b.p.leaderboard,true);
  b.earn(20); await b.station.flushScores(); assert.equal(ranks(e)[0].xp,80);
  const other=(await a.station.request('status')).devices.find(d=>!d.current);
  await a.station.request('disconnect',{device:other.id});
  assert.throws(()=>e.scores.request('listing',b.cookies.scores,b.cookies.private,{callsign:'TEST1'}),/revoked/);
});
test('old websites receive no lifetime data and pending offline visibility survives relaunch', async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  const requests=[], f=fixture(e,async(action,p,next)=>{
    requests.push(action);
    if(action==='scores/listing') throw Object.assign(Error('Unknown operation'),{status:404});
    return next(action,p);
  });
  f.earn(); chooseVisibility(f,true); await f.station.flushScores();
  assert.match(f.station.scoreError,/website leaderboard update/);
  assert.deepEqual(requests,['scores/session','scores/listing']); assert.deepEqual(ranks(e),[]);
  const saved=f.storage.storage.getItem(STORAGE_KEY);
  const reopened=new PracticeStorage(memory({[STORAGE_KEY]:saved}));
  assert.equal(reopened.row().visibilityQueue[0].snapshot.xp,20);
  f.station.storage=reopened; f.station.requestImpl=f.transport;
  await f.station.flushScores(); assert.equal(ranks(e)[0].xp,20);
});
test('a SQLite backup restores a hidden listing, its owner and the acknowledged score',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'morse-visibility-restore-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const path=join(directory,'local.sqlite'), e=new Exchange(path);
  const f=fixture(e); f.earn(20); chooseVisibility(f,true); await f.station.flushScores();
  chooseVisibility(f,false); await f.station.flushScores();
  const backup=await snapshot(path,join(directory,'snapshots')); e.close();
  const restored=new Exchange(await restore(backup,join(directory,'restored'))); t.after(()=>restored.close());
  assert.deepEqual(ranks(restored),[]);
  const status=restored.scores.request('listing',f.cookies.scores,null,{callsign:'TEST1'});
  assert.equal(status.visible,false); assert.equal(status.xp,20);
  const receipt=restored.scores.request('visibility',f.cookies.scores,null,{callsign:'TEST1',generation:3,revision:status.revision,visible:true,xp:20,marks:{}});
  assert.equal(receipt.xp,20); assert.equal(ranks(restored)[0].xp,20);
});

test('a hide fences an already dispatched total, and its old revision cannot publish after a re-show',async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  let entered, release, delayed;
  const gate=new Promise(r=>{release=r;});
  const dispatched=new Promise(r=>{entered=r;});
  const f=fixture(e,async(a,p,next)=>{
    if(a==='scores/total' && !delayed) { delayed=p.body; entered(); await gate; }
    return next(a,p);
  });
  chooseVisibility(f,true); await f.station.flushScores();
  f.earn(20); const inflight=f.station.flushScores(); await dispatched;
  chooseVisibility(f,false); f.station.consentChanged();
  for (let i=0;i<50 && ranks(e).length;i++) await new Promise(r=>setTimeout(r,2));
  assert.deepEqual(ranks(e),[]); release(); await inflight;
  assert.deepEqual(f.storage.row().scores,[]);
  chooseVisibility(f,true); await f.station.flushScores();
  assert.equal(ranks(e)[0].xp,20);
  assert.throws(()=>e.scores.request('total',f.cookies.scores,null,delayed),/sharing|visibility/i);
  assert.equal(e.private.get('SELECT count(*) n FROM score_results').n,0);
});
test('an existing result-only app can contribute until a hide; re-showing cannot replay its stale queue',async t=>{
  const e=new Exchange(':memory:');t.after(()=>e.close());
  const f=fixture(e); f.share(true); await f.station.flushScores(); chooseVisibility(f,true); await f.station.flushScores();
  const generation=f.storage.row().generation;
  const result = () => ({id:randomUUID(),kind:'send',xp:10,day:new Date().toISOString().slice(0,10)});
  await f.station.exchange('scores/submit',{generation,results:[result()]});
  assert.equal(ranks(e)[0].xp,10);
  chooseVisibility(f,false); await f.station.flushScores(); chooseVisibility(f,true); await f.station.flushScores();
  assert.throws(()=>e.scores.request('submit',f.cookies.scores,null,{generation:f.storage.row().generation,results:[result()]}),/visibility/);
  await f.station.exchange('scores/consent',{callsign:'TEST1',enabled:true,generation:100});
  await f.station.exchange('scores/submit',{generation:100,results:[result()]});
  assert.equal(ranks(e)[0].xp,20);
});
test('hiding a legacy score anchors later private earnings without uploading them in the hide',async t=>{
  const e=new Exchange(':memory:');t.after(()=>e.close());
  let hide;
  const f=fixture(e,(a,p,next)=>{if(a==='scores/visibility' && !p.body.visible) hide=p.body;return next(a,p);});
  f.share(true); await f.station.flushScores();
  await f.station.exchange('scores/history',{generation:f.storage.row().generation,xp:400,id:randomUUID()});
  chooseVisibility(f,false); await f.station.flushScores();
  assert.deepEqual(Object.keys(hide).sort(),['callsign','generation','revision','visible']);
  f.earn(20); assert.equal(f.storage.scoreTotal(f.p),420);
  chooseVisibility(f,true); await f.station.flushScores(); assert.equal(ranks(e)[0].xp,420);
});

test('large imports use whole totals and returning device counters cannot count an overlapping import twice',async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  const f=fixture(e);
  f.earn(20); chooseVisibility(f,true); await f.station.flushScores();
  const original=f.storage.row().stream;
  for (let index=0;index<110;index++) f.p.credits[randomUUID()]=10;
  f.p.credits[original]=100; f.p.stats.xp=1200;
  await f.station.flushScores(); assert.equal(ranks(e)[0].xp,1200);
  f.p.credits={[original]:100}; f.p.stats.xp=100;
  await f.station.flushScores();
  assert.equal(ranks(e)[0].xp,1200); assert.equal(f.storage.scoreTotal(f.p),1200);
  f.p.stats.xp=1200; f.earn(20); await f.station.flushScores(); assert.equal(ranks(e)[0].xp,1220);
});

test('importing a newer copy of a known stream raises only the lifetime floor, even after reconnecting',async t=>{
  const e=new Exchange(':memory:');t.after(()=>e.close());
  const f=fixture(e);f.share(true);await f.station.flushScores();
  await f.station.exchange('scores/history',{generation:f.storage.row().generation,xp:500,id:randomUUID()});
  f.earn(20);chooseVisibility(f,true);await f.station.flushScores();
  const stream=f.storage.row().stream;
  f.p.credits[stream]=100; f.p.stats.xp=100;
  assert.equal(f.storage.scoreTotal(f.p),500);
  await f.station.flushScores(); await f.station.flushScores(); assert.equal(ranks(e)[0].xp,500);
  f.earn(20);await f.station.flushScores(); assert.equal(ranks(e)[0].xp,520);
  f.p.credits[stream]=700; f.p.stats.xp=700;
  await f.station.flushScores(); assert.equal(ranks(e)[0].xp,700);
  chooseVisibility(f,false);await f.station.flushScores();chooseVisibility(f,true);await f.station.flushScores();
  assert.equal(ranks(e)[0].xp,700);
});
test('more than one batch of offline practice advances a higher acknowledged score exactly once',async t=>{
  const e=new Exchange(':memory:');t.after(()=>e.close());
  const f=fixture(e);f.share(true);await f.station.flushScores();
  await f.station.exchange('scores/history',{generation:f.storage.row().generation,xp:2000,id:randomUUID()});
  chooseVisibility(f,true);await f.station.flushScores();
  for(let index=0;index<40;index++) f.earn(20);
  assert.equal(f.storage.scoreTotal(f.p),2800);
  await f.station.flushScores(); await f.station.flushScores(); await f.station.flushScores();
  assert.equal(f.storage.row().scores.length,0);
  assert.equal(ranks(e)[0].xp,2800);
});

test('a new owner device reconnecting with an old offline show cannot undo a later hide',async t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  const a=fixture(e), b=fixture(e);
  const invite=await a.station.start('Mac'); await b.station.join(invite.invitation,'Browser');
  await a.station.approve((await a.station.request('status')).invite.claim); await b.station.flush();
  chooseVisibility(b,true);
  a.earn(20); chooseVisibility(a,true); await a.station.flushScores();
  chooseVisibility(a,false); await a.station.flushScores();
  await b.station.flushScores();
  assert.deepEqual(ranks(e),[]); assert.equal(b.p.leaderboard,false);
  assert.deepEqual(b.storage.row().visibilityQueue,[]); assert.match(b.storage.row().listingError,/hidden/);
  chooseVisibility(b,true); await b.station.flushScores();
  assert.equal(ranks(e)[0].xp,20); assert.equal(b.p.leaderboard,true);
});

test('losing a desktop window disconnects its live receivers and a new window can tune again',async()=>{
  const connections=[];
  const fetcher=async(url,{signal})=>{
    assert.equal(new URL(url).pathname,'/api/v2/shack/feed');
    connections.push(signal);
    const body=new ReadableStream({start(controller){
      controller.enqueue(new TextEncoder().encode('{"cursor":1,"events":[]}\n'));
      signal.addEventListener('abort',()=>controller.close(),{once:true});
    }});
    return new Response(body,{headers:{'Content-Type':'application/x-ndjson'}});
  };
  const client=websiteClient(null,null,'staging',fetcher);
  const tune=token=>client('shack/poll',{body:{token,f:7025,cursor:0,live:true}});
  try {
    await Promise.all([tune('first'),tune('second')]);
    assert.deepEqual(connections.map(s=>s.aborted),[false,false]);
    client.closeBand();
    assert.deepEqual(connections.map(s=>s.aborted),[true,true]);
    assert.equal((await tune('first')).cursor,1);
    assert.deepEqual(connections.map(s=>s.aborted),[true,true,false]);
  } finally { client.closeBand(); }
});

test('a new-result-only station accrues shared lifetime XP even while shop spending keeps ranked XP at zero',async t=>{
  const exchange=new Exchange(':memory:');t.after(()=>exchange.close());
  const f=fixture(exchange);
  f.earn(12000);f.share(true);f.earn(40);
  await f.station.flushScores();
  const shack=f.p.shack=sanitizeShack();
  assert.ok(purchase(shack,['0-0','1-0','2-0'],10,f.p.stats.xp));
  assert.ok(equip(shack,'0-0',0,11));
  await f.station.flushScores();
  const before=ranks(exchange)[0];
  assert.equal(before.xp,0);assert.equal(before.lifetimeXP,40);
  f.earn(20);await f.station.flushScores();
  const after=ranks(exchange)[0];
  assert.equal(after.xp,0);assert.equal(after.lifetimeXP,60);assert.equal(f.p.stats.xp,12060);
});

test('checkout lowers the published rank and profiles show only equipped gear across retries and visibility changes',async t=>{
  const exchange=new Exchange(':memory:');t.after(()=>exchange.close());
  let lose=true;
  const f=fixture(exchange,async(action,payload,next)=>{
    const receipt=await next(action,payload);
    if(action==='scores/station' && lose){lose=false;throw Error('Lost equipment receipt');}
    return receipt;
  });
  const second=fixture(exchange);
  f.p.stats.xp=5500;second.p.stats.xp=600;
  chooseVisibility(f,true,'TEST1');chooseVisibility(second,true,'TEST2');
  await f.station.flushScores();await second.station.flushScores();
  assert.deepEqual(ranks(exchange).map(r=>r.xp),[5500,600]);
  const s=f.p.shack=sanitizeShack();
  purchase(s,['0-0','1-0','2-0'],10,5500);equip(s,'1-0',1,11);
  await f.station.flushScores();await f.station.flushScores();
  const entry=ranks(exchange)[1];
  assert.deepEqual(entry,{callsign:'TEST1',xp:500,lifetimeXP:5500,equipped:[null,'1-0',null],achievements:{listen:0,send:0,qsls:0,badges:[]},rank:2,streak:0});
  assert.equal(f.station.hasScores(f.storage.row()),false);
  const old=structuredClone(equipmentSnapshot(s));equip(s,'2-0',2,20);
  await f.station.flushScores();
  const body={callsign:'TEST1',generation:f.storage.row().generation,revision:1,station:old};
  await f.station.exchange('scores/station',body);
  assert.deepEqual(ranks(exchange)[1].equipped,[null,'1-0','2-0']);
  await assert.rejects(second.station.exchange('scores/station',body),/publisher/);
  f.earn(20);await f.station.flushScores();assert.equal(ranks(exchange)[1].xp,520);
  chooseVisibility(f,false);await f.station.flushScores();
  assert.deepEqual(ranks(exchange).map(r=>r.callsign),['TEST2']);
  await assert.rejects(f.station.exchange('scores/station',body),/visibility/);
});

test('badge coins appear on the leaderboard without gear, then survive checkout and repeated uploads',async t=>{
  const exchange=new Exchange(':memory:');t.after(()=>exchange.close());
  const f=fixture(exchange);
  f.p.stats.xp=5000;f.p.stats.solved=1;
  chooseVisibility(f,true,'TEST1');await f.station.flushScores();
  const s=f.p.shack=sanitizeShack();
  sellBadge(s,'first',1);
  await f.station.flushScores();await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,5025);
  assert.ok(purchase(f.p.shack,['0-0','1-0','2-0'],2,5000));
  await f.station.flushScores();await f.station.flushScores();
  assert.equal(ranks(exchange)[0].xp,25);
});
