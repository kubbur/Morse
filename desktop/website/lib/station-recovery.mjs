import { sanitizeCallsign } from '../public/js/progress.mjs';
import { digest } from './score-store.mjs';
import { SyncError } from './sync-store.mjs';
import { assessStations, stationTargets } from './station-audit.mjs';

const reject = (status,message) => { throw new SyncError(status,message); };

export function checkAllStations(db, repair=false) {
  const report=assessStations(db);
  if (repair) for (const target of report.proven) reconnectStation(db,target);
  return {...report,proven:report.proven.map(t=>t.call)};
}

// Called inside a write transaction after the caller has independently authorized this target.
export function reconnectStation(db, target) {
  const {call,destination}=target;
  if (target.owner===destination) return;
  // Carry the public XP already acknowledged above the receipt ledger into the new
  // owner's baseline. Replayed rounds keep their IDs. New rounds can advance a
  // higher public score even if the destination has a lower private balance.
  db.prepare(`UPDATE stations SET owner=?,creator=?,historical=max(historical,
    coalesce((SELECT best FROM score_listings WHERE call=stations.call),0) -
    (SELECT coalesce(sum(xp),0) FROM score_results WHERE call=stations.call)) WHERE call=?`)
    .run(destination,'recovered:'+target.reference,call);
  db.prepare("UPDATE score_listings SET writer='',generation=0 WHERE call=?").run(call);
  db.prepare('UPDATE publishers SET enabled=0 WHERE call=? AND enabled=1').run(call);
  db.prepare('DELETE FROM legacy_score_grants WHERE call=?').run(call);
  db.prepare('DELETE FROM visibility_receipts WHERE call=?').run(call);
  // The modern station already carries the migrated XP and dates. Its obsolete v1 projection
  // would recreate the old owner on startup if the recovered station were erased later.
  db.prepare('DELETE FROM leaderboard WHERE callsign=?').run(call);
}

export function recoverStation(store, token, publisher, legacy, body) {
  const {callsign,reference,code}=body;
  if (!callsign || sanitizeCallsign(callsign)!==callsign) reject(400,'Enter a valid callsign.');
  const commit=body.confirm===true;
  const allowed=commit ? ['callsign','confirm','reference','code'] : ['callsign'];
  if (Object.keys(body).some(key=>!allowed.includes(key)) || commit && (typeof reference!=='string' || !/^[a-f0-9]{24}$/.test(reference)) ||
      code!==undefined && (typeof code!=='string' || !/^[\w-]{32}$/.test(code)))
    reject(400,'Invalid leaderboard recovery request.');
  const linked = credential => {
    const device=store.device(credential);
    return device && !store.get('SELECT 1 FROM invites WHERE claimant=? AND expires>?',device.id,store.now()) ? device : null;
  };
  const check = () => {
    const device=linked(token);
    if (!device) reject(403,'Use a device linked to the save you want to keep.');
    const [target]=stationTargets(store.db,callsign,device.save_id);
    if (!target) {
      if (!commit && JSON.parse(store.save(device).profile).callsign===callsign) return {state:'unlisted'};
      reject(409,'Save your callsign and sync this device, then check its entry again.');
    }
    if (target.owner===device.save_id) return {state:'owned',visible:target.visible};
    const original=legacy && linked(legacy);
    const key=publisher && digest(publisher);
    const browserProof=!!((original && original.save_id===target.owner) ||
      (key && key===target.creator && !store.get('SELECT 1 FROM revoked_publishers WHERE key=?',key)));
    if (!commit) return {state:'split',reference:target.reference,visible:target.visible,browserProof};
    if (reference!==target.reference) reject(409,'The leaderboard entry changed. Check it again.');
    const codeOwner=code && store.get('SELECT save_id FROM recovery_codes WHERE hash=?',digest(code));
    if (!browserProof && !(target.owner && codeOwner?.save_id===target.owner))
      reject(403,'Use the original save’s recovery code or give the recovery reference to the website operator.');
    reconnectStation(store.db,target);
    return {state:'owned',visible:target.visible};
  };
  return commit ? store.transaction(check) : check();
}
