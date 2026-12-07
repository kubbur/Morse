import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline } from '../../website/public/js/morse.mjs';
import { decodeSending, gradeSending, sanitizeSending, emptySending, advanceSending } from '../../website/public/js/sending.mjs';
import { sendingLevelLabel, nextSendingLevel, SENDING_LEVELS, sendingStage, lessonsInChapter, SENDING_CHAPTERS } from '../../website/public/js/sending-course.mjs';
import { courseStage, COURSE_LEVELS } from '../../website/public/js/course.mjs';
import { BandDecoder } from '../../website/public/js/shack-decoder.mjs';
import { BuiltInPaddle } from '../../website/public/js/native-paddle.mjs';
import { PracticeContact } from '../../website/public/js/qso-practice.mjs';
import { sanitizeShack, purchase, equip, installed, canTransmit, items } from '../../website/public/js/shack-model.mjs';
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
test('both sides of a contact accept free exchanges, repeats, changes of pace and a sign-off',()=>{
  for (const seed of [.01,.31,.55,.96]) {
    const q=new PracticeContact('TF3KBR',()=>seed);
    assert.equal(q.reply('QRL?'),'');
    assert.ok(q.reply('CQ CQ DE TF3KBR K').includes(q.dx));
    const report=q.reply('R UR 579 K');
    assert.match(report,/RST/);
    const initial=q.offset;
    assert.equal(q.reply('QRS PSE K'),report);assert.ok(q.offset<initial);
    assert.equal(q.reply('QRQ K'),report);assert.equal(q.offset,initial);
    for(const [question,topic] of [['NAME?','name'],['QTH?','town'],['PWR?','rig'],['ANT?','antenna'],['WX?','weather']]) {
      const answer=q.reply(question);
      assert.ok(answer.includes(q.facts[topic]));
      assert.equal(q.reply('AGN?'),answer);
      assert.equal(q.reply('PSE RPT K'),answer);
      assert.ok(timeline(answer).tones.length);
    }
    assert.match(q.reply('TNX 73 <SK>'),/73 .*<SK>/);
    assert.equal(q.state,'closed');
    const dx=new PracticeContact('TF3KBR',()=>seed);
    assert.ok(dx.cq().includes(dx.dx));
    assert.match(dx.reply(dx.dx+' DE TF3KBR K'),/TF3KBR.*RST/);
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
test('offline keying handles long Farnsworth replies with the decoder off and never relays or awards a card',()=>{
  for (const [wpm,farnsworth] of [[15,3],[20,2],[5,1]]) {
    const settings={wpm,farnsworth}, practice=new PracticeContact('EA5/TF3KBR/P');
    const s=sanitizeShack({converted:5000}), ids=['kubbur-paddle','1-0','2-0'];
    purchase(s,ids,1);ids.forEach((id,i)=>equip(s,id,i,2));
    const ui=Object.assign(Object.create(ShackUI.prototype),{
      sender:{settings},profile:()=>({shack:s}),active:true,tab:'air',f:7026,practice,decoder:false,
      txEdges:[],txText:'',edges:[],root:{querySelector:()=>null},updateReceiver(){},
      band:{edge(){assert.fail('Live mark');},close(){},tune(){assert.fail('Live tune');}},
    });
    const reply='CQ CQ DE EA5/TF3KBR/P EA5/TF3KBR/P K', signal=edges(reply,settings);
    assert.ok(signal.at(-1).at>115000);
    ui.connectBand();
    for(const e of signal) ui.onKey('air',{...e,at:3600000+e.at});
    clearTimeout(ui.decodeTimer);ui.cancelPracticeTurn();ui.finishTxCharacter();
    assert.equal(ui.txText,reply);assert.equal(ui.decodedText,'');
    ui.receive({type:'contact',f:7026,card:'test',call:'K1ABC',audio:[[50,0]]});
    assert.deepEqual(s.cards,{});
    if (farnsworth===1) assert.equal(decodeSending(signal,settings).valid,false,'TX lesson guard still applies');
  }
});
test('leaving Practice cancels the next CQ and ignores an unfinished sign-off',async()=>{
  let finishAudio;
  const practice=new PracticeContact('TF3KBR');
  const ui=Object.assign(Object.create(ShackUI.prototype),{
    practice,active:true,tab:'air',edges:[],txEdges:[],root:{querySelector:()=>null},
    sender:{settings:{wpm:15,farnsworth:15},setShackRadio(){},setKeyTarget(){}},
    band:{cancelKey(){},close(){}},receiver:{stop(){},audio:{
      play:()=>new Promise(resolve=>{finishAudio=resolve;}),stop(){},release(){},setListening(){},
    }},
    updateReceiver(){},qslVisit:0,
  });
  Object.defineProperty(ui,'canListen',{value:true});
  ui.waitForCQ();
  assert.ok(ui.turnTimer);
  const playing=ui.playPractice(practice.finish());
  assert.equal(ui.turnTimer,null);
  ui.leave();
  finishAudio({completed:true});
  await playing;
  assert.equal(ui.practice,null);
  assert.equal(ui.turnTimer,null);
  assert.equal(ui.speaking,false);
  assert.equal(ui.decodedText,'');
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
test('buying the starter items individually equips a printable paddle and clears the slow station requirement',()=>{
  const s=sanitizeShack({converted:5000}), ids=['kubbur-paddle','1-0','2-0'];
  for (const id of ids) assert.equal(purchase(s,[id],1),true);
  ids.forEach((id,i)=>equip(s,id,i,2));
  assert.ok(canTransmit(7026,installed(s)));
  assert.ok(items.filter(i=>i.slot===1 && i.url).length>=7);
});
