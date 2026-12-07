// Private Shack save data. Keep only anonymous contact summaries, never
// callsigns, messages, recordings or individual paddle events.
const limit = 24;
const bounded = (n, max=1) => Number.isFinite(n) ? Math.max(0, Math.min(max,n)) : 0;
const count = n => Math.floor(bounded(n,255));

function credit(row) {
  const fluency = row.accuracy * row.turns / (row.turns + row.help);
  const depth = Math.min(1,(row.turns + row.long) / 6);
  return fluency * (depth * .45 + (row.done ? .55 : 0));
}

export function mergePractice(...histories) {
  const contacts = new Map();
  let best = 0;
  for (const history of histories) {
    if (!Array.isArray(history?.recent)) continue;
    best = Math.max(best,bounded(history.best));
    for (const item of history.recent.slice(0,limit)) {
      if (typeof item?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(item.id) ||
          !Number.isSafeInteger(item.at) || item.at<=0 || item.at>8640000000000000) continue;
      const turns = count(item.turns), help = count(item.help);
      if (!turns && !help) continue;
      const row = {id:item.id, at:item.at, turns, help, accuracy:bounded(item.accuracy), long:Math.min(turns,count(item.long)),
        done:turns>0 && item.done===true, gap:Math.round(bounded(item.gap,10000)),
        pause:Math.round(bounded(item.pause,10000))};
      const old = contacts.get(row.id);
      // Syncing a partial contact and its final version counts it once.
      if (!old || row.at>old.at || row.at===old.at &&
          (row.turns+row.help+Number(row.done) > old.turns+old.help+Number(old.done))) contacts.set(row.id,row);
    }
  }
  if (!contacts.size) return;
  const recent = [...contacts.values()].sort((a,b)=>b.at-a.at || a.id.localeCompare(b.id)).slice(0,limit);
  const experience = recent.reduce((sum,row)=>sum+credit(row),0) / 18;
  return {best:Math.max(best,bounded(experience)),recent};
}

export function practicePace(history, now=Date.now()) {
  const {best=0,recent=[]} = mergePractice(history) || {};
  // A hard day or a long break affects the next few contacts only. Keep
  // established experience intact and ease back in over several exchanges.
  let strain=0, rest=0, gap=0, pause=0, weight=0, previous=now;
  for (const [i,row] of recent.slice(0,5).entries()) {
    const w = .5 ** i;
    const daysAway=(previous-row.at)/86400000;
    rest = Math.max(rest,w * bounded((daysAway-3)/18));
    previous = row.at;
    strain += w * (1-row.accuracy*row.turns/(row.help+row.turns));
    if (row.gap) { gap+=row.gap*w; pause+=row.pause*w; weight+=w; }
  }
  return {challenge:best * (1-.65*bounded(strain/2)) * (1-.4*rest),
    gap:weight ? gap/weight : 0, pause:weight ? pause/weight : 0};
}
