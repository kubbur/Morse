// Core Audio UIDs and Chromium deviceIds are different identifiers. Match the
// Mac label, including its transport suffix, never a "Default" alias or a
// partial name. A duplicate name is safer to flag than to guess.
export function playbackSink(route, devices) {
  const outputs=devices.filter(d=>d.kind==='audiooutput' && d.deviceId &&
    d.deviceId!=='default' && d.deviceId!=='communications');
  const names=[route.source,route.name].filter(Boolean).map(s=>s.normalize());
  for (const suffix of [' ('+route.transport+')','']) {
    for (const name of names) {
      const matches=outputs.filter(d=>d.label.normalize()===name+suffix);
      if (matches.length) return matches.length===1 ? matches[0].deviceId : null;
    }
  }
  return null;
}

const unavailable='Audio output unavailable. Reconnect it or choose another output in Settings.';

export class MacAudioOutput {
  active=new Map();
  constructor(devices, report) {
    this.devices=devices;
    this.report=report;
    this.ready=new Promise(resolve=>{ this.started=resolve; });
    devices?.addEventListener?.('devicechange',()=>this.refresh());
  }
  select(route) {
    // Startup has no scan yet. A restarting helper mustn't redirect a
    // previously selected device to the system default in the meantime.
    if (route===null || (!route && this.route)) return;
    route ??= {kind:'default'};
    const prior=this.route;
    if (prior && ['kind','name','source','transport'].every(k=>prior[k]===route[k])) return;
    this.route=route;
    this.started();
    this.report('');
    this.refresh();
  }
  refresh() {
    this.selection=null;
    this.retry=false;
    for (const context of this.active.keys()) this.apply(context);
  }
  async resolveSink() {
    if (!this.route) await this.ready;
    if (this.route.kind==='default') return '';
    if (this.route.kind!=='device') return null;
    try { return playbackSink(this.route,await this.devices.enumerateDevices()); }
    catch { return null; }
  }
  apply(context) {
    const entry=this.active.get(context);
    const selection=this.selection ??= this.resolveSink();
    // Serialize switches per context. A late resolution from a previous
    // selection must never put a released receiver back on the air.
    const previous=entry.task;
    const current=()=>this.active.get(context)===entry && selection===this.selection;
    entry.task=(async()=>{
      const id=await selection;
      await previous;
      if (!current() || context.state==='closed') return false;
      try {
        if (id===null) throw Error(unavailable);
        if ((context.sinkId ?? '')!==id) await context.setSinkId(id);
        if (!current()) return false;
        if (context.state!=='running') await context.resume();
        if (current()) this.report('');
        return true;
      } catch {
        if (!current()) return false;
        // Never redirect an explicit Bluetooth selection to the jack or
        // speakers when the device disappears. Keep the audio clock alive.
        try { await context.setSinkId({type:'none'}); }
        catch { await context.suspend().catch(()=>{}); }
        if (current()) {
          this.retry=true;
          this.report(unavailable);
        }
        return false;
      }
    })();
    return entry.task;
  }
  async resume(context) {
    let entry=this.active.get(context);
    if (!entry) {
      const onError=()=>this.refresh();
      context.addEventListener?.('error',onError);
      entry={onError};
      this.active.set(context,entry);
    }
    // Core Audio can see a newly connected device before Chromium does.
    // Retry on the next playback even if no devicechange was delivered.
    if (this.retry) this.refresh();
    let task=this.apply(context);
    while (this.active.get(context)===entry) {
      const ok=await task;
      if (entry.task!==task) { task=entry.task; continue; }
      if (!ok && this.active.get(context)===entry) throw Error(unavailable);
      break;
    }
  }
  suspend(context) {
    const entry=this.active.get(context);
    if (entry) context.removeEventListener?.('error',entry.onError);
    this.active.delete(context);
    if (!this.active.size) this.selection=null;
    return context.suspend();
  }
}
