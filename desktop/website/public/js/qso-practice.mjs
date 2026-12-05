import { decodeSending, matchesSendingTarget } from './sending.mjs';
import { button, esc, paddleControls } from './shack-views.mjs';

const callers = [
  ['EA5ABC','LUIS','MADRID','579'],['G4CW','JO','YORK','559'],['LA3CW','ANNA','OSLO','599']
];

export function practiceContact(call, role='answer', index=Math.floor(Math.random()*callers.length)) {
  const me=/^[A-Z0-9/]{2,16}$/.test(call) ? call : 'TF3CW';
  const [dx,name,town,rst]=callers[index][0]===me ? callers[(index+1)%callers.length] : callers[index];
  const turns = role==='call' ? [
    ['Check the frequency','','QRL?'],
    ['Call CQ after listening for a reply','','CQ CQ DE '+me+' K'],
    ['Acknowledge the caller and give a report',me+' DE '+dx+' K',dx+' DE '+me+' UR RST 579 K'],
    ['Confirm their report','R UR RST '+rst+' K','R TNX FER '+rst+' <BK>']
  ] : [
    ['Answer the calling station','CQ CQ DE '+dx+' K',dx+' DE '+me+' K'],
    ['Confirm and give a signal report',me+' DE '+dx+' UR RST '+rst+' K','R TNX FER '+rst+' UR RST 579 K']
  ];
  turns.push(
    ['Exchange names','R NAME '+name+' <BK>','FB '+name+' NAME SAM <BK>'],
    ['Exchange locations','QTH '+town+' <BK>','QTH REYKJAVIK <BK>'],
    ['Describe your equipment','RIG KX2 10 W <BK>','RIG QMX 5 W <BK>'],
    ['Thank the operator and sign off','TNX FER QSO 73 '+me+' DE '+dx+' <SK>','73 '+dx+' DE '+me+' <SK>']
  );
  return {role,dx,me,turns,step:0,blind:false};
}

// Slow Farnsworth replies can take several minutes. Bound solo practice by
// mark count and mark length, independently of the TX lesson deadline.
export function decodeReply(edges,settings) {
  return decodeSending(edges,settings,{maxDurationMs:Infinity});
}

export function checkTurn(session,edges,settings) {
  const turn=session.turns[session.step];
  const copy=decodeReply(edges,settings);
  if (!turn || !matchesSendingTarget(copy,turn[2])) return false;
  session.step++; return true;
}

export function practiceView(q) {
  const turn=q.turns[q.step];
  const actions=button('Call CQ','qso-call')+button('Answer CQ','qso-answer')+button('Return to On air','tab','data-id="air"','textbtn');
  if (!turn) return `<section class="card qso-trainer"><span class="label">Practice log · ${esc(q.me)} / ${esc(q.dx)}</span>
    <h2>Contact complete · 73</h2><p>You exchanged reports, names, locations and equipment. Try the other end of the contact or go on air with a real operator.</p>
    <details><summary>Review the exchange</summary>${q.turns.map(([,rx,tx])=>'<p>'+(rx?'RX · '+esc(rx)+'<br>':'')+'TX · '+esc(tx)+'</p>').join('')}</details><div class="actions">${actions}</div></section>`;
  const [title,rx,tx]=turn;
  return `<section class="card qso-trainer"><div class="head"><span class="label">QSO practice · ${q.step+1} / ${q.turns.length}</span>
    ${button('Exit practice','tab','data-id="air"','textbtn')}</div>
    <h2>${esc(title)}</h2><p class="tiny">Solo · No live transmission or QSL. Play Sam in Reykjavík, using a QMX at 5 W.</p>
    <div class="actions">${rx?button('Listen to '+q.dx,'qso-play','','btn'):''}
    ${button(q.blind?'Show exchange':'Hide exchange','qso-hint','','quiet')}</div>
    ${q.blind?'':(rx?'<p>RX · '+esc(rx)+'</p>':'')+'<p>Send · <strong>'+esc(tx)+'</strong></p>'}
    <output data-copy aria-live="polite">Ready to send</output>${paddleControls}
    <div class="actions">${button('Check reply','qso-check','','btn')}${button('Clear','qso-clear')}${button('Input settings','settings','','textbtn')}</div>
    <small>Key the letters inside angle brackets as one continuous signal.</small></section>`;
}
