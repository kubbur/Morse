import { bindMidi } from './midi-paddles.mjs';
import { practiceSpeeds } from './shared-sound.mjs';
import { SendingCoursePicker } from './sending-course-picker.mjs';
import { MorseAudio } from './audio.mjs';
import { timing, timeline, rampGain } from './morse.mjs';
import { SENDING_LEVELS, SENDING_CHAPTERS, activeSendingStage, currentSendingRun, lessonsInChapter, sendingLevelLabel, sendingStage, sendingExercise, sendingTokens } from './sending-course.mjs';
import { DEFAULT_SENDING_SETTINGS, MAX_CAPTURE_EDGES, decodeSending, gradeSending, timingTolerance, letterGapWindow, wordGapWindow, lessonCaptureLimit, matchesSendingTarget, sendingMastery, recordSending, advanceSending, sanitizeSendingSettings } from './sending.mjs';
import { BuiltInPaddle, NativeSidetone } from './native-paddle.mjs';
import { VBandKeys, loadInput, saveInput } from './vband.mjs';
import { keyLabel, loadKeyboardPaddles, paddleCharacter, saveKeyboardPaddles } from './keyboard-paddles.mjs';
import { BugKeyer, PaddleKeyer, PaddleConnection } from './paddle.mjs';
import { PaddleSidetone } from './paddle-control.mjs';
import { ScreenWake } from './screen-wake.mjs';
import { RewardEffects } from './rewards.mjs';
import { sendingTrace, SendingTraceView } from './send-trace.mjs';

const $ = id => document.getElementById(id);
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const completed = s => Object.entries(s.records).filter(([id,r]) => Number(id)>0 && r.mastered).length;
const paddleBasics = [
  'Tap the dot contact once to send E. The keyer sets the length; holding the contact repeats dots.',
  'Tap the dash contact once to send T. The keyer makes the dash three times as long as a dot.',
  'Send the shown letter with the dot or dash contact.',
  'Tap the dot contact twice with a character gap between taps. A short gap would join them into I.',
  'Tap the dash contact twice with a character gap between taps.',
  'Change between the contacts. Keep the character gaps even.',
  'Leave a word gap at each space. Word gaps are longer than character gaps.',
];
const badgeLessons = new Map(SENDING_CHAPTERS.map(c => {
  const lessons = lessonsInChapter(c);
  // Silent recall is spread across the picker but still has its own collective badge.
  return [c, lessons.length ? lessons : Array.from({length: c.end - c.start + 1}, (_, i) => c.start + i)];
}));
export const sendingBadges = s => SENDING_CHAPTERS.filter(c => badgeLessons.get(c).every(id => s.records[id]?.mastered));

// The release point of a hand-keyed note is unknown at attack. Schedule
// short linear segments so a release can interrupt any of the three curves.
function scheduleRamp(param, at, duration, amplitude, curve, release) {
  const segments = curve === 'linear' ? 1 : 24;
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    param.linearRampToValueAtTime(amplitude * rampGain(release ? 1 - t : t, curve), at + t * duration);
  }
}

export class KeyTone {
  async warm() {
    if (this.down || this.context?.state==='running') return;
    try {
      const Context=globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Context) return;
      try { if (navigator.audioSession?.type) navigator.audioSession.type='playback'; } catch {}
      this.context ||= new Context({latencyHint:'interactive'});
      await this.context.resume();
      if (!this.down) this.set(false);
    } catch { /* Retry at the first key press. */ }
  }
  async set(down, settings = {}) {
    this.down = down; clearTimeout(this.idle);
    if (!down) {
      if (this.note) {
        const { oscillator, gain, start, rise, fall, curve, amplitude } = this.note, at = this.context.currentTime;
        const level = amplitude * rampGain(Math.min(1, Math.max(0, (at - start) / rise)), curve);
        gain.gain.cancelScheduledValues(at); gain.gain.setValueAtTime(level, at);
        scheduleRamp(gain.gain, at, fall, level, curve, true);
        oscillator.stop(at + fall + 0.002); oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
        this.note = null;
      }
      this.idle = setTimeout(() => this.context?.suspend().catch(() => {}), 60000);
      return;
    }
    if (this.note) return;
    try {
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Context) return;
      if (!this.context || this.context.state!=='running') {
        try { if (navigator.audioSession?.type && navigator.audioSession.type!=='playback') navigator.audioSession.type = 'playback'; } catch { /* Optional API. */ }
        this.context ||= new Context({ latencyHint: 'interactive' });
        await this.context.resume();
      }
      if (!this.down || this.note) return;
      const oscillator = this.context.createOscillator(), gain = this.context.createGain(), at = this.context.currentTime;
      oscillator.frequency.value = settings.tone || 600;
      const amplitude = (settings.volume ?? 55) / 100 * 0.23, rise = (settings.rise ?? 5) / 1000;
      const fall = (settings.fall ?? 5) / 1000, curve = settings.curve || 'smooth';
      gain.gain.setValueAtTime(0, at); scheduleRamp(gain.gain, at, rise, amplitude, curve, false);
      oscillator.connect(gain).connect(this.context.destination); oscillator.start(at);
      this.note = { oscillator, gain, start: at, rise, fall, curve, amplitude };
    } catch { /* Input still works if browser audio is unavailable. */ }
  }
  release() { this.set(false); clearTimeout(this.idle); this.context?.suspend().catch(() => {}); }
}

export class SendingUI {
  constructor({ getProfile, persist, active, activitySource = () => ({}), inputSettingsOpen = () => false, soundChoice = () => false, onEarn = () => {} }) {
    Object.assign(this, { getProfile, persist, active, activitySource, inputSettingsOpen, soundChoice, onEarn });
    this.audio = new MorseAudio(); this.tone = new KeyTone();
    this.trace = new SendingTraceView($('send-trace'), $('send-hit'), $('send-decoded'));
    this.edges = []; this.source = loadInput(); this.contacts = { dit: false, dah: false };
    this.native = globalThis.morseMac?.paddle ? globalThis.morseMac : null;
    if (globalThis.morseMac && !this.native) {
      // The desktop audio converter requires the macOS keyer helper.
      $('send-source').querySelector('option[value="paddle"]').remove();
      if (this.source === 'paddle') this.source = 'keyboard';
    }
    $('send-source').value = this.source;
    this.keyboardPaddles = loadKeyboardPaddles();
    this.heldCodes = new Map();
    this.pointerHolds = new Map();
    this.paddleTouches = new Map();
    this.contactHolds = { dit: new Set(), dah: new Set() };
    this.wake = new ScreenWake({ onState: state => { this.wakeState = state; this.renderInput(); } });
    this.shackGeneration=0;
    window.addEventListener('morse-background-change',()=>{this.updateActivity();this.updateMute();});
    try { this.shackKeys=localStorage.getItem('morse.shack.backgroundKeys')==='1'; } catch { /* Device preference. */ }
    const backgroundKeys=$('shack-background-keys');
    backgroundKeys.addEventListener('change',async()=>{
      const wanted=backgroundKeys.checked;
      backgroundKeys.disabled=true;
      try {
        const reply=wanted ? await this.native.requestShackKeys() : {};
        this.shackKeys=wanted && !reply.error;
        this.shackKeyError=reply.error || '';
        try { localStorage.setItem('morse.shack.backgroundKeys',this.shackKeys?'1':'0'); } catch { /* Session choice. */ }
      } catch { this.shackKeys=false; this.shackKeyError='Mac paddle key input is unavailable.'; }
      finally { backgroundKeys.disabled=false; this.setShackRadio(!!this.shackListening); this.renderInput(); }
    });
    this.native?.onShackKeys?.(row=>this.backgroundContact(row));
    this.vband = new VBandKeys((mask, contact, down) => {
      if (this.native) this.connection.vbandContacts(mask);
      else this.keyboardContact(contact, down);
    }, () => {
      if (this.native) void this.native.paddle('vband-release');
      this.pauseInput('VBand input was interrupted. Release both paddles and try again.');
    });
    const muteState = state => { if (this.native && state==='sending') this.connection?.resetStream(); this.muteState = state; this.renderInput(); this.renderExercise(); };
    this.sidetone = this.native ? new NativeSidetone(this.native, muteState) : new PaddleSidetone({ onState: muteState });
    this.rewards = new RewardEffects($('send-reward'), $('send-announcement'), $('sender'));
    let wanted = false;
    try { wanted = sessionStorage.getItem('morse.paddle.connection') === '1'; } catch { /* Connection intent still works in memory. */ }
    this.connection = this.native ? new BuiltInPaddle(this.native, this) : new PaddleConnection({
      enabled: false, wanted,
      onIntent: wanted => { try { if (wanted) sessionStorage.setItem('morse.paddle.connection', '1'); else sessionStorage.removeItem('morse.paddle.connection'); } catch { /* Storage is optional. */ } },
      onContacts: (dit, dah, at) => this.hardware(dit, dah, at),
      onStatus: (status, message) => {
        this.connectionStatus = status;
        this.connectionMessage = message;
        if (status === 'ready' && this.source === 'paddle') { this.updateMute(); this.sidetone.enable(); }
        if (this.source === 'paddle') $('send-connection').textContent = message;
        $('send-connect').textContent = this.connection?.wanted ? 'Disconnect Morse Paddle' : 'Connect Morse Paddle';
        this.renderInput();
      },
      onReset: () => { if (this.source !== 'paddle') return; this.sidetone.release(); this.neutral = false; this.contacts = { dit: false, dah: false }; this.abort('Paddle connection paused. Your unfinished answer was cleared.', { keepGraded: true }); },
    });
    this.midi = bindMidi(this);
    this.courses = new SendingCoursePicker(this);
    const select = $('send-level');
    for (const chapter of SENDING_CHAPTERS) {
      const group = make('optgroup'); group.label = chapter.name;
      for (const level of lessonsInChapter(chapter)) {
        const option = make('option'); option.dataset.title = `${sendingLevelLabel(level)} · ${sendingStage(level).title}`; option.value = level; group.append(option);
      }
      if (group.childElementCount) select.append(group);
    }
    $('send-course-plan').replaceChildren(...SENDING_CHAPTERS.filter(c=>lessonsInChapter(c).length).map(c => {
      const path=lessonsInChapter(c);
      const row = make('div', 'send-plan-row'); row.append(make('strong', '', `${sendingLevelLabel(path[0])}–${sendingLevelLabel(path.at(-1))} · ${c.name}`), make('p', 'muted small-copy', c.description)); return row;
    }));
    $('send-mastery-info').onclick = () => $('send-mastery-dialog').showModal();
    $('send-level-path').onclick = event => {
      const button = event.target.closest('[data-send-level]');
      if (button) this.selectLevel(Number(button.dataset.sendLevel));
    };
    select.addEventListener('change', () => this.selectLevel(Number(select.value)));
    $('send-course-count').textContent = `${SENDING_LEVELS}-level course plan`;
    $('send-source').addEventListener('change', () => {
      this.abort(); this.heard = this.skipReference;
      if (this.native) void this.native.paddle('disarm');
      this.connection.disconnect();
      this.midi.release();
      this.source = $('send-source').value;
      this.connectionStatus = null; this.connectionMessage = '';
      saveInput(this.source);
      if (this.native) this.connection.selectInput(this.source);
      this.render(); this.focusKey();
    });
    $('send-connect').addEventListener('click', () => {
      if (this.connection.wanted) this.connection.disconnect();
      else {
        this.source = 'paddle'; $('send-source').value = 'paddle';
        this.audio.unlock().catch(() => { if (this.active()) $('send-feedback').textContent = 'Tap Hear signal once to enable sound, then use the paddle.'; });
        this.connection.connect();
      }
      this.renderInput();
    });
    for (const id of ['send-keyer', 'send-reverse']) $(id).addEventListener('change', event => {
      this.abort('Input settings changed. Hear the signal again.');
      const s = this.getProfile().sending;
      s.settings = sanitizeSendingSettings({ ...this.settings, keyer: $('send-keyer').value, reverse: $('send-reverse').checked });
      if (this.native && event.target.id === 'send-reverse') void this.native.paddle('reverse', s.settings.reverse);
      this.persist(); this.render();
    });
    const savedNotice = $('paddle-keys-saved');
    let savedTimer;
    const clearSaved = () => {
      clearTimeout(savedTimer);
      savedNotice.textContent = '';
    };
    $('input-settings').addEventListener('input', clearSaved);
    $('shack-input-dialog').addEventListener('close', clearSaved);
    $('paddle-bindings').addEventListener('submit', e => {
      e.preventDefault();
      clearSaved();
      const read = id => {
        const value = $(id).value;
        return value.toLowerCase() === 'space' ? ' ' : paddleCharacter(value);
      };
      const dot = read('paddle-dot-key'), dash = read('paddle-dash-key');
      if (!dot || !dash || dot === dash) {
        $('paddle-key-message').textContent = dot && dot === dash ? 'Choose different keys for dot and dash.' : 'Enter one character per key, or Space.';
        return;
      }
      const reverse = this.settings.reverse;
      Object.assign(this.keyboardPaddles, { dit: reverse ? dash : dot, dah: reverse ? dot : dash });
      const saved = saveKeyboardPaddles(this.keyboardPaddles);
      this.bindingLabels = null;
      this.renderInput();
      if (saved) {
        savedNotice.textContent = 'Saved';
        savedTimer = setTimeout(clearSaved, 2000);
      } else {
        $('paddle-key-message').textContent = 'Keys set for this session. Device storage is unavailable.';
      }
    });
    for (const id of ['paddle-dot-key', 'paddle-dash-key']) $(id).addEventListener('focus', () => $(id).select());
    $('show-paddle-buttons').addEventListener('change', () => {
      this.keyboardPaddles.showButtons = $('show-paddle-buttons').checked;
      if (!saveKeyboardPaddles(this.keyboardPaddles)) $('paddle-key-message').textContent = 'Button visibility set for this session. Device storage is unavailable.';
      this.renderInput();
    });
    $('send-pause').addEventListener('input', () => this.showPause(Number($('send-pause').value)));
    $('send-pause').addEventListener('change', () => {
      const sending = this.getProfile().sending;
      sending.settings = sanitizeSendingSettings({ ...sending.settings, continueMode: 'timed', pauseSeconds: Number($('send-pause').value) });
      this.persist(); this.render();
    });
    $('tx-difficulty').addEventListener('change', () => {
      const sending = this.getProfile().sending;
      sending.settings = sanitizeSendingSettings({ ...sending.settings, difficulty: $('tx-difficulty').value });
      this.abort(); this.persist(); this.render();
    });
    $('tx-skip-playback').addEventListener('change', () => {
      const sending = this.getProfile().sending;
      sending.settings = sanitizeSendingSettings({ ...sending.settings, skipPlayback: $('tx-skip-playback').checked });
      this.abort(); this.heard = this.skipReference; this.updateMute(); this.persist(); this.render();
    });
    const resumeDialog = $('tx-resume-dialog');
    $('tx-resume-play').addEventListener('click', () => this.resumePrompt({ replay: true }));
    $('tx-resume-continue').addEventListener('click', () => this.resumePrompt({ replay: false }));
    resumeDialog.addEventListener('keydown', event => {
      if (!resumeDialog.open || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (key !== 'e' && key !== 't') return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) $(key === 'e' ? 'tx-resume-play' : 'tx-resume-continue').click();
    });
    $('send-listen').addEventListener('click', () => this.playPrompt());
    $('send-help').addEventListener('click', () => { this.revealed = true; if (!this.stage.guided) this.assisted = true; this.renderExercise(); $('send-feedback').textContent = 'Pattern shown. This attempt is practice; use the next exercise for mastery.'; });
    $('send-retry').addEventListener('click', () => { this.clearAnswer(); this.focusKey(); });
    this.bindHold($('send-key'), (down, at) => this.straight(down, at));
    for (const contact of ['dit', 'dah']) this.bindPaddle($('send-' + contact), contact);
    document.addEventListener('keydown', e => this.key(e, true), true);
    document.addEventListener('keyup', e => this.key(e, false), true);
    window.addEventListener('blur', () => {
      this.resumeWanted = this.resumeWanted || this.canResumePrompt();
      this.suspended = true;
      this.updateActivity();
      if (!(this.backgroundInput && this.source==='paddle')) this.pauseInput();
    });
    window.addEventListener('focus', () => {
      if (this.suspended && this.shackKeys && this.keyTarget?.live && this.source!=='paddle') this.pauseInput();
      this.suspended = false; this.updateActivity(); this.updateMute(); this.renderExercise(); this.wake.refresh(); this.offerResume();
    });
    document.addEventListener('visibilitychange', () => {
      this.updateActivity();
      if (document.hidden && !this.backgroundInput) { this.resumeWanted ||= this.canResumePrompt(); this.pauseInput(); }
      else { this.updateMute(); this.wake.refresh(); this.offerResume(); }
    });
    window.addEventListener('pagehide', () => { this.pageHidden = true; this.updateActivity(); this.pauseInput(); });
    window.addEventListener('pageshow', () => { this.pageHidden = false; this.updateActivity(); this.updateMute(); this.wake.refresh(); });
  }

  bindHold(button, callback) {
    button.addEventListener('pointerdown', e => {
      if (e.button !== 0 || this.pointerHolds.has(button)) return;
      e.preventDefault(); button.focus({ preventScroll: true }); button.setPointerCapture(e.pointerId);
      this.pointerHolds.set(button,e.pointerId); callback(true, e.timeStamp);
    });
    button.addEventListener('pointerup', e => {
      if (this.pointerHolds.get(button) !== e.pointerId) return;
      this.pointerHolds.delete(button); callback(false, e.timeStamp);
    });
    for (const name of ['pointercancel', 'lostpointercapture']) button.addEventListener(name, e => {
      if (this.pointerHolds.get(button) === e.pointerId) this.abort('Touch input paused. Try the answer again.');
    });
    button.addEventListener('contextmenu', e => e.preventDefault());
  }

  bindPaddle(button, contact) {
    const pair = button.parentElement;
    button.dataset.contact = contact;
    const change = (touch, next) => {
      const old = touch.button;
      if (old === next) return;
      const side = pad => {
        const value = pad?.dataset.contact;
        return value && this.settings.reverse ? (value === 'dit' ? 'dah' : 'dit') : value;
      };
      touch.button = next;
      if (old && ![...this.paddleTouches.values()].some(other => other.button === old)) old.removeAttribute('data-held');
      if (next) next.setAttribute('data-held', '');
      this.changeContact(touch.id, side(old), side(next));
    };
    button.addEventListener('pointerdown', e => {
      if (e.button !== 0 || button.disabled || this.paddleTouches.has(e.pointerId) ||
          this.source !== 'keyboard' || !this.keyboardPaddles.showButtons) return;
      e.preventDefault();
      button.focus({preventScroll:true});
      button.setPointerCapture(e.pointerId);
      // The TX capture can grow as marks arrive. Keep this finger's hit areas
      // anchored where the operator actually pressed until it lifts.
      const pads = Array.from(pair.querySelectorAll('button[data-contact]'), pad => ({pad, rect:pad.getBoundingClientRect()}));
      const touch = {id:e.pointerId, origin:button, button:null, pads, bounds:pair.getBoundingClientRect()};
      this.paddleTouches.set(e.pointerId, touch);
      change(touch, button);
    });
    button.addEventListener('pointermove', e => {
      const touch = this.paddleTouches.get(e.pointerId);
      if (touch?.origin !== button) return;
      for (const point of [...(e.getCoalescedEvents?.() || []), e]) {
        const inside = rect => point.clientX >= rect.left && point.clientX <= rect.right && point.clientY >= rect.top && point.clientY <= rect.bottom;
        const hit = touch.pads.find(({rect}) => inside(rect));
        if (hit) change(touch, hit.pad.disabled ? null : hit.pad);
        else if (!inside(touch.bounds)) change(touch, null);
      }
    });
    button.addEventListener('pointerup', e => {
      const touch = this.paddleTouches.get(e.pointerId);
      if (touch?.origin !== button) return;
      change(touch, null);
      this.paddleTouches.delete(e.pointerId);
    });
    for (const name of ['pointercancel', 'lostpointercapture']) button.addEventListener(name, e => {
      if (this.paddleTouches.get(e.pointerId)?.origin === button) this.abort('Touch input paused. Try the answer again.');
    });
    button.addEventListener('contextmenu', e => e.preventDefault());
  }

  releasePaddlesIn(panel) {
    if ([...this.paddleTouches.values()].some(touch => panel.contains(touch.origin))) this.abort();
  }

  get stage() { return activeSendingStage(this.getProfile().sending); }
  get pending() { const s = this.getProfile().sending; return s.practice?.course === "callsigns" ? null : s.pendingLevel; }
  get settings() {
    const profile = this.getProfile();
    const settings = { ...DEFAULT_SENDING_SETTINGS, ...profile.sending.settings, ...profile.settings };
    Object.assign(settings, practiceSpeeds(settings, this.keyTarget ? 'shack' : 'tx'));
    return this.keyTarget?.speeds ? { ...settings, ...this.keyTarget.speeds(settings) } : settings;
  }
  get tolerance() { return timingTolerance(this.stage, this.settings.difficulty); }
  get skipReference() { return this.stage.silent || this.settings.skipPlayback === true; }
  get usesPaddleSidetone() { return this.source === 'paddle' || (this.source === 'vband' && !!this.native); }
  get busy() { return this.down || this.playing || this.edges.length > 0 && !this.result; }
  blockingDialog() {
    if (!this.keyTarget?.dialog?.open) return !!document.querySelector('dialog[open]');
    return [...document.querySelectorAll('dialog[open]')].some(dialog=>dialog!==this.keyTarget.dialog);
  }
  get backgroundInput() {
    if (!this.native?.setShackRadio) return false;
    if (this.source==='paddle') return !!$('native-background')?.checked && !$('native-write')?.checked &&
      !this.connection?.status?.typing && this.active() && (!this.keyTarget || !!this.keyTarget.live);
    return !!(this.shackListening && this.keyTarget?.live && this.source!=='midi' && this.shackKeys);
  }
  get inputAvailable() { return !this.pageHidden && (this.backgroundInput || !this.suspended && !document.hidden); }
  usable() { return this.active() && this.inputAvailable && !this.blockingDialog() && !this.playing; }

  setShackRadio(listening) {
    if (!this.native?.setShackRadio) return;
    this.shackListening=listening;
    listening=!!(listening || this.backgroundInput && this.source==='paddle');
    const keys=this.backgroundInput && this.source!=='paddle' ? {source:this.source,dit:this.keyboardPaddles.dit,dah:this.keyboardPaddles.dah} : null;
    const state=JSON.stringify([listening,keys]);
    if (this.shackState===state) return;
    this.shackState=state;
    this.backgroundMask=0; this.backgroundClock=null;
    this.native.setShackRadio({listening,keys,generation:++this.shackGeneration});
    this.updateActivity();
  }
  backgroundContact(row) {
    if (row.generation!==this.shackGeneration || !this.backgroundInput) return;
    if (row.error) { this.shackKeyError=row.error; this.pauseInput(); this.renderInput(); return; }
    if (row.reset) { this.pauseInput(); return; }
    if (document.hasFocus() || !this.usable() || !Number.isInteger(row.mask) || row.mask<0 || row.mask>3 || !Number.isFinite(row.at)) return;
    const now=performance.now();
    this.backgroundClock ??= now-row.at;
    const at=Math.min(now,row.at+this.backgroundClock), previous=this.backgroundMask;
    this.backgroundMask=row.mask;
    if (this.source==='straight' && row.mask!==previous) this.straight(!!row.mask,at);
    if (this.source==='keyboard') {
      for (const [bit,contact] of [[1,'dit'],[2,'dah']]) {
        if ((row.mask^previous)&bit) this.changeContact('background-'+contact,row.mask&bit?null:contact,row.mask&bit?contact:null,at);
      }
    }
  }
  inputHeld() { if (this.source === 'vband') return !!this.vband.mask; return this.source === 'paddle' ? this.contacts.dit || this.contacts.dah : ['midi','keyboard'].includes(this.source) ? this.contactHolds.dit.size > 0 || this.contactHolds.dah.size > 0 : this.straightHeld; }

  render() {
    const s = this.getProfile().sending;
    if (this.owner !== s || this.level !== s.level) {
      this.abort(); this.owner = s; this.level = s.level; this.next({ reset: true });
    }
    const stage = this.stage;
    $('send-chapter').textContent = stage.chapter;
    $('send-stage-title').textContent = stage.title;
    this.courses.render(stage);
    $('send-level-label').textContent = stage.level ? `Level ${sendingLevelLabel(stage.level)}/${SENDING_LEVELS} · ${completed(s)} cleared` : 'Custom callsigns';
    $('send-level').value = s.level;
    for (const option of $('send-level').options) {
      const mastered = s.records[option.value]?.mastered === true;
      const text = `${mastered ? '✓ ' : ''}${option.dataset.title}`;
      if (option.textContent !== text) option.textContent = text;
      option.setAttribute('aria-label', `${option.dataset.title}${mastered ? ', completed' : ', not completed'}`);
    }
    $('send-instruction').textContent = this.source !== 'straight' && stage.level > 0 && stage.level <= 7 ? paddleBasics[stage.level - 1] : stage.instruction;
    $('tx-difficulty').value = s.settings.difficulty || 'medium';
    $('tx-skip-playback').checked = s.settings.skipPlayback === true;
    $('send-keyer').value = s.settings.keyer; $('send-reverse').checked = s.settings.reverse;
    const pauseSeconds = this.gradingPause;
    $('send-pause').value = pauseSeconds;
    this.showPause(pauseSeconds);
    if (this.native && !this.migrationPending) this.connection.configure(this.settings);
    const { wpm, farnsworth } = this.settings;
    // An idle keyer survives key-up. Its dit duration belongs to the old dial
    // setting until it is rebuilt, including for MIDI and the touch paddles.
    if (this.keyer && this.keyer.unit !== 1200 / wpm) {
      if (this.keyer.busy) this.pauseInput();
      else this.keyer = null;
    }
    const mastery = sendingMastery(s);
    $('send-progress-copy').textContent = this.pending ? 'Level complete · ready for the next level' : `${mastery.mastered ? 'Replay · ' : ''}${mastery.good}/${mastery.required} clean transmissions${stage.focusCopies ? ` · ${stage.focus}: ${mastery.focusGood}/${stage.focusCopies}` : ''}`;
    $('send-completed-count').textContent = `${completed(s)}/${SENDING_LEVELS} completed`;
    const meter = $('send-progress-meter');
    const recent = (currentSendingRun(s, stage.level)?.history || []).slice(-stage.window);
    meter.style.gridTemplateColumns = `repeat(${stage.window}, minmax(0,1fr))`;
    meter.replaceChildren(...Array.from({length:stage.window}, (_,i) => make('i', i >= recent.length ? '' : recent[i] ? 'good' : 'missed')));
    const path = $('send-level-path');
    path.hidden = !stage.level;
    if (stage.level) {
      const options = $('send-level').options;
      const start = Math.max(0, Math.min(options.length - 10, $('send-level').selectedIndex - 4));
      path.replaceChildren(...Array.from({length:10}, (_,i) => {
        const option = options[start+i], id = Number(option.value);
        const current = id === stage.level, done = s.records[id]?.mastered && !current;
        const button = make('button', 'level-stop' + (current ? ' current' : done ? ' mastered' : ''));
        button.type = 'button';
        button.dataset.sendLevel = id;
        button.setAttribute('aria-label', 'Level ' + option.getAttribute('aria-label'));
        if (current) button.setAttribute('aria-current','step');
        const label = make('span', '', sendingLevelLabel(id));
        if (done) label.innerHTML = '<svg class="icon small" aria-hidden="true"><use href="#i-check"/></svg>';
        button.append(label);
        return button;
      }));
    }
    const letters = letterGapWindow(timing(wpm,farnsworth),this.tolerance);
    const words = wordGapWindow(timing(wpm,farnsworth),this.tolerance);
    const lastLetterMs = Math.min(Math.floor(letters.max + 1e-6), Math.ceil(letters.wordBoundary - 1e-6) - 1);
    $('send-progress-rule').textContent = this.settings.difficulty === 'easy' ? `Send the correct characters. Timing is for feedback only. Aim for ${Math.round(letters.target)} ms between letters.` : `${stage.required} clean transmissions in the last ${stage.window} attempts${stage.distinct > 1 ? `, covering ${stage.distinct} different exercises` : ''}${stage.focusCopies ? `, including ${stage.focusCopies} clean singles of ${stage.focus}` : ''}. ${this.source === 'straight' ? 'Timing' : 'Spacing'} score ${stage.qualityGoal}% or higher with at least 80% in range. Aim for ${Math.round(letters.target)} ms between letters. Gaps of ${Math.ceil(letters.min-1e-6)}–${lastLetterMs} ms count as clean letter spacing. Word gaps ${Math.ceil(words.min-1e-6)}–${Math.floor(words.max+1e-6)} ms.${this.source === 'straight' ? ` Marks and element gaps allow ±${Math.round(this.tolerance * 100)}%.` : ''} No response deadline.`;
    this.renderExercise(); this.renderInput(); this.renderJourney(); this.updateActivity();
  }

  renderJourney() {
    const s = this.getProfile().sending;
    $('sending-journey-copy').textContent = `${completed(s)}/${SENDING_LEVELS} levels · ${s.clean} clean transmissions · ${s.characters} characters sent · ${s.earned.toLocaleString()} sending coins`;
    const earned = sendingBadges(s);
    $('sending-badges').replaceChildren(...SENDING_CHAPTERS.map(c => { const badge = make('span', `sending-badge${earned.includes(c) ? ' earned' : ''}`, `${earned.includes(c) ? '✓ ' : ''}${c.name}`); return badge; }));
  }

  renderExercise() {
    if (!this.item) return;
    const stage = this.stage, hidden = stage.kind !== 'copy' && !this.revealed && !this.skipReference;
    const pending = this.pending;
    const graded = this.result?.valid;
    const command = this.source === 'straight' ? 'tap the key' : 'send one dit';
    let instruction = this.source !== 'straight' && stage.level > 0 && stage.level <= 7 ? paddleBasics[stage.level - 1] : stage.instruction;
    if (this.playing) instruction = 'Listening…';
    else if (pending || graded) instruction = `Continuing in 2 seconds. Press E or ${command} to continue now.`;
    else if (!this.heard) instruction = this.source === 'straight' ? 'Tap the key to hear the signal, then send it back.' : 'Tap dit (E) to hear the signal, then send your answer.';
    $('send-instruction').textContent = instruction;
    const waitingForSound = this.usesPaddleSidetone && this.sidetone.supported && this.sidetone.confirmed !== false;
    $('send-target-label').textContent = pending ? 'LEVEL COMPLETE' : graded ? 'ATTEMPT COMPLETE' : this.playing ? 'LISTENING' : !this.heard ? 'LISTEN FIRST' : this.listenHeld ? 'RELEASE THE PADDLE' : waitingForSound && !this.result ? 'WAIT FOR PADDLE' : stage.kind === 'reply' ? 'SEND YOUR REPLY' : 'SEND';
    $('send-target').textContent = pending ? `Level ${sendingLevelLabel(stage.level)} complete` : hidden && !graded ? this.playing ? 'Listening…' : this.heard ? stage.kind === 'reply' ? 'Send your reply' : 'Send it back' : 'Listen first' : this.item.target;
    $('send-target').classList.toggle('long-target', !!pending || this.item.target.length > 5 || hidden);
    const listenLabel = stage.kind === 'reply' ? 'Hear message' : 'Hear signal';
    $('send-listen').querySelector('span').textContent = pending ? 'Next level' : graded ? this.result.passed ? 'Hear next signal' : 'Replay signal' : this.playing ? 'Playing…' : listenLabel;
    $('send-listen').hidden = !!stage.silent && !pending && !graded;
    $('send-listen').disabled = !!this.playing;
    $('send-help').hidden = !!pending || !!graded || stage.guided || this.revealed;
    const pattern = $('send-pattern'); pattern.replaceChildren();
    const show = !pending && (stage.guided || this.revealed);
    pattern.hidden = !show;
    if (show) {
      for (const token of sendingTokens(this.item.target)) {
        const group = make('span', 'send-pattern-character');
        for (const mark of token.pattern) group.append(make('i', mark === '.' ? 'dot' : 'dash'));
        pattern.append(group);
      }
      pattern.setAttribute('aria-label', sendingTokens(this.item.target).map(t => `${t.value}: ${t.pattern.replaceAll('.', 'dot ').replaceAll('-', 'dash ')}`).join('; '));
    }
    $('send-context').textContent = this.item.context || '';
    $('send-context').hidden = !this.item.context;
    this.paintTrace();
  }

  renderInput() {
    const converter = this.source === 'paddle', usb = this.source === 'vband', keyboard = this.source === 'keyboard';
    const { dit, dah, showButtons } = this.keyboardPaddles;
    const dotKey = keyLabel(this.settings.reverse ? dah : dit), dashKey = keyLabel(this.settings.reverse ? dit : dah);
    const labels = JSON.stringify([dotKey, dashKey]);
    $('shack-background-options').hidden=!this.native?.setShackRadio || converter || this.source==='midi';
    $('shack-background-keys').checked=!!this.shackKeys;
    const bindings=usb?'Left and Right Control':keyboard?dotKey+' and '+dashKey:'Space';
    $('shack-background-hint').textContent=this.shackKeyError || ('On air only. '+bindings+' can transmit while you use another app. That app also receives those keys.');
    if (this.bindingLabels !== labels) {
      this.bindingLabels = labels;
      $('paddle-dot-key').value = dotKey; $('paddle-dash-key').value = dashKey;
      $('send-dit').querySelector('kbd').textContent = dotKey;
      $('send-dah').querySelector('kbd').textContent = dashKey;
      $('paddle-key-message').textContent = '';
    }
    $('midi-options').hidden = this.source !== 'midi';
    $('keyboard-paddle-options').hidden = !keyboard;
    $('show-paddle-buttons').checked = showButtons;
    $('send-connect').hidden = !converter || !!this.native;
    $('send-timing-choice').hidden = !this.usesPaddleSidetone || !this.native || !this.migrationPending || $('sound-choice').hidden;
    $('send-key-controls').hidden = converter || usb || this.source === 'midi' || (keyboard && !showButtons);
    $('send-connection').hidden = !converter && !usb;
    if (usb) {
      $('send-connection').textContent = this.settings.reverse
        ? 'Left Control sends dah. Right Control sends dit.'
        : 'Left Control sends dit. Right Control sends dah.';
    } else if (converter) {
      $('send-connection').textContent = this.connectionMessage || (this.native ? 'Checking the audio converter…' : 'Link Morse Paddle on this Mac, then connect here.');
    }
    $('send-key').hidden = keyboard;
    $('send-paddles').hidden = !keyboard || !showButtons;
    const soundStatus = !this.sidetone.supported ? 'update Morse Paddle for automatic mute' : this.muteState === 'error' ? 'sidetone control unavailable; reconnect' : this.muteState === 'muted' ? 'sidetone muted' : this.muteState === 'sending' ? 'Mac sidetone' : 'setting paddle sound';
    const awake = this.wakeState === 'held' ? ' · screen awake' : ['blocked', 'unsupported', 'released'].includes(this.wakeState) ? ' · screen may sleep' : '';
    const arming = this.native && (usb || converter) && this.connectionStatus === 'ready' && !this.connection?.readyForInput;
    $('send-input-status').textContent = arming ? 'Preparing input · release both paddles' : usb ? (this.native && this.connectionStatus !== 'ready' ? this.connectionMessage || 'Preparing VBand sidetone output…' : 'Listening for VBand Control keys' + awake) : converter ? this.connectionStatus === 'ready' ? `Paddle ready · ${soundStatus}${awake}` : this.connectionMessage || (this.native ? 'Checking the paddle adapter…' : 'Morse Paddle · connect on this Mac') : this.source === 'midi' ? 'MIDI paddles' : keyboard ? `Dot ${dotKey} · Dash ${dashKey}` : 'Straight key · hold Space or the button';
    if (!this.native) {
      $('send-keyer-help').textContent = converter ? 'Match the keyer mode and sending speed in Morse Paddle.' : 'Sending speed and iambic mode control the paddle elements.';
    }
    $('sender').dataset.sidetone = this.muteState || 'off';
    $('sender').dataset.wake = this.wakeState || 'off';
    this.keyTarget?.inputChanged?.();
    this.updateMute();
    this.updateWake();
  }

  updateWake() {
    this.wake.setActive(this.active() && !document.hidden && !this.pageHidden && (this.source === 'vband' && !this.native || this.usesPaddleSidetone && !!this.connection?.connected));
  }
  setKeyTarget(target, { retune = false } = {}) {
    if ((this.keyTarget || null) === target && !retune) return;
    this.abort();
    this.connection.resetStream?.();
    this.connection.setLiveKeying?.(target?.live===true);
    if (target?.live && (this.contacts.dit || this.contacts.dah)) this.neutral=false;
    this.keyTarget = target;
    // Activating the native paddle already requests a fresh sequence boundary.
    // Let that happen first so the first mark needs only one helper round trip.
    this.updateActivity();
    if (this.native && !this.migrationPending) this.connection.configure(this.settings, retune);
    this.updateMute();
  }
  updateActivity() {
    if (this.native?.setShackRadio) this.setShackRadio(!!this.shackListening);
    this.scheduleReview();
    const active = this.active() || (!this.native && this.inputSettingsOpen());
    if (this.active() && !this.usesPaddleSidetone && this.inputAvailable && navigator.userActivation?.isActive) void this.tone.warm();
    this.connection.setActive(active && this.inputAvailable && this.usesPaddleSidetone);
    this.updateWake();
  }

  updateMute() {
    const mute = this.usesPaddleSidetone && this.active() && this.inputAvailable && (!this.keyTarget && (!this.heard || this.playing && !this.audioFinished || this.listenHeld || !!this.result?.valid || this.pending != null) || this.blockingDialog());
    return this.sidetone.setMuted(!!mute);
  }

  selectLevel(level) {
    delete this.getProfile().sending.replay;
    this.getProfile().sending.pendingLevel = null;
    this.getProfile().sending.level = level;
    this.abort();
    this.level = level; this.item = null; this.next({ reset: true }); this.persist(); this.render(); this.courses.offer(level);
  }

  cancelReview() {
    clearTimeout(this.nextTimer);
    this.nextTimer = null;
    this.reviewTrace = null;
  }

  continueReview() {
    if (!this.reviewTrace) { this.playPrompt(); return; }
    // Silent practice is already armed for the next answer. Dismissing its
    // previous trace must never replay the prompt or reset the new keyer.
    this.cancelReview();
    $('send-decoded').textContent = '';
    $('send-feedback').textContent = 'Key the displayed target.';
    this.paintTrace();
  }

  scheduleReview() {
    if (this.nextTimer != null || !this.item || (!this.result?.valid && !this.reviewTrace && !this.pending) ||
        this.keyTarget || !this.usable()) return;
    const timer = this.nextTimer = setTimeout(() => {
      if (this.nextTimer !== timer) return;
      this.nextTimer = null;
      if (!this.usable() || this.keyTarget) return;
      if (this.inputHeld() || this.listenHeld) { this.scheduleReview(); return; }
      this.continueReview();
    }, 2000);
  }

  playPrompt(feedback = '') {
    if (!this.usable()) return;
    if (this.pending || this.result?.passed) this.next({ autoListen: true, feedback });
    else if (this.skipReference && this.result?.valid) { this.abort(feedback || 'Key the displayed target.'); this.heard = true; this.renderExercise(); this.updateMute(); }
    else void this.listen({ feedback });
  }

  clearAnswer() {
    if (this.result?.valid) this.heard = this.skipReference;
    this.abort(this.heard ? 'Answer cleared. Try again.' : 'Answer cleared. Hear the signal again.');
    this.updateMute();
  }

  next({ reset = false, autoListen = false, preservePaddles = autoListen, feedback = '', reviewTrace = null } = {}) {
    const previous = this.item?.target || '';
    if (!reset && advanceSending(this.getProfile().sending)) {
      this.level = this.getProfile().sending.level;
      this.courses.offer(this.level);
      this.persist();
    }
    this.abort('', { preservePaddles, reviewTrace });
    this.item = sendingExercise(this.getProfile().sending, previous);
    this.firstAttempt = true;
    this.assisted = false; this.revealed = false; this.heard = this.skipReference;
    $('send-feedback').textContent = feedback || (this.skipReference ? 'Key the displayed target.' : 'Hear the signal, then key your answer.');
    this.renderExercise();
    if (!reset) this.render();
    if (autoListen && !this.skipReference && this.usable()) this.afterTargetPaint(() => this.listen({ feedback }));
    else this.updateMute();
  }

  afterTargetPaint(callback) {
    const generation = this.playGeneration;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (this.playGeneration === generation && this.usable()) callback();
    }));
  }

  abort(message = '', { preservePaddles = false, keepGraded = false, reviewTrace = null } = {}) {
    this.cancelReview();
    // Keep the finished trace mounted through silent advance. Even one empty
    // render here cancels the release animation before the last bloom.
    this.reviewTrace = reviewTrace;
    this.keyTarget?.reset();
    clearTimeout(this.checkTimer); clearTimeout(this.holdTimer);
    this.checkTimer = this.holdTimer = null;
    clearTimeout(this.keyerTimer); this.keyerTimer=null;
    this.audio.stop(); this.playing = false; this.audioFinished = false; this.playGeneration = (this.playGeneration || 0) + 1;
    this.tone.set(false, this.settings);
    this.keyer?.reset(); this.keyer = null;
    this.down = false;
    if (!preservePaddles) {
      this.pointerHolds.clear();
      for (const touch of this.paddleTouches.values()) touch.button?.removeAttribute('data-held');
      this.paddleTouches.clear();
      if (this.vband?.cancel() && this.native && this.source === 'vband') void this.native.paddle('vband-release');
      this.contactHolds.dit.clear(); this.contactHolds.dah.clear();
      this.heldCodes.clear();
      this.listenHeld = false;
      this.straightHeld = false;
    }
    $('sender').classList.remove('is-key-down');
    if (!(keepGraded && this.result?.valid)) {
      this.originAt = null; this.edges = []; this.result = null;
      $('send-decoded').textContent = '';
      this.feedbackRelease = null;
      this.patternComplete = false;
      $('send-metrics').hidden = true;
      $('send-capture').removeAttribute('data-result');
      if (message && this.active()) $('send-feedback').textContent = message;
    }
    this.renderExercise();
  }

  preparePrompt() {
    // A native paddle event cannot activate Web Audio. Resume in the tab gesture.
    this.audio.unlock().catch(() => {
      if (this.active()) $('send-feedback').textContent = 'Tap Hear signal to enable audio.';
    });
  }

  pause() {
    this.resumeWanted = false;
    if ($('tx-resume-dialog').open) $('tx-resume-dialog').close();
    this.heard = !!this.skipReference;
    this.pauseInput('');
  }
  pauseInput(message = 'Input paused. Send the answer again.') {
    this.backgroundMask=0; this.backgroundClock=null;
    let feedback = '';
    if (this.playing && !this.audioFinished) feedback = 'Playback paused. Hear the signal again.';
    else if (this.busy && !this.playing) feedback = message;
    if (this.native) this.connection.resetStream();
    this.abort(feedback, { keepGraded: true });
    this.updateMute(); this.audio.release(); this.tone.release();
    this.neutral = !this.contacts.dit && !this.contacts.dah;
  }
  canResumePrompt() {
    return this.active() && !this.keyTarget && !!this.item && !this.result?.valid && !this.pending && !this.skipReference && !this.blockingDialog();
  }
  offerResume() {
    if (!this.resumeWanted || this.suspended || document.hidden) return;
    this.resumeWanted = false;
    if (this.canResumePrompt()) $('tx-resume-dialog').showModal();
  }
  resumePrompt({ replay }) {
    $('tx-resume-dialog').close();
    if (!this.usable() || this.keyTarget) return;
    if (replay) {
      void this.listen();
      return;
    }
    this.heard = true;
    this.listenHeld = !!this.inputHeld();
    $('send-feedback').textContent = this.stage.kind === 'reply' ? 'Send your reply.' : 'Send your answer.';
    this.renderExercise();
    this.updateMute();
  }
  focusKey() {
    if (!this.active() || this.source === 'paddle') return;
    if (this.source === 'vband' || this.source === 'keyboard' && !this.keyboardPaddles.showButtons) {
      $('send-listen').focus({ preventScroll:true });
      if (document.activeElement === $('send-source')) $('send-source').blur();
    } else $(this.source === 'keyboard' ? 'send-dit' : 'send-key').focus({ preventScroll:true });
  }

  async listen({ feedback = '' } = {}) {
    if (!this.usable() || this.stage.silent) return;
    this.listenHeld ||= !!this.inputHeld();
    this.abort('', { preservePaddles: true });
    const item = this.item, stage = this.stage;
    this.heard = false;
    this.playing = true; const generation = ++this.playGeneration;
    $('send-feedback').textContent = feedback || 'Listening…';
    this.renderExercise();
    try {
      if (this.usesPaddleSidetone && this.sidetone.supported && !await this.updateMute()) throw new Error('Could not mute Morse Paddle. Reconnect it and try again.');
      if (generation !== this.playGeneration || item !== this.item) return;
      const result = await this.audio.play(stage.kind === 'reply' ? item.incoming : item.target, this.settings);
      if (generation !== this.playGeneration || item !== this.item) return;
      this.heard = result.completed;
      this.audioFinished = true;
      await this.updateMute();
      if (generation !== this.playGeneration || item !== this.item) return;
      $('send-feedback').textContent = result.completed ? feedback || (stage.kind === 'reply' ? 'Send your reply, then pause. Checking is automatic.' : 'Send the signal back, then pause. Checking is automatic.') : 'Playback paused. Hear the signal again.';
    } catch (error) { if (generation === this.playGeneration) $('send-feedback').textContent = error.message; }
    finally { if (generation === this.playGeneration) { this.playing = false; this.audioFinished = false; this.updateMute(); this.renderExercise(); } }
  }

  ready() {
    if (!this.usable()) return false;
    if (this.keyTarget) return !this.usesPaddleSidetone || !this.sidetone.supported || this.sidetone.confirmed === false;
    if (this.result?.valid || this.pending) return false;
    if (!this.heard) { $('send-feedback').textContent = 'Listen first, then send your answer.'; return false; }
    if (this.usesPaddleSidetone && this.sidetone.supported && this.sidetone.confirmed !== false) return false;
    return true;
  }

  edge(event, local = false, duration) {
    const {down, at} = event;
    if (!this.ready()) return;
    if (this.keyTarget) {
      if (down === this.down) return;
      this.down = down;
      if (local) this.tone.set(down, this.settings);
      clearTimeout(this.holdTimer);
      if (down) this.holdTimer = setTimeout(() => this.abort(), 10000);
      this.keyTarget.edge(duration === undefined ? event : {...event, duration});
      return;
    }
    if (this.result) { this.edges = []; this.originAt = null; this.result = null; $('send-capture').removeAttribute('data-result'); }
    if (down === this.down) return;
    if (this.originAt == null) {
      if (!down) return;
      this.cancelReview(); this.originAt = at;
      $('send-decoded').textContent = '';
      this.captureLimit = lessonCaptureLimit(timeline(this.item.target,this.settings));
      $('send-capture').removeAttribute('data-result');
      $('send-metrics').hidden = true;
      $('send-feedback').textContent = 'Sending…';
      $('send-gap-detail').textContent = '';
    }
    const stamp = at - this.originAt;
    if (stamp < 0 || stamp > this.captureLimit || this.edges.length >= MAX_CAPTURE_EDGES) { this.abort('Answer too long. Try a shorter attempt.'); return; }
    this.edges.push({ down, at: stamp }); this.down = down;
    $('sender').classList.toggle('is-key-down', down);
    if (local) this.tone.set(down, this.settings);
    clearTimeout(this.checkTimer); clearTimeout(this.holdTimer);
    if (down) {
      this.patternComplete = false;
      this.paintTrace();
      this.holdTimer = setTimeout(() => this.abort('Key held too long. Release it and try again.'), 10000);
    }
    else {
      this.paintCapture();
      if (this.source === 'straight') this.showReleasedMatch();
      if (!(this.native && this.usesPaddleSidetone)) this.checkTimer = setTimeout(() => this.finish(), this.idleDelay());
    }
  }

  inputPause() {
    if (this.patternComplete) return 500;
    const { wpm, farnsworth } = this.settings;
    const time = timing(wpm, farnsworth), target = this.item.target;
    const tolerance = this.tolerance;
    const allowed = target.includes(' ') ? time.wordGap * 1000 * (1 + tolerance) : sendingTokens(target).length > 1 ?
      letterGapWindow(time,tolerance).max : time.elementGap * 1000 * (1 + tolerance);
    return Math.max(500, allowed + 180);
  }
  get gradingPause() {
    // Manual saves used the safe input gap, ignoring the hidden pause slider.
    return this.settings.continueMode === 'manual' ? 0.5 : this.settings.pauseSeconds;
  }
  idleDelay() {
    return Math.max(this.inputPause(), this.gradingPause * 1000);
  }
  showPause(seconds) {
    $('send-pause-value').textContent = seconds.toFixed(1) + ' s';
    $('send-pause').setAttribute('aria-valuetext', seconds + ' seconds');
    $('send-pause-hint').textContent = 'Each mark restarts this pause. Results clear after 2 seconds. Press E to continue sooner.';
  }
  paintCapture() {
    const decoded = decodeSending(this.edges, this.settings, { maxDurationMs: this.captureLimit });
    this.patternComplete = matchesSendingTarget(decoded, this.item.target);
    $('send-decoded').textContent = decoded.decoded || '';
    this.paintTrace();
  }

  paintTrace() {
    if (!this.item) return;
    if (this.reviewTrace && !this.edges.length) {
      this.trace.set(this.reviewTrace.data, true, this.reviewTrace.passed);
      $('send-decoded').textContent = this.reviewTrace.decoded;
      return;
    }
    const complete = !!this.result?.valid;
    const showTarget = this.stage.guided || this.revealed || complete;
    this.trace.set(this.traceFor(showTarget ? this.item.target : ''), complete, this.result?.passed === true);
  }

  traceFor(target) {
    return sendingTrace(target, this.settings, this.edges, { keyerTimed: this.source !== 'straight', tolerance: this.tolerance });
  }

  // A keyer can have another mark queued after key-up. Only its idle signal
  // establishes that the last generated mark has actually finished.
  showReleasedMatch() {
    const release = this.edges.at(-1);
    if (!release || release.down || release === this.feedbackRelease || this.result || this.keyer?.busy || this.inputHeld()) return;
    this.feedbackRelease = release;
    const data = this.trace.data;
    this.trace.showMatchedSend(data.expected.length ? data : this.traceFor(this.item.target));
  }

  straight(down, at = performance.now()) {
    if (this.source !== 'straight') return;
    const released = !this.straightHeld;
    this.straightHeld = down;
    if (this.listenContact(down, false, down && released)) return;
    this.edge({ down, at }, true);
  }

  makeKeyer(local) {
    const Keyer = local && this.keyTarget?.bug ? BugKeyer : PaddleKeyer;
    return new Keyer({ wpm: this.settings.wpm, mode: this.settings.keyer,
      onEdge: (edge, duration) => this.edge(edge, local, duration),
      onReplay: local || this.keyTarget ? null : edges => this.replacePaddleCapture(edges),
    });
  }

  replacePaddleCapture(edges) {
    clearTimeout(this.checkTimer); clearTimeout(this.holdTimer);
    this.checkTimer = this.holdTimer = null;
    this.edges = []; this.originAt = null; this.down = false;
    $('sender').classList.remove('is-key-down');
    for (const edge of edges) this.edge(edge);
    this.paintCapture();
  }

  listenContact(dit, dah, pressed) {
    if (this.keyTarget) return false;
    if (!dit && !dah && this.listenHeld) { this.listenHeld = false; this.updateMute(); this.renderExercise(); }
    if (this.playing) {
      this.listenHeld = dit || dah;
      this.updateMute();
      return true;
    }
    // The command press, and any contact held through playback, must be
    // released before an answer can begin. It never enters the capture.
    if (this.listenHeld) return true;
    if (this.heard && !this.result?.valid && !this.pending) return false;
    if (pressed && dit && !dah && this.usable()) {
      this.listenHeld = true;
      this.playPrompt();
    }
    return true;
  }

  hardware(dit, dah, at) {
    const released = !this.contacts.dit && !this.contacts.dah;
    if (dit != null) {
      this.contacts = { dit, dah };
      if (!dit && !dah) this.neutral = true;
    }
    if (!this.active() || this.source !== 'paddle' || !this.neutral) return;
    const contacts = this.contacts;
    if (this.listenContact(this.settings.reverse ? contacts.dah : contacts.dit, this.settings.reverse ? contacts.dit : contacts.dah, dit != null && released) || !this.ready()) return;
    this.keyer ||= this.makeKeyer(false);
    if (dit == null) this.keyer.advance(this.keyTarget && !this.keyTarget.live ? Math.max(0,at - 180) : at);
    else if (!this.keyer.contacts(this.settings.reverse ? dah : dit, this.settings.reverse ? dit : dah, this.keyTarget ? Math.max(at,this.keyer.clock) : at)) {
      this.heard = this.skipReference;
      this.abort(this.heard ? 'Paddle timing was interrupted. Key the target again.' : 'Paddle timing was interrupted. Tap dit (E) to listen and try again.');
      this.updateMute();
    }
    if (!this.keyTarget && !this.keyer?.busy) this.showReleasedMatch();
  }

  keyboardContact(contact, down, owner = contact) {
    this.changeContact(owner, down ? null : contact, down ? contact : null);
  }

  changeContact(owner, from, to, at=performance.now()) {
    if (!['keyboard','midi'].includes(this.source) && !(this.source === 'vband' && !this.native)) return;
    const wasDit = this.contactHolds.dit.size > 0, wasDah = this.contactHolds.dah.size > 0;
    if (from) this.contactHolds[from].delete(owner);
    if (to) this.contactHolds[to].add(owner);
    const dit = this.contactHolds.dit.size > 0, dah = this.contactHolds.dah.size > 0;
    if (dit === wasDit && dah === wasDah) return;
    const left = this.settings.reverse ? dah : dit, right = this.settings.reverse ? dit : dah;
    if (this.listenContact(left, right, !wasDit && !wasDah) || !this.ready()) return;
    this.keyer ||= this.makeKeyer(true);
    const singleTouch = typeof owner === 'number' && !!to && dit !== dah &&
      (!wasDit && !wasDah || !!from && wasDit !== wasDah);
    if (!this.keyer.contacts(left, right, Math.max(at,this.keyer.clock), singleTouch)) {
      this.heard = this.skipReference; this.abort(this.heard ? 'Paddle timing was interrupted. Key the target again.' : 'Paddle timing was interrupted. Hear the signal again.'); this.updateMute(); return;
    }
    this.scheduleKeyer();
  }

  scheduleKeyer() {
    // Keying follows the next Morse transition independently of screen refresh.
    // A bug's manual dash has no deadline until the finger lifts.
    clearTimeout(this.keyerTimer);
    if (!this.keyer) return;
    if (!this.keyer.busy) { if (!this.keyTarget) this.showReleasedMatch(); return; }
    if (!Number.isFinite(this.keyer.due)) return;
    const delay=Math.max(1,Math.ceil(this.keyer.due-performance.now()));
    this.keyerTimer=setTimeout(()=>this.tickKeyer(),delay);
  }

  tickKeyer() {
    this.keyerTimer=null;
    if (!this.keyer || !this.usable()) return;
    this.keyer.advance(performance.now());
    this.scheduleKeyer();
  }

  key(event, down) {
    const soundSlider = event.target?.type === 'range' && event.target.closest?.('#send-setup');
    const target = event.composedPath?.()[0] || event.target;
    const editing = !soundSlider && target?.closest?.('input, textarea, select, summary, [contenteditable]:not([contenteditable="false"])');
    if (this.source === 'vband') {
      const enabled = this.active() && !this.suspended && !document.hidden && !this.blockingDialog() &&
        !editing && (!this.native || this.connection.acceptsVBand);
      if (this.vband.handle(event, down, enabled)) return;
    } else if (!down) {
      this.vband.handle(event, false, false);
    }
    const char = paddleCharacter(event.key);
    const code = event.code && event.code !== 'Unidentified' ? event.code : char;
    if (!down) {
      const held = this.heldCodes.get(code);
      if (!held) return;
      this.heldCodes.delete(code);
      event.preventDefault(); event.stopImmediatePropagation();
      if (held === 'straight') this.straight(false, event.timeStamp);
      else if (held !== 'continue') this.keyboardContact(held, false, code);
      return;
    }
    if (!this.active() || this.suspended || document.hidden || this.blockingDialog() ||
        event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
        editing || event.target?.isContentEditable) return;
    let action;
    if (event.code === 'Space' && target?.closest?.(this.keyTarget ? 'button, a[href]' : '.speed-link')) return;
    if (!this.keyTarget && char === 'e' && !this.playing && (this.result?.valid || this.pending || this.reviewTrace)) action = 'continue';
    else if (this.source === 'straight' && (event.code === 'Space' || char === ' ')) action = 'straight';
    else if (this.source === 'keyboard' && char === this.keyboardPaddles.dit) action = 'dit';
    else if (this.source === 'keyboard' && char === this.keyboardPaddles.dah) action = 'dah';
    if (action) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.repeat || this.heldCodes.has(code)) return;
      this.heldCodes.set(code, action);
      if (action === 'continue') { if (!this.inputHeld()) this.continueReview(); }
      else if (action === 'straight') this.straight(true, event.timeStamp);
      else this.keyboardContact(action, true, code);
    } else if (!this.keyTarget && event.key === 'Escape' && !soundSlider) { event.preventDefault(); this.clearAnswer(); }
  }

  finish() {
    clearTimeout(this.checkTimer);
    if (!this.usable() || this.result || this.down || this.keyer?.busy || this.inputHeld() || !this.edges.length) return;
    const s = this.getProfile().sending;
    this.result = gradeSending(this.edges, this.item.target, this.settings, this.stage, { keyerTimed: this.source !== 'straight' });
    const grade = this.result;
    if (!grade.valid) { $('send-feedback').textContent = grade.issue; return; }
    const priorChapters = sendingBadges(s);
    const award = recordSending(s, this.item.target, grade, { assisted: this.assisted, sessionId: this.sessionId, firstAttempt: this.firstAttempt, ...this.activitySource() });
    if (award.id) this.firstAttempt = false;
    this.sessionId = award.sessionId;
    this.onEarn(award.xp,award.id); this.persist();
    $('send-capture').dataset.result = grade.passed ? 'good' : 'retry';
    // Joined prosigns share patterns with some punctuation. Use the matched
    // target spelling when the transmitted groups and boundaries are correct.
    if (grade.correct) $('send-decoded').textContent = this.item.target;
    if (grade.missedGap) {
      const {left, right} = grade.missedGap;
      const tokens = sendingTokens(this.item.target).map(t => t.value);
      const mark = make('mark', 'missed-gap', tokens[left] + ' ↔ ' + tokens[right]);
      $('send-decoded').replaceChildren(tokens.slice(0,left).join(''), mark, tokens.slice(right + 1).join(''));
    }
    $('send-gap-detail').replaceChildren();
    $('send-feedback').textContent = grade.passed
      ? this.assisted ? 'Assisted practice · Try without the pattern' : `Correct · ${grade.keyerTimed && !grade.assessed.length ? 'keyer timed' : (grade.keyerTimed ? 'spacing ' : 'timing ') + grade.quality + '%'} · +${award.xp} coins`
      : grade.missedGap ? `${grade.missedGap.before} ↔ ${grade.missedGap.after} · Gap too ${grade.missedGap.actual > grade.missedGap.expected ? 'long' : 'short'}`
      : grade.correct ? 'Check timing · Try again.' : 'Check the pattern · Try again.';
    $('send-metrics').hidden = true;
    if (award.levelUp || award.badges.length) {
      const titles = award.badges.map(b => b.title);
      if (award.levelUp) for (const chapter of sendingBadges(s)) {
        if (!priorChapters.includes(chapter)) titles.push(`${chapter.name} complete`);
      }
      const levelTitle = award.levelUp && !award.nextLevel && completed(s) === SENDING_LEVELS ? 'Sending course complete' : `Sending level ${sendingLevelLabel(this.stage.level)} complete`;
      this.rewards.show({ kind: titles.length ? 'badge' : 'level', title: titles.join(' · ') || levelTitle,
        detail: award.levelUp ? (award.nextLevel ? `Up next · ${sendingStage(award.nextLevel).title}` : levelTitle) : award.badges[0].description,
        icon: award.badges[0]?.icon || 'check', badges: titles });
    }
    this.render();
    if (this.skipReference && (!award.nextLevel || sendingStage(award.nextLevel).silent || this.settings.skipPlayback)) {
      // No reference playback is needed. Keep the next target playable while
      // showing the last attempt, including when its first mark is a dit.
      const feedback = $('send-feedback').textContent;
      const review = {data:this.traceFor(this.item.target), passed:grade.passed, decoded:grade.correct ? this.item.target : grade.decoded};
      if (grade.passed) this.next({autoListen:true,feedback,reviewTrace:review});
      else { this.abort(feedback, {reviewTrace:review}); this.heard = true; this.updateMute(); }
    }
    this.scheduleReview();
  }
}
