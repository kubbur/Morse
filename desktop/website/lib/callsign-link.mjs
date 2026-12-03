import { createHash } from 'node:crypto';
import { sanitizeCallsign } from '../public/js/progress.mjs';
import { syncProfile } from '../public/js/sync-data.mjs';
import { digest } from './score-store.mjs';
import { SyncError } from './sync-store.mjs';

const day = 86400000;
const fail = (status, message) => { throw new SyncError(status, message); };
const issuedToken = ticket => createHash('sha256').update('Morse callsign device v1/' + ticket).digest('base64url');
const displayCode = id => String(100000 + parseInt(id.slice(0,10),16) % 900000);

export class CallsignLinks {
  constructor(store) {
    this.store = store;
    store.db.exec(`CREATE TABLE IF NOT EXISTS callsign_requests(
      id TEXT PRIMARY KEY, call TEXT NOT NULL, target TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
      source_group TEXT, source_device TEXT REFERENCES devices(id) ON DELETE CASCADE, label TEXT NOT NULL,
      code TEXT NOT NULL, expires INTEGER NOT NULL, approved_by TEXT REFERENCES devices(id) ON DELETE CASCADE,
      redeemed TEXT REFERENCES devices(id) ON DELETE CASCADE, declined INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS callsign_requests_target ON callsign_requests(target,expires);
      CREATE TABLE IF NOT EXISTS callsign_publisher_confirmations(key TEXT PRIMARY KEY REFERENCES publishers(key) ON DELETE CASCADE);`);
  }
  mark(device, publisher) {
    const s = this.store;
    if (device) s.run('INSERT OR IGNORE INTO callsign_confirmations VALUES(?)',device.save_id);
    if (publisher) s.run('INSERT OR IGNORE INTO callsign_publisher_confirmations VALUES(?)',publisher);
  }
  status(device, publisher) {
    const s = this.store;
    const done = device ? s.get('SELECT 1 FROM callsign_confirmations WHERE save_id=?',device.save_id)
      : publisher && s.get('SELECT 1 FROM callsign_publisher_confirmations WHERE key=?',publisher);
    const incoming = device && s.get(`SELECT r.id,r.call,r.label,r.code,
        (SELECT count(*) FROM devices WHERE save_id=r.source_group) AS sourceDevices
      FROM callsign_requests r WHERE r.target=? AND r.expires>? AND r.approved_by IS NULL AND r.redeemed IS NULL AND r.declined=0
      ORDER BY r.expires,r.id LIMIT 1`,device.save_id,s.now());
    return {done:!!done, recognized:!!device, callsign:device ? JSON.parse(s.save(device).profile).callsign : '', incoming:incoming || null};
  }
  entry(call) {
    return this.store.get(`SELECT st.owner,st.creator,coalesce(l.visible,1) AS visible FROM stations st
      LEFT JOIN score_listings l ON l.call=st.call WHERE st.call=?`,call);
  }
  target(call, device, entry) {
    const s = this.store, source = device?.save_id;
    if (entry?.owner && entry.owner!==source && s.get(`SELECT 1 FROM saves WHERE id=? AND
        coalesce(json_extract(profile,'$.callsign'),'') IN ('',?) AND EXISTS(SELECT 1 FROM devices WHERE save_id=saves.id)`,entry.owner,call)) return entry.owner;
    const groups = s.all(`SELECT id FROM saves WHERE json_extract(profile,'$.callsign')=? AND id!=?
      AND EXISTS(SELECT 1 FROM devices WHERE save_id=saves.id) ORDER BY id LIMIT 2`,call,source || '');
    return groups.length===1 ? groups[0].id : null;
  }
  begin(device, publisher, body, id) {
    const s = this.store, call = sanitizeCallsign(body.callsign);
    if (!call) fail(400,'Enter a valid callsign.');
    const entry = this.entry(call), listed = !!entry?.visible;
    const sourceCall = device && JSON.parse(s.save(device).profile).callsign;
    this.mark(device,publisher);
    if (sourceCall && sourceCall!==call) return {state:'different',listed:false};
    if (sourceCall===call && s.get("SELECT 1 FROM sqlite_schema WHERE name='legacy_callsign_groups' AND type='table'") &&
        s.get('SELECT 1 FROM legacy_callsign_groups WHERE save_id=? AND call=?',device.save_id,call)) return {state:'recognized',listed};
    const target = this.target(call,device,entry);
    if (target) {
      const prior = s.get('SELECT * FROM callsign_requests WHERE id=?',id);
      if (prior && (prior.call!==call || prior.target!==target || prior.source_device!==(device?.id || null)))
        fail(409,'Start a new link request.');
      const count = s.get('SELECT count(*) n FROM callsign_requests WHERE target=? AND redeemed IS NULL AND declined=0',target).n;
      if (!prior && count>=8 && listed) fail(429,'There are several outstanding requests. Try again after a linked device reviews them.');
      if (!prior && count<8) {
        const label = String(body.label || 'Browser').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,40);
        s.run('INSERT INTO callsign_requests(id,call,target,source_group,source_device,label,code,expires) VALUES(?,?,?,?,?,?,?,?)',
          id,call,target,device?.save_id || null,device?.id || null,label,displayCode(id),s.now()+day);
      }
      // Unlisted private saves and unknown names have the same public response.
      return {state:listed || sourceCall===call ? 'requested' : 'quiet',listed,...(device ? {recognized:true} : {})};
    }
    if (device && (sourceCall===call || entry?.owner===device.save_id)) return {state:'recognized',listed};
    if (publisher && entry?.creator===publisher && !entry.owner) return {state:'publisher',listed};
    return {state:listed ? 'public' : 'quiet',listed,...(device ? {recognized:true} : {})};
  }
  dispatch(token, publisherToken, legacy, body) {
    const s=this.store;
    return s.transaction(()=>{
      const current = s.device(token);
      const device = current || (!token && body.legacy===true ? s.device(legacy) : null);
      const credential = current ? token : device ? legacy : null;
      const key = publisherToken && digest(publisherToken);
      const publisher = key && s.get(`SELECT key FROM publishers WHERE key=? AND NOT EXISTS
        (SELECT 1 FROM revoked_publishers WHERE key=publishers.key)`,key)?.key;
      if (body.op==='status') return this.status(device,publisher);
      if (body.op==='skip') {
        if (/^[0-9a-f]{64}$/.test(body.ticket || '')) s.run('DELETE FROM callsign_requests WHERE id=? AND redeemed IS NULL',digest(body.ticket));
        this.mark(device,publisher); return {done:true};
      }
      if (body.op==='resume') {
        if (!device) fail(403,'This browser has no active private connection.');
        return {...s.snapshot(device),...(!current ? {setToken:credential} : {})};
      }
      s.run('DELETE FROM callsign_requests WHERE expires<=?',s.now());
      if (body.op==='approve' || body.op==='decline') {
        const request=s.get('SELECT * FROM callsign_requests WHERE id=? AND target=?',String(body.id),device?.save_id || '');
        if (!device || !request) fail(404,'This device request is no longer available.');
        if (request.declined && body.op==='approve' || request.approved_by && body.op==='decline')
          fail(409,'Another linked device already reviewed this request.');
        if (!request.approved_by && !request.declined) {
          if (body.op==='approve') s.run('UPDATE callsign_requests SET approved_by=?,expires=? WHERE id=?',device.id,s.now()+day,request.id);
          else s.run('UPDATE callsign_requests SET declined=1 WHERE id=?',request.id);
        }
        return this.status(device,publisher);
      }
      if (!/^[0-9a-f]{64}$/.test(body.ticket || '')) fail(400,'Invalid device request.');
      const id=digest(body.ticket);
      if (body.op==='begin') return this.begin(device,publisher,body,id);
      if (body.op==='publisher') {
        const call=sanitizeCallsign(body.callsign), entry=this.entry(call);
        const resumed=s.device(issuedToken(body.ticket));
        if (publisher && entry?.creator===publisher && resumed && entry.owner===resumed.save_id && (!device || device.id===resumed.id))
          return {...s.snapshot(resumed),setToken:issuedToken(body.ticket)};
        if (!call || !publisher || entry?.creator!==publisher || (entry.owner && entry.owner!==device?.save_id))
          fail(409,'The station changed. Check your callsign again.');
        if (device && JSON.parse(s.save(device).profile).callsign!==call) fail(409,'This browser is already linked to another save.');
        if (this.target(call,device,entry)) fail(409,'A private group now exists. Check your callsign again.');
        if (device) return {...s.snapshot(device),...(!current ? {setToken:credential} : {})};
        if (s.get('SELECT 1 FROM publisher_devices p JOIN devices d ON d.id=p.device WHERE p.key=?',publisher))
          fail(409,'Use the device already linked to this publisher.');
        const created=this.createDevice(body);
        s.run('INSERT INTO publisher_devices(key,device) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET device=excluded.device',publisher,created.id);
        s.run('UPDATE stations SET owner=? WHERE call=? AND owner IS NULL',created.save_id,call);
        this.mark(created,publisher);
        return {...s.snapshot(created),setToken:issuedToken(body.ticket)};
      }
      const request=s.get('SELECT * FROM callsign_requests WHERE id=?',id);
      if (body.op==='cancel') { s.run('DELETE FROM callsign_requests WHERE id=? AND redeemed IS NULL',id); return {state:'cancelled'}; }
      if (request?.source_device && request.source_device!==device?.id) fail(403,'Use the device that requested this link.');
      if (body.op==='poll') {
        if (!request) return {state:'waiting',code:displayCode(id)};
        if (request.declined) return {state:'closed'};
        return {state:request.redeemed || request.approved_by ? 'approved' : 'waiting',code:request.code};
      }
      if (body.op!=='finish') fail(400,'Unknown callsign link action.');
      if (request?.redeemed) {
        const joined=s.device(request.source_device ? credential : issuedToken(body.ticket));
        if (!joined || joined.id!==request.redeemed || joined.save_id!==request.target || device && device.id!==joined.id)
          fail(409,'The saved device connection changed.');
        return {...s.snapshot(joined),...(!current ? {setToken:request.source_device ? credential : issuedToken(body.ticket)} : {})};
      }
      if (!request?.approved_by || request.declined) fail(403,'Approve this request on a linked device first.');
      const approver=s.get('SELECT * FROM devices WHERE id=? AND save_id=?',request.approved_by,request.target);
      const entry=this.entry(request.call);
      const approvedCall=approver && JSON.parse(s.save(approver).profile).callsign;
      if (!approver || (approvedCall ? approvedCall!==request.call : entry?.owner!==request.target))
        fail(409,'The approving account changed. Request a new link.');
      if (device && (device.id!==request.source_device || device.save_id!==request.source_group))
        fail(409,'This browser changed accounts. Request a new link.');
      if (device && JSON.parse(s.save(device).profile).callsign && JSON.parse(s.save(device).profile).callsign!==request.call)
        fail(409,'The requesting account changed its callsign.');
      if (!device && s.get('SELECT count(*) n FROM devices WHERE save_id=?',request.target).n>=8)
        fail(409,'All eight device slots are in use. Disconnect an unused device before approving a new one.');
      const joined=device || this.createDevice({...body,callsign:request.call});
      // These devices already belong to the two groups being joined. Complete
      // matching requests in either direction, including a request on another tab.
      if (device) {
        s.run(`UPDATE callsign_requests SET target=?,approved_by=?,redeemed=source_device
          WHERE call=? AND source_group=? AND target=? AND declined=0 AND redeemed IS NULL
          AND source_device IN (SELECT id FROM devices WHERE save_id=?)`,approver.save_id,joined.id,request.call,approver.save_id,joined.save_id,approver.save_id);
        s.run(`UPDATE callsign_requests SET approved_by=?,redeemed=source_device
          WHERE call=? AND source_group=? AND target=? AND declined=0 AND redeemed IS NULL
          AND source_device IN (SELECT id FROM devices WHERE save_id=?)`,approver.id,request.call,joined.save_id,approver.save_id,joined.save_id);
      }
      s.combineSaves(s.save(approver),s.save(joined),request.call);
      const result=s.get('SELECT * FROM devices WHERE id=?',joined.id);
      this.mark(result,publisher);
      s.run('UPDATE callsign_requests SET redeemed=? WHERE id=?',joined.id,id);
      return {...s.snapshot(result),...(!current ? {setToken:device ? credential : issuedToken(body.ticket)} : {})};
    });
  }
  createDevice(body) {
    const s=this.store, token=issuedToken(body.ticket);
    if (s.device(token)) fail(409,'This device request has already been used.');
    const profile=syncProfile({...body.profile,callsign:body.callsign});
    const {device}=s.ensure(null,profile,body.label);
    s.run('UPDATE devices SET token=? WHERE id=?',digest(token),device.id);
    s.run('UPDATE foundations SET raw=? WHERE save_id=?',JSON.stringify(syncProfile(body.foundation || profile)),device.save_id);
    return s.device(token);
  }
}
