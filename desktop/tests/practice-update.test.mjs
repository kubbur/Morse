import test from 'node:test';
import assert from 'node:assert/strict';
import {gradeAnswer, timeline, MORSE, prosignExplanation} from '../website/public/js/morse.mjs';
import {courseStage} from '../website/public/js/lessons.mjs';
import {sendingStage, activeSendingStage, nextSendingLevel, randomPracticeCalls} from '../website/public/js/sending-course.mjs';
import {emptySending, gradeSending, recordSending, sendingMastery, sanitizeSending} from '../website/public/js/sending.mjs';
import {MidiPaddles} from '../website/public/js/midi-paddles.mjs';
import {purchase, equip, equipment, sellEquipment, sellBadge, resalePrice, sanitizeShack, mergeShack, balances} from '../website/public/js/shack-model.mjs';
import {ShackBand} from '../website/lib/shack-band.mjs';

const settings = {wpm:20,farnsworth:20};
const edges = (text,s=settings) => timeline(text,s).tones.flatMap(t=>[
  {down:true,at:1000*t.start},{down:false,at:1000*(t.start+t.duration)}
]);
test('partial copies align repeated letters to the left and retain the missing position',()=>{
  for (const [target,answer,actual] of [['NTT','NT',['N','T','']],['TTT','TT',['T','T','']],['NTT','NNTT',['N','N','T','T']]]) {
    const result=gradeAnswer(target,answer);
    assert.equal(result.distance,1);
    assert.deepEqual(result.letters.map(row=>row.actual),actual);
  }
});
test('six Icelandic keys work in both courses, including decomposed keyboard input and silent pairs and triples',()=>{
  const pairs=[['Þ','.--..'],['Ð','..--.'],['Æ','.-.-'],['Ö','---.'],['Á','.--.-'],['É','..-..']];
  for (const [i,[letter,code]] of pairs.entries()) {
    assert.equal(MORSE[letter],code);
    assert.ok(JSON.stringify(courseStage(401+i)).includes(letter));
    assert.ok(gradeAnswer(letter,letter.toLowerCase().normalize('NFD')).correct);
    const intro=sendingStage(219+i);
    assert.ok(gradeSending(edges(letter),letter,settings,intro).passed);
    let id=intro.level;
    for (let count=1;count<=3;count++) {
      id=nextSendingLevel(id);const stage=sendingStage(id);
      assert.equal(stage.silent,true);
      assert.ok(stage.items.every(item=>item.target.length===count && [...item.target].every(c=>stage.known.includes(c))));
    }
  }
  assert.equal(timeline('<BT>').tones.length,timeline('=').tones.length);
  assert.notEqual(timeline('BT').duration,timeline('=').duration);
  assert.match(prosignExplanation('BT'),/Spaced B T/);
});
test('five calls, name and QTH survive import, and custom calls never move the guided checkpoint',()=>{
  const s=emptySending();s.level=201;
  const calls=randomPracticeCalls(()=>0.25);
  assert.equal(new Set(calls).size,5);
  s.practice={course:'callsigns',callsigns:calls,list:['TF3KBR','EA5CW'],name:'ÞOR',location:'HÖFN'};
  const saved=sanitizeSending(s);
  assert.deepEqual(activeSendingStage(saved).items.map(i=>i.target),s.practice.list);
  assert.deepEqual(sendingStage(201,saved.practice).items.map(i=>i.target),calls);
  assert.equal(sendingStage(203,saved.practice).items[0].target,'NAME ÞOR');
  assert.equal(sendingStage(209,saved.practice).items[0].target,'QTH HÖFN');
  assert.match(sendingStage(209,saved.practice).instruction,/HÖFN/);
  assert.equal(saved.level,201);
});
test('a rolling four-of-six level counts the latest clean exactly once and explains a flat bar or missing variety',()=>{
  const stage=Array.from({length:112},(_,i)=>sendingStage(i+1)).find(s=>s.required===4 && s.window===6 && s.distinct===3 && !s.focusCopies);
  assert.ok(stage);
  const [a,b,c]=[...new Set(stage.items.map(item=>item.target))];
  function attempt(history,covered,target) {
    const s=emptySending();s.level=stage.level;
    s.records[s.level]={attempts:6,good:3,best:100,turn:0,mastered:false,focusHistory:[],history,covered};
    assert.equal(sendingMastery(s).good,3);
    const change=recordSending(s,target,gradeSending(edges(target),target,settings,stage));
    assert.equal(change.passed,true);assert.equal(s.results.length,1);assert.equal(s.records[s.level].attempts,7);
    assert.ok(change.xp>0);
    return [change,sendingMastery(sanitizeSending(s)),s.pendingLevel];
  }
  const [flat,stillThree]=attempt([true,false,true,false,true,false],[a,b],c);
  assert.equal(stillThree.good,3);assert.match(flat.credit,/older clean/);assert.equal(flat.levelUp,false);
  const [variety,four]=attempt([false,true,false,true,false,true],[a],a);
  assert.equal(four.good,4);assert.match(variety.credit,/different exercises/);assert.equal(variety.levelUp,false);
  const [promoted,,next]=attempt([false,true,false,true,false,true],[a,b],c);
  assert.equal(promoted.levelUp,true);assert.equal(next,nextSendingLevel(stage.level));
});
test('difficulty changes timing credit and a prolonged gap names its exact repeated pair',()=>{
  const stage=sendingStage(45);
  const fits=(factor,difficulty)=>gradeSending([{down:true,at:0},{down:false,at:60*factor}], 'E',{...settings,difficulty},stage).parts[0].inRange;
  assert.deepEqual(['easy','medium','hard'].map(d=>fits(1.5,d)),[true,false,false]);
  assert.deepEqual(['easy','medium','hard'].map(d=>fits(1.32,d)),[true,true,false]);
  const trace=edges('EEE');for(const e of trace.slice(4)) e.at+=400;
  const grade=gradeSending(trace,'EEE',settings,stage,{keyerTimed:true});
  assert.equal(grade.passed,false);assert.match(grade.issue,/between E and E \(characters 2–3\)/);
  assert.deepEqual([grade.missedGap.left,grade.missedGap.right],[1,2]);
});
test('MIDI learning stays silent and mapping survives remap, context changes and disconnection',async()=>{
  const values=new Map(),storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const port={id:'paddle',state:'connected'};
  const access={inputs:new Map([[port.id,port]])}, sent=[];let mode='TX';
  const build=()=>new MidiPaddles({storage,request:async()=>access,status:()=>{},enabled:()=>true,change:(side,down)=>sent.push([mode,side,down])});
  const midi=build();await midi.connect();
  const note=(m,n,down)=>m.message([down?0x90:0x80,n,down?110:0]),cc=(m,v)=>m.message([0xb0,16,v]);
  midi.learn('dit');note(midi,60,true);note(midi,60,false);
  midi.learn('dah');cc(midi,127);cc(midi,0);
  assert.deepEqual(sent,[]);
  for (mode of ['TX','On air']) {note(midi,60,true);note(midi,60,true);cc(midi,127);note(midi,60,false);cc(midi,0);}
  assert.deepEqual(sent.map(e=>e.slice(1)),Array.from({length:2},()=>[['dit',true],['dah',true],['dit',false],['dah',false]]).flat());
  midi.learn('dit');note(midi,62,true);note(midi,62,false);
  const restored=build();await restored.connect();
  note(restored,60,true);note(restored,60,false);assert.equal(sent.length,8);
  note(restored,62,true);port.state='disconnected';access.onstatechange();
  assert.deepEqual(sent.slice(-2),[['On air','dit',true],['On air','dit',false]]);
  assert.equal(port.onmidimessage,null);
});
test('resale returns half the actual purchase price in XP, including badge payments, exactly once per acquisition',()=>{
  const initial=sanitizeShack({converted:10000});
  sellBadge(initial,'send-first',1);purchase(initial,['0-0'],2);purchase(initial,['kubbur-paddle'],3);equip(initial,'kubbur-paddle',0,4);
  const paid=equipment('kubbur-paddle').price;
  assert.equal(resalePrice(initial,'kubbur-paddle'),Math.floor(paid/2));
  const left=structuredClone(initial),right=structuredClone(initial),prior=balances(left,10000);
  assert.ok(sellEquipment(left,'kubbur-paddle',5));assert.ok(sellEquipment(right,'kubbur-paddle',6));
  const joined=mergeShack(left,right);
  assert.equal(balances(joined,10000).xp,prior.xp+Math.floor(paid/2));assert.equal(joined.equipped[0].id,'');
  assert.equal(sellEquipment(joined,'kubbur-paddle',7),false);assert.deepEqual(mergeShack(joined,initial).orders,joined.orders);
  assert.equal(resalePrice(joined,'0-0'),Math.floor(equipment('0-0').price/2));
  assert.ok(purchase(joined,['kubbur-paddle'],8));assert.ok(purchase(joined,['0-1'],9));
  assert.equal(resalePrice(joined,'0-1'),Math.floor((equipment('0-1').price-equipment('0-0').price)/2));assert.ok(sellEquipment(joined,'0-1',10));
  assert.deepEqual(balances(sanitizeShack(joined),10000),balances(joined,10000));
});
test('Shack presence counts across frequencies and increments once per empty-to-occupied transition',()=>{
  let now=1000;const band=new ShackBand(()=>now);
  const presence=()=>band.request('presence'),open=(call,f)=>band.request('open',{call,f,lifetimeXP:30000,invested:25000}).token;
  assert.deepEqual([presence().online,presence().arrivals],[0,0]);
  const a=open('TEST1',7026),b=open('TEST2',7031);assert.deepEqual([presence().online,presence().arrivals],[2,1]);
  band.request('leave',{token:a});assert.deepEqual([presence().online,presence().arrivals],[1,1]);
  now+=46000;assert.equal(presence().online,0);open('TEST3',7036);
  assert.deepEqual([presence().online,presence().arrivals],[1,2]);assert.ok(b);
});
