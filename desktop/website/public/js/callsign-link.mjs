import { mergeProgress, syncProfile } from './sync-data.mjs';
import { pairedProgress } from './initial-merge.mjs';
import { sanitizeCallsign } from './progress.mjs';

const newTicket = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2,'0')).join('');
const lifetime = 86400000;

export class CallsignLink {
  constructor(station, label, chooseSharing) {
    this.station=station;
    this.label=label;
    this.chooseSharing=chooseSharing;
    this.status={};
  }
  get local() { return this.station.storage.row().callsignWelcome || {}; }
  write(changes) {
    const store=this.station.storage;
    store.atomic(()=>{ store.row().callsignWelcome={...this.local,...changes}; });
  }
  request(op,body={}) {
    const allowLegacy=!!this.station.legacyJournal && this.station.legacyJournal()!==undefined;
    return this.station.request('callsign-link',{op,...body,legacy:allowLegacy});
  }
  applySharing() {
    const choice=this.local.publication;
    if (!choice) return;
    const store=this.station.storage;
    store.atomic(()=>{
      if (store.row().generation===choice.generation) this.chooseSharing?.(choice.callsign,choice.share);
      this.write({publication:null});
    });
  }
  async check() {
    if (this.local.skipPending) {
      await this.request('skip',{ticket:this.local.skipPending.ticket});
      this.write({skipPending:false});
    }
    this.applySharing();
    this.status=await this.request('status');
    if (this.status.done && !this.local.done) this.write({done:true});
    else if (this.status.recognized && !this.status.done && this.local.done && !this.local.pending) this.write({done:false});
    if (this.status.recognized && this.status.done && !this.station.meta() && !this.local.pending)
      await this.attach('resume');
    return this.status;
  }
  skip() {
    const ticket=this.local.pending?.ticket;
    this.write({done:true,pending:null,publication:null,skipPending:{ticket}});
    return this.request('skip',{ticket}).then(()=>this.write({skipPending:false}));
  }
  async submit(callsign,share) {
    callsign=sanitizeCallsign(callsign);
    if (!callsign) throw Error('Enter a valid callsign.');
    const pending=this.local.pending;
    if (pending && pending.callsign!==callsign) await this.cancel();
    const ticket=this.local.pending?.ticket || newTicket();
    this.write({pending:{...this.local.pending,callsign,ticket,share,generation:this.station.storage.row().generation,expires:Date.now()+lifetime,phase:'begin'}});
    return this.begin();
  }
  async begin() {
    const p=this.local.pending;
    const result=await this.request('begin',{callsign:p.callsign,ticket:p.ticket,label:this.label});
    if ((result.recognized || result.state==='recognized') && !this.station.meta()) await this.attach('resume');
    const publication=result.listed ? {callsign:p.callsign,share:p.share,generation:p.generation} : null;
    if (result.state==='publisher') {
      this.write({publication,pending:{...p,phase:'publisher'}});
      await this.attach('publisher');
    } else if (result.state==='requested' || result.state==='quiet') {
      this.write({done:true,publication,pending:{...p,phase:'waiting',quiet:result.state==='quiet'}});
    } else this.write({done:true,publication,pending:null});
    this.applySharing();
    return result;
  }
  async attach(op) {
    const s=this.station;
    if (s.meta()) await s.flush();
    return s.exclusive(async()=>{
      const p=this.local.pending;
      if (op!=='resume' && !p) return;
      let submitted;
      let body={};
      if (op!=='resume') {
        submitted=p.submitted || syncProfile(s.getProfile());
        if (!p.submitted) this.write({pending:{...p,submitted}});
        body={callsign:p.callsign,ticket:p.ticket,label:this.label,profile:submitted,foundation:s.storage.row().foundation || submitted};
      }
      const result=await this.request(op,body);
      if (!result.connected || !result.profile) throw Error('The website did not confirm the private link.');
      s.backup();
      s.storage.atomic(()=>{
        const meta=s.meta();
        if (meta) s.apply(s.receive(result,meta));
        else {
          const local=syncProfile(s.getProfile());
          const merged=submitted ? mergeProgress(submitted,local,result.profile)
            : pairedProgress(result.profile,local,result.profile,s.storage.row().foundation || local).profile;
          const next={version:1,epoch:result.epoch,seq:result.seq,revision:result.revision,base:result.profile};
          s.receive(result,next);
          s.applyProfile(merged,{replace:true});
        }
        if (op!=='resume') this.write({done:true,pending:null});
      });
      s.schedule(0);
      return result;
    });
  }
  async poll() {
    const p=this.local.pending;
    if (!p) return {};
    if (p.expires<=Date.now()) { this.write({pending:null}); return {state:'expired'}; }
    if (p.phase==='begin') return this.begin();
    if (p.phase==='publisher') { await this.attach('publisher'); this.applySharing(); return {state:'linked'}; }
    const result=await this.request('poll',{ticket:p.ticket});
    if (result.state==='approved') { await this.attach('finish'); return {state:'linked'}; }
    if (result.state==='closed') this.write({pending:null});
    return result;
  }
  async decide(id,approve) {
    this.status=await this.request(approve ? 'approve' : 'decline',{id});
    return this.status;
  }
  async cancel() {
    const p=this.local.pending;
    if (p) await this.request('cancel',{ticket:p.ticket});
    this.write({done:true,pending:null});
  }
}
