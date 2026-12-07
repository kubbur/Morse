(async()=>{
  const q=s=>document.querySelector(s), by=id=>document.getElementById(id);
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  async function wait(fn,message){for(let i=0;i<120;i++){if(fn())return;await delay(20);}throw Error(message);}
  const select=(id,value)=>{const e=by(id); e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));};
  const nav=v=>q('.main-nav [data-view="'+v+'"]').click();
  const go=async v=>{nav(v);await delay(35);if(by('guidance-dialog').open)by('guidance-dialog').close();};
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});
  Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});
  window.dispatchEvent(new Event('focus'));
  for (const v of ['practice','send','journey','lab','shack']) {
    await go(v);
    check(!by('view-'+v).hidden,'Failed to enter '+v);
    check(document.documentElement.scrollWidth<=innerWidth+1,v+' overflows '+innerWidth+' with '+document.documentElement.scrollWidth+' pixels');
    const header=q('.site-header'), xp=by('practice-xp');
    scrollTo(0,180);await delay(30);
    check(Math.abs(header.getBoundingClientRect().top)<1 && xp.getBoundingClientRect().height>0 &&
      xp.getBoundingClientRect().right<=innerWidth && q('.main-nav').getBoundingClientRect().bottom<=header.getBoundingClientRect().bottom+1,
      'Navigation or coins left the viewport in '+v+' at scroll position '+scrollY);
    scrollTo(0,0);
  }
  for (const theme of ['darker','black','dark']) {
    by('theme-toggle').click();
    check(document.documentElement.dataset.theme===theme,'Theme cycle missed '+theme);
    if(theme==='black')check(getComputedStyle(by('theme-toggle')).visibility==='visible' && getComputedStyle(by('nav-shack')).visibility==='hidden','Black mode must show only the selector');
  }
  await wait(()=>testBandMembers.size>0,'Equipped station did not join');
  scrollTo(0,0);
  const radio=q('.instrument').getBoundingClientRect(), pads=q('.shack-paddles').getBoundingClientRect(), band=q('.band').getBoundingClientRect();
  if(innerWidth<=700){
    check(q('.station-aerial') && q('.station-key'),'Phone has no connected gear');
    check(pads.height>=44 && radio.top>=0 && pads.top>=radio.bottom-1 && pads.bottom<=innerHeight && band.top>=pads.bottom-1,
      'Radio and playable paddles must fit together at '+innerWidth+'×'+innerHeight+'. Radio '+radio.top+'–'+radio.bottom+', paddles '+pads.top+'–'+pads.bottom+', band '+band.top);
  } else {
    check(q('.station-key [data-id=kubbur-paddle]') && q('.station-aerial [data-id="2-0"]'),'Missing equipped desk gear');
    q('.station-key [data-id=kubbur-paddle]').click();
    check(by('equipment-dialog').open && q('[data-gear-stats]').textContent.includes('TX frequencies') && by('equipment-dialog').querySelector('canvas').dataset.portrait==='kubbur-paddle','Desk gear details');
    const resale=q('[data-gear-stats] button:nth-child(2)');
    resale.click();
    check(resale.textContent.includes('Resale') && by('gear-explanation').textContent.includes('half of what you paid') &&
      !by('equipment-dialog').querySelector('[data-gear-action]').hidden,'Resale explanation started a sale');
    by('equipment-dialog').close();
  }
  const limits=by('air-speed');check(limits.min==='8' && limits.max==='12','Slow WPM limits');
  await go('lab');select('send-source','midi');by('midi-connect').click();
  await wait(()=>by('midi-device').value==='demo','MIDI input was not selected');
  async function capture(side,note){by('midi-'+side).click();await delay(25);testMidi(note,true);testMidi(note,false);check(by('midi-'+side).textContent.includes(String(note)),'Mapping '+side);}
  await capture('dit',51);await capture('dah',60);
  await go('send');select('send-level','4');if(!by('tx-skip-playback').checked)by('tx-skip-playback').click();
  document.dispatchEvent(new Event('visibilitychange'));await wait(()=>by('nav-shack').title==='0 on air','Presence did not observe an empty Shack');
  by('tx-difficulty').focus();const focus=document.activeElement;
  testMidi(51,true);
  testMidi(51,false);
  await wait(()=>by('send-decoded').textContent.includes('E'),'Configured MIDI did not key TX');
  // Keep a second note held while the presence notification arrives.
  testMidi(51,true);
  testBandMembers.add('second-client');window.testArrivals=1;document.dispatchEvent(new Event('visibilitychange'));
  await wait(()=>by('nav-shack').classList.contains('arrival'),'First arrival did not pulse');
  check(document.activeElement===focus && !by('view-send').hidden,'Presence stole focus');
  testMidi(51,false);await delay(230);
  const recent=by('send-decoded').textContent;await delay(100);check(recent===by('send-decoded').textContent,'MIDI continued after release');
  window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('online'));
  await wait(()=>by('nav-shack').classList.contains('occupied'),'Reconnect did not restore presence');
  check(!by('nav-shack').classList.contains('arrival'),'Reconnect replayed the cue');
  await go('shack');q('[data-act=settings]').click();await capture('dit',64);
  q('[data-close=shack-input-dialog]').click();await delay(50);
  testMidi(64,true);testMidi(64,false);
  await wait(()=>q('[data-face=decoded]').textContent.endsWith('E'),'Shared MIDI remap did not decode on the radio');
  await go('lab');check(by('midi-dit').textContent.includes('64'),'MIDI remap was lost on return to Settings');
  window.testComplete=true;
})().catch(e=>window.testFailure=e.message);
