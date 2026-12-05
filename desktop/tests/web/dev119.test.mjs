import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline } from '../../website/public/js/morse.mjs';
import { decodeSending, gradeSending, sanitizeSending, emptySending, advanceSending } from '../../website/public/js/sending.mjs';
import { sendingLevelLabel, nextSendingLevel, SENDING_LEVELS, sendingStage, lessonsInChapter, SENDING_CHAPTERS } from '../../website/public/js/sending-course.mjs';
import { courseStage, COURSE_LEVELS } from '../../website/public/js/course.mjs';
import { BandDecoder } from '../../website/public/js/shack-decoder.mjs';
import { BuiltInPaddle } from '../../website/public/js/native-paddle.mjs';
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
test('rapid retunes coalesce repeated speeds and ignore obsolete native replies',async()=>{
  const pending=[];
  const helper=Object.assign(Object.create(BuiltInPaddle.prototype),{
    configGeneration:0,ui:{},status:{},stream:{reset(){}},
    api:{paddle:(op,value)=>new Promise(resolve=>pending.push({op,value,resolve}))}
  });
  for (const wpm of [12,12,25,25,25]) helper.configure({wpm,farnsworth:15},true);
  assert.deepEqual(pending.map(p=>p.value.wpm),[12,25]);
  pending[1].resolve({sequence:10});await Promise.resolve();
  assert.equal(helper.configured,false);
  assert.equal(pending[2].op,'capture-position');
  pending[2].resolve({sequence:12});await Promise.resolve();
  pending[0].resolve({sequence:3});await Promise.resolve();
  assert.equal(helper.configured,true);
  assert.equal(helper.captureAfter,12);
});
test('long solo replies keep all keyed marks past the signature and lesson time limits',()=>{
  for (const [wpm,farnsworth] of [[15,3],[20,2],[5,1]]) {
    const settings={wpm,farnsworth}, copy={};
    const ui=Object.assign(Object.create(ShackUI.prototype),{
      sender:{settings},edges:[],root:{querySelector:selector=>selector==='[data-copy]' ? copy : null}
    });
    const q=practiceContact('EA5/TF3KBR/P','call',0);
    q.step=2;
    const reply=q.turns[q.step][2], signal=edges(reply,settings);
    assert.ok(signal.at(-1).at>115000);
    for(const e of signal) ui.onKey('practice',{...e,at:3600000+e.at});
    assert.equal(ui.edges.length,signal.length);
    assert.equal(copy.textContent,reply);
    assert.equal(checkTurn(q,ui.edges,settings),true);
    if (farnsworth===1) assert.equal(decodeSending(signal,settings).valid,false,'TX lesson guard still applies');
  }
});
test('a solo input interruption keeps completed marks, discards a half mark and accepts a new clock',()=>{
  const settings={wpm:20,farnsworth:10}, copy={};
  const ui=Object.assign(Object.create(ShackUI.prototype),{
    sender:{settings},edges:[],root:{querySelector:()=>copy}
  });
  ui.onKey('practice',{down:true,at:50000});
  ui.onKey('practice',{down:false,at:50060});
  ui.onKey('practice',{down:true,at:50120});
  ui.pauseReply();
  assert.equal(ui.edges.length,2);
  assert.equal(copy.textContent,'E');
  ui.lastReplyUp=performance.now()-400;
  ui.onKey('practice',{down:true,at:10});
  ui.onKey('practice',{down:false,at:190});
  assert.equal(copy.textContent,'ET');
});
test('the local radio uses the same Farnsworth word boundaries as TX practice',()=>{
  for (const [wpm,farnsworth] of [[30,15],[12,8],[25,25],[12,30]]) {
    const settings={wpm,farnsworth};
    const ui=Object.assign(Object.create(ShackUI.prototype),{
      profile:()=>({shack:sanitizeShack()}),sender:{settings},decoder:true,
      txEdges:[],txText:'',root:{querySelector:()=>null},updateReceiver(){},
    });
    for (const edge of edges('CQ CQ',settings)) ui.onKey('air',edge);
    clearTimeout(ui.decodeTimer);ui.finishTxCharacter();
    assert.equal(ui.decodedText,'CQ CQ');
  }
});
test('receive-only paddle marks stay local even when the keyer supplies their durations at key-down',()=>{
  const shack=sanitizeShack({converted:20000});
  const ids=['0-2','1-0','2-0'];
  assert.ok(purchase(shack,ids,1));
  equip(shack,'1-0',1,2); equip(shack,'2-0',2,2);
  const sent=[], ui=Object.assign(Object.create(ShackUI.prototype),{
    profile:()=>({shack}), sender:{settings:{wpm:12}}, f:7026, decoder:true,
    txEdges:[],txText:'',root:{querySelector:()=>null},updateReceiver(){},
    band:{edge:(...args)=>sent.push(args),cancelKey(){}},
  });
  const dit=at=>{
    ui.onKey('air',{down:true,at,duration:100});
    ui.onKey('air',{down:false,at:at+100});
    clearTimeout(ui.decodeTimer);
    ui.finishTxCharacter();
  };
  dit(0);
  assert.equal(ui.decodedText,'E');
  assert.deepEqual(sent,[]);
  equip(shack,'0-2',0,3);
  ui.f=7031;
  dit(400);
  assert.equal(ui.decodedText,'EE');
  assert.deepEqual(sent,[]);
  ui.f=7026;
  dit(800);
  assert.deepEqual(sent,[[true,800,12,100,12],[false,900]]);
});
test('the starter bundle equips a printable paddle and clears the slow station requirement',()=>{
  const s=sanitizeShack({converted:5000}), ids=bundleItems(s,0).map(i=>i.id);
  assert.deepEqual(ids,['kubbur-paddle','1-0','2-0']);
  assert.equal(purchase(s,ids,1),true);
  ids.forEach((id,i)=>equip(s,id,i,2));
  assert.ok(canTransmit(7026,installed(s)));assert.deepEqual(bundleItems(s,0),[]);
  assert.ok(items.filter(i=>i.slot===1 && i.url).length>=7);
});
