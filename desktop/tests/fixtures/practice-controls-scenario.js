(async () => {
  const by=id=>document.getElementById(id), q=s=>document.querySelector(s);
  const check=(condition,message)=>{if (!condition) throw Error(message);};
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const profile=()=>{const state=testState();return state.profiles.find(p=>p.id===state.activeId);};
  const change=(el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
  const nav=async view=>{
    q('.main-nav [data-view="'+view+'"]').click();await delay(40);
    if(by('guidance-dialog').open)by('guidance-dialog').close();await delay(20);
  };
  const rect=node=>node.getBoundingClientRect();
  function checkSpeedLink(id) {
    const button=by(id+'-link-speeds'), icon=rect(button);
    const a=button.previousElementSibling, b=button.nextElementSibling;
    const left=rect(a), right=rect(b);
    check(icon.width>=44 && icon.height>=44 && Math.abs(icon.left+icon.right-left.right-right.left)<2 &&
      Math.abs(icon.top+icon.bottom-left.top-left.bottom)<2, id+' link is not centered between the speed cards');
    check(rect(a.querySelector('.rotary')).right<icon.left && rect(b.querySelector('.rotary')).left>icon.right,
      id+' link covers a speed dial');
  }
  const pointer=(node,type,x,y,id)=>node.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,button:0,pointerType:'touch',pointerId:id,clientX:x,clientY:y}));
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});
  Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});
  window.dispatchEvent(new Event('focus'));
  await nav('practice');
  checkSpeedLink('rx');
  await nav('journey');
  await document.fonts.ready;
  const progressLayout=()=>[...document.querySelectorAll('.progress-overview, #stats-grid > *, #stats-grid article > *, .progress-practice-actions button')].map(node=>{
    const {left,top,width,height}=rect(node);
    return [left,top,width,height];
  });
  const listening=JSON.stringify(progressLayout());
  for (const mode of ['send','listen']) {
    by('progress-'+mode).click();
    await delay(30);
    check(by('progress-'+mode).getAttribute('aria-pressed')==='true','Progress mode did not switch to '+mode);
    if (innerWidth===568 && mode==='send') check(by('stats-grid').textContent.includes('511 of 808'),'Missing tracked first attempts in TX progress');
    check(JSON.stringify(progressLayout())===listening,'Progress cards or practice buttons moved on switching to '+mode);
  }
  check(!by('practice-weak').disabled,'Needs a weak sound for the focus exercise');
  by('practice-weak').click();await delay(40);
  check(by('guidance-dialog').open,'Missing focus introduction');
  by('guidance-continue').click();await delay(40);
  check(by('focus-practice').contains(by('practice-workspace')),'Missing focus listening field');
  by('return-course').click();await delay(50);
  check(by('practice-workspace').nextElementSibling===q('.rx-dials') && rect(q('.rx-dials')).top>=rect(by('practice-workspace')).bottom-1,'RX dials moved above the field on return');
  if (by('guidance-dialog').open) by('guidance-dialog').close();
  await delay(40);
  const rxFrame=rect(q('.receiver')), xp=by('practice-xp');
  const rxTitle=by('receiver-heading'), rxSize=getComputedStyle(rxTitle).fontSize, rxInset=rect(rxTitle).left;
  if(innerWidth<=760) {
    document.body.classList.add('practice-keyboard');
    check(rect(xp).height>0 && Math.abs(rect(q('main')).top-rect(q('.site-header')).bottom)<2,'Keyboard hides coins or covers the practice workspace');
    document.body.classList.remove('practice-keyboard');
  }
  check(!xp.hidden && xp.nextElementSibling===by('open-progress'),'RX coins beside Saved progress');
  change(by('rx-level'),'32');
  if(by('guidance-dialog').open)by('guidance-dialog').close();
  check(profile().settings.courseLevel===32 && by('lab-course-level').value==='32','Direct RX level selection');
  const target=profile().round.target;
  by('copy-pace').click();
  check(by('timing-dialog').open && !by('view-practice').hidden,'Timing dialog over the exercise');
  change(by('lab-timing-mode'),'fixed');
  by('timing-dialog').querySelector('[data-close]').click();await delay(50);
  check(profile().round.target===target && profile().settings.timingMode==='fixed','Timing changed the target or failed to save');
  by('hint-button').click();by('reveal-button').click();
  by('answer').dispatchEvent(new Event('input',{bubbles:true}));
  await delay(1050);
  check(profile().round.answerRevealed && by('revealed-target').textContent===target && !by('revealed-answer').hidden,'Revealed answer did not stay on screen');
  by('revealed-continue').click();
  check(!profile().round.answerRevealed && by('revealed-answer').hidden,'Continue did not start another round');
  check(rect(q('.rx-dials')).top>=rect(by('practice-workspace')).bottom-1,'RX knobs above exercise');
  const rxStage=rect(by('receiver-stage')), weight=getComputedStyle(rxTitle).fontWeight;
  const {timeline}=await import('./js/morse.mjs');
  function checkPattern(button,text) {
    const pattern=by(button.getAttribute('aria-controls'));
    const marks=[...pattern.querySelectorAll('.morse-symbol')];
    check(button.getAttribute('aria-expanded')==='true' && button.textContent==='Hide help' && rect(button).width,
      button.id+' should stay available while showing help');
    check(marks.map(mark=>mark.dataset.symbol).join('')===timeline(text).tones.map(tone=>tone.symbol).join('') &&
      marks.every(mark=>rect(mark).width && getComputedStyle(mark).visibility==='visible'),button.id+' missing or incorrect signal');
  }
  const rxHelp=by('show-morse'), rxTarget=profile().round.target, preference=profile().settings.visualSupport;
  if (rxHelp.getAttribute('aria-expanded')==='true') rxHelp.click();
  check(rxHelp.textContent==='Show help' && by('live-morse').hidden && !by('morse-placeholder').textContent,
    'Listening-only RX should show the help control without a placeholder row');
  rxHelp.click();checkPattern(rxHelp,rxTarget);
  check(by('revealed-answer').hidden && !profile().round.answerRevealed,'RX pattern revealed the answer');
  rxHelp.click();
  check(by('morse-symbols').hidden && profile().round.visualUsed && profile().settings.visualSupport===preference,
    'Hiding help reset assistance or changed the visual preference');
  rxHelp.click();
  by('answer').blur();
  await nav('send');await nav('practice');
  checkPattern(rxHelp,rxTarget);
  by('answer').blur();
  const rxPicker=rect(by('choose-lesson'));
  check(rect(by('learn-letters')).right<=rxPicker.left && rxPicker.width>0,'RX link must precede the course picker');
  await nav('send');
  const txFrame=rect(by('sender'));
  checkSpeedLink('send');
  const txStage=rect(by('send-exercise'));
  const txPicker=rect(by('tx-course-picker'));
  check(rect(q('.paddle-guide')).right<=txPicker.left && ['left','top','width','height'].every(k=>Math.abs(txPicker[k]-rxPicker[k])<2),
    'Course pickers moved at '+innerWidth+' · '+JSON.stringify([rxPicker,txPicker]));
  check(getComputedStyle(by('send-stage-title')).fontWeight===weight,'RX and TX title weights differ');
  check(['left','top','width','height'].every(k=>Math.abs(txStage[k]-rxStage[k])<2),
    'Exercise shifted between RX and TX at '+innerWidth+' · '+JSON.stringify([rxStage,txStage]));
  change(by('send-level'),'132'); // Displayed level 210, 2 · familiar pairs.
  if (!by('tx-skip-playback').checked) by('tx-skip-playback').click();
  check(by('send-stage-title').textContent==='2 · familiar pairs' && !by('send-instruction').textContent &&
    !rect(by('send-instruction')).height && by('send-target').textContent.length===2,'TX still reserves a lesson description');
  check(Math.abs(rect(by('send-exercise')).height-rxStage.height)<2,'TX pairs changed the exercise height at '+innerWidth);
  const txHelp=by('send-help'), txTarget=by('send-target').textContent;
  txHelp.click();checkPattern(txHelp,txTarget);
  check(Math.abs(rect(by('send-exercise')).height-rxStage.height)<2,'TX help changed the exercise height at '+innerWidth);
  txHelp.click();
  check(by('send-pattern').hidden && txHelp.textContent==='Show help' && by('send-target').textContent===txTarget,
    'TX could not hide the pattern and keep the exercise');
  by('tx-skip-playback').click();
  check(by('send-level-path').children.length===10 && by('send-progress-meter').children.length>1,'Missing TX progress path');
  by('send-mastery-info').click();
  check(by('send-mastery-dialog').open && by('send-progress-rule').textContent,'Sending requirements unavailable');
  by('send-mastery-dialog').querySelector('[data-close]').click();await delay(25);

  check(!xp.hidden && ['left','top','width'].every(key=>Math.abs(txFrame[key]-rxFrame[key])<2),'Practice frames differ');
  check(getComputedStyle(by('send-stage-title')).fontSize===rxSize && Math.abs(rect(by('send-stage-title')).left-rxInset)<2,'Practice title size or inset differs');
  by('tx-course-picker').click();check(by('tx-courses-dialog').open && !by('activity-dialog').open,'TX opened RX activity picker');
  change(by('tx-picker-level'),'154');by('tx-picker-done').click();
  check(by('send-level').value==='154' && profile().sending.level===154,'TX picker level diverged from main level');
  check(rect(by('send-stage-title')).width>Math.min(160,txFrame.width*.5),'TX level title was squeezed');
  const volume=by('send-volume'), knob=volume.closest('.rotary'), initial=volume.valueAsNumber;
  const mouse=(el,type,x)=>el.dispatchEvent(new PointerEvent(type,{pointerId:84,bubbles:true,button:0,pointerType:'mouse',clientX:x,clientY:100}));
  mouse(knob,'pointerdown',50);mouse(knob,'pointermove',-750);mouse(document.body,'pointerup',-750);
  check(profile().settings.volume===0 && by('rx-volume').value==='0','Mouse release outside the card lost volume');
  change(volume,initial);
  const range=by('send-wpm'), dial=range.closest('.rotary'), start=range.valueAsNumber;
  check(rect(dial.nextElementSibling).top>=rect(dial).bottom-1,'Practice step buttons must be beneath the dial');
  function drag(x,y,type='pointerup') {
    pointer(dial,'pointerdown',60,100,8);pointer(dial,'pointermove',60+x,100+y,8);pointer(dial,type,60+x,100+y,8);
  }
  drag(0,0);drag(4,38);check(range.valueAsNumber===start,'Tap or vertical scroll changed WPM');
  drag(18,1);check(range.valueAsNumber===start+1 && profile().settings.sendWpm===start+1,'Short horizontal drag should add one WPM');
  drag(34,1,'pointercancel');check(range.valueAsNumber===start+1 && profile().settings.sendWpm===start+1,'Cancelled drag changed WPM');
  dial.nextElementSibling.firstElementChild.click();check(range.valueAsNumber===start,'Minus step did not restore WPM');
  scrollTo(0,document.body.scrollHeight);
  by('theme-toggle').click();by('theme-toggle').click();
  const escape=by('theme-toggle'), box=rect(escape);
  check(box.top>=0 && box.bottom<=innerHeight && document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)?.closest('#theme-toggle')===escape,'Black theme selector out of reach');
  by('tx-course-picker').click();await delay(30);
  check(by('tx-courses-dialog').contains(escape),'Open dialog trapped the Black theme selector');
  escape.click();by('tx-courses-dialog').close();await delay(30);
  check(document.documentElement.dataset.theme==='dark' && by('send-level').value==='154','Exiting Black lost the TX exercise');
  await nav('lab');change(by('send-source'),'keyboard');
  check(!by('practice-sound'),'Duplicate sound panel in Settings');
  const shackSpeed=profile().settings.shackWpm;
  await nav('practice');change(by('rx-speed'),26);
  check(by('rx-speed').value==='26' && range.valueAsNumber===start && profile().settings.shackWpm===shackSpeed,
    'Editing one mode changed a different speed');
  await nav('lab');
  if(!by('show-paddle-buttons').checked)by('show-paddle-buttons').click();
  await nav('send');change(by('send-level'),'110');
  if(!by('tx-skip-playback').checked)by('tx-skip-playback').click();
  const dash=by('send-dah'), dot=by('send-dit');
  const padStyle=button=>['backgroundColor','color','minHeight','borderRadius','fontSize','fontWeight'].map(key=>getComputedStyle(button)[key]).join('|');
  const txPadStyle=padStyle(dot);
  dash.scrollIntoView({block:'center'});await delay(40);
  dash.setPointerCapture=()=>{}; // The WebKit fixture has no physical pointer.
  const a=rect(dash), b=rect(dot), x=a.left+a.width/2, y=a.top+a.height/2, dx=b.left+b.width/2;
  pointer(dash,'pointerdown',x,y,9);pointer(dash,'pointermove',dx,y,9);
  check(dot.hasAttribute('data-held') && !dash.hasAttribute('data-held'),'Slide did not transfer to Dot');
  pointer(dash,'pointermove',x,y,9);pointer(dash,'pointerup',x,y,9);
  for(let i=0;i<100 && !by('send-decoded').textContent.includes('K');i++) await delay(30);
  check(by('send-decoded').textContent.includes('K') && !dash.hasAttribute('data-held'),'Single-finger dash-dot-dash did not produce K');
  pointer(dash,'pointerdown',x,y,10);pointer(dash,'pointercancel',x,y,10);
  check(!dash.hasAttribute('data-held') && !dot.hasAttribute('data-held'),'Cancelled touch left a paddle down');
  await nav('shack');
  check(txPadStyle===padStyle(q('[data-shack-paddle=dit]')),'TX and Shack paddles have different styles');
  const pitch=rect(q('.pitch-knob')), speed=rect(by('air-speed').closest('.rotary'));
  check(Math.abs(pitch.width-speed.width)<1 && Math.abs(pitch.height-speed.height)<1,'On air knobs differ in size');
  check(rect(by('air-speed').closest('.rotary').nextElementSibling).top>=speed.bottom-1,'Radio speed buttons must sit below the knob');
  const more=q('[data-act=more-sound]');
  if (rect(more).width) more.click();
  const link=q('.air-link');
  if (link.getAttribute('aria-pressed')==='true') link.click();
  change(by('air-speed'),12);change(by('air-spacing'),9);change(by('air-volume'),42);
  check(profile().settings.shackFarnsworth===9 && profile().settings.shackWpm===12 && profile().settings.wpm===26 && by('rx-volume').value==='42','Radio sound controls lost independent speeds or shared volume');
  if (rect(more).width) more.click();
  q('[data-act=hiss-settings]').click();
  check(q('[data-shack-paddle=dit]').disabled,'An open receiver adjustment accepted key input');
  const hiss=by('hiss-level');hiss.value=31;hiss.dispatchEvent(new Event('input',{bubbles:true}));change(hiss,31);
  const dialog=by('hiss-dialog');
  pointer(hiss,'pointerdown',100,100,11);
  dialog.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:1,clientY:1}));
  check(dialog.open,'A drag starting inside dismissed the dialog');
  pointer(dialog,'pointerdown',1,1,12);
  dialog.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:1,clientY:1}));
  check(!dialog.open,'Clicking the backdrop left Radio hiss open');
  q('[data-act=hiss-settings]').click();q('[data-act=hiss-done]').click();
  check(JSON.parse(localStorage.getItem('morse.shack.hiss.settings')).level===31,'Hiss preference was lost');
  q('[data-act=tab][data-id=shop]').click();
  const merchant=q('.shopkeeper img');await merchant.decode();
  const greeting=()=>q('.shopkeeper p').textContent;
  const firstGreeting=greeting();
  check(merchant.naturalWidth>0 && firstGreeting.length>2,'Missing shopkeeper or key pitch');
  const bug='vibroplex-original', buy=q('[data-act=buy][data-id="'+bug+'"]');
  const walletBefore=xp.textContent;
  buy.click();
  check(greeting()===firstGreeting,'Buying a key changed the greeting mid-visit');
  check(profile().shack.orders[bug] && xp.textContent!==walletBefore,'Bug purchase failed to update wallet');
  q('[data-act=tab][data-id=bench]').click();
  q('[data-act=equip][data-id="'+bug+'"]').click();
  check(profile().shack.equipped[0].id===bug,'Bug did not equip');
  q('[data-act=tab][data-id=shop]').click();
  check(greeting()!==firstGreeting,'Returning from Workbench repeated the key greeting');
  const category=slot=>q('[data-act=category][data-slot="'+slot+'"]').click();
  const previous=[greeting()];
  for (const slot of [1,2,0,1,2,1]) {
    const before=greeting();
    category(slot);
    check(greeting()!==before && greeting()!==previous[slot],'Repeated shop greeting for category '+slot);
    previous[slot]=greeting();
  }
  const radio=q('.catalog [data-act=details]');
  check(radio.querySelector('canvas') && radio.querySelector('.inspect'),'Missing radio artwork or inspection');
  const detail=by('equipment-dialog'), tip=by('gear-explanation'), beforeStats=JSON.stringify(profile().shack);
  radio.click();check(detail.open,'Shop item did not open its capabilities');
  const stats=[...detail.querySelectorAll('[data-gear-stats] button')];
  check(stats.length===3 && tip.hidden && stats[2].textContent.includes('TX frequencies') && stats[2].textContent.includes('MHz'),
    'Missing equipment stat buttons or TX frequency preview');
  for(const stat of stats) {
    check(stat.scrollWidth<=stat.clientWidth+1 && rect(stat).height>=44 && detail.scrollWidth<=detail.clientWidth+1,
      'Clipped equipment stat at '+innerWidth+' · '+stat.textContent);
    stat.querySelector('strong').click();
    check(!tip.hidden && tip.textContent && stat.getAttribute('aria-expanded')==='true' &&
      stats.filter(el=>el.getAttribute('aria-expanded')==='true').length===1,'Equipment explanation did not switch');
  }
  check(tip.textContent.includes('other players'),'TX explanation did not describe multiplayer access');
  stats[2].click();
  check(tip.hidden && stats[2].getAttribute('aria-expanded')==='false','Equipment explanation did not close');
  stats[0].click();detail.close();
  q('.catalog [data-act=details][data-id="1-4"]').click();
  check(tip.hidden && !tip.textContent && q('[data-gear-stats] button:nth-child(2)').textContent.includes('You pay'),
    'Shop reused the previous explanation or price label');
  check(JSON.stringify(profile().shack)===beforeStats,'Explaining a stat changed the station');
  detail.close();
  q('[data-act=tab][data-id=log]').click();
  check(q('.contact-guide').textContent.includes('90 seconds') && q('.log-help').textContent.includes('7.026'),'Missing worked two-way contact');
  window.testComplete=true;
})().catch(error=>window.testFailure=error.message);
