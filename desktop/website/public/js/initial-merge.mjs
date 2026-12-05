import { newProfile } from './progress.mjs';
import { syncProfile, mergeProgress, legacyXP, creditTotal } from './sync-data.mjs';
import { mergeShack } from './shack-model.mjs';
import { laterSendingLevel } from './sending-course.mjs';

function mergeSendingPosition(result, left, right) {
  // Save IDs stay fixed when the course is reordered. A pending promotion
  // belongs only to the current lesson on the device that earned it.
  result.level = laterSendingLevel(left.level, right.level);
  result.pendingLevel = laterSendingLevel(
    left.level === result.level ? left.pendingLevel : null,
    right.level === result.level ? right.pendingLevel : null
  );
  const active = [left, right].find(s => s.level === result.level && s.replay);
  if (!result.pendingLevel && active) result.replay = active.replay;
  else delete result.replay;
}

// Legacy exports lack result IDs. Preserve each original separately. The
// common part of each lifetime counter can only be bounded, not attributed.
function overlap(left, right) {
  if (typeof left === 'number') return Math.min(left, typeof right === 'number' ? right : 0);
  if (Array.isArray(left)) return [];
  if (left && typeof left === 'object') return Object.fromEntries(Object.keys(left).map(k => [k, overlap(left[k],right?.[k])]));
  return left;
}
export function initialMerge(a, b) {
  a = syncProfile(a); b = syncProfile(b);
  const base = overlap(b, a);
  base.sending.records = {}; // derive each distinct record below
  base.stats.rounds = a.stats.rounds;
  base.credits={};
  base.stats.xp=Math.min(legacyXP(a),legacyXP(b));
  const result = mergeProgress(base, b, a);
  result.stats.xp=Math.min(1e9,Math.max(legacyXP(a),legacyXP(b))+creditTotal(result.credits));
  for (const [id, row] of Object.entries(b.sending.records)) {
    const previous = a.sending.records[id];
    if (previous) {
      const merged = result.sending.records[id];
      merged.attempts = Math.max(previous.attempts,row.attempts);
      merged.good = Math.max(previous.good,row.good);
      merged.mastered = previous.mastered || row.mastered;
    }
  }
  const byId = new Map();
  for (const round of [...a.stats.rounds, ...b.stats.rounds]) byId.set(round.id || JSON.stringify(round),round);
  result.stats.rounds = [...byId.values()].sort((x,y)=>x.at-y.at).slice(-300);
  result.settings = { ...(a.stats.total || a.stats.xp ? a.settings : b.settings),
    courseLevel: Math.max(a.settings.courseLevel,b.settings.courseLevel) };
  mergeSendingPosition(result.sending, a.sending, b.sending);
  result.endless.rank = Math.max(a.endless.rank,b.endless.rank);
  return syncProfile(result);
}
// A reset can remove a lesson from both live saves while older baselines still
// contain it. Only a currently held record or completion can survive pairing.
function currentRecords(merged, left, right, completion) {
  const records={};
  for (const key of new Set([...Object.keys(left),...Object.keys(right)])) {
    const a=left[key], b=right[key];
    records[key]=a && b ? {...merged[key],[completion]:a[completion] || b[completion]} : a || b;
  }
  return records;
}
export function pairedProgress(left, right, leftFoundation, rightFoundation) {
  left=syncProfile(left);
  right=syncProfile(right);
  const empty = syncProfile(newProfile());
  const l = leftFoundation || left, r = rightFoundation || right;
  const foundation = initialMerge(l || empty,r || empty);
  const withLeft = mergeProgress(l,left,foundation);
  const profile = mergeProgress(r,right,withLeft);
  if (left.shack || right.shack) profile.shack=mergeShack(left.shack,right.shack,{combineAccounts:true});
  profile.stats.mastery=currentRecords(profile.stats.mastery,left.stats.mastery,right.stats.mastery,'mastered');
  profile.listening.records=currentRecords(profile.listening.records,left.listening.records,right.listening.records,'passed');
  profile.sending.records=currentRecords(profile.sending.records,left.sending.records,right.sending.records,'mastered');
  // A cursor chosen on the second device must not move an approved group
  // back below the furthest course level reached on either device.
  profile.settings.courseLevel = Math.max(left.settings.courseLevel, right.settings.courseLevel);
  mergeSendingPosition(profile.sending, left.sending, right.sending);
  return { foundation, profile: syncProfile(profile) };
}
