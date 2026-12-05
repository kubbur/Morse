import test from 'node:test';
import assert from 'node:assert/strict';
import { keyLabel, loadKeyboardPaddles, paddleCharacter, saveKeyboardPaddles } from '../website/public/js/keyboard-paddles.mjs';
import { SendingUI } from '../website/public/js/send-ui.mjs';
import { importState, newState, sanitizeSettings, speedEdit, mirrorSendingSpeed } from '../website/public/js/progress.mjs';
import { channelSpeeds, speedGroup } from '../website/public/js/shack-model.mjs';
import { sanitizeSendingSettings } from '../website/public/js/sending.mjs';
import { hasLocalChanges, mergeProgress, syncProfile } from '../website/public/js/sync-data.mjs';
import { practiceSpeeds } from '../website/public/js/shared-sound.mjs';

test('linked speed edits follow both dials, survive sync and preserve old independent spacing', () => {
  const state = newState(), p = state.profiles[0], base = syncProfile(p);
  const edit = updates => {
    p.settings = sanitizeSettings({...p.settings, ...speedEdit(p.settings,updates)});
    mirrorSendingSpeed(p);
    return [p.settings.wpm,p.settings.farnsworth,p.sending.settings.wpm,p.sending.settings.farnsworth];
  };
  assert.equal(p.settings.linkSpeeds,true);
  assert.deepEqual(edit({wpm:18}),[18,18,30,30]);
  assert.deepEqual(edit({farnsworth:27}),[27,27,30,30]);
  assert.deepEqual(edit({farnsworth:1}),[5,5,30,30]);
  edit({linkSpeeds:false});
  assert.equal(importState(JSON.stringify(state)).profiles[0].settings.linkSpeeds,false);
  const equal = mergeProgress(base,syncProfile(p),base);
  assert.equal(equal.settings.linkSpeeds,false);
  const legacy=structuredClone(equal);
  delete legacy.settings.linkSpeeds;
  assert.equal(hasLocalChanges({base:legacy},equal),false);
  assert.deepEqual(edit({wpm:20}),[20,5,30,30]);
  assert.deepEqual(edit({farnsworth:1}),[20,1,30,30]);
  assert.deepEqual(edit({linkSpeeds:true}),[20,20,30,30]);
  assert.equal(sanitizeSettings({wpm:30,farnsworth:15}).linkSpeeds,false);
  assert.equal(sanitizeSettings({wpm:15,farnsworth:15}).linkSpeeds,true);
});

test('RX, TX and Shack keep independent spacing and links through a reload and concurrent first edits', () => {
  const state = newState(), p = state.profiles[0];
  Object.assign(p.settings,{wpm:22,sendWpm:22,farnsworth:15,linkSpeeds:false});
  mirrorSendingSpeed(p);
  const base = syncProfile(p), remote = structuredClone(base);
  const edit = (profile,mode,updates) => {
    profile.settings = sanitizeSettings({...profile.settings,...speedEdit(profile.settings,updates,mode)});
    mirrorSendingSpeed(profile);
  };
  edit(p,'rx',{linkSpeeds:true});
  edit(p,'rx',{wpm:35});
  edit(remote,'tx',{wpm:18});
  edit(remote,'shack',{linkSpeeds:true});
  edit(remote,'shack',{farnsworth:26});
  for (const merged of [mergeProgress(base,p,remote),mergeProgress(base,remote,p)]) {
    const saved = importState(JSON.stringify({...state,activeId:merged.id,profiles:[merged]})).profiles[0];
    const ui = Object.assign(Object.create(SendingUI.prototype), {getProfile:()=>saved});
    assert.deepEqual(practiceSpeeds(saved.settings,'rx'),{wpm:35,farnsworth:35,linkSpeeds:true});
    assert.deepEqual([ui.settings.wpm,ui.settings.farnsworth,ui.settings.linkSpeeds],[18,15,false]);
    ui.keyTarget = {}; // solo QSO, without live channel limits
    assert.deepEqual([ui.settings.wpm,ui.settings.farnsworth,ui.settings.linkSpeeds],[26,26,true]);
    assert.equal(hasLocalChanges({base:merged},syncProfile(saved)),false);
  }
});

test('on-air sending and independent spacing respect both frequency limits without changing the saved speeds', () => {
  const p = newState().profiles[0];
  const ui = Object.assign(Object.create(SendingUI.prototype), { getProfile:()=>p });
  for (const [center,min,max] of [[7026,8,12],[7031,12,25],[7036,25,80]]) {
    for(let f=center-2; f<=center+2; f++) {
      const group = speedGroup(f);
      ui.keyTarget = {speeds:s=>channelSpeeds(group,s.wpm,s.farnsworth,s.linkSpeeds)};
      for(const [wpm,spacing,actual,spaced] of [[5,1,min,min],[80,1,max,min],[80,80,max,max],[max,max-1,max,max-1],[min,80,min,min]]) {
        Object.assign(p.settings,{shackWpm:wpm,shackFarnsworth:spacing,shackLinkSpeeds:false});
        assert.deepEqual([ui.settings.wpm,ui.settings.farnsworth],[actual,spaced]);
        assert.deepEqual([p.settings.shackWpm,p.settings.shackFarnsworth],[wpm,spacing]);
      }
      Object.assign(p.settings,{shackWpm:5,shackFarnsworth:5,shackLinkSpeeds:true});
      assert.deepEqual([ui.settings.wpm,ui.settings.farnsworth],[min,min]);
    }
  }
  assert.deepEqual(channelSpeeds(speedGroup(7040),30,2),{wpm:30,farnsworth:2});
  ui.keyTarget=null;
  assert.deepEqual([ui.settings.wpm,ui.settings.farnsworth],[30,30]);
});

test('the sending pause and mode migrate, export and merge as independent learning preferences', () => {
  const state = newState(), profile = state.profiles[0], base = syncProfile(profile);
  delete profile.sending.settings.continueMode;
  delete profile.sending.settings.pauseSeconds;
  const old = importState(JSON.stringify(state)).profiles[0].sending.settings;
  assert.equal(old.continueMode, 'timed'); assert.equal(old.pauseSeconds, 2);
  for (const [value, expected] of [[-2, 0.5], [0.5, 0.5], [3.76, 3.8], [100, 15], [NaN, 2], ['5', 2]]) {
    assert.equal(sanitizeSendingSettings({ pauseSeconds: value }).pauseSeconds, expected);
  }
  assert.equal(sanitizeSendingSettings({ continueMode: 'other' }).continueMode, 'timed');
  profile.sending.settings.pauseSeconds = 4.5;
  const remote = structuredClone(base); remote.sending.settings.continueMode = 'manual';
  const merged = mergeProgress(base, profile, remote);
  assert.equal(merged.sending.settings.continueMode, 'manual');
  assert.equal(merged.sending.settings.pauseSeconds, 4.5);
  state.profiles[0] = merged;
  const restored = importState(JSON.stringify(state));
  assert.deepEqual(restored.profiles[0].sending.settings, merged.sending.settings);
});

test('paddle characters follow the keyboard layout and the button choice stays on the device', t => {
  const data = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
  } });
  t.after(() => previous ? Object.defineProperty(globalThis, 'localStorage', previous) : delete globalThis.localStorage);
  assert.deepEqual(loadKeyboardPaddles(), { dit: 'z', dah: 'x', showButtons: true });
  for (const [input, expected] of [['Ö', 'ö'], ['o\u0308', 'ö'], ['?', '?'], ['7', '7'], [' ', ' '], ['Control', ''], ['Dead', ''], ['\n', '']]) {
    assert.equal(paddleCharacter(input), expected);
  }
  assert.equal(keyLabel('ö'), 'Ö'); assert.equal(keyLabel(' '), 'Space');
  const chosen = { dit: 'ö', dah: '?', showButtons: false };
  saveKeyboardPaddles(chosen);
  assert.deepEqual(loadKeyboardPaddles(), chosen);
  assert.doesNotMatch(JSON.stringify(syncProfile(newState().profiles[0])), /showButtons|keyboard-paddles/);
  saveKeyboardPaddles({ dit: 'a', dah: 'A', showButtons: false });
  assert.deepEqual(loadKeyboardPaddles(), { dit: 'z', dah: 'x', showButtons: false });
});

test('timed playback measures from the last key-up and never cuts through a Farnsworth word gap', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = newState(), profile = state.profiles[0];
  Object.assign(profile.settings, { wpm: 30, farnsworth: 30 });
  Object.assign(profile.sending.settings, { pauseSeconds: 3 });
  const document = { classList: { toggle() {} }, removeAttribute() {}, dataset: {} };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { getElementById: () => document } });
  t.after(() => previous ? Object.defineProperty(globalThis, 'document', previous) : delete globalThis.document);
  const ui = Object.assign(Object.create(SendingUI.prototype), { getProfile: () => profile, source: 'straight',
    item: { target: 'E E' }, edges: [], down: false, ready: () => true, paintTrace() {}, paintCapture() {}, showReleasedMatch() {} });
  let completions = 0;
  ui.finish = () => { completions++; };
  ui.edge({ down: true, at: 0 }); ui.edge({ down: false, at: 40 });
  t.mock.timers.tick(2700); ui.edge({ down: true, at: 2740 });
  t.mock.timers.tick(400); assert.equal(completions, 0);
  ui.edge({ down: false, at: 3140 });
  t.mock.timers.tick(2999); assert.equal(completions, 0);
  t.mock.timers.tick(1); assert.equal(completions, 1);
  profile.sending.settings.pauseSeconds = 0.5; profile.settings.farnsworth = 3;
  assert.ok(ui.idleDelay() > 3000);
  profile.sending.settings.continueMode = 'manual'; profile.sending.settings.pauseSeconds = 15;
  assert.equal(ui.idleDelay(), ui.inputPause());
  profile.settings.wpm = 25; profile.settings.farnsworth = 5;
  profile.sending.settings.continueMode = 'timed'; profile.sending.settings.pauseSeconds = 0.8;
  assert.ok(ui.idleDelay() > 3000, 'Allow the full gap while a spaced word is outstanding');
  ui.item.target = 'P';
  assert.equal(ui.idleDelay(), 800, 'A single letter never needs a Farnsworth word gap');
  ui.item.target = 'E E'; ui.patternComplete = true;
  assert.equal(ui.idleDelay(), 800, 'The selected pause applies after the complete answer');
});
