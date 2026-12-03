import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { snapshot, verifiedSnapshot } from '../scripts/backup.mjs';
import { sanitizeCallsign } from '../public/js/progress.mjs';
import { balances, equipmentSnapshot, localLifetimeXP } from '../public/js/shack-model.mjs';
import { operatorAchievements } from '../public/js/operator-achievements.mjs';
import { digest, recordAchievements, recordStation } from './score-store.mjs';

const migration='legacy-callsigns-v1';
// The operator authorized the old Dev cohort at this point, before rollout.
const cutoff=Date.parse('2026-12-03T03:44:00Z');
const hasTable=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);

// Some early profiles kept their callsign only on the leaderboard. An owner
// with multiple historic names has no single fallback for an unnamed save.
function roster(db) {
  const fallback=new Map();
  const rows=db.prepare('SELECT save_id AS id,callsign FROM leaderboard').all();
  if (hasTable(db,'stations')) rows.push(...db.prepare('SELECT owner AS id,call AS callsign FROM stations WHERE owner IS NOT NULL').all());
  for (const row of rows) {
    const call=sanitizeCallsign(row.callsign);
    if (!fallback.has(row.id)) fallback.set(row.id,call);
    else if (fallback.get(row.id)!==call) fallback.set(row.id,'');
  }
  const result=new Map();
  for (const {id,call} of db.prepare("SELECT id,json_extract(profile,'$.callsign') AS call FROM saves ORDER BY id").iterate())
    result.set(id,call == null || (typeof call==='string' && !call.trim()) ? fallback.get(id) || '' : sanitizeCallsign(call));
  return result;
}

function datedCallsigns(store) {
  const ids=new Set(store.all(`SELECT id FROM saves WHERE updated<?
    UNION SELECT save_id FROM revisions WHERE created<? UNION SELECT save_id FROM leaderboard WHERE updated<?`,
    cutoff,cutoff/1000,cutoff).map(row=>row.id));
  // The update trigger archived the previous profile. The first change after
  // the cutoff gives the name at the cutoff, including a deliberate blank.
  const previous=new Map();
  for (const row of store.db.prepare(`SELECT save_id,json_extract(raw,'$.callsign') AS call FROM revisions
      WHERE created>=? AND reason='update' ORDER BY id`).iterate(cutoff/1000))
    if (!previous.has(row.save_id)) previous.set(row.save_id,row.call);
  const legacy=new Map(store.all('SELECT save_id,callsign FROM leaderboard WHERE updated<?',cutoff).map(row=>[row.save_id,row.callsign]));
  const result=new Map();
  for (const row of store.db.prepare("SELECT id,json_extract(profile,'$.callsign') AS call FROM saves").iterate()) {
    if (!ids.has(row.id)) continue;
    const call=previous.has(row.id) ? previous.get(row.id) : row.call;
    if (call || legacy.has(row.id)) result.set(row.id,sanitizeCallsign(call || legacy.get(row.id)));
    else if (previous.has(row.id)) result.set(row.id,'');
  }
  return result;
}

function mergeGroup(store,call,ids,originalStation) {
  const station=store.get('SELECT owner,creator FROM stations WHERE call=?',call);
  const legacyOwner=store.get('SELECT save_id FROM leaderboard WHERE callsign=?',call)?.save_id;
  const owner=[station?.owner,legacyOwner].find(id=>ids.includes(id)) || ids[0];
  const params=ids.map(()=>'?').join(',');
  if (hasTable(store.db,'callsign_requests')) {
    // Only a device already in these historical saves can resume an old
    // in-flight merge. Outside approvals were for a different set of devices.
    store.run(`UPDATE callsign_requests SET target=?,redeemed=source_device WHERE call=? AND target IN (${params})
      AND source_group IN (${params}) AND declined=0 AND redeemed IS NULL AND EXISTS
      (SELECT 1 FROM devices WHERE id=source_device AND save_id=source_group)`,owner,call,...ids,...ids);
    store.run(`UPDATE callsign_requests SET declined=1,approved_by=NULL WHERE redeemed IS NULL
      AND (target IN (${params}) OR source_group IN (${params}))`,...ids,...ids);
  }
  if (legacyOwner && ids.includes(legacyOwner) && legacyOwner!==owner &&
      !store.get('SELECT 1 FROM leaderboard WHERE save_id=?',owner))
    store.run('UPDATE leaderboard SET save_id=? WHERE save_id=?',owner,legacyOwner);
  let profile;
  for (const id of ids) {
    if (id===owner) continue;
    profile=store.combineSaves(store.save({save_id:owner}),store.save({save_id:id}),call);
  }
  // Overlapping lifetime XP is counted once, but each old save already paid
  // for its gear. Never make future practice repay this historical shortfall.
  const prior=store.get('SELECT max(prepaid_xp) AS xp FROM legacy_callsign_groups WHERE save_id=?',owner).xp || 0;
  const paid=balances(profile.shack && {...profile.shack,prepaidXP:0},0).spent;
  const prepaid=Math.max(prior,paid-localLifetimeXP(profile),0);
  store.run('INSERT OR REPLACE INTO legacy_callsign_groups VALUES(?,?,?)',owner,call,prepaid);
  if (profile.shack && (prepaid || profile.shack.prepaidXP)) {
    if (prepaid) profile.shack.prepaidXP=prepaid;
    else delete profile.shack.prepaidXP;
    store.run('UPDATE saves SET profile=? WHERE id=?',JSON.stringify(profile),owner);
  }
  // A publisher-only listing can be attached only if the same listing also
  // existed in the operator's frozen roster. Preserve its original publisher.
  if (station && !station.owner && originalStation?.creator===station.creator && !originalStation.owner)
    store.run('UPDATE stations SET owner=? WHERE call=?',owner,call);
  if (!store.get(`SELECT 1 FROM stations JOIN score_listings USING(call)
      WHERE call=? AND owner=? AND visible=1`,call,owner)) return;
  store.run('UPDATE score_listings SET best=max(best,?) WHERE call=?',profile.stats.xp,call);
  for (const [id,amount] of Object.entries(profile.credits || {}))
    store.run(`INSERT INTO score_counters VALUES(?,?,?) ON CONFLICT(call,stream)
      DO UPDATE SET amount=max(amount,excluded.amount)`,call,digest('morse-score/'+call+'/'+id),amount);
  const gear=equipmentSnapshot(profile.shack);
  if (gear) recordStation(store,call,gear);
  const achievements=operatorAchievements(profile);
  const previous=store.get('SELECT summary FROM operator_achievements WHERE call=?',call);
  if (previous) {
    const old=JSON.parse(previous.summary);
    achievements.listen=Math.max(old.listen,achievements.listen);
    achievements.send=Math.max(old.send,achievements.send);
    achievements.badges=[...new Set([...old.badges,...achievements.badges])];
  }
  recordAchievements(store,call,achievements,(profile.shack?.qslReceipts || []).map(id=>digest('morse-qsl/'+call+'/'+id)));
}

// The server's dated history or a frozen operator snapshot establishes the old
// roster. Progress and credentials always come from the live database.
export async function migrateLegacyCallsigns(store,path,snapshotDir=join(dirname(path),migration)) {
  if (path===':memory:') return;
  const db=store.db;
  db.exec(`CREATE TABLE IF NOT EXISTS legacy_callsign_migration(
    version TEXT PRIMARY KEY,completed INTEGER NOT NULL,groups_merged INTEGER NOT NULL,saves_absorbed INTEGER NOT NULL,
    devices_preserved INTEGER NOT NULL,source_sha256 TEXT,rollback_dir TEXT);
    CREATE TABLE IF NOT EXISTS legacy_callsign_groups(save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
      call TEXT NOT NULL,prepaid_xp INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(save_id,call))`);
  const completed=()=>store.get('SELECT * FROM legacy_callsign_migration WHERE version=?',migration);
  if (completed()) return;
  const verified=existsSync(snapshotDir) ? await verifiedSnapshot(snapshotDir) : null;
  if (!verified && store.get('SELECT 1 FROM legacy_callsign_migration WHERE version=?',migration+'-dated'))
    return {state:'pending',snapshotDir};
  const old=verified && new DatabaseSync(verified.source,{readOnly:true,allowExtension:false});
  try {
    if (old && (['saves','devices','leaderboard'].some(table=>old.prepare('SELECT 1 FROM '+table+' WHERE updated>=? LIMIT 1').get(cutoff)) ||
        hasTable(old,'revisions') && old.prepare('SELECT 1 FROM revisions WHERE created>=? LIMIT 1').get(cutoff/1000)))
      throw Error('Use a historical Dev snapshot from before '+new Date(cutoff).toISOString()+'.');
    db.exec('BEGIN IMMEDIATE');
    try {
      if (completed()) { db.exec('COMMIT'); return; }
      const current=roster(db), groups=new Map(), historical=old ? roster(old) : new Map();
      if (old && current.size && ![...historical.keys()].some(id=>current.has(id)))
        throw Error('The historical snapshot has no save IDs in common with the Dev database.');
      const dated=datedCallsigns(store);
      const frequency=new Map();
      for (const call of current.values()) frequency.set(call,(frequency.get(call) || 0)+1);
      let pending=false;
      for (const [id,call] of current) {
        if (!call || frequency.get(call)<2) continue;
        const established=dated.get(id) ?? historical.get(id);
        if (!old && established===undefined) pending=true;
        if (established!==call) continue;
        if (!groups.has(call)) groups.set(call,[]);
        groups.get(call).push(id);
      }
      const duplicates=[...groups].filter(([call,ids])=>{
        if (ids.length<2) return false;
        if (!old && store.get('SELECT 1 FROM stations WHERE call=? AND owner IS NULL',call)) {
          pending=true;
          return false;
        }
        return true;
      });
      const before=store.get('SELECT count(*) AS n FROM devices').n;
      const originalStations=old && hasTable(old,'stations') && old.prepare('SELECT owner,creator FROM stations WHERE call=?');
      const rollback=duplicates.length ? await snapshot(path,join(dirname(path),'legacy-callsign-backups')) : null;
      let absorbed=0;
      for (const [call,ids] of duplicates) {
        mergeGroup(store,call,ids,originalStations && originalStations.get(call));
        absorbed+=ids.length-1;
      }
      if (store.get('SELECT count(*) AS n FROM devices').n!==before ||
          store.get('SELECT count(*) AS n FROM saves').n!==current.size-absorbed || store.get('PRAGMA foreign_key_check'))
        throw Error('Historical merge verification failed.');
      if (!pending || absorbed) store.run('INSERT INTO legacy_callsign_migration VALUES(?,?,?,?,?,?,?)',
        pending ? migration+'-dated' : migration,store.now(),duplicates.length,absorbed,before,verified?.expected || null,rollback);
      db.exec('COMMIT');
      return {state:pending ? 'pending' : 'complete',groups:duplicates.length,absorbed,devices:before,rollback,
        ...(pending ? {snapshotDir} : {})};
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { old?.close(); }
}
