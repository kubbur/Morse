const key = 'morse.midi-paddles.v1';
export function midiContact(data) {
  if (!data || data.length < 3) return null;
  const [status, number, velocity] = data;
  const kind = status >> 4, channel = status & 15;
  if (![8,9,11].includes(kind) || number > 127) return null;
  if (kind === 11 && number >= 120) return {reset:true};
  return {id:[kind === 11 ? 'CC' : 'Note',channel+1,number].join(' '), down:kind === 11 ? velocity >= 64 : kind === 9 && velocity > 0};
}
export class MidiPaddles {
  constructor({change, enabled, status, storage, request}) {
    Object.assign(this,{change,enabled,status,storage,request});
    this.saved = {}; this.held = new Set(); this.blocked = new Set();
    try {this.saved = JSON.parse(storage?.getItem(key)) || {};} catch { /* Use session defaults. */ }
  }
  save() { try {this.storage?.setItem(key,JSON.stringify(this.saved));} catch { /* Session mapping remains usable. */ } }
  release() {
    const old = [...this.held]; this.held.clear();
    for (const id of old) {this.change(this.saved.dit === id ? 'dit' : 'dah',false); this.blocked.add(id);}
    this.learning = null; this.candidate = null;
  }
  async connect() {
    if (!this.request) throw new Error('This browser does not provide MIDI input.');
    if (!this.access) {this.access = await this.request(); this.access.onstatechange = () => this.refresh();}
    this.refresh();
  }
  refresh() {
    const inputs = [...(this.access?.inputs.values() || [])].filter(p=>p.state !== 'disconnected');
    if (!this.saved.device && inputs.length === 1) {this.saved.device = inputs[0].id; this.save();}
    const port = inputs.find(p=>p.id === this.saved.device);
    if (this.port !== port) {
      this.release(); this.blocked.clear();
      if (this.port) this.port.onmidimessage = null;
      this.port = port;
      if (port) port.onmidimessage = event => this.message(event.data);
    }
    this.status(inputs);
  }
  select(device) {
    this.release(); this.saved.device = device; this.save(); this.refresh();
  }
  learn(side) { this.release(); this.learning = side; this.status(); }
  message(bytes) {
    const event = midiContact(bytes);
    if (!event) return;
    if (event.reset) {this.release(); this.blocked.clear(); return;}
    const {id,down} = event;
    if (!down && this.blocked.delete(id)) return;
    if (this.blocked.has(id)) return;
    if (this.learning) {
      if (down && !this.candidate) this.candidate = id;
      if (!down && id === this.candidate) {
        const other = this.learning === 'dit' ? 'dah' : 'dit';
        if (id === this.saved[other]) {this.candidate = null; this.status(undefined,'Choose a different MIDI control for each side.'); return;}
        this.saved[this.learning] = id; this.learning = null; this.candidate = null; this.save(); this.status();
      } else if (down && id !== this.candidate) this.blocked.add(id);
      return;
    }
    const side = id === this.saved.dit ? 'dit' : id === this.saved.dah ? 'dah' : null;
    if (!side || down === this.held.has(id)) return;
    if (down && !this.enabled()) {this.blocked.add(id); return;}
    if (down) this.held.add(id); else this.held.delete(id);
    this.change(side,down);
  }
}
export function bindMidi(sender) {
  const el = id => document.getElementById(id);
  const status = (ports, message) => {
    sender.keyTarget?.inputChanged?.();
    if (ports) {
      const select = el('midi-device');
      select.replaceChildren(new Option('Select device',''),...ports.map(p=>new Option(p.name || p.id,p.id)));
      select.value = midi.saved.device || '';
    }
    for (const [side,label] of [['dit','dot'],['dah','dash']]) {
      el('midi-'+side).textContent = 'Capture '+label+(midi.saved[side] ? ' · '+midi.saved[side] : '');
    }
    el('midi-message').textContent = message || (midi.learning ? 'Press and release the '+(midi.learning === 'dit'?'dot':'dash')+' paddle.' : midi.port ? 'MIDI device connected.' : 'Connect a MIDI device to learn its paddles.');
  };
  let storage;
  try {storage = window.localStorage;} catch { /* Device storage unavailable. */ }
  const midi = new MidiPaddles({storage,status,request:navigator.requestMIDIAccess && (()=>navigator.requestMIDIAccess({sysex:false})),
    enabled:()=>sender.source === 'midi' && sender.active() && sender.inputAvailable && !sender.blockingDialog(),
    change:(side,down)=>sender.changeContact('midi-'+side, down?null:side, down?side:null)});
  const connect = async () => {try { await midi.connect(); } catch (err) {status(undefined,err.message || 'MIDI access unavailable.');}};
  el('midi-connect').onclick = connect;
  el('midi-device').onchange = e=>midi.select(e.target.value);
  for (const side of ['dit','dah']) el('midi-'+side).onclick = async () => {await connect(); if (midi.port) midi.learn(side);};
  window.addEventListener('blur',()=>midi.release());
  window.addEventListener('pagehide',()=>midi.release());
  document.addEventListener('close',()=>midi.release(),true);
  if (sender.source === 'midi' && midi.saved.device) void connect(); else status();
  return midi;
}
