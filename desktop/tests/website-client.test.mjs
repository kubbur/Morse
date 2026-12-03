import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, configuration } from '../website/server.mjs';
import { Exchange, cookieNames } from '../website/lib/exchange.mjs';
import { SyncStore } from '../website/lib/sync-store.mjs';
import { websiteClient, siteOrigin } from '../src/website-client.mjs';
import { devOrigin, invitationFromLink, serviceOrigin, stagingOrigin } from '../website/public/js/service-origin.mjs';
import { LearnerDB } from '../src/learner-db.mjs';
import { channelForBuild, websiteProfileDirectory } from '../src/policy.mjs';
import { snapshot, restore } from '../scripts/backup.mjs';
import { newState, STORAGE_KEY } from '../website/public/js/progress.mjs';
import { PracticeStorage } from '../website/public/js/practice-storage.mjs';
import { Station } from '../website/public/js/station.mjs';
import { purchase, sanitizeShack } from '../website/public/js/shack-model.mjs';

const config=configuration({MORSE_MODE:'production',MORSE_PUBLIC_ORIGIN:siteOrigin,MORSE_TRUSTED_PROXY_IP:'192.0.2.3',MORSE_EDGE_IP:'192.0.2.2'});
// Exercise the server's actual HTTP handler, including production proxy/origin checks, without opening a port.
function handler(server, origins = [siteOrigin]) {
  return async (target, options={}) => {
    const url=new URL(target);
    assert.ok(origins.includes(url.origin));
    assert.equal(options.redirect,'error');
    const bytes=Buffer.from(options.body || '');
    const req=Readable.from(bytes.length ? [bytes] : []);
    const headers=Object.fromEntries(new Headers(options.headers));
    Object.assign(req,{url:url.pathname,method:options.method || 'GET',socket:{remoteAddress:config.trustedProxyIp},rawHeaders:[],
      headers:{host:url.host,'x-forwarded-host':url.host,'x-forwarded-for':config.edgeIp,'x-forwarded-port':'443','x-forwarded-proto':'https','content-length':String(bytes.length),...headers}});
    return new Promise(resolve=>{
      const responseHeaders=new Headers();let status;
      server.emit('request',req,{setHeader:(k,v)=>responseHeaders.set(k,v),writeHead:(s,h)=>{status=s;for(const [k,v] of Object.entries(h || {}))responseHeaders.set(k,v);},
        end:data=>resolve(new Response(data,{status,headers:responseHeaders}))});
    });
  };
}

async function postExchange(serve, origin, action, body, cookie = '') {
  const response = await serve(origin + '/api/v2/' + action, {method:'POST', redirect:'error',
    headers:{Origin:origin, 'X-Morse-Sync':'2', 'Content-Type':'application/json', cookie},
    body:JSON.stringify({scope:'operator', body})});
  assert.equal(response.status, 200, action);
  return response;
}

test('Stable and Dev isolate the same callsign, private credentials and CW frequency', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'morse-separate-sites-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const db = new LearnerDB(':memory:');
  t.after(() => db.close());
  const cipher = {isAsyncEncryptionAvailable:async () => true, encryptStringAsync:async value => Buffer.from(value),
    decryptStringAsync:async bytes => ({result:bytes.toString()})};
  async function deployment(channel, origin, otherOrigin) {
    const settings = configuration({MORSE_PUBLIC_ORIGIN:origin, MORSE_TRUSTED_PROXY_IP:config.trustedProxyIp,
      MORSE_EDGE_IP:config.edgeIp, MORSE_SYNC_PATH:join(dir, channel + '.sqlite')});
    const exchange = new Exchange(settings.syncPath);
    const server = await createApp(settings, {exchange});
    t.after(() => { server.close(); exchange.close(); });
    const serve = handler(server, [origin, otherOrigin]);
    assert.equal((await serve(otherOrigin + '/api/v2/capabilities', {redirect:'error'})).status, 403);
    const request = websiteClient(db.db, cipher, 'website', (url, options) => {
      assert.equal(new URL(url).origin, origin);
      if (options.method === 'POST') assert.equal(options.headers.Origin, origin);
      return serve(url, options);
    }, channel);
    return (action, body = {}) => request(action, {scope:'operator', body});
  }
  const stable = await deployment('stable', siteOrigin, devOrigin);
  const dev = await deployment('dev', devOrigin, siteOrigin);
  const sharedCall = {callsign:'TEST1', generation:1, revision:0, visible:true, marks:{}};
  assert.equal((await stable('capabilities')).callsignPractice,true);
  assert.equal((await dev('capabilities')).callsignPractice,true);
  assert.equal((await stable('capabilities')).stationRecovery,true);
  assert.equal((await dev('capabilities')).stationRecovery,true);
  assert.equal((await stable('private/station-recovery',{callsign:'TEST1'})).status,403);
  for (const [call, xp] of [[stable, 350], [dev, 2700]]) {
    assert.equal((await call('scores/session')).status, 200);
    assert.equal((await call('scores/visibility', {...sharedCall, xp})).status, 200);
  }
  assert.equal((await stable('scores/leaderboard')).entries[0].xp, 350);
  assert.equal((await stable('scores/practice',{callsign:'TEST1',generation:1,revision:1,enabled:true,results:[]})).status,200);
  assert.equal((await dev('scores/leaderboard')).entries[0].xp, 2700);
  const names = cookieNames('operator');
  const stored = prefix => db.db.prepare('SELECT encrypted FROM credentials WHERE id=?').get(prefix + names.scores).encrypted;
  assert.notDeepEqual(stored('website:'), stored('dev-website:'));

  const profile = newState().profiles[0];
  const paired = await stable('private/start', {profile, label:'Mac', profileVersion:2});
  assert.equal(paired.status, 200);
  const {code} = await stable('private/recovery-code');
  assert.equal(code.length, 32);
  assert.equal((await dev('private/status')).connected, false);
  assert.equal((await dev('private/recover', {code})).status, 403);
  assert.ok((await dev('private/join', {profile, label:'Mac', invitation:paired.invitation})).status >= 400);
  const radio = {f:7025, call:'TEST1', equipped:['0-0','1-0','2-0'], lifetimeXP:5000};
  const station = await dev('shack/open', radio);
  assert.equal(station.activity[7025], 1);
  assert.equal((await stable('shack/open', radio)).activity[7025], 1);
  assert.ok((await stable('shack/poll', {token:station.token, f:7025})).status >= 400);
  const achievements={listen:7,send:2,qsls:2,badges:['send-first']};
  assert.equal((await dev('scores/achievements',{callsign:'TEST1',generation:1,revision:1,achievements})).status,200);
  const entry=(await dev('scores/leaderboard')).entries[0];
  assert.equal(entry.xp,2900);assert.deepEqual(entry.achievements,achievements);
  assert.equal((await stable('scores/leaderboard')).entries[0].xp,350);
  assert.equal((await dev('private/erase',{requirePublisher:true})).erased,true);
  assert.deepEqual((await dev('scores/leaderboard')).entries,[]);
  assert.equal((await stable('scores/leaderboard')).entries[0].xp,350);
  assert.equal((await stable('private/status')).connected,true);
});

test('pairing links and the live feed stay on the installed service during a Dev outage', async () => {
  const token = 'i'.repeat(43);
  for (const local of [siteOrigin, devOrigin, stagingOrigin]) {
    for (const issuer of [siteOrigin, devOrigin, stagingOrigin]) {
      assert.equal(invitationFromLink(issuer + '/#pair=' + token, local), issuer === local ? token : null);
    }
  }
  assert.equal(serviceOrigin('staging', 'dev'), stagingOrigin);
  const requests = [];
  const client = websiteClient(null, null, 'website', async (url, options) => {
    assert.equal(new URL(url).origin, devOrigin);
    requests.push(new URL(url).pathname);
    if (url.endsWith('/shack/feed')) {
      assert.equal(options.headers.Origin, devOrigin);
      return new Response('{"cursor":1}\n', {headers:{'Content-Type':'application/x-ndjson'}});
    }
    throw Error('Dev unavailable');
  }, 'dev');
  assert.deepEqual(await client('shack/poll', {body:{token, live:true}}), {cursor:1});
  client.closeBand();
  assert.equal((await client('scores/leaderboard')).status, 503);
  assert.deepEqual(requests, ['/api/v2/shack/feed', '/api/v2/capabilities']);
});

test('an older client can sync and pair without erasing Dev equipment or independent keyer speed', async t => {
  const exchange = new Exchange(':memory:');
  const server = await createApp(config, {exchange});
  t.after(() => { server.close(); exchange.close(); });
  const post = postExchange.bind(null, handler(server), siteOrigin);
  const p = newState().profiles[0];
  p.stats.xp = 5000;
  p.shack = sanitizeShack();
  assert.ok(purchase(p.shack, ['0-0','1-0','2-0'], 100, p.stats.xp));
  const response = await post('private/start', {profile:p, label:'Mac', profileVersion:2, invite:false});
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const stable = await (await post('private/status', {}, cookie)).json();
  assert.equal(stable.profile.shack, undefined);
  assert.equal(stable.profile.settings.sendWpm, undefined);
  assert.equal(stable.profile.sending.settings.wpm, 30);
  const edit = structuredClone(stable.profile);
  edit.stats.xp += 20;
  edit.settings.wpm = edit.sending.settings.wpm = 35;
  await post('private/push', {base:stable.profile, profile:edit, epoch:stable.epoch, seq:stable.seq + 1}, cookie);
  const check = async () => {
    const {profile} = await (await post('private/status', {profileVersion:2}, cookie)).json();
    assert.deepEqual(profile.shack.orders, p.shack.orders);
    assert.equal(profile.settings.wpm, 35);
    assert.equal(profile.sending.settings.wpm, 15);
    assert.equal(profile.stats.xp, 5020);
  };
  await check();
  const { invitation } = await (await post('private/start', {profile:newState().profiles[0], label:'Second device', profileVersion:2})).json();
  await post('private/join', {profile:edit, label:'Mac', invitation}, cookie);
  await check();
});

test('the live v1 protocol allows anonymous rankings only, regardless of requested payload',async()=>{
  const old=new SyncStore(':memory:');
  try {
    const state=newState(), p=state.profiles[0];p.stats.xp=30;
    old.request('identity',null,{callsign:'TEST1',listed:true,profile:p});
    const serve=handler(await createApp(config,{syncStore:old})), requests=[];
    const mac=websiteClient(null,null,'website',async (url,opts)=>{requests.push([url,opts]);return serve(url,opts);});
    const scope=p.id, body={profile:p};
    assert.equal((await mac('capabilities')).privateSync,false);
    for(const action of ['private/start','private/push','scores/submit','scores/session']) assert.equal((await mac(action,{scope,body})).status,503);
    const board=await mac('scores/leaderboard',{scope,body});
    assert.equal(board.status,200);assert.equal(board.entries[0].xp,30);
    assert.equal(requests.length,2);assert.equal(requests[1][1].body,'{}');
    assert.equal(requests[1][1].credentials,'omit');assert.equal(new Headers(requests[1][1].headers).has('cookie'),false);
    const offline=websiteClient(null,null,'offline',()=>assert.fail('offline profile made a request'));
    assert.equal((await offline('scores/leaderboard',{scope,body})).localOnly,true);
  } finally {old.close();}
});

test('upgrade a restored website database, adopt its browser, pair a Mac and continue on both',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'morse-site-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const before=join(dir,'old.sqlite'), old=new SyncStore(before);
  const web=newState().profiles[0], desk=newState().profiles[0];
  web.stats.xp=90; desk.sending.level=4;
  const legacy=old.request('identity',null,{profile:web,callsign:'TEST1',listed:true});
  const backup=await snapshot(before,join(dir,'snapshots'));old.close();
  const e=new Exchange(await restore(backup,join(dir,'candidate'))), db=new LearnerDB(':memory:');
  try {
    const serve=handler(await createApp(config,{exchange:e}));
    const cipher={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async v=>Buffer.from(v).map(n=>n^213),
      decryptStringAsync:async bytes=>({result:Buffer.from(bytes).map(n=>n^213).toString()})};
    const mac=websiteClient(db.db,cipher,'website',serve);
    const call=(action,body={})=>mac(action,{scope:desk.id,body});
    assert.equal((await mac('capabilities')).privateSync,true);
    assert.equal((await call('scores/leaderboard')).entries[0].xp,90);
    const cookies=new Map([['__Host-morse_sync',legacy.setToken]]);
    async function browser(action,body={}) {
      const res=await serve(siteOrigin+'/api/v2/private/'+action,{method:'POST',redirect:'error',headers:{Origin:siteOrigin,'X-Morse-Sync':'2','Content-Type':'application/json',cookie:[...cookies].map(([key,v])=>key+'='+v).join('; ')},
        body:JSON.stringify({scope:web.id,body})});
      assert.equal(res.status,200); const set=res.headers.get('set-cookie');
      if (set) { const [key,value]=set.split(';')[0].split('='); cookies.set(key,value); }
      return res.json();
    }
    const approvedBrowser=await browser('adopt');assert.equal(approvedBrowser.profile.stats.xp,90);
    const invitation=await browser('start',{label:'Browser',profile:web,foundation:web,invite:true});
    const joined=await call('private/join',{label:'Mac',profile:desk,foundation:desk,invitation:invitation.invitation});
    const pending=await browser('status');
    assert.equal(joined.status,200,joined.error);assert.ok(joined.waiting);assert.ok(pending.invite);
    assert.equal(joined.waiting.code,pending.invite.code);
    await browser('approve',{claim:pending.invite.claim});
    const synced=await call('private/status');
    assert.equal(synced.profile.stats.xp,90);assert.equal(synced.profile.sending.level,4);
    const local=structuredClone(synced.profile);local.stats.xp+=10;
    const payload={seq:synced.seq+1,epoch:synced.epoch,base:synced.profile,profile:local};
    await call('private/push',payload);await call('private/push',payload);
    assert.equal((await browser('status')).profile.stats.xp,100);
    assert.equal((await call('scores/leaderboard')).entries[0].xp,90);
    assert.ok(db.db.prepare('SELECT id FROM credentials').all().every(r=>r.id.startsWith('website:')));
    assert.equal(db.db.prepare('SELECT encrypted FROM credentials WHERE id=?').get(cookieNames(desk.id).private),undefined);
    assert.equal((await call('scores/session')).status,200);
    const state=await call('scores/listing',{callsign:'TEST1'});
    assert.equal(state.status,200); assert.equal(state.xp,90);
    const show=await call('scores/visibility',{callsign:'TEST1',generation:1,revision:state.revision,visible:true,xp:40,marks:{}});
    assert.equal(show.status,200,show.error); assert.equal(show.xp,100,'The linked website owns the higher total');
    assert.equal((await call('scores/leaderboard')).entries[0].xp,100);
    const hide=await call('scores/visibility',{callsign:'TEST1',generation:2,revision:show.revision,visible:false});
    assert.equal(hide.status,200,hide.error); assert.deepEqual((await call('scores/leaderboard')).entries,[]);
    assert.equal((await browser('status')).profile.stats.xp,100);
    const original=new SyncStore(before);
    try {assert.equal(original.request('status',legacy.setToken,{}).profile.stats.xp,90);}
    finally {original.close();}
  } finally {db.close();e.close();}
});

test('an upgraded website keeps the original browser as callsign owner when it joins a Mac pairing link',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'morse-dev-upgrade-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'website.sqlite'), old=new SyncStore(path);
  const browserState=newState(), browserProfile=browserState.profiles[0];
  Object.assign(browserProfile,{callsign:'TEST1',leaderboard:true});
  browserProfile.stats.xp=99976;
  const legacy=old.request('identity',null,{profile:browserProfile,callsign:'TEST1',listed:true});
  const originalDevice=legacy.devices[0].id;
  old.close();
  const settings=configuration({MORSE_PUBLIC_ORIGIN:devOrigin,MORSE_TRUSTED_PROXY_IP:config.trustedProxyIp,MORSE_EDGE_IP:config.edgeIp});
  const exchange=new Exchange(path), server=await createApp(settings,{exchange});
  t.after(()=>{server.close();exchange.close();});
  const serve=handler(server,[devOrigin]);

  // A same-channel app update reopens the production profile path and both device credentials.
  const cipher={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async s=>Buffer.from(s),
    decryptStringAsync:async bytes=>({result:Buffer.from(bytes).toString()})};
  const profilePath=version=>websiteProfileDirectory(dir,'website',channelForBuild(version,true));
  await mkdir(profilePath('1.1.6-dev.40'));
  let db=new LearnerDB(join(profilePath('1.1.6-dev.40'),'morse-learners-v2.sqlite'));
  t.after(()=>db.close());
  let mac=websiteClient(db.db,cipher,'website',serve,'dev');
  const call=(action,body={})=>mac(action,{scope:'operator',body});
  const macProfile=newState().profiles[0];macProfile.callsign='TEST1';macProfile.stats.xp=1131642;
  const invite=await call('private/start',{profile:macProfile,label:'Mac',profileVersion:2});
  const macDevice=invite.devices[0].id;
  await call('scores/session');
  const owner=()=>exchange.private.get('SELECT owner,creator FROM stations WHERE call=?','TEST1');
  const oldOwner=owner();
  assert.match(oldOwner.creator,/^legacy:/);
  assert.equal((await call('scores/listing',{callsign:'TEST1'})).status,403,'Older builds keep their owner-only listing response');
  const access=await call('scores/listing',{callsign:'TEST1',includePractice:true});
  assert.deepEqual(access,{status:200,practiceOnly:true,visible:true,revision:0,xp:99976});
  const round={id:crypto.randomUUID(),kind:'listen',xp:20,day:new Date().toISOString().slice(0,10)};
  const batch={callsign:'TEST1',generation:1,revision:0,enabled:true,results:[round]};
  assert.equal((await call('scores/practice',batch)).xp,99996);
  const storedCredentials=()=>db.db.prepare('SELECT id,encrypted FROM credentials ORDER BY id').all();
  const before=storedCredentials();
  assert.equal(before.length,2);
  db.close();
  db=new LearnerDB(join(profilePath('1.1.6-dev.42'),'morse-learners-v2.sqlite'));
  mac=websiteClient(db.db,cipher,'website',serve,'dev');
  assert.deepEqual(storedCredentials(),before);
  assert.equal((await call('private/status')).devices.find(d=>d.current).id,macDevice);
  assert.equal((await call('scores/practice',batch)).xp,99996);
  const show={callsign:'TEST1',generation:2,revision:0,visible:true,xp:macProfile.stats.xp,marks:{}};
  assert.equal((await call('scores/visibility',show)).status,403);
  assert.deepEqual(owner(),oldOwner);

  // Enter through the ordinary browser pairing flow with only the pre-update website cookie.
  const cookies=new Map([['__Host-morse_sync',legacy.setToken]]);
  const memory=new Map(), storage=new PracticeStorage({getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)});
  storage.setItem(STORAGE_KEY,JSON.stringify(browserState));
  const station=new Station({storage:storage.forLearner(browserProfile.id),getProfile:()=>browserProfile,
    applyProfile:shared=>{Object.assign(browserProfile,shared,{id:browserState.activeId,leaderboard:true});storage.setItem(STORAGE_KEY,JSON.stringify(browserState));},
    legacyJournal:()=>JSON.stringify({version:1,epoch:legacy.epoch,seq:legacy.seq,base:legacy.profile,revision:legacy.revision}),
    locks:{request:(_name,fn)=>fn()},ready:()=>true,backup(){},onStatus(){},
    transport:async(action,{body})=>{
      const cookie=[...cookies].map(([key,value])=>key+'='+value).join('; ');
      const response=await postExchange(serve,devOrigin,action,body,cookie);
      const set=response.headers.get('set-cookie');
      if (set) cookies.set(...set.split(';')[0].split('='));
      return response.json();
    }});
  station.schedule=station.queueScores=()=>{};
  await station.join(invite.invitation,'Original browser');
  const pending=await call('private/status');
  assert.equal(pending.invite.claim,originalDevice);
  assert.equal(exchange.private.get('SELECT count(*) AS n FROM saves').n,2);
  const paired=await call('private/approve',{claim:originalDevice,profileVersion:2});
  assert.equal(paired.devices.length,2);
  cookies.delete('__Host-morse_sync');
  assert.equal((await station.request('status')).devices.find(d=>d.current).id,originalDevice);
  assert.equal(owner().owner,exchange.private.get('SELECT save_id FROM devices WHERE id=?',macDevice).save_id);
  assert.equal((await call('scores/visibility',show)).status,200);
  assert.equal((await call('scores/leaderboard')).entries[0].xp,paired.profile.stats.xp);
  assert.ok(paired.profile.stats.xp>=macProfile.stats.xp);
});

test('an already-split legacy browser or its old recovery code reconnects a three-device save without re-pairing',async t=>{
  for (const proof of ['cookie','code']) await t.test(proof,async t=>{
    const dir=await mkdtemp(join(tmpdir(),'morse-split-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const path=join(dir,'stable.sqlite'), legacy=new SyncStore(path);
    const callsign='TEST1', original=newState().profiles[0];
    original.stats.xp=99976;
    const old=legacy.request('identity',null,{profile:original,callsign,listed:true});
    legacy.close();
    const e=new Exchange(path), settings={...config,publicOrigin:siteOrigin,publicHost:new URL(siteOrigin).host,allowedOrigins:[siteOrigin]};
    const server=await createApp(settings,{exchange:e});
    t.after(()=>{server.close();e.close();});
    const serve=handler(server,[siteOrigin]), cookies=cookieNames('operator');
    const db=new LearnerDB(':memory:'); t.after(()=>db.close());
    const mac=websiteClient(db.db,{isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async s=>Buffer.from(s),
      decryptStringAsync:async b=>({result:b.toString()})},'website',serve,'stable');
    const call=(action,body={})=>mac(action,{scope:'operator',body});
    const named=newState().profiles[0]; named.callsign=callsign; named.stats.xp=1131642;
    const starter=await call('private/start',{profile:named,invite:false,label:'Mac'});
    const destination=e.private.get('SELECT save_id FROM devices WHERE id=?',starter.devices[0].id).save_id;
    const oldDevice=e.private.device(old.setToken), oldCookie='__Host-morse_sync='+old.setToken;
    const originalCode=e.private.request('recovery-code',old.setToken,{}).code;
    const keeperCode=(await call('private/recovery-code')).code;
    let browserCookie;
    for (const label of ['iPhone','Browser']) {
      const {invitation}=await call('private/start',{profile:named,label:'Mac'});
      // A pre-fix browser joined without adopting its v1 cookie. This produces the real split.
      const joined=await postExchange(serve,siteOrigin,'private/join',{profile:newState().profiles[0],label,invitation,profileVersion:2},oldCookie);
      browserCookie=joined.headers.get('set-cookie').split(';')[0];
      const pending=(await call('private/status')).invite.claim;
      assert.notEqual(pending,oldDevice.id);
      const waiting=await serve(siteOrigin+'/api/v2/private/station-recovery',{method:'POST',redirect:'error',
        headers:{Origin:siteOrigin,'X-Morse-Sync':'2','Content-Type':'application/json',cookie:browserCookie+'; '+oldCookie},
        body:JSON.stringify({scope:'operator',body:{callsign}})});
      assert.equal(waiting.status,403);
      assert.equal((await call('private/approve',{claim:pending,profileVersion:2})).status,200);
    }
    await call('scores/session');
    const privateRows=()=>[e.private.all('SELECT * FROM saves ORDER BY id'),e.private.all('SELECT * FROM devices ORDER BY id')];
    const before=privateRows(), group=await call('private/status',{profileVersion:2});
    assert.equal(group.devices.length,3);
    assert.equal(before[0].length,2);
    assert.notEqual(e.private.get('SELECT owner FROM stations WHERE call=?',callsign).owner,destination);
    assert.equal((await call('scores/leaderboard')).entries[0].xp,99976);
    const preview=await call('private/station-recovery',{callsign});
    assert.equal(preview.state,'split');assert.equal(preview.browserProof,false);
    const confirm={callsign,confirm:true,reference:preview.reference};
    assert.equal((await call('private/station-recovery',confirm)).status,403);
    assert.equal((await call('private/station-recovery',{...confirm,code:keeperCode})).status,403);
    assert.deepEqual(privateRows(),before);
    if (proof==='code') {
      assert.equal((await call('private/station-recovery',{...confirm,code:originalCode})).state,'owned');
    } else {
      const both=browserCookie+'; '+oldCookie;
      assert.ok(browserCookie.startsWith(cookies.private+'='));
      const check=await postExchange(serve,siteOrigin,'private/station-recovery',{callsign},both);
      assert.equal((await check.json()).browserProof,true);
      const state=newState(), local=state.profiles[0], values=new Map();
      const storage=new PracticeStorage({getItem:key=>values.get(key)??null,setItem:(key,v)=>values.set(key,v)});
      storage.setItem(STORAGE_KEY,JSON.stringify(state));
      storage.chooseListing(local,callsign,true);
      const sends=[];
      const returning=new Station({storage:storage.forLearner(local.id),getProfile:()=>local,locks:{},onStatus(){},
        canRecoverStation:()=>true,transport:async(action,{body})=>{
          sends.push(body.confirm===true?'confirm':'check');
          return (await postExchange(serve,siteOrigin,action,body,both)).json();
        }});
      returning.save({version:1,epoch:group.epoch,seq:0,base:group.profile});
      returning.status.connected=true;
      local.leaderboard=false;
      await returning.checkReturningStation();
      assert.deepEqual(sends,[],'A private-only learner keeps their existing choice');
      local.leaderboard=true;
      await returning.checkReturningStation();await returning.checkReturningStation();
      assert.deepEqual(sends,['check','confirm']);
    }
    assert.deepEqual(await call('private/station-recovery',confirm),{state:'owned',visible:true,status:200});
    assert.deepEqual(privateRows(),before);
    assert.equal((await call('scores/leaderboard')).entries[0].xp,99976,'Recovery itself preserves the public score');
    const oldPublisher='old'.padEnd(43,'x');
    assert.throws(()=>e.scores.request('listing',oldPublisher,old.setToken,{callsign}),/claimed/);
    assert.equal((await call('scores/visibility',{callsign,generation:1,revision:0,visible:true,xp:group.profile.stats.xp,marks:{}})).status,200);
    assert.equal((await call('scores/leaderboard')).entries[0].xp,group.profile.stats.xp);
    assert.equal(e.private.request('status',old.setToken,{}).profile.stats.xp,99976);
    e.private.erase(old.setToken,null,{requirePrivate:true});
    assert.equal((await call('scores/leaderboard')).entries[0].xp,group.profile.stats.xp);
    assert.equal((await call('private/status')).devices.length,3);
  });
});

test('first website-capable Mac launch retains its original and requires a choice for accumulated public results',()=>{
  const state=newState(), p=state.profiles[0], db=new LearnerDB(':memory:');
  const disk={getItem:()=>null,setItem(){}};
  const mac={syncMode:'website',loadSave:old=>db.load(old,true),save:(raw,rev)=>({revision:db.save(raw,rev)})};
  try {
    p.callsign='TEST1';p.leaderboard=true;
    const old={version:1,learners:{[p.id]:{generation:3,scores:[{id:crypto.randomUUID(),kind:'listen',xp:10,day:'2026-11-23'}],private:null}}};
    const previous=JSON.stringify({...state,delivery:old});db.save(previous,0);
    let storage=new PracticeStorage(disk,mac);storage.setItem(STORAGE_KEY,JSON.stringify(state));
    assert.equal(storage.row().scores.length,0);assert.equal(storage.row().previousScores[0].xp,10);
    assert.equal(db.db.prepare('SELECT raw FROM originals WHERE id=?').get('before-website-v2').raw,previous);
    p.stats.xp+=15;storage.result(p,'send',15);storage.setItem(STORAGE_KEY,JSON.stringify(state));storage=new PracticeStorage(disk,mac);
    assert.equal(storage.row().scores.length,1);storage.decidePreviousScores(p,true);storage.decidePreviousScores(p,true);
    assert.equal(storage.row().scores.length,2);
    storage.consent(p,p.callsign,false);assert.equal(storage.row().scores.length,0);
  } finally {db.close();}
});
