(async()=>{
  const get=id=>document.getElementById(id);
  const tab=name=>document.querySelector(`.main-nav [data-view="${name}"]`).click();
  const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
  const expect=(condition,message)=>{ if (!condition) throw Error(message); };
  const wait=async(check,message)=>{ for(let i=0;i<140;i++){if(check()) return;await tick();} throw Error([message,get('send-feedback').textContent,get('pair-message').textContent,get('progress-message').textContent,testRequests.join(',')].join(' · ')); };
  const change=(id,value)=>{
    const node=get(id); node.value=String(value);
    node.dispatchEvent(new Event('input',{bubbles:true})); node.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const current=()=>{const state=testState();return state.profiles.find(p=>p.id===state.activeId);};
  if(get('callsign-intro-dialog').open) get('skip-callsign').click();
  if(get('guidance-dialog').open) get('guidance-close').click();
  expect(document.querySelector('.main-nav button').textContent==='RX','Listen tab title');
  get('copy-pace').click(); await tick();
  expect(get('timing-dialog').open && !get('view-practice').hidden && document.activeElement===get('lab-timing-mode'),'Response timing opens over RX');
  get('timing-dialog').querySelector('[data-close]').click(); await tick();
  expect(get('settings-timing').contains(get('lab-timing-mode')),'Timing control returns to Settings');
  const keys=[...document.querySelectorAll('[data-setting]')].map(n=>n.dataset.setting);
  expect(keys.filter((k,i)=>keys.indexOf(k)!==i).every(k=>['wpm','farnsworth','linkSpeeds','tone','volume'].includes(k)),'Duplicate settings controls');
  expect(get('view-lab').contains(get('send-source')) && get('view-lab').contains(get('send-keyer')), 'Input settings placement');
  expect(!get('view-lab').contains(get('send-setup')) && !get('view-lab').querySelector('[data-view="practice"]'),'Settings still shows quick controls or forced return');
  expect(get('view-lab').textContent.includes('Listening preferences') && !get('view-lab').contains(get('lab-lesson')),'Listening preferences and activity separation');
  expect(document.querySelector('label[for=lab-goal]').textContent==='Daily goal for RX and TX','Goal scope');
  if (fixture.mode === 'browser') {
    const old = current().settings.courseLevel;
    tab('practice');
    if (get('guidance-dialog').open) get('guidance-close').click();
    get('choose-lesson').click();
    expect(get('activity-dialog').open && !get('view-practice').hidden && get('listen-activity').value === 'guided', 'Choose activity without leaving Listen');
    change('listen-activity','koch'); change('lab-koch',4);
    expect(!get('koch-control').hidden && get('activity-alphabet').hidden && current().settings.kochCount===4, 'Koch exercise controls');
    change('listen-activity','custom'); change('lab-lesson','numbers'); change('lab-level',2);
    expect(current().settings.lesson==='numbers' && current().settings.level===2 && !get('activity-format').hidden, 'Two-digit custom exercise');
    expect(!get('guidance-dialog').open && get('listen-activity').querySelector('[value=endless]').disabled, 'Activity dialog opened extra guidance or unlocked Endless too soon');
    change('listen-activity','guided');
    expect(current().settings.courseLevel===old && !get('course-level-control').hidden, 'Return to guided checkpoint');
    get('activity-dialog').querySelector('.button.primary').click();
    if (get('guidance-dialog').open) get('guidance-close').click();
    tab('lab');
  }
  expect(!get('sound-choice').hidden,'Legacy timing choice missing');
  const mac=fixture.mode.startsWith('mac');
  if(mac) {
    expect(get('mac-updates').previousElementSibling.contains(get('lab-title')) && get('mac-updates').nextElementSibling.contains(get('input-settings')), 'Updates bar directly above Input');
    expect(get('update-notes-text').textContent==='Local release notes' && !get('update-auto').checked,'Installed release notes and update opt-in');
    get('update-check').click();
    await wait(()=>!get('morse-update').hidden,'Update available notice');
    get('morse-update').click();
    expect(get('update-notes').open && get('update-notes-text').textContent.includes('<em>') && !get('update-notes-text').children.length,'Release notes presentation');
    get('update-auto').click(); expect(get('update-auto').checked,'Automatic update choice');
    get('update-install').click(); expect(window.testInstallRequested,'Install action');
    expect(get('mac-updates').contains(get('update-channel')) && get('update-channel').querySelector('input:checked').value==='stable','Stable channel beside installed version');
    get('update-channel').querySelector('input[value="dev"]').click();
    await wait(()=>get('update-status').textContent.includes('2.0.1-dev.10'),'Dev build in the Updates bar');
    get('update-channel').querySelector('input[value="stable"]').click();
    await wait(()=>get('update-install').hidden,'Return to Stable updates');
  } else expect(!get('mac-updates'),'Mac updater in browser');
  if(mac) await wait(()=>get('sound-choices').textContent.includes('Use Paddle'),'Native migration unavailable');
  const button=Array.from(get('sound-choices').children).find(b=>b.textContent.startsWith(mac?'Use Paddle':'Use Send'));
  button.click(); await tick();
  expect(current().settings.wpm===(mac?33:24) && !current().previousTiming,'Selected old sound did not persist');
  expect(get('sound-choice').hidden,'Resolved migration visible');
  if(mac) expect(current().settings.tone===750 && current().settings.volume===38,'Paddle sound conversion');
  change('send-source','vband'); await tick();
  expect(get('send-connection').textContent.includes('Right Control sends dah'),'Adapter mapping');
  if(mac) expect(get('view-lab').contains(get('native-start')) && get('native-start').hidden,'Calibration visible for USB');
  change('send-source','paddle');
  if(mac) {
    expect(!get('native-start').hidden && !get('native-target') && !get('native-targets'),'Converter or typing controls');
    window.testPaddleReady();
    expect(!get('native-write').checked && !get('native-write').disabled,'External typing must start off');
    get('native-write').click(); await wait(()=>get('native-write').checked && !get('native-write').disabled,'Enable external typing');
    get('native-write').click(); await wait(()=>!get('native-write').checked && !get('native-write').disabled,'Stop external typing');
  }
  tab('send'); const quick=get('send-setup'); expect(quick.tagName==='SECTION' && !quick.hidden,'Input and speed stays open');
  expect(!get('send-next') && get('send-decoded').textContent==='' && !get('send-marks'),'Redundant capture controls');
  expect([...quick.querySelectorAll('input,select')].map(n=>n.id).join(',')==='send-wpm,send-farnsworth,send-pitch,send-volume','Unexpected practice dial');
  expect(get('send-pitch').step==='50' && get('send-pitch').type==='range','Pitch control');
  const linked=(id,on)=>{
    const button=get(id+'-link-speeds');
    return button.matches('button[aria-label="Link speeds"]') && button.getAttribute('aria-pressed')===String(on) &&
      button.querySelector('use').getAttribute('href')===(on?'#i-link':'#i-unlink');
  };
  const original=current().settings;
  if (!original.linkSpeeds) get('send-link-speeds').click();
  expect(linked('send',true) && linked('rx',false),'TX link changed RX or Settings');
  change('send-wpm',27);
  expect(get('rx-spacing').valueAsNumber===original.farnsworth && current().sending.settings.farnsworth===27,'TX link changed the RX spacing');
  change('send-farnsworth',21);
  expect(get('send-wpm').value==='21' && current().settings.wpm===original.wpm,'Spacing dial did not drive just the TX speed');
  get('send-link-speeds').click();
  expect(linked('send',false) && get('send-farnsworth').min==='1','TX did not unlink');
  change('send-wpm',52);change('send-farnsworth',42);change('send-pitch',1150);change('send-volume',64);
  expect(get('send-farnsworth').max==='80','Fixed spacing range');
  expect(quick.querySelector('[data-value="volume"]').textContent==='64','Volume readout');
  change('send-wpm',32);
  expect(current().settings.sendFarnsworth===42 && get('send-farnsworth').value==='42' && get('send-speed-hint').textContent.includes('42'),'Spacing moved with sending speed');
  change('send-wpm',52);
  expect(get('send-farnsworth').value==='42' && current().sending.settings.farnsworth===42,'Restored spacing preference');
  change('send-wpm',32);
  tab('practice');
  expect(get('view-send').contains(quick) && get('rx-tone').value==='1150','Listening did not use the sending controls');
  const oldListenSpeed = current().settings.wpm;
  expect(get('rx-speed').valueAsNumber===oldListenSpeed && oldListenSpeed===original.wpm,'Sending changed RX speed');
  tab('lab');
  expect(!get('practice-sound') && !get('summary-tone') && !get('send-speed-label'),'Duplicate sound controls or readouts');
  tab('practice'); change('rx-speed',36);
  expect(get('rx-speed').value==='36' && current().settings.wpm===36,'RX did not save the dial speed');
  tab('lab');change('lab-curve','exponential'); change('lab-rise',8); change('lab-fall',11);
  expect(current().settings.shackWpm===original.wpm,'RX changed the Shack speed');
  tab('send');
  expect(get('send-wpm').value==='32' && get('send-farnsworth').value==='42' && linked('send',false),'Sending lost dial preferences');
  change('send-farnsworth',19);
  expect(current().settings.sendFarnsworth===19 && get('rx-speed').value==='36' && linked('rx',false),'TX changed RX');
  tab('lab');
  expect(current().settings.curve==='exponential' && current().sending.settings.wpm===32,'Listening changed TX');
  if(mac) await wait(()=>{const n=testSound();return n?.pitch===1150 && n.volume===64 && n.curve===2 && n.rise===8 && n.fall===11 && n.wpm===32 && n.farnsworth===19;},'Helper missed TX timing or shared sound');
  get('reset-audio').click();
  expect(current().settings.tone===1150 && current().settings.wpm===36 && current().sending.settings.wpm===32 && current().settings.shackWpm===original.wpm && current().settings.curve==='smooth','Envelope reset changed speeds');
  tab('journey');
  if(fixture.mode==='mac-local') expect(get('leaderboard-message').textContent==='Offline practice' && !testRequests.includes('scores/leaderboard'),'Live leaderboard claimed locally');
  else {
    await wait(()=>testRequests.includes('scores/leaderboard'),'Public ranking read');
    await wait(()=>document.querySelector('[data-badge="first"] .badge-rate')?.textContent==='32.7% of players earned this' &&
      document.querySelector('[data-badge="send-first"] .badge-rate')?.textContent==='0.0% of players earned this','Missing RX or TX earn rate');
    if(fixture.mode==='mac-staging') expect(get('leaderboard-title').textContent==='Local test leaderboard','Test board source missing');
    if(fixture.mode==='mac-dev') expect(get('leaderboard-title').textContent==='Dev leaderboard','Dev board source missing');
  }
  expect(get('copying-styles').textContent.includes('No answers recorded') && !get('copying-styles').textContent.includes('Ready'),'Copying status');
  get('progress-send').click();
  expect(get('listen-progress-panels').hidden && !get('send-progress-panels').hidden && get('stats-grid').textContent.includes('FIRST-ATTEMPT ACCURACY') && get('stats-grid').querySelectorAll('article').length===3 && get('stats-grid').querySelector('button[data-view="shack"]'), 'Sending dashboard metrics');
  expect(get('send-badge-grid').children.length>=get('badge-grid').children.length && get('send-weak-characters').textContent.includes('No recent'), 'Sending badges and weak sounds');
  get('progress-listen').click();
  expect(!get('listen-progress-panels').hidden && get('send-progress-panels').hidden && get('stats-grid').textContent.includes('FIRST-LISTEN'), 'Listening dashboard metrics');
  expect(!get('journey-recovery'),'Duplicate progress dialog button');
  get('open-progress').click();
  expect(!get('station-empty') && !get('saved-learner'),'Multiple learner controls');
  expect(!get('export-progress') && !get('import-file') && !get('earlier-saves'),'Progress file transfer still available');
  expect(current().stats.xp===70 && testState().profiles.length===2,'Earlier learners were lost');
  expect(get('storage-note').textContent.includes(mac?'this Mac':'this browser'),'Wrong storage description');
  expect(get('station-recovery').disabled,'Recovery enabled while unlinked');
  expect(!get('open-progress').dataset.sync && !get('delete-all-data').hidden,'Unlinked save controls');
  get('delete-all-data').click();
  expect(!get('delete-data-confirmation').hidden && document.activeElement===get('cancel-delete-data'),'Missing delete confirmation');
  get('cancel-delete-data').click();
  expect(get('delete-data-confirmation').hidden && !testRequests.includes('private/erase'),'Cancel deleted progress');
  expect(!testRequests.includes('private/start'),'Setup implicitly linked');
  get('reset-progress').click();
  expect(get('confirm-reset-progress').textContent==='Reset listening levels','Listening reset label');
  get('confirm-reset-progress').click(); await tick();
  expect(current().settings.courseLevel===1 && current().sending.level===9 && current().stats.xp===70,'Reset changed other progress');
  expect(testState().profiles.length===2 && testState().profiles[1].stats.xp===11,'Earlier save changed');
  if(get('guidance-dialog').open) get('guidance-close').click();
  get('open-progress').click();
  if(['mac-local','mac-website'].includes(fixture.mode)) {
    expect(get('pair-devices').hidden && get('station-recovery').disabled && get('private-sync').hidden,'Local-build recovery instructions');
  } else {
    expect(get('pair-devices').textContent==='Enable private sync','Initial private link action');
    get('pair-devices').click();
    await wait(()=>!get('station-recovery').disabled,'Link did not enable code generation');
    await wait(()=>!get('recovery-later').hidden && document.activeElement===get('recovery-heading'),'Missing recovery prompt');
    expect(!testRequests.includes('private/recovery-code'),'Enabling sync rotated the code before confirmation');
    await wait(()=>get('open-progress').dataset.sync==='synced','Confirmed private backup did not light up');
    expect(get('pair-offer').hidden && get('pair-devices').textContent==='Pair another device','Private sync opened an invitation');
    if (fixture.mode === 'mac-dev') {
      get('pair-devices').click();
      await wait(()=>!get('pair-offer').hidden,'Dev pairing link missing');
      expect(get('pair-link').value === 'https://morse-dev.kubbur.digital/#pair=' + 'i'.repeat(43),'Wrong Dev pairing hostname');
    }
    get('station-recovery').click();
    await wait(()=>!get('recovery-issued').hidden && get('recovery-output').textContent.length===32,'Missing code');
    expect(testRequests.includes('private/recovery-code'),'Wrong recovery path');
    const createURL=URL.createObjectURL, clickLink=HTMLAnchorElement.prototype.click;
    let codeName, codeFile;
    try {
      URL.createObjectURL=blob=>{codeFile=blob;return createURL.call(URL,blob);};
      HTMLAnchorElement.prototype.click=function(){codeName=this.download;};
      get('download-recovery').click();
    } finally { URL.createObjectURL=createURL; HTMLAnchorElement.prototype.click=clickLink; }
    const call=current().callsign?.replaceAll('/','-') || 'no-callsign';
    expect(codeName.startsWith((fixture.mode==='mac-dev'?'Morse-Dev':'Morse')+'-recovery-'+call+'-') &&
      /\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ\.txt$/.test(codeName) && codeFile.type.startsWith('text/plain') &&
      (await codeFile.text()).split('\n').includes(get('recovery-output').textContent),'Recovery text file or name was incorrect');
    Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
    window.dispatchEvent(new Event('offline'));
    expect(get('open-progress').dataset.sync==='pending' && get('open-progress').getAttribute('aria-label').includes('not synced'),'Offline saved-progress indicator');
    delete navigator.onLine;
    window.dispatchEvent(new Event('online'));
    await wait(()=>get('open-progress').dataset.sync==='synced','Reconnect did not restore the synced light');
    get('delete-all-data').click(); get('confirm-delete-data').click();
    await wait(()=>get('delete-data-message').textContent.includes('unavailable'),'Failed online deletion was not reported at the confirmation');
    expect(current().stats.xp===70 && get('progress-dialog').open,'Failed deletion discarded local progress');
    get('cancel-delete-data').click();
    get('progress-dialog').querySelector('[data-close]').click(); await tick();
    expect(get('recovery-issued').hidden && !get('recovery-output').textContent,'Code retained after close');
  }
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  // An offscreen WebView is hidden to WebKit. Exercise foreground Send with
  // that one lifecycle signal and its display clock supplied by the fixture.
  Object.defineProperty(document,'hidden',{configurable:true,value:false});
  window.dispatchEvent(new Event('focus'));
  const {MorseAudio}=await import('/js/audio.mjs');
  const {KeyTone}=await import('/js/send-ui.mjs');
  const heard=[];
  MorseAudio.prototype.play=async text=>{heard.push(text);return {completed:true};};
  KeyTone.prototype.set=async()=>{};
  change('send-source','straight'); tab('send');
  const prompt=get('send-exercise');
  function promptFits(state) {
    const box=prompt.getBoundingClientRect(), css=getComputedStyle(prompt);
    expect(prompt.scrollHeight===prompt.clientHeight && prompt.scrollWidth===prompt.clientWidth, 'Inner prompt scrollbar '+state);
    for (const id of ['send-target-label','send-target','send-pattern','send-context','send-listen','send-help']) {
      const el=get(id); if (el.hidden) continue;
      const rect=el.getBoundingClientRect();
      expect(rect.top>=box.top+prompt.clientTop+parseFloat(css.paddingTop)-1 && rect.bottom<=box.top+prompt.clientTop+prompt.clientHeight-parseFloat(css.paddingBottom)+1
        && rect.left>=box.left+prompt.clientLeft+parseFloat(css.paddingLeft)-1 && rect.right<=box.left+prompt.clientLeft+prompt.clientWidth-parseFloat(css.paddingRight)+1,
        id+' extends outside the padded prompt '+state);
    }
  }
  change('send-level',29);
  await document.fonts?.ready;
  expect(get('send-target').textContent==='R' && !get('send-pattern').hidden && get('send-listen').textContent.includes('Hear signal'),'Guided R prompt');
  promptFits('for R');
  change('send-level',208);
  prompt.style.maxWidth='240px';
  promptFits('with both reply controls');
  get('send-help').click();
  expect(get('send-target').textContent==='NAME ANNA' && !get('send-context').hidden && !get('send-pattern').hidden,'Revealed reply with context');
  promptFits('with a wrapped reply and its pattern');
  get('send-help').click();
  expect(get('send-target').textContent!=='NAME ANNA' && get('send-pattern').hidden && !get('send-pattern').hasAttribute('aria-label'),
    'Hiding help left the reply visible');
  prompt.style.removeProperty('max-width');
  change('send-pause',1);
  change('send-level',4); change('send-wpm',30);change('send-farnsworth',30);
  if (document.hidden || document.querySelector('dialog[open]') || get('send-listen').disabled) {
    throw Error('Send fixture state: '+JSON.stringify({visibility:document.visibilityState,hidden:document.hidden,
      dialogs:[...document.querySelectorAll('dialog[open]')].map(n=>n.id),disabled:get('send-listen').disabled}));
  }
  // Let the view change and any native dialog focus restoration finish before
  // measuring practice. Start where the player has scrolled to see their sending.
  await tick(); await tick();
  window.scrollTo(0,Math.max(0,get('send-capture').getBoundingClientRect().top+scrollY-160));
  await tick();
  const positions = () => ['send-capture','send-feedback','send-metrics'].map(id => {
    const r=get(id).getBoundingClientRect();
    return [Math.round(r.top),Math.round(r.top+scrollY),Math.round(r.height)];
  });
  const above = () => ['send-title','sender','send-instruction','send-exercise','send-target','send-pattern','send-listen','send-input-status'].map(id=>{
    const r=get(id).getBoundingClientRect(); return [id,Math.round(r.top+scrollY),Math.round(r.height)];
  });
  const initialAbove = JSON.stringify(above());
  const initialPositions=JSON.stringify(positions());
  const stable=where=>expect(JSON.stringify(positions())===initialPositions,'Send layout moved '+where+' '+initialPositions+' '+JSON.stringify(positions())+' '+initialAbove+' '+JSON.stringify(above()));
  get('send-listen').click();
  await wait(()=>heard.length && get('send-feedback').textContent.includes('pause'),'Hear EE');
  stable('after playback');
  function key(down,time) {
    const event=new KeyboardEvent(down?'keydown':'keyup',{bubbles:true,cancelable:true,code:'Space',key:' '});
    Object.defineProperty(event,'timeStamp',{value:time}); document.body.dispatchEvent(event);
  }
  // At 30 WPM EE has two 40 ms marks with 120 ms between them.
  await wait(()=>get('send-trace').querySelector('.trace-next'),'Guided first target');
  key(true,2000);
  await wait(()=>get('send-trace').querySelector('.trace-aim') && get('send-trace').querySelector('.trace-gate') && get('send-hit').hidden,'Held key guide before release');
  key(false,2040);
  await wait(()=>get('send-hit').textContent==='Perfect' && !get('send-hit').hidden,'Precise first release');
  expect(get('send-trace').querySelector('.trace-sent.trace-perfect') && get('send-trace').querySelector('.trace-gap'),'Persistent star and letter gap guide');
  key(true,2180); key(false,2220);
  expect(get('send-decoded').textContent==='EE','Decoded first transmission: '+get('send-decoded').textContent);
  await wait(()=>document.querySelectorAll('#send-trace .trace-sent').length===2,'Timed marks at width '+get('send-trace').clientWidth);
  const targets=get('send-trace').querySelectorAll('.trace-target'), sent=get('send-trace').querySelectorAll('.trace-sent');
  expect(targets.length===2 && sent[0].style.left===targets[0].style.left && sent[0].style.width===targets[0].style.width,'Target and capture scale');
  expect([...targets].every(el=>el.dataset.hit==='match') && get('send-hit').textContent.includes('2 in a row'),'Consecutive marks did not light their targets');
  expect(!sent[1].classList.contains('trace-perfect') && get('send-hit').textContent.includes('On time'),'Broad lesson tolerance incorrectly awarded a perfect hit');
  expect(parseFloat(sent[1].style.left)>parseFloat(targets[1].style.left) && get('send-trace').textContent.includes('20 ms late'),'Late letter gap');
  stable('during input');
  await wait(()=>get('send-feedback').textContent.includes('Correct'),'Grade actual edges');
  stable('when graded');
  expect(!get('send-next'),'Next exercise appeared after grading');
  const captureCleared=()=>!get('send-decoded').textContent && get('send-hit').hidden && !get('send-capture').querySelector('.trace-sent,.trace-burst,.send-fireworks');
  await wait(()=>heard.length===2 && captureCleared(),'Automatic next must clear the previous answer');
  stable('on automatic advance');
  key(true,6000);key(false,6120);
  await wait(()=>get('send-feedback').textContent.includes('Try again.'),'Missed exercise retry');
  await wait(()=>get('send-trace').querySelector('.trace-sent.trace-inspect') && get('send-trace').querySelector('.trace-target'),'Retry needs visual feedback before continuing');
  const reviewStart=performance.now();
  await wait(()=>heard.length===3 && heard[2]===heard[1] && captureCleared(),'Automatic retry must clear the previous trace');
  expect(performance.now()-reviewStart>=1850,'Error review was too short');
  stable('after a retry');
  if (fixture.mode==='browser') {
    function sendEE(start) { key(true,start); key(false,start+40); key(true,start+160); key(false,start+200); }
    const beforeXP=current().stats.xp;
    sendEE(8000);
    await wait(()=>get('send-hit').dataset.finish==='perfect','Perfect match should appear after last release');
    expect(heard.length===3 && current().stats.xp===beforeXP,'A live match advanced playback or awarded coins early');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) expect(get('send-capture').querySelector('.send-fireworks'),'Final release missed the fireworks');
    stable('during the completion fireworks');
    await wait(()=>get('send-capture').dataset.result==='good','Grade the retry');
    document.body.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'e',code:'KeyE'}));
    document.body.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:'e',code:'KeyE'}));
    await wait(()=>heard.length===4 && captureCleared(),'E cleared the answer and advanced');
    sendEE(10000);
    await wait(()=>current().sending.pendingLevel===229,'Queued silent pair recall');
    await wait(()=>current().sending.level===229 && heard.length===4 && get('send-target').textContent==='EE','Timed mode starts silent pair recall without playback');
    expect(!get('send-next') && !current().sending.pendingLevel && !get('send-decoded').textContent,'Completed level boundary');
  }
  change('send-level',8); await tick();
  expect(get('send-trace').hidden && get('send-hit').hidden && !get('send-decoded').textContent,'Blind exercise revealed its target or showed an empty dash');
  if (mac) {
    Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});
    change('send-source','paddle'); testPaddleReady(); await tick(); testPaddleElement(0,0);
    await wait(()=>get('send-input-status').textContent.includes('Paddle ready'),'Native paddle status');
    await tick();
    get('send-listen').click();
    await wait(()=>get('send-feedback').textContent.includes('then pause'),'Native playback completed');
    const box = node => {
      const r=node.getBoundingClientRect();
      return [Math.round(r.top),Math.round(r.height),Math.round(r.width)];
    };
    const panel = () => JSON.stringify(['send-capture','send-decoded','send-feedback'].map(id=>box(get(id))));
    const empty = panel();
    expect(!get('send-decoded').textContent && get('send-decoded').offsetHeight>0,'Empty decoded line lost its reserved space');
    testPaddleElement(0,0);
    let graph;
    for (const [start,end,text] of [[1000,1040,'E'],[1080,1200,'A'],[1240,1280,'R']]) {
      testPaddleElement(1,start);testPaddleElement(2,end);
      await wait(()=>get('send-decoded').textContent===text && !get('send-trace').hidden,'Native decoded '+text);
      expect(get('send-hit').hidden && !get('send-trace').querySelector('.trace-target,.trace-gate,.trace-gap,.trace-burst,.trace-perfect'),'Blind paddle input revealed the answer');
      expect(panel()===empty,'White letter resized panel or shifted feedback for '+text);
      const plot=JSON.stringify(box(get('send-trace').querySelector('.trace-plot')).slice(0,2));
      if (graph) expect(plot===graph,'White letter shifted the graph for '+text);
      graph=plot;
    }
    get('send-retry').click(); await tick();
    expect(!get('send-decoded').textContent && panel()===empty,'Clearing the white R resized the panel');
  }
  get('send-help').click();
  await wait(()=>!get('send-trace').hidden && get('send-trace').querySelector('.trace-target'),'Revealed pattern timing guide');
  if (mac) {
    change('send-level',29); change('send-wpm',25); change('send-farnsworth',5); change('send-pause',0.8);
    await tick(); get('send-listen').click();
    await wait(()=>get('send-feedback').textContent.includes('then pause'),'Hear the guided R at 25/5');
    const priorXP = current().stats.xp, plays = heard.length;
    testPaddleElement(0,3000);
    for (const [down,up] of [[3100,3148],[3196,3340],[3388,3436]]) { testPaddleElement(1,down);testPaddleElement(2,up); }
    expect(!get('send-hit').dataset.finish,'Buffered native stream celebrated before its neutral watermark');
    testPaddleElement(0,3490);
    await wait(()=>get('send-hit').dataset.finish==='clean','Neutral native release missed the complete R');
    expect(current().stats.xp===priorXP && heard.length===plays,'Paddle match graded or played the next prompt early');
    testPaddleElement(0,4235);
    expect(current().stats.xp===priorXP,'Ignored the selected 800 ms pause');
    testPaddleElement(0,4236);
    await wait(()=>heard.length===plays+1 && captureCleared() && current().stats.xp===priorXP+10,'Full R should advance once at the selected pause, even with 5 WPM spacing');
  }
  if (fixture.mode==='mac-dev') {
    change('send-level',43);change('send-wpm',10);change('send-farnsworth',10);
    await tick(); get('send-listen').click();
    await wait(()=>get('send-feedback').textContent.includes('then pause'),'Level 43 native listening prompt');
    expect(get('send-progress-rule').textContent.includes('240–564 ms'),'Incorrect displayed 10 WPM letter window');
    const {timeline}=await import('/js/morse.mjs');
    const tones=timeline(heard.at(-1),{wpm:10,farnsworth:10}).tones;
    const clean=current().sending.clean;
    let shift=0,end=5000,previous=0;
    testPaddleElement(0,5000);
    for (const tone of tones) {
      const start=Math.round(tone.start*1000);
      if (start-previous===360) shift+=135;
      previous=Math.round((tone.start+tone.duration)*1000);
      end=5100+previous+shift;
      testPaddleElement(1,5100+start+shift);testPaddleElement(2,end);
    }
    expect(shift===135,'The native exercise must contain one 495 ms letter gap');
    testPaddleElement(0,end+1);testPaddleElement(0,end+850);
    await wait(()=>current().sending.clean===clean+1,'495 ms letter gap did not earn clean progress from the Mac paddle');
  }
  tab('journey');
  expect(get('recent-sessions').textContent.includes('Send') && get('send-badge-grid').querySelector('[data-badge="send-first"].earned'),'Sending session or badge missing from Progress');
  get('open-progress').click();
  change('learner-callsign','TEST1');
  const sharing = get('list-on-leaderboard');
  if (sharing.checked) sharing.click();
  get('save-callsign').click();
  await wait(()=>current().callsign==='TEST1' && !current().leaderboard,'Saved callsign');
  const xpBeforeSharing = current().stats.xp;
  sharing.click();
  expect(current().leaderboard && testState().delivery.learners[current().id].scores.length===0,'Checkbox must enable future results immediately without queuing old coins');
  get('progress-dialog').querySelector('[data-close]').click();
  if (fixture.mode !== 'mac-local') {
    get('refresh-leaderboard').click();
    await wait(()=>get('leaderboard-me').textContent.includes('30 leaderboard coins') && get('leaderboard-me').textContent.includes(xpBeforeSharing.toLocaleString()+' available coins'),'Could not compare public and total coins');
  }
  window.testComplete=true;
})().catch(error=>{window.testFailure=error.message;});
