import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline } from '../../website/public/js/morse.mjs';
import { emptySending, recordSending, advanceSending, gradeSending, sanitizeSending, sendingMastery } from '../../website/public/js/sending.mjs';
import { sendingStage, sendingExercise, nextSendingLevel, SENDING_CHAPTERS, lessonsInChapter } from '../../website/public/js/sending-course.mjs';
import { sendingBadges } from '../../website/public/js/send-ui.mjs';
import { COURSE_LEVELS, courseStage, practiceKey } from '../../website/public/js/lessons.mjs';
import { newProfile, newState, loadState, saveState, sanitizeSettings, resetSendingProgress, startRound, finishRound, masteryFor, prepareListeningReplay, nextPracticeStep } from '../../website/public/js/progress.mjs';
import { syncProfile, mergeProgress } from '../../website/public/js/sync-data.mjs';
import { initialMerge, pairedProgress } from '../../website/public/js/initial-merge.mjs';
import { ShackUI } from '../../website/public/js/shack-ui.mjs';
import { sanitizeShack, validRhythm, validSignature } from '../../website/public/js/shack-model.mjs';

const edges = (text, settings) => timeline(text, settings).tones.flatMap(t => [
  {down:true, at:t.start*1000}, {down:false, at:(t.start+t.duration)*1000}
]);
const order = SENDING_CHAPTERS.flatMap(lessonsInChapter);
function send(s, assisted = false) {
  const target = sendingExercise(s, '', () => 0).target;
  const grade = gradeSending(edges(target, s.settings), target, s.settings, sendingStage(s.level), {keyerTimed:true});
  assert.ok(grade.passed, target);
  return recordSending(s, target, grade, {assisted});
}

test('every TX lesson can be cleared again from scratch without another first-clear bonus', () => {
  for (const id of order) {
    let s = emptySending();
    s.level = id;
    const stage = sendingStage(id);
    if (stage.silent && stage.items.length === 1) assert.equal(stage.required, 3);
    const rounds = [];
    for (const replay of [false, true]) {
      s.pendingLevel = null; // User selected the same course level again.
      assert.equal(sendingMastery(s).good, 0);
      const before = s.earned;
      for (let i = 1; i <= 32; i++) {
        const award = send(s);
        if (i === 1) {
          assert.equal(award.levelUp, false, 'one-shot level '+id);
          s = sanitizeSending(JSON.parse(JSON.stringify(s)));
          assert.equal(sendingMastery(s).good, 1);
          assert.equal(s.records[id].mastered, replay);
        }
        if (award.levelUp) {
          assert.equal(award.nextLevel, nextSendingLevel(id));
          rounds.push({count:i, xp:s.earned-before});
          break;
        }
      }
      assert.equal(rounds.length, replay ? 2 : 1, 'stalled level '+id);
      assert.ok(s.records[id].mastered);
    }
    assert.equal(rounds[0].count, rounds[1].count, 'replay length '+id);
    assert.equal(rounds[0].xp - rounds[1].xp, 30, 'mastery bonus '+id);
    const next = nextSendingLevel(id);
    assert.equal(advanceSending(s), !!next);
    assert.equal(s.level, next ?? id);
  }
});

test('replay ignores assisted sends, survives sync, and a TX reset leaves callsign practice', () => {
  const p = newProfile(), s = p.sending;
  s.level = 228;
  for (let i=0; i<3; i++) send(s);
  s.pendingLevel = null;
  assert.equal(send(s,true).passed, false);
  assert.equal(sendingMastery(s).good, 0);
  send(s);
  assert.equal(sendingMastery(syncProfile(p).sending).good, 1);
  s.practice = {course:'callsigns', list:['TF3KBR']};
  const reset = resetSendingProgress(p).sending;
  assert.equal(reset.level, 1);
  assert.deepEqual(reset.practice, {list:['TF3KBR']});
  assert.equal(reset.replay, undefined);
  assert.deepEqual(reset.records, {});
  assert.equal(reset.earned, s.earned);
});

test('chapter badges follow the displayed lessons and still require every silent recall', () => {
  const s = emptySending();
  for (const chapter of SENDING_CHAPTERS) {
    const ids = lessonsInChapter(chapter);
    if (!ids.length) continue;
    for (const id of ids.slice(0,-1)) s.records[id] = {mastered:true};
    assert.ok(!sendingBadges(s).includes(chapter), chapter.name);
    s.records[ids.at(-1)] = {mastered:true};
    assert.ok(sendingBadges(s).includes(chapter));
  }
  assert.deepEqual(sendingBadges(s), SENDING_CHAPTERS);
  delete s.records[228];
  assert.ok(!sendingBadges(s).some(c => c.name === 'Silent recall'));
});

test('pairing selects the furthest displayed lesson in either order and retains its replay', () => {
  const a = newProfile(), b = newProfile();
  a.sending.level = 228;
  b.sending.level = 227;
  for (let i=0; i<3; i++) send(b.sending);
  b.sending.pendingLevel = null;
  send(b.sending);
  for (const [left,right] of [[a,b],[b,a]]) {
    for (const p of [initialMerge(left,right), pairedProgress(left,right).profile]) {
      assert.equal(p.sending.level, 227);
      assert.equal(sendingMastery(p.sending).good, 1);
    }
  }
});

test('all RX course milestones in both copy modes survive local reload and sync', () => {
  const state = newState(), p = state.profiles[0], store = new Map();
  const storage = {getItem:k=>store.get(k) ?? null, setItem:(k,v)=>store.set(k,v)};
  for (const copyMode of ['flexible','head']) for (let courseLevel=1; courseLevel<=COURSE_LEVELS; courseLevel++) {
    const key = practiceKey(sanitizeSettings({courseLevel,copyMode}));
    p.stats.mastery[key] = {unit:'letters',mastered:true,history:[true],recognition:[240]};
  }
  assert.equal(Object.keys(p.stats.mastery).length, COURSE_LEVELS*2);
  assert.ok(saveState(storage,state));
  for (const q of [loadState(storage).state.profiles[0],syncProfile(p)]) {
    for (const key of Object.keys(p.stats.mastery)) assert.ok(q.stats.mastery[key]?.mastered,key);
  }
});

test('revisiting RX requires a fresh window, keeps completion and resumes mid-replay after sync', () => {
  let p = newProfile();
  const key = practiceKey(p.settings);
  const copy = () => {
    prepareListeningReplay(p);
    const target = masteryFor(p).targetSound || 'E';
    startRound(p, target);
    Object.assign(p.round,{heard:true,plays:1,attempts:1,firstGuess:target,responseTimes:[200]});
    return finishRound(p,{solved:true});
  };
  for (let i=0; i<20; i++) copy();
  assert.equal(nextPracticeStep(p).courseLevel, 2);
  const base = syncProfile(p);
  for (let i=0; i<19; i++) {
    copy();
    assert.equal(nextPracticeStep(p),null);
    assert.equal(p.stats.mastery[key].mastered,true);
    if (i===9) p=mergeProgress(base,syncProfile(p),base);
    assert.equal(masteryFor(p).total,i+1);
  }
  assert.equal(copy().promoted,false,'first mastery is never re-awarded');
  assert.equal(nextPracticeStep(p).courseLevel,2);
  p.settings=sanitizeSettings({...p.settings,courseLevel:2});
  prepareListeningReplay(p);
  assert.equal(p.rxReplay,undefined);
});

test('jumping to the final RX lesson cannot promote into a locked Endless radio', () => {
  const p = newProfile(), stage = courseStage(COURSE_LEVELS);
  p.settings = sanitizeSettings({courseLevel:COURSE_LEVELS});
  for (let i=0; i<25 && !masteryFor(p).mastered; i++) {
    const target = stage.pool[i % stage.pool.length];
    startRound(p,target);
    Object.assign(p.round,{heard:true,plays:1,attempts:1,firstGuess:target,responseTimes:Array(target.replaceAll(' ','').length).fill(250)});
    finishRound(p,{solved:true});
  }
  assert.ok(masteryFor(p).mastered);
  assert.equal(nextPracticeStep(p),null);
  p.stats.mastery[practiceKey(sanitizeSettings({courseLevel:400}))] = {mastered:true};
  assert.equal(nextPracticeStep(p).track,'endless');
});

test('a word boundary must be long enough to decode as a word even under loose timing', () => {
  const settings = {wpm:15,farnsworth:15,difficulty:'medium'};
  for (const gap of [399,400]) {
    const marks = edges('E E',settings);
    for (const e of marks.slice(2)) e.at += gap - 560;
    const grade = gradeSending(marks,'E E',settings,sendingStage(7),{keyerTimed:true});
    assert.equal(grade.assessed[0].inRange,gap===400);
    assert.equal(grade.timingOK,gap===400);
    assert.equal(grade.passed,gap===400);
  }
});

test('slow Farnsworth replies and QSL signatures fit without relaxing live packet limits', async () => {
  const settings = {wpm:15,farnsworth:1};
  const stage = sendingStage(339), target = stage.items.at(-1).target, reply = edges(target,settings);
  assert.ok(reply.at(-1).at > 180000);
  assert.ok(gradeSending(reply,target,settings,stage).passed);
  const p = newProfile();
  p.callsign = 'OH0/EA5ABC/QRP';
  p.shack = sanitizeShack({cards:{sample:{from:'TF3KBR',at:100,f:7026}}});
  const ui = Object.assign(Object.create(ShackUI.prototype), {
    profile:()=>p, sender:{settings}, edges:[], signing:'sample', message(){}, render(){}, persist(){},
    band:{sign:async (id,audio)=>{assert.equal(id,'sample'); assert.ok(validSignature(audio));}}
  });
  for (const e of edges(p.callsign,settings)) ui.onKey('signature',e);
  await ui.act({dataset:{act:'save-sign'}});
  const saved = sanitizeShack(p.shack).cards.sample.mine;
  assert.ok(validSignature(saved));
  assert.equal(validRhythm(saved),false);
  assert.equal(validSignature(Array(40).fill([9000,0])), false);
});
