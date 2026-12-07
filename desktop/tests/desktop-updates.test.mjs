import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { desktopSignatures } from '../scripts/appcast.mjs';
import { availableUpdate, checkUpdate, desktopFilename, updateStatement } from '../src/updates.mjs';
import { stageUpdate } from '../src/desktop-installer.mjs';
import { UpdateManager } from '../src/update-manager.mjs';

const {publicKey,privateKey} = generateKeyPairSync('ed25519');
const bytes = Buffer.from('Morse package fixture');
const digest = createHash('sha256').update(bytes).digest('hex');
const version = '1.2.3-dev.10';
const platforms = ['linux','win32'];
const row = (v=version) => ({
  tag_name:'morse-v'+v, prerelease:v.includes('-dev.'),
  assets:platforms.flatMap(platform=>{
    const name=desktopFilename(v,platform);
    return [{name,size:bytes.length,digest:'sha256:'+digest,browser_download_url:'https://example.invalid/bogus'},
      {name:name+'.sig',size:64}];
  }),
});
const release = (platform='linux') => availableUpdate([row()],'1.2.3-dev.9','x64','dev',platform);
async function work(t) {
  const path=await mkdtemp(join(tmpdir(),'morse desktop update '));
  t.after(()=>rm(path,{recursive:true,force:true}));
  return path;
}
const signed = platform => sign(null,updateStatement(desktopFilename(version,platform),bytes.length,digest),privateKey);
function manager(overrides={}) {
  return new UpdateManager({version:'1.2.3-dev.9',enabled:true,channel:'dev',storeAutomatic(){},storeChannel(){},
    lookup:async()=>release(),changed(){},...overrides});
}

for (const platform of platforms) {
  test(platform+' selects only the matching signed Dev asset and offers the other channel separately',async()=>{
    const missing=row('1.2.3-dev.11');
    missing.assets=missing.assets.filter(a=>a.name!==desktopFilename('1.2.3-dev.11',platform)+'.sig');
    const rows=[missing,row(),row('1.2.3-dev.9'),row('1.2.3'),{...row('1.2.3-dev.12'),draft:true}];
    const next=await checkUpdate('1.2.3-dev.9','x64',async()=>Response.json(rows),'dev',platform);
    assert.equal(next.version,version);
    assert.equal(next.archive.url,'https://github.com/kubbur/Morse/releases/download/morse-v'+version+'/'+desktopFilename(version,platform));
    assert.equal(availableUpdate(rows,version,'arm64','dev',platform),null);
    assert.equal(availableUpdate(rows,version,'x64','dev',platform),null);
    assert.equal(availableUpdate(rows,version,'x64','stable',platform).manualSwitch,true);
    assert.equal(availableUpdate(rows,'1.2.2','x64','stable',platform).manualSwitch,false);
    assert.equal(availableUpdate(rows,'1.2.4','x64','stable',platform),null);
  });

  test(platform+' signs the published artifact and verifies a streamed GitHub download',async t=>{
    const directory=await work(t);
    const filename=desktopFilename(version,platform);
    await writeFile(join(directory,filename),bytes);
    const [[path,signature]]=await desktopSignatures(directory,version,publicKey,(_file,data)=>sign(null,data,privateKey));
    assert.equal(path,join(directory,filename+'.sig'));
    assert.deepEqual(signature,signed(platform));
    await assert.rejects(desktopSignatures(directory,version,publicKey,()=>Buffer.alloc(64)),/signature/);
    const fetcher=async (url,options)=>{
      assert.equal(options.redirect,'manual');
      assert.equal(options.credentials,'omit');
      if (url.endsWith('.sig')) return new Response(signature);
      if (url.endsWith(filename)) return new Response(null,{status:302,headers:{location:'https://release-assets.githubusercontent.com/signed'}});
      assert.equal(url,'https://release-assets.githubusercontent.com/signed');
      return new Response(bytes);
    };
    const pending=await stageUpdate({platform,directory,publicKey,fetcher},release(platform),new AbortController().signal);
    assert.deepEqual(await readFile(pending.file),bytes);
    assert.equal(pending.version,version);
    assert.equal(pending.digest,digest);
    assert.equal(pending.signature,signature.toString('base64'));
  });
}

test('tampering, wrong key, replay, invalid redirects and truncated streams never replace a verified download',async t=>{
  const directory=await work(t);
  const file=join(directory,'pending.deb');
  await writeFile(file,'previous');
  const controller=new AbortController();
  const attempt=(fetcher,target=release(),key=publicKey)=>stageUpdate({directory,platform:'linux',publicKey:key,fetcher},target,controller.signal);
  const fetcher=url=>new Response(url.endsWith('.sig')?signed('linux'):bytes);
  await assert.rejects(attempt(fetcher,release(),generateKeyPairSync('ed25519').publicKey),/signature/);
  await assert.rejects(attempt(fetcher,{...release(),manualSwitch:true}),/Invalid release/);
  await assert.rejects(attempt(fetcher,availableUpdate([row('1.2.3-dev.11')],version,'x64','dev','linux')),/signature/);
  await assert.rejects(attempt(()=>new Response(signed('win32'))),/signature/);
  await assert.rejects(attempt(()=>new Response(null,{status:302,headers:{location:'https://example.com/other'}})),/Untrusted/);
  for (const data of [Buffer.alloc(bytes.length),bytes.subarray(1),Buffer.alloc(bytes.length+1)])
    await assert.rejects(attempt(url=>new Response(url.endsWith('.sig')?signed('linux'):data)),/Corrupt|Truncated|Oversized/);
  await assert.rejects(attempt(url=>{
    if (url.endsWith('.sig')) return new Response(signed('linux'));
    controller.abort(); return new Response(bytes);
  }),{name:'AbortError'});
  assert.deepEqual(await readdir(directory),['pending.deb']);
  assert.equal(await readFile(file,'utf8'),'previous');
});

test('opt-in downloads in the background, saves before exit, and never forces a restart',async()=>{
  const calls=[];
  const client=manager({automatic:true,installer:{
    async prepare(next) { calls.push('prepare'); return next; },
    async apply(next,restart) { calls.push([next.version,restart]); },
  }});
  await client.check(); await client.check();
  assert.equal(client.phase,'ready');
  assert.deepEqual(calls,['prepare']);
  assert.equal(await client.applyOnQuit(async()=>false),false);
  assert.match(client.message,/saved/);
  assert.deepEqual(calls,['prepare']);
  assert.equal(await client.applyOnQuit(async()=>{calls.push('save');return true;}),true);
  assert.deepEqual(calls,['prepare','save',[version,false]]);
  assert.equal(client.updateOnQuit,false);
});

test('manual install requests restart, cancellation keeps the app open, a retry can complete',async()=>{
  const calls=[];
  const client=manager({installer:{prepare:async next=>next,async apply(_,restart){
    calls.push(restart); if (calls.length===1) throw Error('declined');
  }}});
  await client.check();
  assert.equal(client.updateOnQuit,false);
  for (const expected of [false,true]) {
    assert.equal(await client.install(),true);
    assert.equal(await client.applyOnQuit(async()=>true),expected);
    assert.equal(client.updateOnQuit,false);
    if (!expected) assert.match(client.message,/cancelled/);
  }
  assert.deepEqual(calls,[true,true]);
});

test('changing channels or opting out while downloading discards the pending update',async()=>{
  for (const change of ['channel','automatic']) {
    let finish,signal;
    const stable=availableUpdate([row('1.2.3')],version,'x64','stable','linux');
    const client=manager({automatic:true,lookup:async channel=>channel==='dev'?release():stable,installer:{
      prepare:(next,s)=>new Promise(resolve=>{signal=s;finish=()=>resolve(next);}),
      apply:()=>assert.fail('unexpected installation'),
    }});
    const check=client.check();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(client.phase,'downloading');
    if (change==='channel') await client.setChannel('stable'); else client.setAutomatic(false);
    assert.ok(signal.aborted);
    finish(); await check;
    assert.equal(client.updateOnQuit,false);
    assert.equal(client.pending,null);
    assert.equal(await client.applyOnQuit(async()=>true),false);
  }
});
