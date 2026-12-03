import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Exchange } from '../website/lib/exchange.mjs';
import { Accounts } from '../website/lib/accounts.mjs';
import { CallsignLinks } from '../website/lib/callsign-link.mjs';
import { migrateLegacyCallsigns } from '../website/lib/legacy-callsigns.mjs';
import { digest } from '../website/lib/score-store.mjs';
import { configuration, createApp } from '../website/server.mjs';
import { restore, snapshot } from '../scripts/backup.mjs';
import { newProfile } from '../website/public/js/progress.mjs';
import { LISTENING_GOAL, listeningCheckpoint } from '../website/public/js/by-ear.mjs';
import { devOrigin, stableOrigin } from '../website/public/js/service-origin.mjs';
import { balances, equip, mergeShack, purchase, sanitizeShack, sellEquipment } from '../website/public/js/shack-model.mjs';

async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'morse-old-saves-'));
  const path=join(dir,'dev.sqlite'), stage=join(dir,'legacy-callsigns-v1');
  let clock=Date.parse('2026-12-03T02:30:00Z');
  function open() {
    const e=new Exchange(path,{now:()=>clock});
    e.private.db.function('unixepoch',()=>Math.floor(clock/1000));
    return e;
  }
  let exchange=open();
  t.after(async()=>{exchange.close(); await rm(dir,{recursive:true,force:true});});
  return {dir,path,stage,get e(){return exchange;},get s(){return exchange.private;},
    later(){clock=Date.parse('2026-12-03T04:01:00Z');},
    async freeze(){await rename(await snapshot(path,join(dir,'history')),stage);this.later();},
    async boot(origin=devOrigin){
      exchange.close();exchange=open();
      const messages=[];
      await createApp(configuration({ENABLE_ACCOUNT_SIGNIN:'false',MORSE_PUBLIC_ORIGIN:origin,MORSE_SYNC_PATH:path}),{exchange,log:m=>messages.push(m)});
      return messages;
    }};
}
const checkpoint=level=>Array.from({length:level},(_,i)=>level-i).find(n=>listeningCheckpoint(n));
function player(call,level=1,credits={},item) {
  const p=newProfile();
  p.callsign=call;p.settings.courseLevel=level;p.sending.level=60-level;p.credits=credits;
  p.stats.xp=5000+Object.values(credits).reduce((sum,n)=>sum+n,0);
  p.listening.records['flexible:'+checkpoint(level)]={passed:true,letters:LISTENING_GOAL,covered:['E']};
  p.sending.records[level]={mastered:true,good:4,attempts:4,history:[true]};
  p.shack=sanitizeShack({qslReceipts:['shared','card-'+level]});
  if (item) {
    assert.ok(purchase(p.shack,[item],100+level,5000));
    assert.ok(equip(p.shack,item,Number(item[0]),150+level));
  }
  return p;
}
const start=(s,p)=>s.request('start',null,{profile:p,invite:false,label:p.callsign}).setToken;
const status=(s,key)=>s.request('status',key,{});
const count=(s,table)=>s.get('SELECT count(*) n FROM '+table).n;
const list=(e)=>e.scores.request('leaderboard',null,null,{}).entries;
const visible=(e,token,call)=>e.scores.request('visibility','old-publisher-'+call,token,
  {callsign:call,generation:1,revision:0,visible:true,xp:status(e.private,token).profile.stats.xp,marks:{}});

test('a Dev upgrade merges an entire old callsign group, all its logins and distinct practice exactly once',async t=>{
  const f=await fixture(t), shared=randomUUID(), separate=randomUUID();
  const a=start(f.s,player('TF3OLD',12,{[shared]:80},'1-0'));
  const b=start(f.s,player('TF3OLD',24,{[shared]:80,[separate]:40},'2-1'));
  const c=start(f.s,player('TF3OLD',36));
  const orphan=start(f.s,player('TF3OLD',42)), stranger=start(f.s,player('TF2OTHER',8));
  const owner=f.s.device(a).save_id, tokens=[a,b,c], codes=[];
  for (const token of [...tokens]) {
    const {code}=f.s.request('recovery-code',token,{}); codes.push(code);
    for (let i=0;i<2;i++) tokens.push(f.s.request('recover',null,{code}).setToken);
  }
  const orphanId=f.s.device(orphan).save_id;
  f.s.request('disconnect',orphan,{});
  const bId=f.s.device(b).save_id, cId=f.s.device(c).save_id;
  new Accounts(f.s,{});
  f.s.run('INSERT INTO account_google VALUES(?,?)','old-google-id',bId);
  f.s.run('INSERT INTO account_keys VALUES(?,?,?,?,?)','old-passkey',cId,Buffer.from('public'),12,'old-handle');
  // V2 sanitized current input. A historical row may still use mixed case.
  f.s.run("UPDATE saves SET profile=json_set(profile,'$.callsign',' tf3old ') WHERE id=?",cId);
  visible(f.e,a,'TF3OLD');
  const ticket='a'.repeat(64), otherTicket='c'.repeat(64), links=new CallsignLinks(f.s);
  links.dispatch(b,null,null,{op:'begin',ticket,callsign:'TF3OLD'});
  links.dispatch(null,null,null,{op:'begin',ticket:otherTicket,callsign:'TF3OLD'});
  links.dispatch(a,null,null,{op:'approve',id:digest(otherTicket)});
  await f.freeze();
  const fresh=start(f.s,player('TF3OLD',51)), before=status(f.s,b);
  const deviceRows=f.s.all('SELECT id,token,label,seq,updated FROM devices ORDER BY id');
  const savedOther=status(f.s,stranger), savedFresh=status(f.s,fresh);
  await f.boot(stableOrigin);
  assert.equal(count(f.s,'saves'),6);
  assert.equal(f.s.get("SELECT 1 FROM sqlite_schema WHERE name='legacy_callsign_migration'"),undefined);
  const messages=await f.boot();
  assert.match(messages.join(''),/"groups":1,"absorbed":3/);
  assert.equal(count(f.s,'saves'),3);
  assert.deepEqual(f.s.all('SELECT id,token,label,seq,updated FROM devices ORDER BY id'),deviceRows);
  for (const token of tokens) {
    assert.equal(f.s.device(token).save_id,owner);
    assert.equal(status(f.s,token).devices.length,9);
  }
  assert.deepEqual(status(f.s,stranger),savedOther);
  assert.deepEqual(status(f.s,fresh),savedFresh);
  assert.equal(status(f.s,orphan).connected,false);
  const joined=status(f.s,a).profile;
  assert.equal(joined.settings.courseLevel,42);assert.equal(joined.sending.level,48);
  for (const level of [12,24,36,42]) {
    assert.ok(joined.listening.records['flexible:'+checkpoint(level)].passed);assert.ok(joined.sending.records[level].mastered);
  }
  assert.equal(joined.stats.xp,5120);assert.deepEqual(joined.credits,{[shared]:80,[separate]:40});
  assert.deepEqual(Object.keys(joined.shack.orders).sort(),['1-0','2-1']);
  assert.deepEqual(joined.shack.qslReceipts,['card-12','card-24','card-36','card-42','shared']);
  assert.equal(joined.shack.equipped[1].id,'1-0');assert.equal(joined.shack.equipped[2].id,'2-1');
  assert.equal(f.s.get('SELECT save_id FROM account_google WHERE subject=?','old-google-id').save_id,owner);
  assert.equal(f.s.get('SELECT counter FROM account_keys WHERE save_id=?',owner).counter,12);
  for (const code of codes) assert.equal(f.s.request('recover',a,{code}).connected,true);
  const updatedLinks=new CallsignLinks(f.s);
  assert.equal(updatedLinks.dispatch(b,null,null,{op:'poll',ticket}).state,'approved');
  assert.equal(updatedLinks.dispatch(b,null,null,{op:'finish',ticket}).profile.stats.xp,5120);
  assert.throws(()=>updatedLinks.dispatch(null,null,null,{op:'finish',ticket}),/device that requested/);
  assert.throws(()=>updatedLinks.dispatch(null,null,null,{op:'finish',ticket:otherTicket}),/Approve this request/);
  assert.equal(updatedLinks.dispatch(a,null,null,{op:'begin',ticket:'b'.repeat(64),callsign:'TF3OLD'}).state,'recognized');
  assert.equal(updatedLinks.status(f.s.device(a),null).incoming,null);
  const practice=structuredClone(before.profile);practice.credits[separate]+=18;practice.stats.xp+=18;
  const publicBefore=list(f.e)[0].xp;
  const push={base:before.profile,profile:practice,seq:before.seq+1,epoch:before.epoch};
  for (let i=0;i<2;i++) assert.equal(f.s.request('push',b,push).profile.stats.xp,5138);
  assert.equal(status(f.s,a).profile.settings.courseLevel,42);
  const key=digest('morse-score/TF3OLD/'+separate), result={id:randomUUID(),kind:'listen',xp:18,day:'2026-01-01'};
  const batch={callsign:'TF3OLD',generation:1,revision:1,xp:5138,marks:{[key]:58},activity:{stream:key,xp:18},results:[result]};
  for (let i=0;i<2;i++) assert.equal(f.e.scores.request('total','old-publisher-TF3OLD',a,batch).xp,5138);
  assert.equal(list(f.e)[0].lifetimeXP,5138+500);
  assert.equal(list(f.e)[0].xp,publicBefore+18);
  assert.equal(balances(status(f.s,a).profile.shack,5138+500).xp,publicBefore+18);
  assert.deepEqual(list(f.e)[0].equipped,[null,'1-0','2-1']);
  const again=start(f.s,player('TF3OLD',54));
  assert.deepEqual(await f.boot(),[]);assert.equal(count(f.s,'saves'),4);
  assert.notEqual(f.s.device(again).save_id,owner);
  const audit=f.s.get('SELECT * FROM legacy_callsign_migration');
  assert.equal(audit.devices_preserved,11);
  const old=new DatabaseSync(await restore(audit.rollback_dir,join(f.dir,'restored')),{readOnly:true});
  try {
    assert.equal(old.prepare('SELECT count(*) n FROM saves').get().n,6);
    assert.equal(old.prepare('SELECT save_id FROM devices WHERE token=?').get(digest(b)).save_id,bId);
  } finally {old.close();}
  f.s.request('erase',a,{requirePrivate:true});
  for (const id of [owner,bId,cId,orphanId]) assert.equal(f.s.get('SELECT 1 FROM revisions WHERE save_id=?',id),undefined);
  assert.equal(count(f.s,'account_keys'),0);assert.equal(count(f.s,'account_google'),0);
  for (const token of tokens) assert.equal(status(f.s,token).erased,true);
  assert.equal(status(f.s,fresh).connected,true);
});

test('dated old duplicates merge at startup and a later historical snapshot can finish an ambiguous group',async t=>{
  const f=await fixture(t), a=start(f.s,player('TF4OLD',4)), b=start(f.s,player('TF4OLD',8));
  const c=start(f.s,player('TF4OLD',12)), d=start(f.s,player('TF5OLD',16)), e=start(f.s,player('TF5OLD',20));
  await f.freeze();
  const parked=join(f.dir,'frozen');
  await rename(f.stage,parked);
  // A no-op upload dated after the cutoff gives no first-registration date.
  f.s.run('UPDATE saves SET updated=? WHERE id=?',f.s.now(),f.s.device(c).save_id);
  const later=start(f.s,player('TF4OLD',32));
  assert.match((await f.boot()).join(''),/"state":"pending","groups":2,"absorbed":2/);
  assert.equal(f.s.device(a).save_id,f.s.device(b).save_id);
  assert.equal(f.s.device(d).save_id,f.s.device(e).save_id);
  assert.notEqual(f.s.device(a).save_id,f.s.device(c).save_id);
  assert.equal(count(f.s,'saves'),4);
  await f.boot();assert.equal(count(f.s,'saves'),4);
  await rename(parked,f.stage);
  assert.match((await f.boot()).join(''),/"state":"complete","groups":1,"absorbed":1/);
  assert.equal(f.s.device(a).save_id,f.s.device(c).save_id);
  assert.notEqual(f.s.device(a).save_id,f.s.device(later).save_id);
  assert.equal(status(f.s,a).profile.settings.courseLevel,12);
  assert.equal(status(f.s,later).profile.settings.courseLevel,32);
  assert.deepEqual(await f.boot(),[]);
});

test('a historic leaderboard owner with an unnamed save and an old publisher-only listing reconnect to their matched groups',async t=>{
  const f=await fixture(t), blank=start(f.s,player('',5)), matching=start(f.s,player('TF1LEG',10));
  f.s.run('INSERT INTO leaderboard VALUES(?,?,?,?,?)',f.s.device(blank).save_id,'TF1LEG',7500,f.s.now(),'{}');
  const p=start(f.s,player('TF2PUB',6)), q=start(f.s,player('TF2PUB',12));
  f.e.scores.request('visibility','old-radio',null,{callsign:'TF2PUB',generation:1,revision:0,visible:true,xp:8000,marks:{}});
  await f.freeze();await f.boot();
  assert.equal(f.s.device(matching).save_id,f.s.device(blank).save_id);
  assert.equal(f.s.get('SELECT save_id FROM leaderboard WHERE callsign=?','TF1LEG').save_id,f.s.device(blank).save_id);
  assert.equal(f.s.device(p).save_id,f.s.device(q).save_id);
  assert.equal(f.s.get('SELECT owner FROM stations WHERE call=?','TF2PUB').owner,f.s.device(p).save_id);
  assert.equal(list(f.e).find(row=>row.callsign==='TF1LEG').xp,7500);
  assert.equal(f.e.scores.request('listing','another-publisher',p,{callsign:'TF2PUB'}).xp,8000);
});

test('only frozen matching saves participate, hidden scores stay hidden and a bad snapshot never commits',async t=>{
  const f=await fixture(t);
  const a=start(f.s,player('HIDDEN1')), other=start(f.s,player('HIDDEN1',2)), renamed=start(f.s,player('HIDDEN1',3));
  const blank=start(f.s,player('')), late=start(f.s,player('OTHER2'));
  visible(f.e,a,'HIDDEN1');
  f.e.scores.request('visibility','old-publisher-HIDDEN1',a,{callsign:'HIDDEN1',generation:2,revision:1,visible:false});
  await f.freeze();
  const change=(token,call)=>f.s.run("UPDATE saves SET profile=json_set(profile,'$.callsign',?),updated=? WHERE id=?",call,f.s.now(),f.s.device(token).save_id);
  change(renamed,'NEW3');change(late,'HIDDEN1');change(blank,'HIDDEN1');
  const actual=f.s.combineSaves.bind(f.s);
  f.s.combineSaves=(...args)=>{actual(...args);throw Error('interrupted transaction');};
  await assert.rejects(migrateLegacyCallsigns(f.s,f.path),/interrupted/);
  assert.equal(count(f.s,'saves'),5);assert.equal(count(f.s,'legacy_callsign_migration'),0);
  f.s.combineSaves=actual;
  await f.boot();
  assert.equal(count(f.s,'saves'),4);
  assert.equal(f.s.device(a).save_id,f.s.device(other).save_id);
  for (const token of [blank,late,renamed]) assert.notEqual(f.s.device(token).save_id,f.s.device(a).save_id);
  assert.deepEqual(list(f.e),[]);
  const bad=await fixture(t);start(bad.s,player('A1'));await bad.freeze();
  await writeFile(join(bad.stage,'sha256'),'incorrect');
  await assert.rejects(bad.boot(),/checksum/);assert.equal(count(bad.s,'legacy_callsign_migration'),0);
  const recent=await fixture(t);recent.later();start(recent.s,player('NEW1'));await recent.freeze();
  await assert.rejects(recent.boot(),/historical Dev snapshot from before/);
  assert.equal(count(recent.s,'legacy_callsign_migration'),0);
});

test('a sold copy and an independently owned copy keep the unsold model and preserve lifetime earnings',()=>{
  const first=sanitizeShack(),second=sanitizeShack();
  assert.ok(purchase(first,['1-0'],101,5000));
  assert.ok(purchase(second,['1-0'],102,5000));
  assert.ok(sellEquipment(first,'1-0',110));
  const paired=mergeShack(first,second,{combineAccounts:true});
  assert.ok(paired.orders['1-0']);
  assert.deepEqual(mergeShack(first,paired).orders,paired.orders);
  assert.equal(balances(paired,5000).xp,1250);
  assert.ok(sellEquipment(second,'1-0',115));
  assert.deepEqual(mergeShack(first,second,{combineAccounts:true}).orders,{});
  second.trades['buy:1-5:200:0']={kind:'buy',id:'1-5',at:200};
  assert.equal(mergeShack(first,second,{combineAccounts:true}).orders['1-5'],undefined);
});
