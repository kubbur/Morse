import { equipmentSnapshot, mergeShack } from './shack-model.mjs';
import { operatorAchievements } from './operator-achievements.mjs';
import { DeviceSync } from './device-sync.mjs';
import { ShackFeed } from './shack-feed.mjs';
import { newProfile, STORAGE_KEY } from './progress.mjs';
import { publicReceiptKey, publicSnapshot, scoreSnapshot } from './practice-storage.mjs';
import { syncProfile, syncChanged, hasLocalChanges, mergeProgress, playbackOnDevice } from './sync-data.mjs';
import { pairedProgress } from './initial-merge.mjs';

export class Station extends DeviceSync {
  constructor(options) {
    super(options);
    this.mac=options.mac;
    this.canPublish=options.canPublish || (() => true);
    this.canScoreByCallsign=options.canScoreByCallsign || (() => false);
    this.canRecoverStation=options.canRecoverStation || (() => false);
    this.canSync=options.canSync || (() => true);
    this.requestImpl=options.transport;
    this.legacyJournal=options.legacyJournal;
    this.onScoresPublished = options.onScoresPublished;
    this.privateEnabled=false;
  }
  async exchange(action, body={}) {
    const learner=this.getProfile().id;
    const scope=action.startsWith('shack/') ? 'band' : learner;
    let result;
    if (this.requestImpl) return this.requestImpl(action,{scope,body});
    if (!this.mac && action==='shack/leave') this.shackFeed?.close(body.token);
    if (this.mac) result=await this.mac.exchange(action,{scope,body});
    else if (action==='shack/poll' && body.live) result=await (this.shackFeed ??= new ShackFeed()).next(body);
    else {
      const response=await fetch('/api/v2/'+action,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        headers:{'Content-Type':'application/json','X-Morse-Sync':'2'},body:JSON.stringify({scope,body}),signal:AbortSignal.timeout(10000)});
      const data=await response.json().catch(()=>({error:'Service unavailable. Practice is saved here.'}));
      result={status:response.status,...data};
    }
    if (this.disposed || learner!==this.getProfile()?.id) throw new Error('Learner changed.');
    if (result.status>=400) throw Object.assign(new Error(result.error || 'Saved locally. Waiting to reconnect.'),{status:result.status});
    return result;
  }
  request(action,body={}) {
    if (action==='leaderboard') return this.exchange('scores/leaderboard');
    if (action==='start' || action==='join') body={...body,foundation:this.storage.row().foundation || syncProfile(newProfile())};
    return this.exchange('private/'+action,{...body, profileVersion:2});
  }
  async adoptWebsiteProfile() {
    if (!this.legacyJournal || this.status.connected || this.meta()) return false;
    return this.exclusive(async () => {
      if (this.meta()) return false;
      const raw=this.legacyJournal();
      if (raw===undefined) return false;
      let result;
      try { result=await this.request('adopt'); }
      catch (error) { if (error.status===403) return false; throw error; }
      this.backup();
      let previous;
      try { previous=JSON.parse(raw); } catch { /* Older browsers may have only the device cookie. */ }
      const current=syncProfile(this.getProfile());
      let base=previous?.epoch===result.epoch ? previous.base : null;
      if (base && previous.pending && previous.pending.seq<=result.seq) base=previous.pending.profile;
      this.storage.atomic(()=>{
        if (previous?.replacement || previous?.pending) {
          // Resume the old device sequence, including writes whose acknowledgement was lost.
          this.save(previous);
        } else {
          const merged=base ? mergeProgress(base,current,result.profile)
            : pairedProgress(result.profile,current,result.profile,this.storage.row().foundation || current).profile;
          this.applyProfile(merged);
          this.save({version:1,base:result.profile,epoch:result.epoch,seq:result.seq,revision:result.revision});
        }
      });
      return true;
    });
  }
  async start(label,options) {
    await this.adoptWebsiteProfile();
    return super.start(label,options);
  }
  async join(invitation,label) {
    if (await this.adoptWebsiteProfile()) await this.flush();
    return super.join(invitation,label);
  }
  changed(profileChanged = true) {
    super.changed();
    if (profileChanged && this.status.synced && this.confirmedMeta) {
      try {
        if (hasLocalChanges(this.confirmedMeta,syncProfile(this.getProfile()))) this.report({message:'Changes waiting to upload'});
      } catch (error) { this.report({message:error.message,error:true}); }
    }
    const row=this.storage.row();
    if (this.hasScores(row)) this.queueScores();
  }
  equipmentChange(row) {
    const p=this.getProfile(), listing=row.listings?.[p.callsign];
    if (row.practice?.call===p.callsign) return null;
    if (!p.leaderboard || !p.callsign || (row.listings && !listing?.visible) || row.visibilityQueue?.length) return null;
    const station=equipmentSnapshot(p.shack);
    if (!station) return null;
    const body={callsign:p.callsign,generation:row.generation,revision:listing?.revision || 0,station};
    return JSON.stringify(body)===row.postedEquipment ? null : body;
  }
  achievementChange(row) {
    const p = this.getProfile(), listing = row.listings?.[p.callsign];
    if (!p.leaderboard || !listing?.visible || row.visibilityQueue?.length ||
        row.private && !this.status.synced || this.achievementsRetryAt > Date.now()) return null;
    const body = {callsign:p.callsign,generation:row.generation,revision:listing.revision,achievements:operatorAchievements(p)};
    const acked = new Set(listing.postedCards || []);
    const cards = (p.shack?.qslReceipts || Object.keys(p.shack?.cards || {})).filter(id=>!acked.has(id)).slice(0,64);
    return cards.length || JSON.stringify(body) !== row.postedAchievements ? {body,cards} : null;
  }
  async publishAchievements(row) {
    const change = this.achievementChange(row);
    if (!change) return;
    const {body,cards} = change;
    try {
      const keys = await Promise.all(cards.map(id=>publicReceiptKey('morse-qsl',body.callsign,id)));
      if (this.disposed || this.storage.row().generation !== body.generation) return;
      const receipt = await this.exchange('scores/achievements',keys.length ? {...body,qslReceipts:keys} : body);
      if (JSON.stringify(receipt.achievements) !== JSON.stringify(body.achievements)) throw Error('The website did not confirm the achievements.');
      if (keys.length && JSON.stringify(receipt.qslReceipts) !== JSON.stringify(keys)) throw Error('The website did not confirm the QSL cards.');
      if (this.storage.failed || this.storage.row().generation !== body.generation) return;
      this.storage.atomic(() => {
        const current = this.storage.row();
        current.postedAchievements = JSON.stringify(body);
        const listing = current.listings?.[body.callsign];
        if (listing && Number.isSafeInteger(receipt.qslCards) && receipt.qslCards > 0)
          listing.qslCards = Math.max(listing.qslCards || 0,receipt.qslCards);
        if (listing && cards.length) listing.postedCards = [...new Set([...(listing.postedCards || []),...cards])];
      });
      this.onScoresPublished?.();
    } catch (error) {
      if (error.status !== 404) throw error;
      this.achievementsRetryAt = Date.now()+60000;
    }
  }
  acceptEquipment(remote) {
    if (!remote) return;
    const p=this.getProfile(), merged=mergeShack(p.shack,remote);
    if (JSON.stringify(equipmentSnapshot(p.shack))===JSON.stringify(equipmentSnapshot(merged))) return;
    const state=JSON.parse(this.storage.getItem(STORAGE_KEY));
    const saved=state.profiles.find(learner=>learner.id===p.id);
    if (!saved) return;
    saved.shack=merged;
    this.storage.setItem(STORAGE_KEY,JSON.stringify(state));
    p.shack=merged;
  }
  async publishEquipment() {
    const row=this.storage.row(), body=this.equipmentChange(row);
    if (!body || (this.gearRetryAt || 0)>Date.now()) return;
    let receipt;
    try { receipt=await this.exchange('scores/station',body); }
    catch(error) {
      if (error.status!==404) throw error;
      this.gearRetryAt=Date.now()+60000;
      return;
    }
    const p=this.getProfile();
    if (!p.leaderboard || p.callsign!==body.callsign || row.generation!==body.generation || this.storage.failed) return;
    if (!receipt.station) throw Error('The website did not acknowledge the station.');
    this.storage.atomic(()=>{
      this.acceptEquipment(receipt.station);
      row.postedEquipment=JSON.stringify(body);
    });
    this.onScoresPublished?.();
  }
  hasScores(row) {
    const practice = row.practice;
    if (practice && practice.call === this.getProfile().callsign)
      return !!(row.visibilityQueue?.length || row.needsConsent || this.getProfile().leaderboard && row.scores.length);
    if (row.visibilityQueue?.length || (this.gearRetryAt || 0)<=Date.now() && this.equipmentChange(row)) return true;
    if (!row.listings) return row.needsConsent || row.scores.length || row.history?.decision === 'queued';
    const p = this.getProfile(), listing = row.listings[p.callsign];
    if (!p.leaderboard || !listing?.visible) return false;
    return row.scores.length || JSON.stringify(scoreSnapshot(p,row)) !== JSON.stringify(listing.local) || !!this.achievementChange(row);
  }
  rememberListing(call, receipt, snapshot, intent, keys = {}, accepted) {
    const row = this.storage.row(), p = this.getProfile();
    if (!Number.isSafeInteger(receipt.revision) || receipt.revision < 0 || !Number.isSafeInteger(receipt.xp) || receipt.xp < 0 || ![true,false,null].includes(receipt.visible))
      throw Error('The website returned an invalid listing.');
    if (receipt.covered !== undefined && (!receipt.covered || typeof receipt.covered !== 'object' || Array.isArray(receipt.covered) ||
        Object.entries(receipt.covered).some(([id,n]) => !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(n) || n < 0 || n > 1e9)))
      throw Error('The website returned invalid score counters.');
    let updateChoice = false;
    this.storage.atomic(() => {
      const last = row.listings[call] || {};
      if (receipt.revision < (last.revision || 0)) return;
      if (intent?.coveredThrough && snapshot && receipt.visible) {
        // Only an owner can publish this snapshot. Its total already includes these rounds.
        const lastCovered=row.scores.findIndex(result=>result.id===intent.coveredThrough);
        if (lastCovered>=0) row.scores=row.scores.slice(lastCovered+1);
      }
      row.listings[call] = { ...last, revision:receipt.revision, visible:receipt.visible === true,
        ...(Number.isSafeInteger(receipt.qslCards) && receipt.qslCards > 0 ? {qslCards:Math.max(last.qslCards || 0,receipt.qslCards)} : {}),
        xp:Math.max(last.xp || 0,receipt.xp), ...(snapshot && (receipt.visible || last.sentEarned == null) ? {sentEarned:snapshot.earned || 0} : {}),
        ...(receipt.absoluteOnly ? {absoluteOnly:true} : {}), ...(snapshot ? {local:snapshot,ackXP:Math.max(receipt.xp,snapshot.xp),
          covered:Object.fromEntries(Object.entries(snapshot.marks).map(([id,n])=>[id,receipt.covered?.[keys[id]] ?? n]))} : {}) };
      if (accepted) row.scores = row.scores.filter(r=>!accepted.has(r.id));
      if (intent) row.visibilityQueue = row.visibilityQueue.filter(i => i.call !== call || i.generation !== intent.generation);
      if (p.callsign === call && !row.visibilityQueue?.some(i => i.call === call) && receipt.visible !== null && p.leaderboard !== receipt.visible) {
        updateChoice = true;
        if (!receipt.visible) row.scores = [];
        const state = JSON.parse(this.storage.getItem(STORAGE_KEY));
        const saved = state.profiles.find(p => p.id === this.getProfile().id);
        if (saved) saved.leaderboard = receipt.visible;
        this.storage.setItem(STORAGE_KEY,JSON.stringify(state));
      }
    });
    if (updateChoice) p.leaderboard = receipt.visible;
  }
  async observeListing() {
    const p = this.getProfile(), row = this.storage.row(), call = p.callsign;
    const practice = row.practice?.call === call;
    if (!this.canPublish() || this.publishing || !call || (!row.listings?.[call] && !practice) || row.visibilityQueue?.length || this.storage.failed) return;
    const generation = row.generation;
    const receipt = await this.exchange('scores/listing',{callsign:call,...(this.canScoreByCallsign() ? {includePractice:true} : {})});
    if (this.getProfile().callsign !== call || this.storage.row().generation !== generation || this.storage.failed) return;
    if (receipt.practiceOnly) {
      if (!practice || row.practice.revision!==receipt.revision || row.practice.xp!==receipt.xp || row.practice.visible!==receipt.visible)
        this.savePracticeStatus(call,receipt);
      return;
    }
    if (practice) {
      this.resumeOwnerSharing(p,call);
      this.changedScoresOnReconnect();
      return;
    }
    const last = this.storage.row().listings[call];
    if (receipt.revision < last.revision) return;
    if (receipt.visible && p.leaderboard && receipt.station) this.acceptEquipment(receipt.station);
    if (receipt.revision === last.revision && receipt.xp <= last.xp && (receipt.qslCards || 0) <= (last.qslCards || 0)) return;
    this.rememberListing(call,receipt,null);
    this.changedScoresOnReconnect();
    this.onStatus(this.status);
  }
  savePracticeStatus(call, receipt, intent, accepted, pause=false) {
    const p=this.getProfile(), row=this.storage.row();
    if (receipt.practiceOnly!==true || typeof receipt.visible!=='boolean' || !Number.isSafeInteger(receipt.revision) || receipt.revision<0 ||
        !Number.isSafeInteger(receipt.xp) || receipt.xp<0) throw Error('Invalid public practice response.');
    let stopped=false;
    this.storage.atomic(()=>{
      if (accepted) row.scores=row.scores.filter(result=>!accepted.has(result.id));
      if (intent) row.visibilityQueue=row.visibilityQueue.filter(choice=>choice!==intent);
      if (call!==p.callsign) return;
      const changed = row.practice?.call===call && row.practice.revision!==receipt.revision;
      if (p.leaderboard && (pause || !receipt.visible || changed && !intent)) {
        const state=JSON.parse(this.storage.getItem(STORAGE_KEY));
        state.profiles.find(learner=>learner.id===p.id).leaderboard=false;
        this.storage.setItem(STORAGE_KEY,JSON.stringify(state));
        stopped=true;
        row.listingError=receipt.visible ? 'The station’s sharing changed. Enable sharing again to send new rounds.' : 'The station owner has hidden this callsign.';
      } else if (intent || accepted) delete row.listingError;
      row.practice={call,revision:receipt.revision,visible:receipt.visible,xp:receipt.xp};
      if (row.listings) delete row.listings[call];
      row.needsConsent=false;
    });
    if (stopped) p.leaderboard=false;
    this.onStatus(this.status);
  }
  resumeOwnerSharing(p,call) {
    const row=this.storage.row();
    this.storage.atomic(()=>{
      delete row.practice;
      if (!row.listings) { row.generation++; row.needsConsent=true; return; }
      row.needsConsent=false;
      const choice=row.visibilityQueue?.find(intent=>intent.call===call);
      if (choice) {
        // A contributor's opt-out applied to this device alone. A queued opt-in
        // still has actual round IDs that must reach the recovered owner's ledger.
        if (!choice.visible) row.visibilityQueue=row.visibilityQueue.filter(intent=>intent!==choice);
        else delete choice.coveredThrough;
        return;
      }
      if (row.visibilityQueue?.length || call!==p.callsign || !p.leaderboard) return;
      // Reconfirm the owner's existing sharing choice with the normal profile protocol.
      row.visibilityQueue=[{call:p.callsign,visible:true,generation:++row.generation,revision:null,snapshot:scoreSnapshot(p,row)}];
    });
  }
  async flushPractice(p, row, access, call, intent, current) {
    const enabled=intent ? intent.visible : p.leaderboard;
    const expected=intent ? intent.revision : row.practice?.call===call ? row.practice.revision : null;
    if (enabled && (!access.visible || expected!=null && access.revision!==expected)) {
      this.savePracticeStatus(call,access,intent,undefined,true);
      return;
    }
    const results=enabled ? row.scores.slice(0,25) : [];
    const receipt=await this.exchange('scores/practice',{callsign:call,generation:intent?.generation ?? row.generation,
      revision:access.revision,enabled,results});
    if (!current()) return;
    const accepted=new Set(Array.isArray(receipt.acknowledged) ? receipt.acknowledged : []);
    if (!Array.isArray(receipt.acknowledged) || accepted.size!==results.length || results.some(r=>!accepted.has(r.id)))
      throw Error('The website did not acknowledge this score batch.');
    this.savePracticeStatus(call,receipt,intent,accepted);
    this.onScoresPublished?.();
  }
  async flushListing(access) {
    const p = this.getProfile(), row = this.storage.row(), generation = row.generation;
    const current = () => this.getProfile().id === p.id && this.storage.row().generation === generation && !this.storage.failed;
    if (!access) await this.exchange('scores/session');
    if (!current()) return;
    const intent = row.visibilityQueue?.[0];
    if (intent) {
      const callsign = intent.call;
      const keys = {};
      let receipt;
      try {
        if (intent.revision === null) {
          const state = access || await this.exchange('scores/listing',{callsign});
          if (!current()) return;
          if (intent.visible && state.visible === false) {
            // An offline device without a previously observed revision cannot
            // tell whether someone hid the callsign after it queued this show.
            this.rememberListing(callsign,state,null,intent);
            this.storage.atomic(() => { row.listingError = 'This callsign is hidden. Check the box again to show it on the leaderboard.'; });
            this.onScoresPublished?.();
            return;
          }
          this.storage.atomic(() => { intent.revision = state.revision; });
        }
        const body = {callsign,generation:intent.generation,revision:intent.revision,visible:intent.visible};
        if (intent.visible) Object.assign(body,await publicSnapshot(callsign,intent.snapshot,keys,row));
        if (!current()) return;
        receipt = await this.exchange('scores/visibility',body);
      } catch (error) {
        if (!current()) return;
        if (error.status === 404 && intent.legacyFence) {
          await this.exchange('scores/consent',{callsign,generation:intent.generation,enabled:false});
          if (current()) this.storage.atomic(() => { intent.legacyFence=false; });
        }
        if (error.status === 403 && !intent.visible && callsign !== p.callsign && current()) {
          this.storage.atomic(() => { row.visibilityQueue = row.visibilityQueue.filter(i => i !== intent); });
          return;
        }
        if (error.status !== 409 || !current()) throw error;
        receipt = await this.exchange('scores/listing',{callsign});
        if (!current()) return;
        this.rememberListing(callsign,receipt,null,intent);
        this.storage.atomic(() => { this.storage.row().listingError = 'Visibility changed on another device. Its choice is shown here.'; });
        this.onScoresPublished?.();
        return;
      }
      if (!current()) return;
      // The snapshot on a hide stays on this installation. It anchors XP
      // earned privately if the owner later chooses to show the total again.
      this.rememberListing(callsign,receipt,intent.visible === receipt.visible ? intent.snapshot : null,intent,keys);
      this.onScoresPublished?.();
      return;
    }
    const callsign = p.callsign, listing = row.listings[callsign];
    if (!p.leaderboard || !listing?.visible) return;
    const snapshot = scoreSnapshot(p,row), results = row.scores.slice(0,25);
    const keys = {};
    const total = { ...snapshot, xp:this.storage.practiceScore(p) };
    const body = {callsign,generation,revision:listing.revision,results,...await publicSnapshot(callsign,total,keys,row)};
    if (!current()) return;
    let receipt;
    try { receipt = await this.exchange('scores/total',body); }
    catch (error) {
      if (error.status !== 409 || !current()) throw error;
      const actual = await this.exchange('scores/listing',{callsign});
      if (!current()) return;
      if (actual.revision === listing.revision) throw error;
      this.rememberListing(callsign,actual,null);
      if (actual.visible) {
        // A hide and re-show on another device fences older score batches. Its
        // new public baseline already includes the lifetime total.
        this.storage.atomic(() => { this.storage.row().scores = []; });
      }
      this.onScoresPublished?.();
      return;
    }
    if (!current()) return;
    const accepted = new Set(Array.isArray(receipt.acknowledged) ? receipt.acknowledged : []);
    if (!Array.isArray(receipt.acknowledged) || accepted.size !== results.length || results.some(r=>!accepted.has(r.id))) throw Error('The website did not acknowledge this score batch.');
    this.rememberListing(callsign,receipt,snapshot,null,keys,accepted);
    this.onScoresPublished?.();
  }
  queueScores(delay=200) {
    if (!this.canPublish() || this.scoreTimer || this.disposed) return;
    this.scoreTimer=setTimeout(()=>{ this.scoreTimer=null; void this.flushScores(); },delay);
  }
  consentChanged() {
    const row=this.storage.row(), p=this.getProfile();
    const hide=row.visibilityQueue?.find(i=>!i.visible);
    if (this.publishing && hide && row.practice?.call===hide.call && !this.storage.failed) {
      void this.exchange('scores/practice',{callsign:hide.call,revision:row.practice.revision,generation:hide.generation,enabled:false,results:[]}).catch(()=>{});
    } else if (this.publishing && row.listings && hide && !this.storage.failed) {
      // Apply an explicit hide promptly even with an earlier request in flight.
      void this.flushListing().catch(() => {});
    } else if (this.publishing && !row.listings && !p.leaderboard && !this.storage.failed) {
      // Fence a submit that has left this process. The server rejects its old generation.
      void this.exchange('scores/consent',{generation:row.generation,callsign:p.callsign,enabled:false}).catch(()=>{});
    }
    this.changed();
  }
  async flush() {
    if (this.storage.failed) throw new Error('Local storage must be available before syncing.');
    return super.flush();
  }
  async flushScores() {
    if (!this.canPublish() || this.publishing || this.disposed || this.storage.failed) return;
    this.publishing=true;
    try {
      const profile=this.getProfile(), owner=profile.id, row=this.storage.row(owner);
      if (!this.hasScores(row)) return;
      const generation=row.generation, current=()=>!this.storage.failed && this.getProfile().id===owner && this.storage.row(owner).generation===generation;
      const intent=row.visibilityQueue?.[0], call=intent?.call || profile.callsign || row.practice?.call;
      let access;
      if (call && this.canScoreByCallsign()) {
        await this.exchange('scores/session');
        if (!current()) return;
        access=await this.exchange('scores/listing',{callsign:call,includePractice:true});
        if (!current()) return;
        if (access.practiceOnly) {
          await this.flushPractice(profile,row,access,call,intent,current);
          this.scoreError=null;
          return;
        }
        if (row.practice?.call===call) {
          this.resumeOwnerSharing(profile,call);
          this.scoreError=null;
          return;
        }
      }
      if (row.listings) {
        await this.flushListing(access);
        await this.publishEquipment();
        await this.publishAchievements(row);
        this.scoreError = null;
        return;
      }
      if (!access) await this.exchange('scores/session');
      if (!current()) return;
      await this.exchange('scores/consent',{generation,callsign:profile.callsign,enabled:profile.leaderboard});
      if (!current()) return;
      this.storage.atomic(()=>{ this.storage.row(owner).needsConsent=false; });
      if (!profile.leaderboard) return;
      const pending=this.storage.row(owner).scores.slice(0,25);
      if (pending.length) {
        const body={generation,results:pending};
        await this.exchange('scores/prepare',body);
        if (!current()) return;
        const receipt=await this.exchange('scores/submit',body);
        if (!current()) return;
        const accepted=new Set(receipt.acknowledged);
        this.storage.atomic(()=>{ const now=this.storage.row(owner); now.scores=now.scores.filter(r=>!accepted.has(r.id)); });
        if (pending.some(r => accepted.has(r.id))) this.onScoresPublished?.();
      }
      const history=this.storage.row(owner).history;
      if (current() && history?.decision==='queued') {
        await this.exchange('scores/history',{generation,id:history.id,xp:history.xp});
        if (current()) {
          this.storage.atomic(()=>{ this.storage.row(owner).history.decision='published'; });
          this.onScoresPublished?.();
        }
      }
      if (current()) await this.publishEquipment();
      this.scoreError=null;
    } catch(error) {
      this.scoreError = error.status === 404 && this.storage.row().listings
        ? 'Waiting for the website leaderboard update. Your visibility change or score is saved here.' : error.message;
    }
    finally {
      this.publishing=false;
      if (!this.disposed) {
        const row=this.storage.row();
        if (this.hasScores(row)) this.queueScores(this.scoreError?15000:50);
        this.onStatus(this.status);
      }
    }
  }
  async tick() {
    // Only an explicit link or restore starts private network traffic.
    if (this.canSync() && this.meta()) await super.tick();
    if (!this.disposed) {
      await this.checkReturningStation();
      this.changedScoresOnReconnect();
    }
  }
  async checkReturningStation() {
    if (!this.canRecoverStation() || !this.status.connected || this.status.waiting || this.status.error || this.storage.failed) return;
    const p=this.getProfile(), row=this.storage.row(), epoch=this.meta()?.epoch;
    if (!epoch || !p.callsign || !p.leaderboard || !row.choiceSet || !row.listings || row.listings[p.callsign]?.visible) return;
    const callsign=p.callsign, key=JSON.stringify([p.id,epoch,callsign,row.generation]);
    if (this.checkedStation===key || this.checkingStation || this.recoveryRetryAt>Date.now()) return;
    this.checkingStation=true;
    try {
      const generation=row.generation;
      const current=()=>!this.disposed && this.getProfile()?.callsign===callsign && this.getProfile().leaderboard &&
        this.meta()?.epoch===epoch && this.storage.row().generation===generation;
      let result=await this.exchange('private/station-recovery',{callsign});
      if (!current()) return;
      if (result.state==='split' && result.browserProof && (this.mac || !this.legacyJournal || this.legacyJournal()!==undefined))
        result=await this.exchange('private/station-recovery',{callsign,reference:result.reference,confirm:true});
      if (!current()) return;
      if (result.state==='owned' && row.practice?.call===callsign) this.storage.atomic(()=>{row.needsConsent=true;});
      this.checkedStation=key;
    } catch { this.recoveryRetryAt=Date.now()+60000; }
    finally { this.checkingStation=false; }
  }
  changedScoresOnReconnect() {
    const row=this.storage.row();
    if (this.hasScores(row)) this.queueScores();
  }
  apply(meta) {
    if (!meta?.remote || meta.pending || meta.replacement || !this.ready()) return meta;
    if (meta.force && meta.previous && hasLocalChanges(meta.previous,syncProfile(this.getProfile()))) {
      const retry={version:1,...meta.previous};
      this.save(retry);this.schedule(0);return retry;
    }
    delete meta.previous;
    const applied=this.storage.atomic(()=>super.apply(meta));
    this.report({message:'Synced',error:false}, applied);
    return applied;
  }
  report(changes, meta) {
    if (changes.message || changes.error) changes.synced = false;
    if (changes.message === 'Synced' && meta?.base) {
      const local = syncProfile(this.getProfile());
      const remote = meta.remote || meta.base;
      const settings = remote.sending?.settings || {};
      changes.localPlaybackOnly = !Object.hasOwn(settings,'continueMode') || !Object.hasOwn(settings,'pauseSeconds');
      if (changes.waiting || (changes.waiting === undefined && this.status.waiting)) changes.message = 'Waiting for approval';
      else if (meta.pending || meta.replacement) changes.message = 'Changes waiting to upload';
      else if (meta.force || (meta.remote && syncChanged(playbackOnDevice(meta.base, local.sending.settings), playbackOnDevice(meta.remote, local.sending.settings)))) changes.message = 'Applying website progress';
      else {
        changes.synced = !hasLocalChanges(meta, local);
        this.confirmedMeta = changes.synced ? meta : null;
        changes.message = changes.synced ? 'Progress synced' : 'Changes waiting to upload';
      }
    }
    super.report(changes);
  }
  receive(result,meta) {
    const row=this.storage.row();
    if (result.connected && this.getProfile().leaderboard && ((!this.status.connected && !row.listings) ||
        (row.practice && (!this.status.connected || meta && meta.epoch!==result.epoch)))) {
      this.storage.atomic(() => { this.storage.row().needsConsent = true; });
      this.queueScores();
    }
    if (meta && result.connected && meta.epoch!==result.epoch && !meta.pending) {
      if (hasLocalChanges(meta,syncProfile(this.getProfile()))) {
        this.schedule(0); return meta;
      }
      const previous={base:meta.base,epoch:meta.epoch,seq:meta.seq,revision:meta.revision,localPlayback:meta.localPlayback,spacingPreference:meta.spacingPreference,localSendWpm:meta.localSendWpm,legacySendingSessions:meta.legacySendingSessions,legacySendActivity:meta.legacySendActivity,legacyShack:meta.legacyShack};
      const received=super.receive(result,meta);
      if (received?.force) {received.previous=previous;this.save(received);}
      return received;
    }
    return super.receive(result,meta);
  }
  async recover(code,replaceDevice) {
    const p=this.getProfile();
    if (p.stats.total || p.stats.xp || p.sending.attempts || p.settings.courseLevel>1 || p.sending.level>1) throw new Error('This device already has progress. Use a pairing link to combine the two saves, or use the recovery code on a fresh installation.');
    if (this.meta()) throw new Error('Disconnect this device before restoring another profile.');
    this.backup();
    const response=await this.request('recover',{code,replaceDevice});
    if (response.chooseDevice) return response.devices;
    this.storage.atomic(()=>this.apply(this.receive(response,null)));
    this.schedule(0);
  }
  dispose() { clearTimeout(this.scoreTimer); super.dispose(); }
}
