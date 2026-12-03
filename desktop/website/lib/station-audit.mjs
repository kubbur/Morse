// This file also runs by itself, read-only, inside an existing Morse website container.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const fingerprint=value=>createHash('sha256').update(value).digest('hex');

// Pair approval records both snapshots, optionally updates the destination, then removes the joining save.
export const approvedPairLinks = `SELECT p.save_id AS parent,r.save_id AS child FROM revisions p
  JOIN revisions r ON r.reason='removed' AND r.raw=p.raw AND
    (r.id=p.id+1 OR (r.id=p.id+2 AND EXISTS
      (SELECT 1 FROM revisions u WHERE u.id=p.id+1 AND u.save_id=p.save_id AND u.reason='update')))
  WHERE p.reason='paired-joining'`;

// A reference identifies the destination and the station as last inspected. It grants no access.
export function stationTargets(db, call, saveId = null) {
  const filters=[], values=[];
  if (call!==null) { filters.push('s.call=?'); values.push(call); }
  if (saveId!==null) { filters.push('t.id=?'); values.push(saveId); }
  const where=filters.length ? 'WHERE '+filters.join(' AND ') : '';
  const rows=db.prepare(`SELECT s.call, s.owner, s.creator, t.id AS destination, coalesce(l.visible,1) AS visible,
      coalesce(l.revision,0) AS revision, count(d.id) AS devices, group_concat(d.id ORDER BY d.id) AS members
    FROM stations s LEFT JOIN score_listings l ON l.call=s.call
    JOIN saves t ON json_extract(t.profile,'$.callsign')=s.call
    JOIN devices d ON d.save_id=t.id
    ${where} GROUP BY t.id ORDER BY t.id`).all(...values);
  return rows.map(row=>({...row,visible:!!row.visible,
    reference:fingerprint(JSON.stringify(['morse-station-recovery-v1',row.call,row.owner,row.creator,row.revision,row.destination,row.members])).slice(0,24)}));
}

export function assessStations(db,requestedCall) {
  const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE name IN ('account_keys','account_google')").all().map(row=>row.name));
  const accountEvidence=[...tables].map(table=>'EXISTS(SELECT 1 FROM '+table+' WHERE save_id=s.owner)');
  const stations=db.prepare(`SELECT s.call,s.owner,s.creator,
    (SELECT count(*) FROM devices WHERE save_id=s.owner) AS ownerHasDevice,
    EXISTS(SELECT 1 FROM saves WHERE id=s.owner) AS ownerExists,
    (EXISTS(SELECT 1 FROM recovery_codes WHERE save_id=s.owner)${accountEvidence.map(test=>' OR '+test).join('')}) AS ownerHasRecovery,
    EXISTS(SELECT 1 FROM revoked_publishers WHERE key=s.creator) AS originalPublisherRevoked,
    coalesce((SELECT visible FROM score_listings WHERE call=s.call),1) AS visible,
    d.save_id AS publishingSave FROM stations s
    LEFT JOIN publisher_devices p ON p.key=s.creator
    LEFT JOIN devices d ON d.id=p.device AND NOT EXISTS(SELECT 1 FROM revoked_publishers WHERE key=p.key)
    ORDER BY s.call`).all();
  const byCall=new Map();
  for (const t of stationTargets(db,null)) {
    if (!byCall.has(t.call)) byCall.set(t.call,[]);
    byCall.get(t.call).push(t);
  }
  const noNamedGroup={publisherCredentialOnly:0,ownerHasRegisteredDevices:0,ownerHasRecoveryMethod:0,
    ownerHasNoRegisteredDeviceOrRecovery:0,ownerSaveMissing:0,noRecordedController:0};
  const report={checked:stations.length,visibleEntries:stations.filter(s=>s.visible).length,connected:0,
    withoutCandidate:0,noNamedGroup,proven:[],needsReview:[]};
  if (requestedCall) report.requestedEntry=null;
  const parents=db.prepare(`WITH RECURSIVE family(id) AS (
    SELECT ? UNION SELECT edge.parent FROM family JOIN (${approvedPairLinks}) edge ON edge.child=family.id
  ) SELECT id FROM family WHERE EXISTS(SELECT 1 FROM devices WHERE save_id=family.id)`);
  for (const station of stations) {
    const candidates=byCall.get(station.call) || [];
    const current=candidates.some(t=>t.destination===station.owner);
    const others=candidates.filter(t=>t.destination!==station.owner);
    const hasPublisher=/^[a-f0-9]{64}$/.test(station.creator) && !station.originalPublisherRevoked;
    const ownerState=!station.owner ? (hasPublisher ? 'publisherCredentialOnly' : 'noRecordedController') :
      !station.ownerExists ? 'ownerSaveMissing' : station.ownerHasDevice ? 'ownerHasRegisteredDevices' :
      station.ownerHasRecovery ? 'ownerHasRecoveryMethod' : 'ownerHasNoRegisteredDeviceOrRecovery';
    if (station.call===requestedCall) report.requestedEntry={callsign:station.call,visible:!!station.visible,ownerState,
      originalPublisherEligible:hasPublisher,registeredOwnerDevices:station.ownerHasDevice,
      matchingPrivateGroups:candidates.length,ownerGroupHasThisCallsign:current};
    if (current && (!others.length || station.creator.startsWith('recovered:'))) { report.connected++; continue; }
    if (!others.length) { report.withoutCandidate++; noNamedGroup[ownerState]++; continue; }
    // A surviving owner's login continues to control its station. An open investigation
    // can use both credentials or an operator decision. Imports and callsign text are never proof.
    if (!station.ownerHasDevice) {
      const authorized=new Set(station.owner ? parents.all(station.owner).map(row=>row.id) : []);
      if (station.publishingSave) authorized.add(station.publishingSave);
      const matches=others.filter(t=>authorized.has(t.destination));
      if (matches.length===1 && authorized.size===1) {
        report.proven.push(matches[0]);
        continue;
      }
    }
    report.needsReview.push(station.call);
  }
  return report;
}

function preflight() {
  const channel=process.argv[2] || 'stable';
  const callsign=process.argv[3];
  if (process.argv.length>4 || callsign!==undefined && !/^[A-Z0-9][A-Z0-9/]{1,15}$/.test(callsign))
    throw Error('Usage: station-audit.mjs stable|dev [CALLSIGN]');
  const origins={stable:'https://morse.kubbur.digital',dev:'https://morse-dev.kubbur.digital'};
  const origin=process.env.MORSE_PUBLIC_ORIGIN;
  if (!Object.hasOwn(origins,channel) || origin!==origins[channel]) throw Error('Select the running container for the requested Morse hostname.');
  const path=process.env.MORSE_SYNC_PATH;
  if (!path || !isAbsolute(path) || !statSync(path).isFile()) throw Error('Select its existing persistent website database.');
  const db=new DatabaseSync(path,{readOnly:true,allowExtension:false});
  try {
    db.exec('PRAGMA query_only=ON');
    db.exec('BEGIN');
    const report=assessStations(db,callsign);
    const devices=db.prepare('SELECT count(*) AS n FROM devices').get().n;
    return {checkedAt:new Date().toISOString(),origin,registeredDevices:devices,leaderboardEntries:report.checked,
      connected:report.connected,withRecordedLink:report.proven.length,needsReview:report.needsReview.length,
      withoutMatchingDeviceGroup:report.withoutCandidate,withoutNamedGroupByOwner:report.noNamedGroup,
      visibleEntries:report.visibleEntries,...(callsign ? {requestedEntry:report.requestedEntry} : {})};
  } finally { db.close(); }
}
if (process.argv[1]==='-' && import.meta.url.endsWith('/[eval1]') ||
    process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(preflight(),null,2)); }
  catch (error) { console.error(error.message);process.exitCode=1; }
}
