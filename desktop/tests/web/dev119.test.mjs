import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline } from '../../website/public/js/morse.mjs';
import { gradeSending, sanitizeSending, emptySending, advanceSending } from '../../website/public/js/sending.mjs';
import { sendingLevelLabel, nextSendingLevel, SENDING_LEVELS, sendingStage, lessonsInChapter, SENDING_CHAPTERS } from '../../website/public/js/sending-course.mjs';
import { courseStage, COURSE_LEVELS } from '../../website/public/js/course.mjs';
import { BandDecoder } from '../../website/public/js/shack-decoder.mjs';
import { practiceContact, checkTurn, practiceView } from '../../website/public/js/qso-practice.mjs';
import { bundleItems, sanitizeShack, purchase, equip, installed, canTransmit, items } from '../../website/public/js/shack-model.mjs';
import { ShackUI } from '../../website/public/js/shack-ui.mjs';

function edges(text,settings) {
  return timeline(text,settings).tones.flatMap(t=>[{down:true,at:1000*t.start},{down:false,at:1000*(t.start+t.duration)}]);
}
test('the TX picker, completion and next step count each saved lesson once, including IDs 256 and 257',()=>{
  const order=SENDING_CHAPTERS.flatMap(lessonsInChapter);
  assert.equal(new Set(order).size,SENDING_LEVELS);
  assert.equal(order.length,SENDING_LEVELS);
  for (let i=0;i<order.length;i++) {
    assert.equal(sendingLevelLabel(order[i]),String(i+1));
    assert.equal(nextSendingLevel(order[i]),order[i+1]??null);
  }
  assert.notEqual(sendingLevelLabel(257),'257');
  for(let n=0;n<16;n++) {
    const rx=courseStage(COURSE_LEVELS-n),tx=sendingStage(SENDING_LEVELS-n);
    assert.equal(rx.label,tx.title);
    assert.equal(rx.pool.length,3);
    assert.ok(tx.items.every(i=>i.target.length>1));
  }
});
test('a saved 1.1.8 promotion still resumes its original exercise after sequencing changes',()=>{
  const s=emptySending();s.level=9;s.pendingLevel=234;s.records[9]={mastered:true};
  const migrated=sanitizeSending(s);
  assert.ok(migrated.records[9].mastered);assert.equal(advanceSending(migrated),true);
  assert.equal(migrated.level,234);
  assert.equal(nextSendingLevel(9),10);
  assert.equal(nextSendingLevel(10),234);
});
test('WLW at 15 WPM with the reported 371 ms gap passes Easy and preserves timing feedback',()=>{
  const settings={wpm:15,farnsworth:15,difficulty:'easy'};
  const signal=edges('WLW',settings);
  for (const edge of signal.slice(-6)) edge.at+=131;
  const result=gradeSending(signal,'WLW',settings,sendingStage(257),{keyerTimed:true});
  assert.equal(result.passed,true);
  assert.ok(result.parts.some(p=>Math.abs(p.actual-371)<.01));
  assert.equal(gradeSending(signal,'WLM',settings,sendingStage(257)).passed,false);
});
test('both solo roles require valid keyed replies through the final joined sign-off',()=>{
  for(const role of ['call','answer']) for(const wpm of [12,30]) {
    const q=practiceContact('TF3KBR',role,0), settings={wpm,farnsworth:12};
    for(const [i,[,rx,tx]] of q.turns.entries()) {
      assert.equal(q.step,i); assert.match(practiceView(q),/Check reply/);
      if(rx) assert.ok(timeline(rx,settings).tones.length);
      assert.equal(checkTurn(q,edges('E',settings),settings),false);
      assert.equal(q.step,i);assert.equal(checkTurn(q,edges(tx,settings),settings),true,tx);
    }
    assert.match(practiceView(q),/Contact complete/);
    assert.ok(!practiceView(q).includes('Check reply'));
  }
});
test('decoder uses the sending clock on every group, supports legacy marks and isolates simultaneous stations',()=>{
  const decoder=new BandDecoder();
  for (const [f,wpm] of [[7026,10],[7031,19],[7036,37],[7040,29]]) {
    const ui=Object.create(ShackUI.prototype); ui.f=f;
    assert.equal(ui.onAirWpm(wpm),wpm);
    let decoded;
    for (const e of edges('CQ',{wpm,farnsworth:wpm})) {
      const event={type:'key',peer:'a',stream:String(f),wpm,offset:Math.round(e.at),edge:e.down?'down':'up'};
      decoded=decoder.read(event,10);
      decoder.read({...event,peer:'b'},10);
    }
    assert.equal(decoded,'CQ');
    decoder.clear();
    assert.equal(decoder.read({type:'signal',peer:'c',stream:'old',offset:0,audio:[[1200/wpm,1200/wpm],[3600/wpm,0]]},wpm),'A');
  }
});
test('the starter bundle equips a printable paddle and clears the slow station requirement',()=>{
  const s=sanitizeShack({converted:5000}), ids=bundleItems(s,0).map(i=>i.id);
  assert.deepEqual(ids,['kubbur-paddle','1-0','2-0']);
  assert.equal(purchase(s,ids,1),true);
  ids.forEach((id,i)=>equip(s,id,i,2));
  assert.ok(canTransmit(7026,installed(s)));assert.deepEqual(bundleItems(s,0),[]);
  assert.ok(items.filter(i=>i.slot===1 && i.url).length>=7);
});
