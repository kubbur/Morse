import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newProfile } from '../website/public/js/progress.mjs';
import { stableOrigin } from '../website/public/js/service-origin.mjs';
import { createApp, configuration } from '../website/server.mjs';
import { Exchange } from '../website/lib/exchange.mjs';
import { SyncStore } from '../website/lib/sync-store.mjs';
import { checkAllStations, recoverStation } from '../website/lib/station-recovery.mjs';
import { assessStations } from '../website/lib/station-audit.mjs';

const cli=fileURLToPath(new URL('../website/lib/reconnect-station-cli.mjs',import.meta.url));
function profile(call,xp) {
  const p=newProfile();
  p.callsign=call;
  p.stats.xp=xp;
  return p;
}

test('the read-only audit distinguishes a public-only station from a renamed, recoverable or missing private owner',t=>{
  const e=new Exchange(':memory:'); t.after(()=>e.close());
  const s=e.private;
  function list(callsign,publisher,token) {
    e.scores.request('visibility',publisher.repeat(43),token,{callsign,generation:1,revision:0,visible:true,xp:90,marks:{}});
  }
  list('OLD1','a',null);
  const active=s.request('start',null,{profile:profile('NEW2',90),invite:false}).setToken;
  list('OLD2','b',active);
  const absent=s.request('start',null,{profile:profile('NEW3',90),invite:false}).setToken;
  list('OLD3','c',absent);
  s.request('recovery-code',absent,{});
  s.request('disconnect',absent,{});
  list('OLD4','d',null);
  s.run("UPDATE stations SET owner='missing' WHERE call='OLD4'");
  const report=assessStations(s.db,'OLD2');
  assert.equal(report.withoutCandidate,4);
  assert.deepEqual(report.noNamedGroup,{publisherCredentialOnly:1,ownerHasRegisteredDevices:1,ownerHasRecoveryMethod:1,
    ownerHasNoRegisteredDeviceOrRecovery:0,ownerSaveMissing:1,noRecordedController:0});
  assert.deepEqual(report.requestedEntry,{callsign:'OLD2',visible:true,ownerState:'ownerHasRegisteredDevices',
    originalPublisherEligible:true,registeredOwnerDevices:1,matchingPrivateGroups:0,ownerGroupHasThisCallsign:false});
  assert.equal(assessStations(s.db,'OTHER').requestedEntry,null);
});

test('Stable scans every existing station at startup and the operator can reconcile an unresolved group without old credentials',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'morse-all-stations-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'stable.sqlite'), legacy=new SyncStore(path);
  const migrated=call=>legacy.request('identity',null,{profile:profile(call,99976),callsign:call,listed:true}).setToken;
  const joinedLegacy=migrated('DX1'), splitLegacy=migrated('DX3');
  legacy.close();
  const e=new Exchange(path); t.after(()=>e.close());
  const s=e.private, owner=call=>s.get('SELECT owner FROM stations WHERE call=?',call)?.owner;
  const original=owner('DX1');
  const keeper=s.request('start',null,{profile:profile('DX1',90),label:'Mac'});
  s.request('join',joinedLegacy,{profile:profile('DX1',99976),label:'Original',invitation:keeper.invitation});
  s.request('approve',keeper.setToken,{claim:s.device(joinedLegacy).id});
  // An old installation left a pointer to a removed save despite retaining its approved pairing records.
  s.run('UPDATE stations SET owner=? WHERE call=?',original,'DX1');
  const approved=s.device(keeper.setToken).save_id;
  const named=call=>s.request('start',null,{profile:profile(call,120),label:'Web',invite:false}).setToken;
  const publisher='p'.repeat(43), publishingDevice=named('DX2');
  e.scores.request('visibility',publisher,publishingDevice,{callsign:'DX2',generation:1,revision:0,visible:true,xp:120,marks:{}});
  s.run('UPDATE stations SET owner=NULL WHERE call=?','DX2');
  const dest=named('DX3'), unrelated=named('DX3'), {code}=s.request('recovery-code',dest,{});
  s.request('recover',null,{code}); s.request('recover',null,{code});
  const destination=s.device(dest).save_id, earlier=s.device(splitLegacy).save_id;
  const privateData=()=>[s.all('SELECT * FROM saves ORDER BY id'),s.all('SELECT * FROM devices ORDER BY id')];
  const before=privateData();
  const board=()=>e.scores.request('leaderboard',null,null,{}).entries;
  const publicBefore=board();
  const run=(args,origin=stableOrigin)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',
    env:{...process.env,MORSE_SYNC_PATH:path,MORSE_PUBLIC_ORIGIN:origin}});
  const success=args=>{const result=run(args);assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);};
  const audit=await readFile(new URL('../website/lib/station-audit.mjs',import.meta.url),'utf8');
  const preflight=spawnSync(process.execPath,['--input-type=module','-','stable'],{encoding:'utf8',input:audit,
    env:{...process.env,MORSE_SYNC_PATH:path,MORSE_PUBLIC_ORIGIN:stableOrigin}});
  assert.equal(preflight.status,0,preflight.stderr);
  const counts=JSON.parse(preflight.stdout);
  assert.equal(counts.registeredDevices,8);
  assert.equal(counts.withRecordedLink,2); assert.equal(counts.needsReview,1);
  assert.ok(!preflight.stdout.includes('DX3'));
  const preview=success(['--all']);
  assert.equal(preview.checked,3); assert.deepEqual(preview.proven,['DX1','DX2']);
  assert.deepEqual(preview.needsReview,['DX3']);
  assert.equal(owner('DX1'),original);assert.equal(owner('DX2'),null);
  assert.notEqual(run(['--all'],'https://unrelated.example').status,0);
  assert.notEqual(run(['--all','--apply','a'.repeat(24)]).status,0);
  async function open(origin) {
    const server=await createApp(configuration({MORSE_PUBLIC_ORIGIN:origin}),{exchange:e,log(){}});
    server.close();
  }
  await open('https://preview.example');
  assert.equal(owner('DX1'),original);assert.equal(owner('DX2'),null);
  await open(stableOrigin); await open(stableOrigin);
  assert.equal(owner('DX1'),approved);assert.equal(owner('DX2'),s.device(publishingDevice).save_id);
  assert.equal(owner('DX3'),earlier);assert.deepEqual(board(),publicBefore);
  assert.deepEqual(privateData(),before);
  const candidates=success(['DX3']).candidates;
  const selected=candidates.find(row=>row.pairedDevices===3).reference;
  assert.equal(candidates.length,3);assert.ok(!JSON.stringify(candidates).includes(destination));
  assert.equal(recoverStation(s,dest,null,null,{callsign:'DX3'}).reference,selected);
  assert.notEqual(recoverStation(s,unrelated,null,null,{callsign:'DX3'}).reference,selected);
  assert.notEqual(run(['DX2','--apply',selected]).status,0);
  e.scores.request('visibility','o'.repeat(43),splitLegacy,{callsign:'DX3',visible:false,generation:1,revision:0});
  assert.notEqual(run(['DX3','--apply',selected]).status,0,'A visibility change invalidates the prior review');
  const current=success(['DX3']).candidates.find(row=>row.pairedDevices===3);
  assert.equal(current.entryVisible,false);
  const args=['DX3','--apply',current.reference];
  assert.equal(success(args).mode,'reconnected');assert.equal(success(args).mode,'already connected');
  assert.equal(owner('DX3'),destination);assert.deepEqual(privateData(),before);
  assert.equal(board().some(row=>row.callsign==='DX3'),false);
  assert.deepEqual(checkAllStations(s.db).needsReview,[]);
  s.erase(dest,null,{requirePrivate:true});
  assert.equal(s.device(splitLegacy).save_id,earlier);
  const reopened=new Exchange(path);
  try {assert.equal(reopened.private.get('SELECT 1 FROM stations WHERE call=?','DX3'),undefined);}
  finally {reopened.close();}
});
