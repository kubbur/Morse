import { MORSE, PROSIGNS, timing, timeline } from './morse.mjs';
import { SENDING_LEVELS, activeSendingStage, currentSendingRun, nextSendingLevel, publishedNext, sanitizePractice, legacySendingLevel, sendingStage, sendingTokens } from './sending-course.mjs';
import { mergeSendingSessions, recordSendingSession } from './sessions.mjs';

const object = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const number = (v, min, max, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const count = v => Math.floor(number(v, 0, 1e9));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plus = (b = 0, l = 0, r = 0) => Math.min(1e9, r + Math.max(0, l - b));

export const DEFAULT_SENDING_SETTINGS = Object.freeze({ wpm: 30, farnsworth: 30, keyer: 'a', reverse: false, continueMode: 'timed', pauseSeconds: 2 });
export const SEND_BADGES = [
  { id: 'send-first', icon: 'check', title: 'First clean send', description: 'Send one answer cleanly without help.', earned: s => s.clean >= 1 },
  { id: 'send-group', icon: 'layers', title: 'First clean group', description: 'Send two or more characters in one clean answer.', earned: s => s.characters > s.clean },
  { id: 'send-ten', icon: 'spark', title: '10 clean sends', description: 'Send 10 answers cleanly.', earned: s => s.clean >= 10 },
  { id: 'send-hundred', icon: 'flame', title: '100 clean sends', description: 'Send 100 answers cleanly.', earned: s => s.clean >= 100 },
  { id: 'send-alphabet', icon: 'book', title: 'Alphabet sent', description: 'Match the Morse pattern for each of the 26 letters.', earned: s => [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].every(c => s.sounds[c]?.good > 0) },
  { id: 'send-thousand', icon: 'flag', title: '1,000 characters sent', description: 'Send 1,000 characters in clean answers.', earned: s => s.characters >= 1000 },
  ...[25, 50, 250, 500, 1000].map(n => ({
    id: 'send-clean-' + n, icon: 'check', title: n.toLocaleString('en') + ' clean sends',
    description: 'Send ' + n.toLocaleString('en') + ' answers cleanly without help.', earned: s => s.clean >= n,
  })),
  ...[50, 250, 500, 2500, 5000].map(n => ({
    id: 'send-characters-' + n, icon: 'layers', title: n.toLocaleString('en') + ' characters sent',
    description: 'Send ' + n.toLocaleString('en') + ' characters in clean answers.', earned: s => s.characters >= n,
  })),
  ...[
    ['dit-dah', 'Dit and dah', 'ET'], ['vowels', 'Five vowels', 'AEIOU'],
    ['cq', 'Calling CQ', 'CQ'], ['report', 'Signal report', 'RST'],
    ['digits', 'All ten digits', '0123456789'], ['punctuation', 'CW punctuation', '.,?/'],
  ].map(([id, title, characters]) => ({
    id: 'send-' + id, icon: 'book', title, description: 'Match each of these characters in sending practice: ' + [...characters].join(' '),
    earned: s => [...characters].every(c => s.sounds[c]?.good > 0),
  })),
  ...[10, 50, 100].map(n => ({
    id: 'send-first-try-' + n, icon: 'spark', title: n + ' first-try sends',
    description: 'Send ' + n + ' exercises cleanly on your first attempt.',
    earned: s => Object.values(s.activity || {}).reduce((total, row) => total + row.clean, 0) >= n,
  })),
];

export function earnedSendBadges(sending) {
  return SEND_BADGES.filter(badge => badge.earned(sending));
}

// A device writes its own counters. Re-imports, pairing and retried pushes can
// take their maxima without counting a first attempt twice.
export function mergeSendActivity(left, right) {
  const activity = {};
  for (const source of [left, right]) {
    for (const [id, row] of Object.entries(object(source)).slice(0, 100)) {
      if (!/^[a-f\d-]{36}$/i.test(id) || !row) continue;
      const prior = activity[id], first = Math.max(prior?.first || 0, count(row.first));
      const days = Array.isArray(row.days) ? row.days.slice(-366).filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
      const counts = { ...prior?.counts };
      for (const [d,n] of Object.entries(object(row.counts)).sort().slice(-366)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(d) && count(n)) counts[d] = Math.max(counts[d] || 0,count(n));
      }
      activity[id] = { ...(Object.keys(counts).length ? {counts:Object.fromEntries(Object.entries(counts).sort().slice(-366))} : {}), first, clean: Math.min(first, Math.max(prior?.clean || 0, count(row.clean))),
        days: [...new Set([...(prior?.days || []), ...days])].sort().slice(-366) };
    }
  }
  return Object.keys(activity).length ? activity : undefined;
}

export function sanitizeSendingSettings(input) {
  const s = object(input);
  const wpm = Math.round(number(s.wpm, 5, 80, 30));
  return { wpm, farnsworth: Math.round(number(s.farnsworth, 1, 80, wpm)), keyer: s.keyer === 'b' ? 'b' : 'a', reverse: s.reverse === true,
    continueMode: s.continueMode === 'manual' ? 'manual' : 'timed',
    ...(s.skipPlayback === true ? { skipPlayback: true } : {}),
    ...(['easy','hard'].includes(s.difficulty) ? { difficulty: s.difficulty } : {}),
    pauseSeconds: Math.round(number(s.pauseSeconds, 0.5, 15, DEFAULT_SENDING_SETTINGS.pauseSeconds) * 10) / 10 };
}

export function emptySending() {
  return { version: 3, level: 1, pendingLevel: null, settings: { ...DEFAULT_SENDING_SETTINGS }, records: {}, results: [], attempts: 0, clean: 0, characters: 0, earned: 0, sounds: {} };
}

function runEvidence(row, stage) {
  return {
    turn: count(row.turn),
    focusHistory: Array.isArray(row.focusHistory) ? row.focusHistory.slice(-8).map(v => v === true) : [],
    history: Array.isArray(row.history) ? row.history.slice(-8).map(v => v === true) : [],
    covered: Array.isArray(row.covered) ? [...new Set(row.covered.slice(stage.level === 0 ? -64 : -20).filter(t => stage.items.some(i => i.target === t)))] : [],
  };
}

export function sanitizeSending(input) {
  let s = object(input);
  const version = number(s.version, 0, 1e9), result = emptySending();
  if (version < 3) {
    const level = Math.floor(number(s.level, 1, 120, 1)), oldRecords = object(s.records), records = {};
    for (let id = 1; id <= 120; id++) if (Object.hasOwn(oldRecords, String(id))) records[legacySendingLevel(id)] = oldRecords[id];
    const mastered = oldRecords[level]?.mastered === true;
    const pending = Object.hasOwn(s, 'pendingLevel') ? s.pendingLevel : mastered && !oldRecords[level + 1]?.mastered ? level + 1 : null;
    const current = legacySendingLevel(level, { resume: !mastered });
    // Continue through the added practice, rather than jumping over it. A
    // previously unfinished mixed lesson returns to single-character review.
    s = { ...s, level: current, records, pendingLevel: mastered && pending === level + 1 && pending <= 120 ? current + 1 : null };
  }
  result.level = Math.floor(number(s.level, 1, SENDING_LEVELS, 1));
  const practice = sanitizePractice(s.practice);
  if (Object.keys(practice).length) result.practice = practice;
  result.settings = sanitizeSendingSettings(s.settings);
  // Upgrade the original sending default once; later manual choices survive.
  if (version < 2 && result.settings.wpm === 30 && result.settings.farnsworth === 15) result.settings.farnsworth = 30;
  result.results=Array.isArray(s.results) ? s.results.slice(-300).filter(r=>r && typeof r.id==='string' && /^[0-9a-f-]{36}$/i.test(r.id) && Number.isSafeInteger(r.at)).map(r=>({id:r.id,at:r.at,xp:count(r.xp)})) : [];
  const history = mergeSendingSessions(s.sessionHistory, null, result.results);
  if (history) result.sessionHistory = history;
  const activity = mergeSendActivity(s.activity);
  if (activity) result.activity = activity;
  for (const key of ['attempts', 'clean', 'characters', 'earned']) result[key] = count(s[key]);
  result.clean = Math.min(result.clean, result.attempts);
  for (let level = 0; level <= SENDING_LEVELS; level++) {
    if (!Object.hasOwn(object(s.records), String(level))) continue;
    const row = object(s.records[level]), stage = sendingStage(level, practice);
    result.records[level] = {
      attempts: count(row.attempts), good: count(row.good), best: Math.round(number(row.best, 0, 100)),
      mastered: row.mastered === true, ...runEvidence(row, stage),
    };
  }
  // Older saves could retain mastery after losing the level-up timer. Recover
  // that unfinished boundary once; an explicit null preserves selected reviews.
  const pending = Object.hasOwn(s, 'pendingLevel') ? s.pendingLevel :
    result.records[result.level]?.mastered && !result.records[result.level + 1]?.mastered ? result.level + 1 : null;
  if (validPromotion(result, pending)) result.pendingLevel = pending;
  if (!result.pendingLevel && s.replay?.level === result.level && result.records[result.level]?.mastered) {
    result.replay = { level: result.level, ...runEvidence(s.replay, sendingStage(result.level, practice)) };
  }
  for (const sound of [...Object.keys(MORSE), ...Object.keys(PROSIGNS).map(s => `<${s}>`)]) {
    const row = object(s.sounds?.[sound]);
    if (!Object.hasOwn(object(s.sounds), sound)) continue;
    result.sounds[sound] = { seen: count(row.seen), good: count(row.good), recent: Array.isArray(row.recent) ? row.recent.slice(-6).map(v => v === true) : [] };
  }
  return result;
}

const gapEpsilonMs = 1e-6;
const wordBoundaryMs = time => (time.letterGap + time.wordGap) * 500;
export function sendingGapType(milliseconds, time) {
  if (milliseconds + gapEpsilonMs >= wordBoundaryMs(time)) return 'word';
  return milliseconds + gapEpsilonMs >= 2 * time.dit * 1000 ? 'letter' : 'element';
}

export function wordGapWindow(time, tolerance) {
  const target = time.wordGap * 1000;
  return { target, min: Math.max(wordBoundaryMs(time), target * (1 - tolerance)), max: target * (1 + tolerance) };
}

export function letterGapWindow(time, tolerance) {
  const target = time.letterGap * 1000;
  // Give slow hands extra time in milliseconds. Farnsworth already stretches the target.
  const extra = Math.max(0, (time.dit - 1.2 / 20) * 1000);
  const allowance = target * tolerance + extra;
  const wordBoundary = wordBoundaryMs(time);
  return {target, min:Math.max(time.dit * 2000,target - allowance),
    max:Math.min(target + allowance,wordBoundary), wordBoundary};
}
export const fitsLetterGap = (ms,window) => ms >= window.min - gapEpsilonMs && ms <= window.max + gapEpsilonMs && ms + gapEpsilonMs < window.wordBoundary;

export const MAX_CAPTURE_EDGES = 4096;
function capture(edges, settings, maxDurationMs) {
  if (!Array.isArray(edges) || !edges.length || edges.length > MAX_CAPTURE_EDGES) throw new Error('No complete key presses.');
  const time = timing(settings.wpm, settings.farnsworth);
  const unit = time.dit * 1000;
  let last = -1;
  const marks = [], gaps = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (!e || typeof e.down !== 'boolean' || e.down !== (i % 2 === 0) || !Number.isFinite(e.at) || e.at < 0 || e.at > maxDurationMs || e.at <= last) throw new Error('The key timing was interrupted. Try again.');
    if (i && !e.down) {
      const duration = e.at - last;
      if (duration > 10000 || duration < 2) throw new Error('That key press is outside the practice range. Try again.');
      marks.push({ duration, symbol: duration < 2 * unit ? '.' : '-', start: last });
    } else if (i) gaps.push({ duration: e.at - last, after: marks.length - 1 });
    last = e.at;
  }
  const groups = [];
  let group = null, wordIndex = 0;
  marks.forEach((mark, i) => {
    const gap = i ? gaps[i - 1] : null;
    if (gap) {
      // Farnsworth stretches inter-character gaps, not the recognition unit.
      // A readable standard character gap should decode as a boundary and get
      // "too short" spacing feedback, rather than merging letters into I/M/etc.
      gap.type = sendingGapType(gap.duration, time);
      if (gap.type === 'word') wordIndex++;
    }
    if (!group || gap?.type !== 'element') {
      group = { pattern: '', word: wordIndex, marks: [] };
      groups.push(group);
    }
    group.pattern += mark.symbol;
    group.marks.push(mark);
    mark.group = groups.length - 1;
  });
  const decode = pattern => Object.keys(MORSE).find(c => MORSE[c] === pattern) || Object.keys(PROSIGNS).find(c => PROSIGNS[c].pattern === pattern)?.replace(/^(.+)$/, '<$1>') || '�';
  let decoded = '';
  groups.forEach((g, i) => { if (i && g.word !== groups[i - 1].word) decoded += ' '; decoded += decode(g.pattern); });
  return { marks, gaps, groups, decoded, time, complete: edges.length % 2 === 0, duration: edges.at(-1).at - edges[0].at };
}

export function decodeSending(edges, settings = DEFAULT_SENDING_SETTINGS, { maxDurationMs = 180000 } = {}) {
  try { return { valid: true, ...capture(edges, sanitizeSendingSettings(settings), maxDurationMs) }; }
  catch (error) { return { valid: false, complete: false, decoded: '', marks: [], gaps: [], groups: [], message: error.message }; }
}

function expectedGroups(target) {
  let word = 0;
  return target.split(' ').flatMap(part => { const w = word++; return sendingTokens(part).map(t => ({ ...t, word: w })); });
}

function matchesGroups(groups, expected) {
  return expected.length > 0 && groups.length === expected.length &&
    groups.every((g, i) => g.pattern === expected[i].pattern && g.word === expected[i].word);
}

export function matchesSendingTarget(capture, target) {
  return capture.valid && capture.complete && matchesGroups(capture.groups, expectedGroups(target));
}

export function timingTolerance(stage, difficulty) {
  return stage.tolerance * (difficulty === 'easy' ? 1.5 : difficulty === 'hard' ? 0.65 : 1);
}

// Long QSO replies at slow Farnsworth spacing can exceed the normal three minutes.
export const lessonCaptureLimit = plan => Math.max(180000, Math.ceil(plan.duration * 2000));

export function gradeSending(edges, target, settings = DEFAULT_SENDING_SETTINGS, stage = sendingStage(1), { keyerTimed = false } = {}) {
  const expected = expectedGroups(target);
  const plan = expected.length && expected.every(t => t.pattern) ? timeline(target, settings) : null;
  const result = decodeSending(edges, settings, { maxDurationMs: plan ? lessonCaptureLimit(plan) : undefined });
  if (!result.valid || !result.complete || !plan) return { ...result, correct: false, passed: false, quality: 0, issue: result.message || 'Release the key to finish.' };
  const correct = matchesGroups(result.groups, expected);
  const marksMatch = result.marks.map(mark=>mark.symbol).join('') === expected.map(t=>t.pattern).join('');
  const groupAt = marksMatch ? expected.flatMap((t,index)=>Array(t.pattern.length).fill(index)) : [];
  const parts = [];
  result.marks.forEach((mark, i) => {
    const expectedDuration = (marksMatch ? plan.tones[i]?.duration : mark.symbol === '.' ? result.time.dit : result.time.dah) * 1000;
    parts.push({ type: mark.symbol === '.' ? 'dot' : 'dash', actual: mark.duration, expected: expectedDuration, error: Math.abs(mark.duration / expectedDuration - 1) });
  });
  result.gaps.forEach((gap, i) => {
    const left = groupAt[i], right = groupAt[i+1];
    const boundary = marksMatch && left !== right ? { left, right, before:expected[left].value, after:expected[right].value } : {};
    const type = marksMatch ? left===right ? 'element' : expected[left].word===expected[right].word ? 'letter' : 'word' : gap.type;
    const expectedDuration = (type==='word' ? result.time.wordGap : type==='letter' ? result.time.letterGap : result.time.elementGap)*1000;
    parts.push({ ...boundary, type:type+' gap', actual:gap.duration, expected:expectedDuration, error:Math.abs(gap.duration/expectedDuration-1) });
  });
  // A paddle keyer generates marks and element gaps automatically. Assess the
  // learner's letter/word spacing on its own, without automatic marks inflating
  // the score. A single joined character has no manual spacing to assess yet.
  const assessed = keyerTimed ? parts.filter(p => ['letter gap', 'word gap'].includes(p.type)) : parts;
  const tolerance = timingTolerance(stage, settings.difficulty);
  const letters = letterGapWindow(result.time,tolerance), words = wordGapWindow(result.time,tolerance);
  for (const part of parts) {
    const letter = part.type === 'letter gap';
    const word = part.type === 'word gap';
    part.inRange = letter ? fitsLetterGap(part.actual,letters) : word ?
      part.actual >= words.min - gapEpsilonMs && part.actual <= words.max + gapEpsilonMs : part.error <= tolerance + 1e-6;
    // A correctly separated gap inside the advertised window earns a passing spacing score.
    part.score = Math.max((letter || word) && part.inRange ? stage.qualityGoal / 100 : 0, 1 - part.error);
  }
  const quality = assessed.length ? Math.round(100 * assessed.reduce((sum,p)=>sum+p.score,0) / assessed.length) : 100;
  const precision = assessed.length ? Math.round(100 * assessed.reduce((sum,p)=>sum+Math.max(0,1-p.error),0) / assessed.length) : 100;
  const inRange = assessed.length ? assessed.filter(p => p.inRange).length / assessed.length : 1;
  const timingOK = (!marksMatch || correct) && quality >= stage.qualityGoal && inRange >= 0.8;
  const worst = [...assessed].sort((a,b) => Number(a.inRange)-Number(b.inRange) || a.score-b.score || b.error-a.error)[0];
  const missedGap = (!correct || !timingOK) && worst?.before ? worst : null;
  const where = missedGap ? ` between ${worst.before} and ${worst.after} (characters ${worst.left + 1}–${worst.right + 1})` : '';
  const issue = !correct && !missedGap ? 'The decoded pattern differs. Compare it with the target and try again.' : !timingOK || missedGap ? `${worst.type[0].toUpperCase() + worst.type.slice(1)} ${worst.actual < worst.expected ? 'too short' : 'too long'}${where}. ${Math.round(worst.actual)} ms, aim for ${Math.round(worst.expected)} ms.` : 'Correct pattern and timing.';
  return { ...result, correct, timingOK, passed: correct && (settings.difficulty === 'easy' || timingOK), quality, precision, parts, assessed, keyerTimed, issue, missedGap, expected, soundResults: expected.map((t, i) => ({ sound: t.value, good: result.groups[i]?.pattern === t.pattern && result.groups[i]?.word === t.word })) };
}

export function sendingMastery(sending, level = activeSendingStage(sending).level) {
  const stage = sendingStage(level, sending.practice), record = currentSendingRun(sending, level);
  const recent = (record?.history || []).slice(-stage.window);
  const good = recent.filter(Boolean).length;
  const distinct = record?.covered.filter(target => stage.items.some(item => item.target === target)).length || 0;
  const focusGood = Math.min(stage.focusCopies, (record?.focusHistory || []).slice(-stage.window).filter(Boolean).length);
  const ready = good >= stage.required && recent.at(-1) === true && distinct >= stage.distinct && focusGood >= stage.focusCopies && (stage.kind !== 'reply' || (record?.turn || 0) >= stage.items.length);
  return { good: Math.min(stage.required, good), required: stage.required, distinct, distinctRequired: stage.distinct, focusGood, focusRequired: stage.focusCopies, mastered: sending.records[level]?.mastered === true, ready };
}

function validPromotion(sending, pending) {
  // A saved promotion from the published course still opens its original destination.
  return Number.isInteger(pending) && !!sending.records[sending.level]?.mastered &&
    (pending === nextSendingLevel(sending.level) || pending === publishedNext(sending.level) || (sending.level < 218 && pending === sending.level + 1));
}

export function advanceSending(sending) {
  if (sending.practice?.course === 'callsigns' || !validPromotion(sending, sending.pendingLevel)) return false;
  sending.level = sending.pendingLevel;
  sending.pendingLevel = null;
  delete sending.replay;
  return true;
}

const masteryXP = 30;
const sendBaseXP = characters => 10 + 2 * Math.min(characters - 1, 10);
const sendAwards = new Set([10, 10 + masteryXP]);
for (let characters = 2; characters <= 11; characters++) {
  for (const bonus of [0, 4, 5, 6]) {
    const xp = sendBaseXP(characters) + bonus;
    sendAwards.add(xp);
    sendAwards.add(xp + masteryXP);
  }
}
export const validSendingXP = xp => sendAwards.has(xp);

function cleanSendingXP(target, grade, characters) {
  const base = sendBaseXP(characters);
  if (characters < 2 || !grade.assessed?.length || (grade.precision ?? grade.quality) < 90) return base;
  // Compare complete transmissions, including the gaps the operator actually sent.
  const referenceWpm = 30;
  const referenceMs = timeline(target, {wpm:referenceWpm, farnsworth:referenceWpm}).duration * 1000;
  const measuredWpm = Math.round(referenceWpm * referenceMs / grade.duration * 10) / 10;
  return base + 4 + (measuredWpm >= 20 ? 1 : 0) + (measuredWpm >= 30 ? 1 : 0);
}

export function recordSending(sending, target, grade, { assisted = false, sessionId, stream, firstAttempt, day } = {}) {
  const stage = activeSendingStage(sending);
  if (!stage.items.some(item => item.target === target) || !grade.valid || !grade.complete) return { xp: 0, levelUp: false, badges: [] };
  const previousBadges = new Set(earnedSendBadges(sending));
  const record = sending.records[stage.level] ||= { attempts: 0, good: 0, best: 0, mastered: false, turn: 0, focusHistory: [], history: [], covered: [] };
  const before = sendingMastery(sending);
  const replay = stage.level !== 0 && record.mastered && !sending.pendingLevel;
  if (replay && sending.replay?.level !== stage.level) sending.replay = { level: stage.level, ...runEvidence({},stage) };
  const run = replay ? sending.replay : record;
  const replacesClean = run.history.at(-stage.window) === true;
  const passed = grade.passed && !assisted;
  const characters = sendingTokens(target).length;
  if (stream && day) {
    const activity = sending.activity ||= {};
    const row = activity[stream] ||= { first: 0, clean: 0, days: [] };
    row.counts ||= {};
    row.counts[day] = (row.counts[day] || 0) + 1;
    if (Object.keys(row.counts).length > 366) row.counts = Object.fromEntries(Object.entries(row.counts).sort().slice(-366));
    if (firstAttempt) { row.first++; if (passed) row.clean++; }
    if (!row.days.includes(day)) row.days = [...row.days, day].sort().slice(-366);
  }
  sending.attempts++; record.attempts++;
  record.best = Math.max(record.best, grade.quality);
  run.history = [...run.history, passed].slice(-8);
  run.focusHistory = [...(run.focusHistory || []), passed && target === stage.focus].slice(-8);
  if (passed) {
    sending.clean++; record.good++;
    sending.characters += characters;
    if (!run.covered.includes(target)) run.covered.push(target);
    if (stage.kind === 'reply') run.turn++;
  }
  for (const row of grade.soundResults || []) {
    const sound = sending.sounds[row.sound] ||= { seen: 0, good: 0, recent: [] };
    sound.seen++;
    if (row.good) sound.good++;
    sound.recent = [...sound.recent, row.good].slice(-6);
  }
  const after = sendingMastery(sending);
  const levelUp = stage.level !== 0 && !sending.pendingLevel && after.ready;
  const firstClear = levelUp && !record.mastered;
  let credit = '';
  if (passed && !levelUp) {
    if (after.good === before.good && replacesClean) credit = 'Clean send counted. An older clean send left the rolling window.';
    if (after.good === after.required && after.distinct < after.distinctRequired) credit += ` ${after.distinct}/${after.distinctRequired} different exercises completed.`;
    if (after.good === after.required && after.focusGood < after.focusRequired) credit += ` ${after.focusGood}/${after.focusRequired} clean singles of ${stage.focus}.`;
  }
  if (levelUp) {
    record.mastered = true;
    sending.pendingLevel = nextSendingLevel(stage.level);
    delete sending.replay;
  }
  const xp = (passed ? cleanSendingXP(target, grade, characters) : 0) + (firstClear ? masteryXP : 0);
  sending.earned = Math.min(1e9, sending.earned + xp);
  const result = { id: crypto.randomUUID(), at: Date.now(), xp };
  sending.results = [...sending.results, result].slice(-300);
  sessionId = recordSendingSession(sending, result, sessionId);
  const badges = earnedSendBadges(sending).filter(badge => !previousBadges.has(badge));
  return { id: result.id, xp, levelUp, passed, credit: credit.trim(), badges, sessionId, nextLevel: levelUp ? nextSendingLevel(stage.level) : null };
}

export function mergeSending(baseInput, localInput, remoteInput) {
  const b = sanitizeSending(baseInput), l = sanitizeSending(localInput), r = sanitizeSending(remoteInput), result = structuredClone(r);
  const activity = mergeSendActivity(r.activity, l.activity);
  if (activity) result.activity = activity;
  const results=new Map([...r.results,...l.results].map(row=>[row.id,row]));
  result.results=[...results.values()].sort((a,b)=>a.at-b.at).slice(-300);
  const history = mergeSendingSessions(l.sessionHistory, r.sessionHistory, result.results);
  if (history) result.sessionHistory = history;
  if (l.level !== b.level) { result.level = l.level; result.pendingLevel = l.pendingLevel; }
  else if (l.pendingLevel !== b.pendingLevel) result.pendingLevel = l.pendingLevel;
  // A replay belongs to the active lesson. Never pool two devices' reply turns.
  if (!same(l.replay,b.replay) && l.level === result.level) result.replay = l.replay;
  for (const section of ['settings','practice']) {
    for (const key of new Set([...Object.keys(b[section] || {}), ...Object.keys(l[section] || {})])) {
      if (same(b[section]?.[key],l[section]?.[key])) continue;
      result[section] ||= {};
      if (l[section]?.[key] === undefined) delete result[section][key];
      else result[section][key] = l[section][key];
    }
  }
  for (const key of ['attempts', 'clean', 'characters', 'earned']) result[key] = plus(b[key], l[key], r[key]);
  for (const [id, row] of Object.entries(l.records)) {
    const previous = b.records[id] || {}, remote = r.records[id] || {};
    if (same(row, previous)) continue;
    const n = Math.max(0, row.attempts - (previous.attempts || 0));
    result.records[id] = {
      attempts: plus(previous.attempts, row.attempts, remote.attempts), good: plus(previous.good, row.good, remote.good),
      best: Math.max(remote.best || 0, row.best), mastered: remote.mastered || row.mastered,
      turn: Math.max(remote.turn || 0, row.turn),
      focusHistory: [...(remote.focusHistory || []), ...(n ? row.focusHistory.slice(-n) : [])].slice(-8),
      history: [...(remote.history || []), ...(n ? row.history.slice(-n) : [])].slice(-8),
      covered: [...new Set([...(remote.covered || []), ...row.covered])],
    };
  }
  for (const [id, row] of Object.entries(l.sounds)) {
    const previous = b.sounds[id] || {}, remote = r.sounds[id] || {};
    const n = Math.max(0, row.seen - (previous.seen || 0));
    result.sounds[id] = { seen: plus(previous.seen, row.seen, remote.seen), good: plus(previous.good, row.good, remote.good), recent: [...(remote.recent || []), ...(n ? row.recent.slice(-n) : [])].slice(-6) };
  }
  return sanitizeSending(result);
}
