import { setupRotary, paintRotary } from './rotary.mjs';
import { practiceSpeeds } from './shared-sound.mjs';
import { PracticeContact, practicePlayback } from './qso-practice.mjs';
import { BandDecoder } from './shack-decoder.mjs';
import { sanitizeShack, slots, cost, wallet, equipment, stationValue, resalePrice, sellEquipment, equip, purchase, sellBadge, assembled, installed, receiving, minimumStation, canTransmit, frequency, validFrequency, validSignature, MAX_SIGNATURE_MS, hunt, SHACK_UNLOCK_XP, SLOW_CW_CALLING_KHZ, speedGroup, channelSpeeds, paceLabel, qslCount, QSL_XP } from './shack-model.mjs';
import { timeline, timing } from './morse.mjs';
import { decodeSending, sendingGapType } from './sending.mjs';
import { BandRadio, Receiver, hissSettings } from './shack-radio.mjs';
import { drawGear } from './shack-gear.mjs';
import { heading, air, bench, shop, logbook, activity, button, tabs, esc, paddleControls } from './shack-views.mjs';

const hissPreference = 'morse.shack.hiss';

function rhythm(text,settings) {
  const {tones}=timeline(text,settings);
  return tones.map((t,i)=>[Math.max(8,Math.round(t.duration*1000)),tones[i+1]?Math.max(0,Math.round((tones[i+1].start-t.start-t.duration)*1000)):0]);
}
function captured(edges) {
  const pairs=[];
  for (let i=0;i+1<edges.length;i+=2) pairs.push([Math.max(8,Math.round(edges[i+1].at-edges[i].at)),edges[i+2]?Math.round(edges[i+2].at-edges[i+1].at):0]);
  return pairs;
}

export class ShackUI {
  constructor(options) {
    Object.assign(this,options);
    this.tab='air'; this.slot=0; this.f=SLOW_CW_CALLING_KHZ; this.edges=[]; this.monitor=false;
    this.hiss=false; this.hissOptions=hissSettings(); this.qslVisit=0;
    this.decoder=true; this.rxDecoder=new BandDecoder(); this.decodedText="";
    this.txEdges=[]; this.txText='';
    try {
      this.hiss=localStorage.getItem(hissPreference)==='1';
      this.hissOptions=hissSettings(JSON.parse(localStorage.getItem(hissPreference+'.settings') || '{}'));
      this.decoder=localStorage.getItem('morse.shack.decoder')!=='0';
    } catch { /* Device storage is optional. */ }
    this.root.tabIndex=-1;
    this.receiver=new Receiver(()=>this.sender.settings);
    this.band=new BandRadio(this.exchange,()=>this.updateReceiver(),event=>this.receive(event));
    this.sinks=Object.fromEntries(['air','signature'].map(mode=>[mode,{
      edge:event=>this.onKey(mode,event),reset:()=>this.clearCapture(),
    }]));
    this.sinks.air.live=true;
    this.sinks.air.speeds=settings=>this.onAirSpeeds(settings);
    this.sinks.air.inputChanged=()=>this.updateRadioNote();
    // Hiss is mounted with the radio, after the static dialogs are bound.
    const outside = event => {
      const dialog=event.target;
      if (dialog.id!=='hiss-dialog' || !dialog.open) return false;
      const box=dialog.getBoundingClientRect();
      return event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom;
    };
    let backdrop;
    this.root.addEventListener('pointerdown',e=>{backdrop=outside(e) ? e.target : null;});
    this.root.addEventListener('pointercancel',()=>{backdrop=null;});
    this.root.addEventListener('click',e=>{
      if (backdrop===e.target && outside(e)) e.target.close();
      backdrop=null;
    });
    this.root.addEventListener('click',e=>{const el=e.target.closest('button[data-act]'); if(el) void this.act(el);});
    this.root.addEventListener('submit',e=>{e.preventDefault();this.submit(e.target);});
    this.root.addEventListener('close',e=>{
      if (e.target.id==='hiss-dialog') this.updateReceiver();
    },true);
    this.root.addEventListener('input',e=>{
      const input=e.target;
      if (input.matches('[data-dial]')) this.tune(Number(input.value));
      if (input.matches('[data-hiss]')) {
        this.hissOptions=hissSettings({...this.hissOptions,[input.dataset.hiss]:input.valueAsNumber});
        input.closest('.hiss-setting').querySelector('output').value=input.value+' '+input.dataset.unit;
        this.updateHiss();
      }
    });
    this.root.addEventListener('change',e=>{
      if (e.target.matches('[data-hiss]')) {
        try {localStorage.setItem(hissPreference+'.settings',JSON.stringify(this.hissOptions));} catch { /* Device storage is optional. */ }
      }
    });
    this.bindDrag();
    this.bindKnob();
    // A deep link can open before Safari allows audio. Retry on the next station gesture.
    this.root.addEventListener('click',()=>{if (this.monitor && this.receiver.audio.context?.state!=='running') this.unlockReceiver();},true);
    document.addEventListener('visibilitychange',()=>{
      this.updateReceiver();
      if (!document.hidden && this.monitor && this.receiver.audio.context?.state!=='running') this.unlockReceiver();
    });
    window.addEventListener('pagehide',()=>this.leave());
    window.addEventListener('pageshow',()=>{if (!this.root.closest('[hidden]')) this.render();});
  }
  get p() { return this.profile(); }
  get group() { return speedGroup(this.f); }
  onAirSpeeds({wpm,farnsworth,linkSpeeds}) {
    return channelSpeeds(this.group,wpm,farnsworth,linkSpeeds);
  }
  onAirWpm(preferred) { return channelSpeeds(this.group,preferred).wpm; }
  get s() { return this.p.shack ||= sanitizeShack(); }
  get call() {
    if (this.p.callsign) return this.p.callsign;
    let hash=0;
    for (const ch of this.p.id) hash=(Math.imul(31,hash)+ch.charCodeAt(0))>>>0;
    return 'CW'+hash.toString(36).toUpperCase().padStart(4,'0');
  }
  get capturing() {
    return this.start!=null || !!this.edges.length ||
      !!(this.practice && (this.txEdges.length || this.txText || this.speaking));
  }
  get transmit() { return !this.practice && assembled(this.s) && canTransmit(this.f,installed(this.s)); }
  get canListen() { return this.active && this.tab==='air' && (this.practice || receiving(this.s)) && !document.querySelector('dialog[open]:not(#hiss-dialog)'); }
  connectBand() {
    if (this.practice || this.tab!=='air' || !receiving(this.s)) { this.band.close(); return; }
    const equipped=this.s.equipped.map(slot=>slot?.id || null);
    const lifetimeXP = Math.min(this.xp(this.p), SHACK_UNLOCK_XP);
    void this.band.tune({f:this.f, call:this.call, invested:installed(this.s), equipped, lifetimeXP});
  }
  focus() { this.root.focus({preventScroll:true}); }
  message(value) {
    this.note=value;
    const el=this.root.querySelector('[data-status]');
    if(el) el.textContent=value;
  }
  cancelPracticeTurn() {
    clearTimeout(this.turnTimer);
    this.turnTimer=null;
    if (this.copyFrame!=null) cancelAnimationFrame(this.copyFrame);
    this.copyFrame=null;
    this.turnToken=null;
    if (this.speaking) this.receiver.audio.stop();
    this.speaking=false;
  }
  newContact() { return new PracticeContact(this.call,Math.random,this.s.practice); }
  savePractice(contact) {
    if (!contact.changed) return;
    this.s.practice=contact.progress(this.s.practice);
    this.persist();
  }
  setPractice(enabled) {
    // Disarm held keys and queued live edges in both directions.
    this.sender.setKeyTarget(null);
    this.clearCapture();
    this.band.close();
    this.receiver.stop();
    clearTimeout(this.beaconTimer);
    this.practice=enabled ? this.newContact() : null;
    this.hunting=false;
    this.note='';
    this.render();
    this.focus();
  }
  waitForCQ() {
    clearTimeout(this.turnTimer);
    const contact=this.practice;
    this.turnTimer=setTimeout(()=>{
      this.turnTimer=null;
      if (!contact || this.practice!==contact || this.capturing || this.txText) return;
      if (!this.canListen || document.hidden) return this.waitForCQ();
      this.playPractice(contact.cq());
    },5500);
  }
  async playPractice(text) {
    this.cancelPracticeTurn();
    const contact=this.practice;
    if (!contact || !text || !this.canListen) return;
    const token=this.turnToken={};
    const settings=practicePlayback(this.sender.settings,contact);
    this.speaking=true;
    this.decodedText='';
    this.updateReceiver();
    try {
      const result=await this.receiver.audio.play(text,settings,{onSchedule:(plan,_,clock)=>{
        let i=0;
        const show=()=>{
          if (this.turnToken!==token) return;
          const now=clock();
          while (i<plan.tones.length && plan.tones[i].start+plan.tones[i].duration<=now) {
            const tone=plan.tones[i++];
            if (plan.tones[i]?.characterIndex!==tone.characterIndex) {
              this.decodedText=plan.text.slice(0,tone.characterIndex+1).slice(-40);
              const display=this.root.querySelector('[data-face="decoded"]');
              if (display && this.decoder) display.textContent=this.decodedText;
            }
          }
          if (i<plan.tones.length) this.copyFrame=requestAnimationFrame(show);
        };
        show();
      }});
      if (this.turnToken!==token || !result.completed) return;
      this.decodedText=text.replace(/[<>]/g,'').slice(-40);
      if (contact.state==='closed') {
        this.savePractice(contact);
        this.practice=this.newContact();
      }
    } catch {
      if (this.turnToken===token) this.message('Tap the radio to enable audio, then send AGN.');
    } finally {
      if (this.turnToken===token) {
        this.cancelPracticeTurn();
        this.updateReceiver();
      }
    }
  }
  waitForReply() {
    const {wordGap}=timing(this.txTiming.wpm,this.txTiming.farnsworth);
    const contact=this.practice;
    // A full word gap must never hand over mid-sentence, even at 1 WPM spacing.
    this.turnTimer=setTimeout(()=>{
      this.finishTxCharacter();
      this.turnTimer=null;
      if (this.practice!==contact || this.start!=null || !this.txText) return;
      const delay=contact.replyDelay(this.txText);
      if (delay==null) return;
      this.turnTimer=setTimeout(()=>{
        this.turnTimer=null;
        if (this.practice!==contact || this.start!=null || !this.canListen) return;
        const reply=contact.reply(this.txText);
        this.txText=''; this.txLastUp=null;
        // A sign-off only completes a contact once its audio finishes.
        if (contact.state!=='closed') this.savePractice(contact);
        if (reply) void this.playPractice(reply);
        else this.waitForCQ();
      },delay);
    },Math.max(450,wordGap*1200));
  }
  clearCapture() {
    this.cancelPracticeTurn();
    clearTimeout(this.decodeTimer); this.txEdges=[]; this.txText=''; this.txLastUp=null;
    this.rxDecoder?.clear(); this.decodedText='';
    const output=this.root.querySelector('[data-face="decoded"]'); if (output) output.textContent='';
    this.band?.cancelKey();
    this.start=null; this.relayMark=false; this.captureOrigin=null; this.edges=[];
    const lcd=this.root.querySelector('[data-face="mode"]'); if(lcd?.textContent==='TX') lcd.textContent='RX';
  }
  leave() {
    if (!this.active) return;
    this.active=false; this.practice=null; this.sender.setShackRadio(false); this.sender.setKeyTarget(null); this.clearCapture(); this.band.close();
    clearTimeout(this.qslTimer); this.qslVisit++;
    this.receiver.stop(); this.receiver.audio.setListening(false); void this.receiver.audio.release(); clearTimeout(this.beaconTimer);
    this.monitor=false; this.signing=null; this.hunting=false; this.note='';
  }
  mount(tab) {
    if (!tabs.has(tab)) return;
    if (this.practice && tab==='air') return;
    this.practice=null;
    this.sender.setKeyTarget(null); this.clearCapture(); this.receiver.stop();
    clearTimeout(this.qslTimer); this.qslVisit++;
    this.signing=null; this.hunting=false; this.note='';
    this.tab=tab; this.render(); this.focus();
  }
  fillPanel(panel, markup) {
    this.sender.releasePaddlesIn(panel);
    panel.innerHTML=markup;
    for (const key of panel.querySelectorAll('[data-shack-paddle]')) this.sender.bindPaddle(key,key.dataset.shackPaddle);
  }
  render() {
    if (this.owner && this.owner!==this.p.id) {this.leave();this.band.returns.clear();this.f=SLOW_CW_CALLING_KHZ;this.tab='air';}
    this.pitchPreview=null;
    this.owner=this.p.id; this.active=true;
    if (this.practice && !this.s.equipped[1]?.id) {
      this.practice=null;
      this.clearCapture();
      this.receiver.stop();
    }
    this.award();
    const screen=this.tab==='air'?air(this):this.tab==='bench'?bench(this):this.tab==='shop'?shop(this):logbook(this);
    let detail='';
    if (this.tab==='air') {
      if (this.hunting) {
        const h=hunt(), won=this.s.cards['RVK-'+h.day];
        detail=`<section class="card hunt"><div class="head"><h2>Reykjavík beacon</h2><span class="tiny">${h.day} UTC</span></div>
          <p class="panel-copy">${won?'Today’s QSL is in your logbook.':'Listen on the dial for RVK followed by three digits.'}</p>
          ${won?'':`<form data-hunt><label>Beacon code <input name="pin" inputmode="numeric" maxlength="3" pattern="[0-9]{3}" required autocomplete="off"></label><button type="submit" class="btn">Check code</button></form>`}</section>`;
      }
    } else if (this.tab==='log' && this.signing) {
      detail=`<section class="card check"><h2>Sign your return QSL</h2><p class="panel-copy">Key <strong>${esc(this.call)}</strong> with your practice input.</p>${paddleControls}
        <div class="actions">${button('Save signature','save-sign')}${button('Start over','clear-sign','','textbtn')}${button('Cancel','cancel-sign','','textbtn')}</div></section>`;
    }
    this.fillPanel(this.root,heading(this)+screen+detail+'<p class="shack-status" data-status role="status"></p>');
    this.root.querySelector('[data-status]').textContent=this.note || '';
    setupRotary(this.root);
    for (const [name,field] of [['speed','wpm'],['spacing','farnsworth'],['volume','volume']]) {
      const input=this.root.querySelector('#air-'+name);
      if (!input) continue;
      input.oninput=()=> {this.root.querySelector('#air-'+name+'-output').textContent=input.value+(field==='volume'?' %':' WPM');};
      input.onchange=()=> {
        this.applySound({[field]:input.valueAsNumber},'shack');
        if (this.sender.native) this.sender.connection.configure(this.sender.settings);
        this.sender.updateActivity(); this.updateReceiver();
      };
    }
    for(const canvas of this.root.querySelectorAll('canvas[data-portrait]')) drawGear(canvas);
    if (this.tab==='air') this.connectBand();
    else this.band.close();
    this.updateReceiver();
    this.scheduleBeacon();
    if (this.tab==='log' && this.lastQslVisit!==this.qslVisit) {
      this.lastQslVisit=this.qslVisit;
      void this.checkSignatures(this.qslVisit);
    }
  }
  updateReceiver() {
    if (!this.active) return;
    let mode='';
    const modal=document.querySelector('dialog[open]');
    if (!modal) {
      if (this.signing) mode='signature';
      // The tuned radio owns local keying, including its WPM limits and
      // decoder. The station's transmit permission only gates the relay.
      else if (this.tab==='air' && !this.hunting && this.s.equipped[1]?.id) mode='air';
    }
    this.sinks.air.bug=this.s.equipped[0]?.id==='vibroplex-original';
    this.sender.setKeyTarget(this.sinks[mode] || null);
    const {source:input,keyboardPaddles}=this.sender;
    const showPaddles=input==='keyboard' && keyboardPaddles.showButtons;
    const paddles=this.root.querySelector('.shack-paddles');
    if (paddles) {
      paddles.hidden=!showPaddles;
      for (const key of paddles.children) key.disabled=!mode;
    }
    if (this.practice?.state==='quiet' && mode==='air' && !this.turnTimer && !this.speaking && !this.capturing && !this.txText && !this.txEdges.length) this.waitForCQ();
    const built=receiving(this.s);
    const listen=!!this.canListen;
    this.sender.setShackRadio(listen);
    if (listen!==this.monitor) {
      this.monitor=listen;
      this.receiver.audio.setListening(listen);
      if (listen) this.unlockReceiver();
      else { this.receiver.stop(); void this.receiver.audio.release(); this.band.heard=null; }
    }
    this.updateHiss();
    if (this.tab!=='air') return;
    const q=s=>this.root.querySelector(s), face=n=>q('[data-face="'+n+'"]');
    if (!face('frequency')) return;
    face('frequency').textContent=frequency(this.f);
    const h=hunt(), beacon=this.f===h.f, group=this.group;
    face('mode').textContent=this.practice ? this.start!=null?'TX':'RX' : !built?'LOCAL':this.relayMark && mode==='air'?'TX':'RX';
    face('pace').textContent=group ? paceLabel(group) : beacon?'Beacon signal':'Virtual 40 m';
    face('room').textContent=group ? group.name+(this.f===group.calling?' calling frequency':' open channel') : beacon?'RVK beacon':'Open frequency';
    if (this.practice) face('room').textContent='Offline practice';
    q('[data-act="hunt"]').hidden=!beacon || !!this.practice;
    this.updateRadioNote();
    const dial=q('[data-dial]'), knob=q('.knob'); dial.value=this.f;
    knob.style.setProperty('--rotation',(-135+(this.f-7020)*9)+'deg');
    knob.setAttribute('aria-valuenow',String(this.f));knob.setAttribute('aria-valuetext',frequency(this.f)+' MHz');
    const preferred=practiceSpeeds(this.p.settings,'shack');
    const speeds=this.onAirSpeeds(preferred);
    const link=q('.air-link');
    link.setAttribute('aria-pressed',String(preferred.linkSpeeds));
    link.title=preferred.linkSpeeds?'Unlink speeds':'Link speeds';
    link.querySelector('use').setAttribute('href',preferred.linkSpeeds?'#i-link':'#i-unlink');
    for (const [name,value] of [['speed',speeds.wpm],['spacing',speeds.farnsworth],['volume',this.p.settings.volume]]) {
      const input=q('#air-'+name);
      if (input.closest('[data-dragging]')) continue;
      if (name!=='volume') {
        input.min=group?.min ?? (name==='spacing' && !preferred.linkSpeeds ? 1 : 5);
        input.max=group?.max ?? 80;
      }
      input.value=value;
      paintRotary(input);
      q('#air-'+name+'-output').textContent=input.value+(name==='volume'?' %':' WPM');
    }
    face('decoded').textContent=this.decoder ? this.decodedText : '';
    this.showPitch(this.pitchPreview ?? this.sender.settings.tone);
    face('delay').parentElement.hidden=!!this.practice;
    const ms=this.band.state==='live' ? this.band.delayMs : null;
    face('delay').textContent=ms==null ? '— ms' : ms+' ms';
    face('delay').setAttribute('aria-label',ms==null?'Relay delay unavailable':'Relay round trip '+ms+' milliseconds');
    let i=0;const bars=ms==null ? 0 : Math.max(1,11-Math.floor(ms/25));
    for(const bar of q('.meter').children){bar.style.height=(4+i)+'px';bar.classList.toggle('off',i++>=bars);}
    q('[data-act="hiss"]').setAttribute('aria-pressed',String(this.hiss));
    const list=q('[data-band]'), html=activity(this);
    if (html!==this.bandHTML || list!==this.bandNode) {this.bandHTML=html;this.bandNode=list;list.innerHTML=html;}
  }
  updateRadioNote() {
    const note=this.root.querySelector('[data-face="note"]');
    if (!note) return;
    const {source:input,keyboardPaddles}=this.sender;
    const showPaddles=input==='keyboard' && keyboardPaddles.showButtons;
    const source='keyboard paddles ('+keyboardPaddles.dit+' / '+keyboardPaddles.dah+')';
    const connected=input==='midi' ? !!this.sender.midi?.port :
      (input==='paddle' || input==='vband') && this.sender.connection?.connected && this.sender.connectionStatus==='ready';
    const cable=this.root.querySelector('.station-key');
    if (cable) {
      cable.classList.toggle('disconnected',!connected);
      cable.querySelector('button').setAttribute('aria-description',connected?'Paddle connected':'No physical paddle detected');
    }
    const message=this.practice ? '' :
      !receiving(this.s) ? 'Equip an antenna to listen on air.' :
      !this.s.equipped[0]?.id ? 'Receive only · equip a Morse key to transmit.' :
      installed(this.s)<minimumStation(this.f) ? 'Receive only · upgrade your station to transmit here.' :
      this.band.state==='offline' ? 'Local sidetone · live rooms offline.' :
      this.band.state==='connecting' ? 'Connecting to the frequency…' : showPaddles ? 'Use Dot and Dash or your '+source+'.' : '';
    if (note.textContent!==message) note.textContent=message;
  }
  updateHiss() {
    this.receiver.setHiss(this.hiss && this.monitor && (!!this.practice || this.band.state==='live'),this.hissOptions);
  }
  unlockReceiver() {
    void this.receiver.unlock().then(()=>{
      if (this.monitor) this.updateHiss();
    }).catch(()=>{if (this.monitor) this.message('Tap the radio to enable receiver audio.');});
  }
  async checkSignatures(visit) {
    if (!this.active || this.tab!=='log' || this.qslVisit!==visit) return;
    const cards=this.band.pendingReturns();
    if (!cards.length) return;
    try {
      const {signatures}=await this.exchange('signatures',{cards});
      if (!this.active || this.tab!=='log' || this.qslVisit!==visit) return;
      let changed=false;
      for (const {card,f,audio} of signatures || []) {
        const receipt=this.band.returns.get(card);
        if (receipt?.f!==f || this.s.cards[card]?.f!==f || !validSignature(audio)) continue;
        receipt.received=true;
        this.s.cards[card].audio=audio;
        changed=true;
      }
      if (changed) {this.persist(); if (!this.signing) this.render();}
    } catch { /* A return card can be collected on the next check. */ }
    if (this.active && this.tab==='log' && this.qslVisit===visit && this.band.pendingReturns().length)
      this.qslTimer=setTimeout(()=>void this.checkSignatures(visit),10000);
  }
  tune(f) {
    if (!validFrequency(f) || f===this.f) return;
    this.sender.setShackRadio(false);
    this.receiver.stop();this.band.close();
    this.f=f;this.note='';
    if (this.practice) this.practice=this.newContact();
    // Keep the air target throughout a retune. Discard old input and take a
    // fresh native sequence boundary without falling back to the lesson WPM.
    if (this.sender.keyTarget===this.sinks.air) this.sender.setKeyTarget(this.sinks.air,{retune:true});
    else this.clearCapture();
    this.connectBand();
    this.updateReceiver();this.scheduleBeacon();
  }
  showPitch(tone) {
    const knob=this.root.querySelector('.pitch-knob');
    if (!knob) return;
    knob.style.setProperty('--rotation',(-135+(tone-200)*270/1800)+'deg');
    knob.setAttribute('aria-valuenow',String(tone));
    knob.setAttribute('aria-valuetext',tone+' Hz');
    this.root.querySelector('[data-face="pitch"]').textContent=tone+' Hz';
    this.root.querySelector('[data-act="pitch-step"][data-step="-50"]').disabled=tone<=200;
    this.root.querySelector('[data-act="pitch-step"][data-step="50"]').disabled=tone>=2000;
  }
  setPitch(tone) {
    const next=Math.max(200,Math.min(2000,50*Math.round(tone/50)));
    this.pitchPreview=null;
    this.showPitch(next);
    if (next===this.p.settings.tone) return;
    this.applySound({tone:next});
    if (this.sender.native) this.sender.connection.configure(this.sender.settings);
  }
  scheduleBeacon() {
    clearTimeout(this.beaconTimer);
    if (this.practice || !this.monitor || !this.canListen || this.f!==hunt().f) return;
    const play=()=>{
      const h=hunt();
      if (this.practice || !this.monitor || !this.canListen || this.f!==h.f) return;
      const audio=rhythm('RVK '+h.pin,{...this.sender.settings,wpm:10,farnsworth:10});
      this.receiver.play(audio);
      this.beaconTimer=setTimeout(play,audio.reduce((t,[d,g])=>t+d+g,0)+2500);
    };
    this.beaconTimer=setTimeout(play,300);
  }
  receive(event) {
    if (!this.active || this.practice || event.f!==this.f) return;
    if (event.type==='silence') { this.rxDecoder.clear(); this.receiver.live?.stop(); return; }
    if (event.type==='key' || event.type==='signal') {
      if (this.monitor && this.canListen) {
        if (this.decoder) {
          const {wpm,farnsworth}=this.onAirSpeeds(practiceSpeeds(this.p.settings,'shack'));
          const text=this.rxDecoder.read(event,wpm,farnsworth);
          if (text) {
            this.decodedText=text;
            const display=this.root.querySelector('[data-face="decoded"]');
            if (display) display.textContent=text;
          }
        }
        if (event.type==='key') {
          this.receiver.key(event);
          if (event.edge==='up') this.band.heard=event.peer;
        } else {
          this.band.heard=event.peer;
          this.receiver.play(event.audio,event.peer+'/'+event.stream,event.offset);
        }
      }
      return;
    }
    if (!/^[\w-]{1,80}$/.test(event.card) || !validSignature(event.audio)) return;
    if (event.type==='signature' && this.s.cards[event.card]) this.s.cards[event.card].audio=event.audio;
    else if (event.type==='contact' && /^[A-Z0-9/]{2,16}$/.test(event.call) && !this.s.cards[event.card]) {
      const before=qslCount(this.s);
      this.s.cards[event.card]={at:event.at,from:event.call,f:event.f,beacon:false,audio:event.audio};
      this.p.shack=sanitizeShack(this.s);
      this.message('Contact logged · '+event.call+(qslCount(this.s)>before ? ' · +'+QSL_XP+' coins' : ''));
    } else return;
    this.persist();if (this.tab==='log' && !this.signing) this.render();
  }
  finishTxCharacter() {
    if (!this.txEdges.length) return;
    const heard=decodeSending(this.txEdges,this.txTiming);
    this.txEdges=[];
    this.txText=(this.txText+(heard.valid ? heard.decoded : '?')).slice(this.practice ? -512 : -40);
    const display=this.root.querySelector('[data-face="decoded"]');
    this.decodedText=this.decoder ? this.txText.slice(-40) : '';
    if(display) display.textContent=this.decodedText;
  }
  onKey(mode,event) {
    if (event.down) {
      if (this.start!=null) return;
      if (mode==='air' && this.practice) {
        this.cancelPracticeTurn();
        if (this.practice.state==='closed') this.practice=this.newContact();
        const lcd=this.root.querySelector('[data-face="mode"]');
        if (lcd) lcd.textContent='TX';
      }
      if (mode==='signature' && (this.edges.length>=320 || this.captureOrigin!=null && event.at-this.captureOrigin>MAX_SIGNATURE_MS)) {
        this.message('Signature full. Save it or start over.');
        return;
      }
      this.start=event.at;
      if (mode!=='air') {
        if (!this.edges.length) this.captureOrigin=event.at;
        else if (this.captureOrigin==null) {
          const gap=Math.max(1,performance.now()-this.lastReplyUp);
          this.captureOrigin=event.at-this.edges.at(-1).at-gap;
        }
        this.edges.push({down:true,at:event.at-this.captureOrigin});
      } else {
        clearTimeout(this.decodeTimer);
        const {wpm,farnsworth=wpm}=this.sender.settings;
        if (this.txLastUp!=null) {
          const gap=sendingGapType(event.at-this.txLastUp,timing(this.txTiming.wpm,this.txTiming.farnsworth));
          if (gap!=='element') {
            this.finishTxCharacter();
            this.practice?.observeGap(event.at-this.txLastUp);
          }
          if (gap==='word' && this.txText && !this.txText.endsWith(' ')) this.txText+=' ';
        }
        if (!this.txEdges.length) {this.txOrigin=event.at;this.txTiming={wpm,farnsworth:Math.min(wpm,farnsworth)};}
        if (this.decoder || this.practice) this.txEdges.push({down:true,at:event.at-this.txOrigin});
        // A planned paddle mark can go out on key-down. Never enqueue it
        // on a locked channel, even if the station changes before key-up.
        this.relayMark=this.transmit;
        if (this.relayMark) {
          this.band.edge(true,event.at,wpm,event.duration,Math.min(wpm,farnsworth));
          const lcd=this.root.querySelector('[data-face="mode"]'); if(lcd)lcd.textContent='TX';
        }
      }
      return;
    }
    const start=this.start;this.start=null;
    if (start==null || event.at<=start || event.at-start>10000) {
      this.clearCapture();
      return;
    }
    if(mode==='air') {
      if (this.relayMark) {
        if (this.transmit) this.band.edge(false,event.at);
        else this.band.cancelKey();
        this.relayMark=false;
      }
      this.txLastUp=event.at;
      if (this.txEdges.at(-1)?.down) this.txEdges.push({down:false,at:event.at-this.txOrigin});
      this.decodeTimer=setTimeout(()=>this.finishTxCharacter(),2400/this.txTiming.wpm);
      if (this.practice) this.waitForReply();
      this.updateReceiver();return;
    }
    this.edges.push({down:false,at:event.at-this.captureOrigin});
    this.message(this.edges.length/2+' marks recorded.');
  }
  submit(form) {
    if(form.matches('[data-hunt]')) {
      const h=hunt(),id='RVK-'+h.day;
      if(!receiving(this.s) || this.f!==h.f || form.elements.pin.value!==h.pin) {this.message('Keep tuning and copy the code again.');return;}
      const before=qslCount(this.s);
      if(!this.s.cards[id]) this.s.cards[id]={beacon:true,at:Date.now(),f:this.f,from:'RVK',audio:rhythm('RVK '+h.pin,{...this.sender.settings,wpm:10,farnsworth:10})};
      this.p.shack=sanitizeShack(this.s);this.persist();this.render();
      this.message(qslCount(this.s)>before ? 'Reykjavík QSL collected · +'+QSL_XP+' coins' : 'Today’s Reykjavík QSL is already in your logbook.');
    }
  }
  move(id,slot) {
    const item=equipment(id);if(!item || !this.s.orders[id]) return;
    if (slot===null && this.s.equipped[item.slot]?.id!==id) return;
    if (!equip(this.s,slot===null?'':id,slot===null?item.slot:slot)) {this.message('Choose the matching equipment slot.');return;}
    this.persist();this.render();this.message(`${item.name} ${slot===null?'returned to Inventory.':'equipped.'}`);
  }
  async act(el) {
    const {act,id}=el.dataset;
    if (act==='details' || act==='sell-gear') {
      const item=equipment(id);
      if (!item) return;
      const dialog=document.getElementById('equipment-dialog');
      dialog.querySelector('h2').textContent=item.name;
      const owned=!!this.s.orders[id], current=this.s.equipped[item.slot]?.id;
      const price=cost(this.s,item), sale=resalePrice(this.s,id);
      const format=n=>n.toLocaleString();
      const portrait=dialog.querySelector('canvas');
      portrait.dataset.portrait=id; drawGear(portrait);
      dialog.querySelector('[data-gear-type]').textContent=slots[item.slot]+' · '+item.tier+' · '+(current===id?'Equipped':owned?'In inventory':'Shop');
      dialog.querySelector('[data-game]').textContent=item.id==='vibroplex-original'
        ? 'Hold for automatic dots and time each dash by hand.'
        : ['Key Morse with your equipped radio and antenna.','Tune the virtual 40 m band and practise contacts offline.','Pair with a radio to listen. Add a key to send.'][item.slot];
      const stats=[['List price',item.price],[owned?'Resale':'You pay',owned?sale:price],['Adds to station',stationValue(id)]];
      dialog.querySelector('[data-gear-stats]').innerHTML=stats.map(([label,n])=>
        `<div><dt>${label}</dt><dd>${format(n)} <small>coins</small></dd></div>`).join('');
      const preview={equipped:this.s.equipped.map((part,i)=>i===item.slot ? {id} : part)};
      const access=station=>{
        if (!assembled(station)) return receiving(station)?'Receive only':'Incomplete';
        const value=installed(station);
        if (canTransmit(7020,value)) return '7.020–7.050 MHz';
        if (canTransmit(7031,value)) return '7.024–7.038 MHz';
        return canTransmit(7026,value)?'7.024–7.028 MHz':'Receive only';
      };
      const total=installed(preview), next=[7026,7031,7020].map(minimumStation).find(min=>min>total);
      const missing=slots.filter((_,i)=>!preview.equipped[i]?.id).map(name=>name.toLowerCase());
      const explanation=missing.length ? 'Still needed · '+missing.join(' and ')+'.' :
        next ? format(next-total)+' more in equipped gear unlocks more frequencies.' : 'All frequencies available.';
      dialog.querySelector('[data-access]').textContent=`Transmit range · ${access(this.s)}${current===id?'':' → '+access(preview)}. ${explanation}`;
      const primary=dialog.querySelector('[data-gear-action]');
      primary.hidden=act==='sell-gear';
      primary.disabled=!owned && price>wallet(this.s,this.xp(this.p));
      primary.textContent=owned ? current===id?'Unequip':'Equip' : 'Buy · '+format(price)+' coins';
      primary.onclick=()=>{
        dialog.close();
        if (owned) this.move(id,current===id?null:item.slot);
        else void this.act({dataset:{act:'buy',id}});
      };
      const ref=dialog.querySelector('[data-reference]'); ref.hidden=!item.spec;
      if (item.spec) {
        ref.querySelector('p').textContent=item.spec;
        const reference=ref.querySelector('a');
        reference.href=item.url;
        reference.textContent=item.printablesUrl ? 'Latest guide and print files ↗' : 'View equipment reference ↗';
      }
      const printables=ref.querySelector('[data-printables]');
      printables.hidden=!item.printablesUrl;
      if (item.printablesUrl) printables.href=item.printablesUrl;
      else printables.removeAttribute('href');
      const sell=dialog.querySelector('[data-sell]'); sell.hidden=!owned;
      if (!sell.hidden) {
        sell.textContent=(act==='sell-gear'?'Confirm sale · ':'Sell · ')+format(sale)+' coins';
        sell.onclick=()=>{
          if (act!=='sell-gear' && !primary.hidden) {
            primary.hidden=true;
            sell.textContent='Confirm sale · '+format(sale)+' coins';
            return;
          }
          const next=structuredClone(this.s), previous=this.s;
          if (!sellEquipment(next,id)) return;
          this.p.shack=next;
          if (this.persist()===false) {this.p.shack=previous;return;}
          dialog.close();this.render();this.message(item.name+' sold.');
        };
      }
      dialog.showModal();this.updateReceiver();return;
    }
    if (act==='practice') {this.setPractice(!this.practice);return;}
    if (act==='decoder') {
      this.decoder=!this.decoder; this.rxDecoder.clear();
      if (!this.practice) {
        this.decodedText=this.txText='';
        clearTimeout(this.decodeTimer); this.txEdges=[]; this.txLastUp=null;
      }
      el.setAttribute('aria-pressed',String(this.decoder));
      try {localStorage.setItem('morse.shack.decoder',this.decoder?'1':'0');} catch {}
      this.updateReceiver(); return;
    }
    if (act==='tab') {this.mount(id);return;}
    if (act==='shop-radios') {this.slot=1;this.mount('shop');return;}
    if (act==='settings' || act==='profile') {
      this.sender.setKeyTarget(null); this.receiver.stop(); clearTimeout(this.beaconTimer);
      if (act==='settings') this.openInputs(); else this.openProfile();
      this.updateReceiver();
      return;
    }
    if (act==='more-sound') {
      const expanded=this.root.querySelector('#air-dials').classList.toggle('expanded');
      el.setAttribute('aria-expanded',String(expanded));
      return;
    }
    if (act==='link-speeds') {
      this.applySound({linkSpeeds:!practiceSpeeds(this.p.settings,'shack').linkSpeeds},'shack');
      this.updateReceiver();return;
    }
    if (act==='pitch-step') {this.setPitch(this.sender.settings.tone+Number(el.dataset.step));return;}
    if (act==='hiss-settings') {this.root.querySelector('#hiss-dialog').showModal();this.updateReceiver();return;}
    if (act==='hiss-done') {this.root.querySelector('#hiss-dialog').close();return;}
    if (act==='hiss') {
      this.hiss=!this.hiss;
      try { localStorage.setItem(hissPreference,this.hiss?'1':'0'); } catch { /* Keep the choice for this session. */ }
      this.updateReceiver();return;
    }
    if (act==='progress') {this.go('journey');return;}
    if (act==='category') {
      this.slot=Number(el.dataset.slot);this.render();
      this.root.querySelector('[data-act="category"][aria-current="page"]').focus({preventScroll:true});return;
    }
    if (act==='equip' || act==='unequip') {this.move(id,act==='equip'?equipment(id)?.slot:null);return;}
    if (act==='tune' || act==='step') {
      if (this.tab!=='air') this.mount('air');
      this.tune(act==='tune'?Number(el.dataset.f):this.f+Number(el.dataset.step));this.focus();return;
    }
    if (act==='buy') {
      const next=structuredClone(this.s);
      if (purchase(next,[id],Date.now(),this.xp(this.p))) {
        const previous=this.s; this.p.shack=next;
        if (this.persist()===false) {this.p.shack=previous;this.message('Purchase could not be saved. Your balance is unchanged.');return;}
        this.render();this.message('Added to Workbench inventory.');
      }
      return;
    }
    if(act==='sell') {
      if(this.badges(this.p).some(b=>b.id===id) && sellBadge(this.s,id)) {this.persist();this.render();}
      return;
    }
    if(act==='hunt' && !this.practice) {this.hunting=!this.hunting;this.render();this.root.querySelector('[data-hunt]')?.scrollIntoView({block:'nearest'});return;}
    if(act==='play' || act==='mine') {
      const c=this.s.cards[id];if(!c)return;
      try {await this.receiver.unlock();this.receiver.stop();this.receiver.play(act==='mine'?c.mine:c.audio);}
      catch {this.message('Audio could not start. Check your audio output.');}return;
    }
    if(act==='sign') {this.signing=id;this.render();this.focus();return;}
    if(act==='clear-sign') {this.clearCapture();this.message('Ready for your signature.');this.focus();return;}
    if(act==='cancel-sign') {this.signing=null;this.render();this.focus();return;}
    if(act==='save-sign') {
      const cardId=this.signing, owner=this.p.id, c=this.s.cards[cardId], audio=captured(this.edges);
      if(!c || this.start!=null || !validSignature(audio) || decodeSending(this.edges,this.sender.settings,{maxDurationMs:MAX_SIGNATURE_MS}).decoded.replaceAll(' ','')!==this.call) {
        this.message('Key your complete callsign before saving.');this.focus();return;
      }
      c.mine=audio;this.signing=null;this.persist();this.render();
      const sent=await this.band.sign(cardId,audio);
      if(this.active && this.p.id===owner) this.message(sent?'Signed QSL exchanged.':'Signature saved in your logbook. The contact is no longer on this frequency.');
    }
  }
  bindDrag() {
    const root=this.root;
    let touch=null;
    const dropZone=(x,y)=>document.elementFromPoint(x,y)?.closest('#shack-station [data-inventory],#shack-station .mount');
    root.addEventListener('pointerdown',e=>{
      const tile=e.target.closest('.portrait')?.closest('[data-gear]');
      if(e.pointerType!=='touch' || !tile) return;
      touch={pointer:e.pointerId,id:tile.dataset.gear,x:e.clientX,y:e.clientY,moved:false};
      tile.setPointerCapture(e.pointerId);
    });
    root.addEventListener('pointermove',e=>{
      if(!touch || e.pointerId!==touch.pointer) return;
      if(Math.hypot(e.clientX-touch.x,e.clientY-touch.y)<7 && !touch.moved) return;
      touch.moved=true;
      const target=dropZone(e.clientX,e.clientY);
      root.querySelectorAll('.over').forEach(el=>el.classList.remove('over'));
      if(target && (target.hasAttribute('data-inventory') || Number(target.dataset.slot)===equipment(touch.id).slot)) target.classList.add('over');
    });
    root.addEventListener('pointerup',e=>{
      if(!touch || e.pointerId!==touch.pointer) return;
      const {id,moved}=touch;touch=null;
      const target=dropZone(e.clientX,e.clientY);
      if(moved && target) this.move(id,target.matches('.mount')?Number(target.dataset.slot):null);
      root.querySelectorAll('.over').forEach(el=>el.classList.remove('over'));
    });
    root.addEventListener('pointercancel',()=>{touch=null;root.querySelectorAll('.over').forEach(el=>el.classList.remove('over'));});
    root.addEventListener('dragstart',e=>{
      const item=e.target.closest('[data-gear]');if(!item)return;
      this.dragged=item.dataset.gear;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',this.dragged);
    });
    root.addEventListener('dragover',e=>{
      const target=e.target.closest('[data-inventory],.mount');if(!target || !this.dragged)return;
      if (target.matches('.mount') && Number(target.dataset.slot)!==equipment(this.dragged)?.slot) return;
      e.preventDefault();e.dataTransfer.dropEffect='move';target.classList.add('over');
    });
    root.addEventListener('dragleave',e=>{const t=e.target.closest('.over');if(t && !t.contains(e.relatedTarget))t.classList.remove('over');});
    root.addEventListener('drop',e=>{
      e.preventDefault();const target=e.target.closest('[data-inventory],.mount');
      if(target && this.dragged) this.move(this.dragged,target.matches('.mount')?Number(target.dataset.slot):null);
      this.dragged=null;
    });
    root.addEventListener('dragend',()=>{this.dragged=null;root.querySelectorAll('.over').forEach(e=>e.classList.remove('over'));});
  }
  bindKnob() {
    let drag=null;
    this.root.addEventListener('pointerdown',e=>{
      const knob=e.target;
      if (!knob.matches('.knob') || e.button!==0 || (drag?.knob.isConnected && drag.knob.hasPointerCapture(drag.id))) return;
      const pitch=knob.matches('.pitch-knob');
      drag={knob,id:e.pointerId,x:e.clientX,pitch,start:pitch ? this.sender.settings.tone : this.f};
      knob.setPointerCapture(e.pointerId);
    });
    this.root.addEventListener('pointermove',e=>{
      if (!drag || e.pointerId!==drag.id || e.target!==drag.knob) return;
      const steps=Math.round((e.clientX-drag.x)/6);
      if (drag.pitch) {
        this.pitchPreview=Math.max(200,Math.min(2000,drag.start+50*steps));
        this.showPitch(this.pitchPreview);
      } else this.tune(Math.min(7050,Math.max(7020,drag.start+steps)));
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) this.root.addEventListener(type,e=>{
      if (!drag || e.pointerId!==drag.id || e.target!==drag.knob) return;
      const pitch=drag.pitch; drag=null;
      if (pitch) this.setPitch(type!=='pointercancel' ? this.pitchPreview ?? this.sender.settings.tone : this.sender.settings.tone);
    });
    this.root.addEventListener('keydown',e=>{
      if(!e.target.matches('.knob'))return;
      const pitch=e.target.matches('.pitch-knob'), value=pitch?this.sender.settings.tone:this.f, step=pitch?50:1;
      const next={ArrowLeft:value-step,ArrowDown:value-step,ArrowRight:value+step,ArrowUp:value+step,
        Home:Number(e.target.getAttribute('aria-valuemin')),End:Number(e.target.getAttribute('aria-valuemax'))}[e.key];
      if (next==null) return;
      e.preventDefault();
      if (pitch) this.setPitch(next); else this.tune(next);
    });
  }
}
