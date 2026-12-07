import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_ORIGIN, appDocument } from '../src/policy.mjs';
import { root } from '../scripts/stage.mjs';
import { targetFor } from '../scripts/desktop-packages.mjs';
import { macIdentity } from '../src/updates.mjs';

const {version} = JSON.parse(await readFile(join(root,'package.json')));
const {name} = macIdentity(version);
const mac = process.platform === 'darwin';
const executable = process.env.MORSE_DESKTOP_EXECUTABLE || join(root,'build/packages',name+'-'+process.platform+'-'+process.arch,
  mac ? join(name+'.app/Contents/MacOS',name) : targetFor(version,process.platform).executable);
const temporary = await mkdtemp(join(tmpdir(), 'morse-desktop-smoke-'));
const output = process.env.MORSE_DESKTOP_TEST_CONTAINER==='1' ? join(temporary,'results') : join(root, 'build/test-results'); await mkdir(output, { recursive: true });
const checks = [], errors=[];
const checked=message=>{checks.push(message); console.log('PASS '+message);};
let child, browser, processLog;
async function launch() {
  const args = ['--morse-isolated', '--disable-gpu', '--disable-background-networking',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${join(temporary,'profile')}`];
  // Only the disposable, network-isolated Debian test container restricts user namespaces.
  if (process.platform==='linux' && process.env.MORSE_DESKTOP_TEST_CONTAINER==='1') args.push('--no-sandbox');
  child = spawn(executable, args, { stdio: ['ignore','pipe','pipe'],
    env: {...process.env, XDG_CONFIG_HOME:join(temporary,'config'), XDG_CACHE_HOME:join(temporary,'cache')},
  });
  processLog='';
  let endpoint, startError;
  const capture = chunk => {
    processLog = (processLog + chunk).slice(-20000);
    endpoint ||= /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\da-f-]+)/i.exec(processLog)?.[1];
  };
  child.stdout.on('data', capture); child.stderr.on('data', capture);
  child.once('error', error => { startError = error; });
  const deadline = Date.now() + 45000;
  let ready = false;
  while (Date.now() < deadline && !ready) {
    if (startError) throw startError;
    if (child.exitCode !== null || child.signalCode) throw Error(`Morse exited during launch (${child.signalCode || child.exitCode}). ${processLog.slice(-1200)}`);
    if (process.platform==='win32' && !ready) {
      // GUI executables on Windows may not have a console for Chromium's announcement.
      const file=await readFile(join(temporary,'profile','DevToolsActivePort'),'utf8').catch(()=>null);
      const match=file?.match(/^(\d+)\r?\n(\/devtools\/browser\/[\da-f-]+)/i);
      if (match) endpoint='ws://127.0.0.1:'+match[1]+match[2];
    }
    if (endpoint) {
      const url = new URL(endpoint);
      const response = await fetch(`http://${url.host}/json/list`, { signal: AbortSignal.timeout(1500) }).catch(() => null);
      if (response?.ok) ready = (await response.json()).some(t => appDocument(t.url) && t.type === 'page');
    }
    if (!ready) await delay(100);
  }
  if (!ready) throw Error(`Morse did not open the practice window. Debugger announced: ${!!endpoint}. ${processLog.slice(-1200)}`);
  // Electron publishes Chromium's debugger endpoint after launch. Its first
  // empty frame is replaced when the bundled trainer commits navigation.
  browser = await chromium.connectOverCDP(endpoint, {timeout:15000});
  const page = browser.contexts()[0].pages().find(p => appDocument(p.url()));
  assert.ok(page, 'Bundled practice page is available');
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.locator('#play-signal').waitFor();
  return page;
}
async function stop() {
  if (child && child.exitCode === null && !child.signalCode && child.pid) {
    const ended = once(child,'exit');
    const timer = setTimeout(() => child?.kill('SIGKILL'), 10000);
    try {
      if (process.platform==='win32' && browser) {
        // SIGTERM force-kills a Windows process. Close its window for a real save and quit.
        const page=browser.contexts()[0].pages().find(p=>appDocument(p.url()));
        await page.evaluate(()=>{ setTimeout(()=>window.close(),0); });
      } else child.kill('SIGTERM');
      const [code, signal] = await ended;
      assert.equal(signal, null, 'Morse must quit through its normal lifecycle. '+processLog.slice(-2000));
      assert.equal(code, 0);
    } finally { clearTimeout(timer); }
  }
  await browser?.close(); browser = null; child = null;
}
const saved=page=>page.evaluate(()=>{const data=JSON.parse(window.morseMac.loadSave(null).raw);return data.profiles.find(p=>p.id===data.activeId);});
try {
  let page=await launch();
  assert.equal(await page.evaluate(()=>morseMac.buildChannel),version.includes('-dev.')?'dev':'stable');
  assert.equal(await page.evaluate(()=>morseMac.platform),process.platform);
  await page.locator('#skip-callsign').click();
  if(await page.locator('#guidance-dialog').isVisible()) await page.keyboard.press('Escape');
  assert.equal((await saved(page)).stats.xp,0);
  assert.deepEqual(await page.evaluate(()=>[typeof require,typeof process,isSecureContext]),['undefined','undefined',true]);
  checked('fresh isolated offline profile and sandboxed practice window');
  await page.locator('#play-signal').click();
  await page.waitForFunction(()=>JSON.parse(morseMac.loadSave(null).raw).profiles[0].round.heard);
  await page.locator('#answer').fill((await saved(page)).round.target);
  await page.waitForFunction(()=>JSON.parse(morseMac.loadSave(null).raw).profiles[0].stats.solved===1);
  await page.locator('#open-progress').click();
  await page.locator('#progress-dialog').waitFor();
  assert.equal(await page.locator('#private-sync').evaluate(section => section.hidden), true);
  checked('bundled listening lesson and local result write without a network connection');
  assert.equal(await page.locator('#export-progress,#import-file,#import-progress').count(),0);
  await page.keyboard.press('Escape');
  const beforeRestart=await saved(page);
  assert.ok(beforeRestart.stats.xp>0);
  await page.screenshot({ path: join(output, 'desktop-practice.png'), fullPage: true });
  await stop(); page = await launch();
  assert.equal((await saved(page)).stats.xp,beforeRestart.stats.xp);
  assert.equal((await saved(page)).id,beforeRestart.id);
  assert.equal((await saved(page)).settings.tone,beforeRestart.settings.tone);
  checked('save and sound preferences survive a full application quit and restart');
  await page.locator('.main-nav [data-view="send"]').click();
  assert.equal(await page.locator('#send-connect').isVisible(),false);
  assert.ok(await page.locator('#sender #send-setup').isVisible());
  assert.deepEqual(await page.locator('#send-setup input').evaluateAll(nodes=>nodes.map(n=>n.id)),['send-wpm','send-farnsworth','send-pitch','send-volume']);
  const link=page.locator('#send-setup').getByRole('button',{name:'Link speeds',exact:true});
  assert.equal(await link.getAttribute('aria-pressed'),'true');
  await link.click();
  assert.equal(await link.getAttribute('aria-pressed'),'false');
  await link.press('Enter');
  assert.equal(await link.getAttribute('aria-pressed'),'true');
  await page.locator('#send-pitch').focus(); await page.keyboard.press('ArrowRight');
  assert.equal((await saved(page)).settings.tone,beforeRestart.settings.tone+50);
  await page.locator('.main-nav [data-view="practice"]').click();
  assert.equal(await page.locator('#rx-tone').inputValue(),String(beforeRestart.settings.tone+50));
  assert.equal(await page.locator('#send-pitch').isVisible(),false);
  assert.equal(await page.locator('.main-nav [data-view="practice"]').innerText(),'RX');
  assert.equal(await page.locator('.main-nav [data-view="send"]').innerText(),'TX');
  await page.locator('.main-nav [data-view="lab"]').click();
  await page.locator('#lab-curve').selectOption('exponential');
  assert.equal((await saved(page)).settings.curve,'exponential');
  if (mac) {
    const helper=await page.evaluate(()=>morseMac.paddle('status'));
    assert.equal(helper.error,undefined);
    assert.equal(await page.locator('#send-source').inputValue(),'paddle');
  } else {
    assert.equal(await page.evaluate(()=>typeof morseMac.paddle),'undefined');
    assert.equal(await page.locator('#send-source option[value=paddle],#native-hardware').count(),0);
    await page.locator('#mac-updates').waitFor();
    assert.equal(await page.locator('#update-auto').isDisabled(),true);
    assert.equal(await page.locator('#update-check').isDisabled(),true);
    assert.match(await page.locator('#update-status').innerText(),/disabled in this test session/);
    assert.match(await page.locator('#mac-version').innerText(),new RegExp(version.replaceAll('.','\\.')));
    assert.equal(await page.locator('#send-source').inputValue(),'keyboard');
    checked('keyboard default and no unsupported Mac controls');
  }
  await page.locator('#send-source').selectOption('vband');
  assert.match(await page.locator('#send-connection').innerText(),/Left Control sends dit.*Right Control sends dah/);
  assert.equal(await page.locator('#native-start').isVisible(),false);
  await stop(); page=await launch();
  await page.locator('.main-nav [data-view="lab"]').click();
  assert.equal(await page.locator('#send-source').inputValue(),'vband');
  if (mac) {
    await page.locator('#send-source').selectOption('paddle');
    assert.equal(await page.locator('#native-start').isVisible(),true);
    checked('calibration is available for the audio converter');
  }
  checked('adapter selection survives quit and relaunch');
  await page.locator('#send-source').selectOption('keyboard');
  await page.locator('#paddle-dot-key').fill('j');
  await page.locator('#paddle-dash-key').fill('k');
  await page.locator('#paddle-bindings button').click();
  await page.locator('#show-paddle-buttons').uncheck();
  await page.locator('#send-pause').press('End');
  await page.locator('#send-pause').press('Home');
  await stop(); page=await launch();
  await page.locator('.main-nav [data-view="lab"]').click();
  assert.equal(await page.locator('#paddle-dot-key').inputValue(),'J');
  assert.equal(await page.locator('#paddle-dash-key').inputValue(),'K');
  assert.equal(await page.locator('#send-continue-mode').count(),0);
  assert.equal(await page.locator('#send-pause').inputValue(),'0.5');
  await page.locator('.main-nav [data-view="send"]').click();
  assert.equal(await page.locator('#send-key-controls').isVisible(),false);
  await page.locator('#send-listen').click();
  await page.waitForFunction(()=>document.getElementById('send-target-label').textContent==='SEND');
  await page.keyboard.down('j');await page.waitForTimeout(15);await page.keyboard.up('j');
  await page.locator('#send-capture[data-result="good"]').waitFor();
  checked('custom paddle keys, hidden buttons and sending pace survive relaunch and grade keyboard input');
  const before = page.url();
  await page.evaluate(() => window.open('https://example.org/'));
  await page.waitForTimeout(200); assert.equal(page.context().pages().filter(p=>p.url().startsWith(APP_ORIGIN)).length, 1); assert.equal(page.url(), before);
  const foreign = await page.evaluate(async () => { try { await fetch('https://example.org/'); return 'allowed'; } catch { return 'blocked'; } });
  assert.equal(foreign, 'blocked');
  checked('foreign fetch and pop-up navigation blocked');
  const oldLearner=await saved(page);
  await page.locator('#open-progress').click();
  await page.locator('#start-fresh-mac').click();
  await page.locator('#cancel-fresh-mac').click();
  assert.equal((await saved(page)).id,oldLearner.id);
  await page.locator('#start-fresh-mac').click();
  await page.locator('#confirm-fresh-mac').click();
  await page.locator('#callsign-intro-dialog[open]').waitFor();
  const fresh=await saved(page);
  assert.notEqual(fresh.id,oldLearner.id);
  assert.equal(fresh.stats.xp,0);
  assert.equal(fresh.settings.courseLevel,1);
  assert.equal(fresh.sending.level,1);
  assert.equal(fresh.callsign,'');
  await stop(); page=await launch();
  assert.equal((await saved(page)).id,fresh.id);
  assert.equal((await saved(page)).stats.xp,0);
  checked('confirmed local fresh start reopens welcome and survives a full quit and relaunch');
  assert.deepEqual(errors, []);
  await writeFile(join(output, 'smoke.json'), JSON.stringify({ platform: process.platform, architecture: process.arch, executable, checkedAt: new Date().toISOString(), checks, rendererErrors: errors, note: process.env.MORSE_DESKTOP_TEST_CONTAINER ? 'Linux desktop under Xvfb; no-sandbox is a test-only container launch flag. Physical macOS and Apple signing acceptance were not tested here.' : 'Isolated packaged UI; hardware and permission grants were not exercised.' }, null, 2) + '\n');
  console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
} finally {
  await stop();
  await rm(temporary,{recursive:true,force:true});
}
