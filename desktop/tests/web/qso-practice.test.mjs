import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline, timing } from '../../website/public/js/morse.mjs';
import { newProfile } from '../../website/public/js/progress.mjs';
import { syncProfile } from '../../website/public/js/sync-data.mjs';
import { mergeShack, sanitizeShack, equipmentSnapshot } from '../../website/public/js/shack-model.mjs';
import { PracticeContact, practicePlayback } from '../../website/public/js/qso-practice.mjs';
import { practicePace } from '../../website/public/js/qso-progress.mjs';
import { ShackUI } from '../../website/public/js/shack-ui.mjs';

const start=Date.UTC(2026,0,1);
const settings={wpm:15,farnsworth:15,tone:600,volume:55};
function radio(t,call,sound=settings) {
  t.mock.timers.enable({apis:['setTimeout']});
  const profile={callsign:call,shack:sanitizeShack()}, answers=[];
  const ui=Object.assign(Object.create(ShackUI.prototype),{
    profile:()=>profile,practice:new PracticeContact(call,()=>.5),sender:{settings:sound},
    edges:[],txEdges:[],txText:'',decoder:false,root:{querySelector:()=>null},
    updateReceiver(){},persist(){},playPractice(text){answers.push(text);},
    band:{edge(){assert.fail('Practice reached the live band');},cancelKey(){}}
  });
  Object.defineProperty(ui,'canListen',{value:true});
  let at=0;
  function wait(ms) {
    // Run the character decoder and both stages of the reply timer in order.
    while (ms>0) {
      const step=Math.min(50,ms);
      t.mock.timers.tick(step); at+=step; ms-=step;
    }
  }
  function send(text,gap=1500) {
    for (const ch of text) {
      let cursor=0;
      for (const tone of timeline(ch,sound).tones) {
        wait(Math.round(tone.start*1000)-cursor);
        ui.onKey('air',{at,down:true});
        wait(Math.round(tone.duration*1000));
        ui.onKey('air',{at,down:false});
        cursor=Math.round((tone.start+tone.duration)*1000);
      }
      wait(gap);
    }
  }
  return {ui,answers,send,wait,profile};
}

test('slow paddle pauses inside a callsign do not pass the turn to the operator',t=>{
  const {ui,answers,send,wait,profile}=radio(t,'TF3KBR');
  send('CQDETF3K');
  wait(30000);
  assert.deepEqual(answers,[]);
  send('BRK');
  assert.equal(answers.length,1);
  assert.match(answers[0],/^TF3KBR DE /);
  assert.equal(ui.decodedText,'');
  assert.equal(profile.shack.practice,undefined,'a CQ alone earns no experience');
  send('QTH?K');
  assert.match(answers[1],/QTH/);
  send('AGNK');
  assert.equal(answers[2],answers[1]);
  send('QRS');
  wait(2000);
  assert.equal(answers[3],answers[1]);
  assert.equal(profile.shack.practice.recent[0].help,2);
  assert.equal(profile.shack.practice.recent[0].gap,1500);
  assert.deepEqual(profile.shack.cards,{});
  assert.equal(profile.shack.converted,0);
});

test('K can start a second copy of a callsign, and a spaced report is still understood',t=>{
  const {ui,answers,send,wait,profile}=radio(t,'K1ABC');
  ui.practice.cq();
  send('DEK1ABCK1ABCK');
  wait(1500);
  assert.equal(answers.length,1);
  assert.match(answers[0],/^K1ABC DE .*RST/);
  send('599K');
  assert.equal(answers.length,2);
  assert.equal(profile.shack.practice.recent[0].turns,2);
});

test('only a played sign-off completes the saved contact and starts another station',async t=>{
  const {ui,profile}=radio(t,'G4XYZ');
  delete ui.playPractice;
  let finish;
  ui.receiver={audio:{stop(){},play:()=>new Promise(resolve=>{finish=resolve;})}};
  for (const interrupt of [true,false]) {
    const contact=ui.practice;
    contact.cq();
    contact.reply('DE G4XYZ K');
    ui.savePractice(contact);
    const playing=ui.playPractice(contact.reply('TNX 73 SK'));
    assert.equal(profile.shack.practice.recent.filter(row=>row.done).length,0);
    if (interrupt) {
      ui.onKey('air',{at:1,down:true});
      ui.clearCapture();
    }
    finish({completed:true});
    await playing;
    assert.notEqual(ui.practice,contact);
    assert.equal(ui.practice.state,'quiet');
    assert.equal(profile.shack.practice.recent.filter(row=>row.done).length,interrupt ? 0 : 1);
  }
});

test('the station waits through a thinking pause, then answers an unmarked turn',t=>{
  const {ui,answers,send,wait}=radio(t,'K1ABC');
  ui.practice.cq();
  wait(60000);
  send('DEK');
  wait(15000);
  send('1ABC');
  wait(6000);
  assert.deepEqual(answers,[]);
  wait(6000);
  assert.match(answers[0],/^K1ABC DE .*RST/);
  send('NAME');
  ui.clearCapture();
  wait(30000);
  assert.equal(answers.length,1);
});

test('a slow Farnsworth word gap still belongs to the sender, even after K',t=>{
  const slow={wpm:15,farnsworth:1};
  const {answers,send,wait}=radio(t,'G4XYZ',slow);
  const gap=Math.ceil(timing(15,1).wordGap*1000);
  send('CQDEG4XYZK',gap);
  assert.deepEqual(answers,[]);
  wait(gap);
  assert.match(answers[0],/^G4XYZ DE /);
});

function contact(history,at,help=false) {
  const q=new PracticeContact('G4XYZ',()=>.84,history,at);
  q.cq();
  q.reply(q.dx+' DE G4XYZ K');
  if (help) {
    q.reply('AGN K');
    q.reply('QRS K');
    q.reply('� � K');
  } else {
    q.reply('R UR RST 599 NAME IS JOE K');
    q.reply('R TNX 73 SK');
  }
  return q.progress(history,at);
}
test('steady contacts gradually change the operator, a break and difficult turns temporarily ease it',()=>{
  let history;
  const first=new PracticeContact('G4XYZ',()=>.84);
  assert.equal(first.style,'learner');
  assert.ok(first.cq().includes(first.dx+' '+first.dx));
  for (let i=0;i<32;i++) {
    const previous=history?.best || 0;
    history=contact(history,start+i);
    assert.ok(history.best>=previous && history.best-previous<.06);
  }
  assert.equal(history.recent.length,24);
  const experienced=new PracticeContact('G4XYZ',()=>.84,history,start+33);
  assert.equal(experienced.style,'experienced');
  assert.ok(!experienced.cq().includes(experienced.dx+' '+experienced.dx));
  assert.match(experienced.reply('DE G4XYZ K'),/RST .* = /);
  assert.ok(experienced.replyDelay('R UR 599')<first.replyDelay('R UR 599'));
  const back=start+30*86400000;
  const resting=practicePace(history,back);
  assert.ok(resting.challenge<experienced.challenge);
  let easier=contact(history,back,true);
  assert.equal(easier.best,history.best);
  const struggling=practicePace(easier,back);
  assert.ok(struggling.challenge<experienced.challenge);
  for(let i=1;i<=6;i++) easier=contact(easier,back+i);
  assert.equal(practicePace(easier,back+6).challenge,history.best);
});

test('measured spacing changes only operator playback, with explicit pace requests respected',()=>{
  const q=new PracticeContact('G4XYZ',()=>.5);
  const normal=practicePlayback(settings,q);
  for (const gap of [1400,1500,1600,4500,30000]) q.observeGap(gap);
  const slow=practicePlayback(settings,q);
  assert.ok(slow.farnsworth<normal.farnsworth);
  q.reply('Q R S');
  assert.ok(practicePlayback(settings,q).farnsworth<slow.farnsworth);
  q.reply('QRQ');
  assert.deepEqual(practicePlayback(settings,q),slow);
  assert.deepEqual(settings,{wpm:15,farnsworth:15,tone:600,volume:55});
});

test('experienced operators allow longer thinking gaps without slowing fluent copy or repeating questions',()=>{
  let history;
  for (let i=0;i<24;i++) history=contact(history,start+i);
  const q=new PracticeContact('G4XYZ',()=>.38,history,start+25);
  const normal=practicePlayback(settings,q);
  const delay=q.replyDelay('R UR 599');
  for (const gap of [240,240,240,3500,240,240,3400,240]) q.observeGap(gap);
  assert.deepEqual(practicePlayback(settings,q),normal);
  assert.ok(q.replyDelay('R UR 599')>delay+2000);
  q.cq();
  const first=q.reply('DE G4XYZ NAME IS JOE K');
  assert.match(first,/WX\? K$/);
  const next=q.reply('R WX SUNNY K');
  assert.doesNotMatch(next,/(?:WX|UR NAME)\?/);
  assert.match(next,/UR (?:RIG|QTH)\?/);
  const resumed=new PracticeContact('G4XYZ',()=>.38,q.progress(history,start+26),start+27);
  assert.ok(resumed.pause>resumed.gap);
  assert.deepEqual(practicePlayback(settings,resumed),normal);
});

test('private save and sync deduplicate a contact, merge offline work and omit identifying data',()=>{
  const p=newProfile();
  const q=new PracticeContact('K1ABC',()=>.4);
  q.cq();
  q.reply('DE K1ABC K');
  const partial=q.progress(undefined,start);
  q.reply('R NAME IS JOE K');
  q.reply('TNX 73 SK');
  const final=q.progress(partial,start+1);
  const other=contact(undefined,start+2);
  p.shack=sanitizeShack({practice:final,sold:['first-copy']});
  const restored=syncProfile(JSON.parse(JSON.stringify(p))).shack;
  assert.deepEqual(restored.practice,final);
  assert.equal(equipmentSnapshot(restored).practice,undefined);
  const merged=mergeShack({practice:partial},restored);
  assert.deepEqual(merged.practice,final);
  const both=mergeShack(merged,{practice:other});
  assert.equal(both.practice.recent.length,2);
  assert.deepEqual(mergeShack(both,both).practice,both.practice);
  assert.deepEqual(mergeShack({practice:other},merged).practice,both.practice);
  assert.doesNotMatch(JSON.stringify(both.practice),/K1ABC|JOE|NAME|G4XYZ/);
  assert.equal(sanitizeShack({practice:{best:Infinity,recent:[null,{}]}}).practice,undefined);
  assert.equal(practicePace().challenge,0);
});
