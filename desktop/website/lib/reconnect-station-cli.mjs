import { DatabaseSync } from 'node:sqlite';
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { stableOrigin, devOrigin } from '../public/js/service-origin.mjs';
import { checkAllStations, reconnectStation } from './station-recovery.mjs';

import { stationTargets } from './station-audit.mjs';
import { sanitizeCallsign } from '../public/js/progress.mjs';

function run() {
  const [call,option,reference,...extra]=process.argv.slice(2);
  const apply=option==='--apply';
  if (!call || call!=='--all' && sanitizeCallsign(call)!==call || extra.length || (option!==undefined && !apply) || apply && (call==='--all' || !/^[a-f0-9]{24}$/.test(reference)))
    throw Error('Usage: node lib/reconnect-station-cli.mjs --all | CALLSIGN [--apply RECOVERY_REFERENCE]');
  const origin=process.env.MORSE_PUBLIC_ORIGIN;
  if (![stableOrigin,devOrigin].includes(origin)) throw Error('Select the running Morse website for the intended channel.');
  const path=process.env.MORSE_SYNC_PATH;
  if (!path || !isAbsolute(path) || !statSync(path).isFile()) throw Error('The configured website database must exist.');
  const db=new DatabaseSync(path,{readOnly:!apply,allowExtension:false});
  try {
    db.exec('PRAGMA busy_timeout=3000');
    db.exec(apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
    if (call==='--all') return {mode:'preview',...checkAllStations(db)};
    const targets=stationTargets(db,call);
    if (!apply) {
      return {callsign:call,mode:'preview',candidates:targets.map(t=>({reference:t.reference,pairedDevices:t.devices,
        ownership:t.owner===t.destination ? 'already connected' : 'different save',entryVisible:t.visible}))};
    }
    const done=targets.find(t=>t.owner===t.destination && t.creator==='recovered:'+reference);
    if (done) {
      db.exec('COMMIT');
      return {callsign:call,mode:'already connected',pairedDevices:done.devices,entryVisible:done.visible};
    }
    const target=targets.find(t=>t.reference===reference);
    if (!target) throw Error('Reference is stale or belongs to another callsign. Request a fresh preview.');
    reconnectStation(db,target);
    const [result]=stationTargets(db,call,target.destination);
    if (result?.owner!==target.destination || result.visible!==target.visible) throw Error('Recovery verification failed.');
    db.exec('COMMIT');
    return {callsign:call,mode:target.owner===target.destination ? 'already connected' : 'reconnected',pairedDevices:target.devices,entryVisible:target.visible};
  } finally { db.close(); } // Closing an uncommitted SQLite transaction rolls it back.
}
try { console.log(JSON.stringify({checkedAt:new Date().toISOString(),origin:process.env.MORSE_PUBLIC_ORIGIN,...run()},null,2)); }
catch (error) { console.error(error.message);process.exitCode=1; }
