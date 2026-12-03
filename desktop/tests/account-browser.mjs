// Isolated browser integration check. All requests terminate at the in-process
// server, with a disposable browser profile, synthetic passkey and SQLite DB.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createApp,configuration } from '../website/server.mjs';
import { Exchange } from '../website/lib/exchange.mjs';
import { devOrigin as origin } from '../website/public/js/service-origin.mjs';

const dir=await mkdtemp(join(tmpdir(),'morse-browser-check-'));
let exchange,server,browser,page;
const errors=[],api=[];
async function boot(name='sync.sqlite') {
  server?.close();exchange?.close();
  const settings=configuration({MORSE_PUBLIC_ORIGIN:origin,MORSE_TRUSTED_PROXY_IP:'192.0.2.7',MORSE_EDGE_IP:'192.0.2.8',MORSE_SYNC_PATH:join(dir,name)});
  exchange=new Exchange(settings.syncPath);
  server=await createApp(settings,{exchange});
}
async function serve(route) {
  const source=route.request(),url=new URL(source.url());
  if (url.origin!==origin) return route.abort();
  const body=source.postDataBuffer() || Buffer.alloc(0);
  const headers={...await source.allHeaders(),host:url.host,'x-forwarded-host':url.host,'x-forwarded-proto':'https',
    'x-forwarded-port':'443','x-forwarded-for':'192.0.2.8','content-length':String(body.length),'accept-encoding':'identity'};
  const req=Object.assign(Readable.from(body.length?[body]:[]),{url:url.pathname+url.search,method:source.method(),headers,rawHeaders:[],socket:{remoteAddress:'192.0.2.7'}});
  let status=200; const responseHeaders={};
  await new Promise((resolve,reject)=>server.emit('request',req,{
    setHeader:(key,value)=>responseHeaders[key.toLowerCase()]=String(value),
    writeHead:(code,items)=>{status=code;for(const [key,value] of Object.entries(items || {})) responseHeaders[key.toLowerCase()]=String(value);},
    end:data=>{
      if(url.pathname.startsWith('/api/v2/')) api.push([url.pathname.slice(8),status]);
      route.fulfill({status,headers:responseHeaders,body:data || ''}).then(resolve,reject);
    }
  }));
}
try {
  await boot();
  browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
  await context.route('**/*',serve);
  page=await context.newPage();page.setDefaultTimeout(8500);
  page.on('pageerror',error=>errors.push(error.message));
  const session=await context.newCDPSession(page);
  await session.send('WebAuthn.enable');
  await session.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  const intro=page.locator('#callsign-intro-dialog');
  const create=page.getByRole('button',{name:'Create a passkey',exact:true});
  const check=async()=>{
    await page.waitForFunction(()=>document.getElementById('saved-account').textContent.includes('Signed in as TEST9'));
    assert.equal(await intro.isVisible(),false);
    assert.equal(await page.locator('#import-file,#import-progress,#export-progress').count(),0);
  };
  await page.goto(origin+'/');await create.waitFor();
  assert.equal(await page.locator('#join-leaderboard').isVisible(),false);
  await create.click();assert.match(await intro.innerText(),/Enter a callsign/);
  await page.fill('#intro-callsign','test9');await create.click();await check();
  await page.waitForFunction(()=>document.getElementById('open-progress').dataset.sync==='synced');
  console.log('Registered with a discoverable passkey and synced on a phone-sized window.');
  const owner=()=>exchange.private.get('SELECT save_id FROM account_callsigns WHERE call=?','TEST9')?.save_id;
  const saved=owner();
  // Use the same deterministic playback completion as the WebKit practice
  // scenarios. The packaged Mac smoke check separately plays real audio.
  await page.evaluate(async()=>{
    const {MorseAudio}=await import('/js/audio.mjs');
    MorseAudio.prototype.play=async()=>({completed:true});
  });
  if (await page.locator('#guidance-skip').isVisible()) await page.locator('#guidance-skip').click();
  else {
    if (await page.locator('#guidance-dialog').isVisible()) await page.keyboard.press('Escape');
    await page.locator('#play-signal').click();
  }
  const key=await page.evaluate(async()=>(await import('/js/progress.mjs')).STORAGE_KEY);
  await page.waitForFunction(key=>JSON.parse(localStorage[key]).profiles[0].round?.heard &&
    !document.getElementById('receiver-stage').classList.contains('is-playing'),key);
  const target=await page.evaluate(key=>JSON.parse(localStorage[key]).profiles[0].round.target,key);
  await page.locator('#answer').fill(target);
  await page.waitForFunction(key=>JSON.parse(localStorage[key]).profiles[0].stats.solved===1,key);
  const localXP=await page.evaluate(key=>JSON.parse(localStorage[key]).profiles[0].stats.xp,key);
  assert.ok(localXP>0);
  console.log('First RX answer earned',localXP,'XP locally.');
  const xp=()=>JSON.parse(exchange.private.get('SELECT profile FROM saves WHERE id=?',saved).profile).stats.xp;
  for(let i=0;i<100 && xp()!==localXP;i++) await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(xp(),localXP,'Practice did not reach the account.');
  const earned=xp();
  const shared=async visible=>{
    await page.waitForFunction(({key,visible})=>{
      const state=JSON.parse(localStorage[key]), row=state.delivery.learners[state.activeId];
      return row.listings?.TEST9?.visible===visible && state.profiles[0].leaderboard===visible &&
        !row.visibilityQueue?.length;
    },{key,visible});
    assert.equal(exchange.private.get('SELECT visible FROM score_listings WHERE call=?','TEST9').visible,+visible);
  };
  await shared(true);
  await boot();await page.reload();await check();assert.equal(owner(),saved);
  assert.equal(exchange.private.get('SELECT count(*) n FROM devices').n,1);
  await page.evaluate(()=>localStorage.clear());await page.reload();await check();
  await shared(true);
  assert.equal(exchange.private.get('SELECT count(*) n FROM devices').n,1);
  console.log('Reopened the same SQLite file, then recovered the browser journal with the original login.');
  await context.clearCookies();await page.evaluate(()=>localStorage.clear());await page.reload();
  await page.getByRole('button',{name:'Sign in with a passkey'}).click();await check();
  await shared(true);
  assert.equal(await page.locator('#list-on-leaderboard').isChecked(),true);
  assert.equal(exchange.private.get('SELECT count(*) n FROM visibility_receipts').n,1);
  assert.equal(owner(),saved);assert.equal(xp(),earned,'Re-authentication duplicated XP');
  console.log('A clean browser recovered the checked sharing box and '+earned+' XP without another visibility change.');
  if (await page.locator('#guidance-dialog').isVisible()) await page.keyboard.press('Escape');
  if (!await page.locator('#progress-dialog').isVisible()) await page.locator('#open-progress').click();
  await page.locator('#list-on-leaderboard').uncheck();await shared(false);
  await context.clearCookies();await page.evaluate(()=>localStorage.clear());await page.reload();
  await page.getByRole('button',{name:'Sign in with a passkey'}).click();await check();await shared(false);
  assert.equal(await page.locator('#list-on-leaderboard').isChecked(),false);
  assert.equal(exchange.private.get('SELECT count(*) n FROM visibility_receipts').n,2);
  console.log('An opt-out stayed hidden after signing in again with the welcome default checked.');
  await boot('empty.sqlite');await page.reload();await create.waitFor();
  assert.equal(await page.inputValue('#intro-callsign'),'TEST9');
  await create.click();await check();assert.ok(owner());assert.notEqual(owner(),saved);
  assert.equal(xpForNew(),earned);
  function xpForNew(){return JSON.parse(exchange.private.get('SELECT profile FROM saves WHERE id=?',owner()).profile).stats.xp;}
  assert.deepEqual(errors,[]);
  console.log('Registered against a fresh store with existing local practice intact.');
} catch(error) {
  if(page) console.error(await page.evaluate(async()=>{
    const {STORAGE_KEY}=await import('/js/progress.mjs');
    const state=JSON.parse(localStorage[STORAGE_KEY]),p=state.profiles[0];
    const journal=JSON.parse(state.delivery.learners[p.id]?.private || 'null');
    return {dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id),solved:p.stats.solved,xp:p.stats.xp,
      audio:document.getElementById('audio-status').textContent,toast:document.getElementById('toast').textContent,
      plays:p.round?.plays,heard:p.round?.heard,complete:p.round?.completed,seq:journal?.seq,force:journal?.force,pending:!!journal?.pending,
      status:document.getElementById('sync-status').textContent,notice:document.querySelector('dialog[open] .account-status')?.textContent};
  }).catch(()=>({})),errors.slice(-3),api.slice(-20));
  throw error;
} finally {
  await browser?.close();server?.close();exchange?.close();await rm(dir,{recursive:true,force:true});
}
