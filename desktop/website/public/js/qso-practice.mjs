import { mergePractice, practicePace } from './qso-progress.mjs';

// A contact has one identity and one set of conditions. No audio, network,
// scoring or timers here, so both sides can be rehearsed deterministically.
const stations = [
  ['TF3','ARI','REYKJAVIK'], ['EA5','LUIS','ALICANTE'], ['G4','JO','YORK'],
  ['LA3','ANNA','OSLO'], ['DL2','KAI','BONN'], ['F6','MARC','LYON'],
  ['OH2','ELLA','HELSINKI'], ['EI7','SEAN','CORK'], ['PA3','JAN','DELFT'],
  ['VE3','KIM','OTTAWA'], ['K2','SAM','ALBANY'], ['I2','LUCA','MILANO'],
];
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const topics = [
  ['report', /\b(?:RST|RPT|SIG|REPORT|UR RST)\b/],
  ['name', /\b(?:NAME|OP)\b/], ['town', /\b(?:QTH|LOC|CITY)\b/],
  ['rig', /\b(?:RIG|PWR|POWER)\b/], ['antenna', /\b(?:ANT|ANTENNA)\b/],
  ['weather', /\b(?:WX|TEMP|WEATHER)\b/],
];

// Repair word gaps only inside known words and calls. Preserve the actual
// decoder output on the radio, and never change the live or course decoder.
const vocabulary = new Set(('CQ DE QRL QRS QRQ QRZ AGN PSE RPT RST QTH NAME RIG PWR ANT WX OP ' +
  'UR HW TNX QRT CUL 73 BK SK KN REPEAT CALL SIG REPORT LOC CITY POWER ANTENNA TEMP WEATHER IS TU FB RR').split(' '));
function words(raw, calls) {
  const tokens=raw.toUpperCase().replace(/[<>]/g,' ').replace(/\+/g,' AR ').replace(/\(/g,' KN ')
    .replace(/\?/g,' ? ').trim().split(/\s+/);
  const result=[];
  for (let i=0;i<tokens.length;) {
    let word=tokens[i], end=i+1, joined=word;
    for (let j=i+1;j<tokens.length && joined.length<16;j++) {
      joined+=tokens[j];
      if (calls.includes(joined) || vocabulary.has(joined) || /^[1-5][1-9N][1-9N]$/.test(joined)) {
        word=joined;
        end=j+1;
      }
    }
    result.push(word);
    i=end;
  }
  return result.join(' ').replace(/ \?/g,'?');
}

// Only change the simulated station. A player can keep a fast keyer and
// leave space between letters without also having to copy at that speed.
export function practicePlayback(settings,contact) {
  const wpm=Math.min(80,Math.max(5,settings.wpm+contact.offset));
  const spacing=settings.farnsworth ?? settings.wpm;
  const gap=contact.gap || 0;
  const observed=60/(31*1.2/settings.wpm+19*gap/3000);
  const target=Math.min(spacing,Math.max(Math.ceil(spacing*.6),Math.round(observed)));
  return {...settings,wpm,farnsworth:Math.min(wpm,Math.max(1,target+wpm-settings.wpm))};
}

export class PracticeContact {
  constructor(call, random = Math.random, history, now=Date.now()) {
    const pace=practicePace(history,now);
    this.challenge=pace.challenge;
    this.pace=pace;
    this.gaps=[];
    this.summary={turns:0,help:0,long:0};
    this.questions=new Map([['rig',' UR RIG? K'],['weather',' WX? K'],['town',' UR QTH? KN'],['name',' UR NAME? K']]);
    this.characters=0;
    this.unreadable=0;
    this.random=random;
    this.pick = choices => choices[Math.floor(random() * choices.length)];
    this.me = /^[A-Z0-9/]{2,16}$/.test(call) ? call : 'N0CW';
    const [prefix,name,town] = this.pick(stations);
    this.dx = prefix + this.pick(alphabet) + this.pick(alphabet);
    if (this.dx === this.me) this.dx += 'P';
    this.style = random()<this.challenge ? this.pick(['short','casual','experienced']) : 'learner';
    const [rig,power] = this.pick([['QMX',5],['KX2',10],['IC7300',100],['KH1',5],['FT891',50],['X6200',8]]);
    const repeat = text => this.style === 'learner' ? text + ' ' + text : text;
    this.facts = {
      report:'UR RST ' + repeat(this.pick(this.style==='learner' ? ['579','599'] : ['559','579','589','599','5NN'])),
      name:'NAME ' + repeat(name), town:'QTH ' + repeat(town),
      rig:'RIG ' + rig + ' ' + power + ' W',
      antenna:'ANT ' + this.pick(['DIPOLE','VERTICAL','EFHW','LOOP','INV V']),
      weather:'WX ' + this.pick(['SUNNY','RAIN','CLOUDY','WINDY','CLEAR']) + ' ' + this.pick([4,8,12,15,18,22]) + ' C',
    };
    this.remaining = ['report','name','town','rig','antenna','weather'];
    if (random() < .5) this.remaining.splice(1,2,'town','name');
    if (this.style === 'short') this.remaining.length = 1;
    if (this.style === 'learner') this.remaining.length = 2;
    else if (this.style !== 'short') this.remaining.length = 2+Math.round(4*this.challenge);
    this.offset = -Math.round(2*(1-this.challenge));
    this.last = '';
    this.state = 'quiet';
  }
  observeGap(ms) {
    if (ms<=0 || ms>10000) return;
    this.gaps.push(ms);
    if (this.gaps.length>21) this.gaps.shift();
  }
  // Typical spacing guides playback. Longer gaps between words guide how
  // long to wait, so a thoughtful sender can still copy brisk characters.
  gapAt(fraction,fallback) {
    if (this.gaps.length<3) return fallback;
    const sorted=[...this.gaps].sort((a,b)=>a-b);
    return sorted[Math.floor(sorted.length*fraction)];
  }
  get gap() { return this.gapAt(.5,this.pace.gap); }
  get pause() { return this.gapAt(.9,this.pace.pause); }
  replyDelay(raw) {
    const calls=[this.me,this.dx];
    const text=words(raw,calls);
    const tail=text.split(' DE ').at(-1).replace(/^DE /,'').replaceAll(' ','');
    // A slow K in e.g. an unfinished callsign is not an invitation to reply.
    if (calls.some(call=>tail!==call && call.startsWith(tail) &&
        (tail.length>1 || /\bDE /.test(text) || this.state==='calling'))) return null;
    const repeated=calls.find(call=>tail.startsWith(call) && tail.length>call.length &&
      tail.length<2*call.length && call.startsWith(tail.slice(call.length)));
    if (repeated && tail!==repeated+'K') return null;
    const over=/(?:^| )(?:K|KN|BK|AR|SK|73|QRT|CUL)$/.test(text);
    const command=/^(?:PSE )?(?:QRL\?|QRS|QRQ|AGN|RPT|QRZ\?|\?)(?: PSE)?$/.test(text);
    // K after K1... might also start a second copy of the call. A short
    // request like AGN can still have a trailing PSE or K coming.
    if (repeated || command) return Math.max(280,this.gap*1.4)+this.random()*450;
    if (over) return 280+this.random()*450;
    return Math.max(2000+8500*(1-this.challenge),this.gap*4,this.pause*1.6)+this.random()*450;
  }
  progress(history,at=Date.now()) {
    if (!this.changed) return history;
    this.changed=false;
    this.summary.id ||= crypto.randomUUID();
    const accuracy=1-this.unreadable/Math.max(1,this.characters);
    const row={...this.summary,at,gap:this.gap,pause:this.pause,accuracy,done:this.state==='closed'};
    return mergePractice(history,{recent:[row]});
  }
  send(text) { this.last = text; return text; }
  cq() {
    this.state = 'calling';
    return this.send(this.pick(['CQ CQ DE ','CQ CQ CQ DE ','CQ DE ']) + this.calling + ' K');
  }
  get calling() { return this.style==='learner' ? this.dx+' '+this.dx : this.dx; }
  finish() {
    this.state = 'closed';
    return this.send(this.pick(['TNX FER QSO ','TU ','FB TNX ','CUL ']) + '73 ' + this.me + ' DE ' + this.dx + ' <SK>');
  }
  reply(raw) {
    const text=words(raw,[this.me,this.dx]);
    if (!text || this.state === 'closed') return '';
    const before=this.state;
    const answer=this.respond(text);
    this.characters+=text.replaceAll(' ','').length;
    this.unreadable+=text.split('�').length-1;
    if (!answer || /\b(?:QRL|QRQ|CQ)\b/.test(text)) return answer;
    const trouble=/\b(?:QRS|AGN|REPEAT|RPT|HHHH)\b|�|\?{2,}|^\?/.test(text) || /\b(?:AGN|QRZ\?)/.test(answer);
    if (trouble) {
      this.summary.help++;
      this.challenge*=.8;
    } else if (this.state==='closed') {
      if (!this.summary.turns) return answer;
    } else if (this.state==='working' && (before==='calling' ||
        /\b(?:RST|[1-5][1-9N][1-9N]|R|RR|TU|TNX|FB|NAME|OP|QTH|RIG|PWR|ANT|WX|HW)\b/.test(text))) {
      this.summary.turns++;
      if (text.replaceAll(' ','').length>=12) this.summary.long++;
    } else return answer;
    this.changed=true;
    return answer;
  }
  respond(text) {
    if (/\bQRL\b/.test(text)) return this.state === 'quiet' ? '' : this.send('QRL PSE QSY');
    if (/\b(?:73|SK|CL|QRT|CUL)\b/.test(text)) return this.finish();
    if (/\b(?:QRS|QRQ)\b/.test(text)) {
      this.offset += text.includes('QRS') ? -3 : 3;
      return this.last || this.cq();
    }
    if (/^(?:PSE )?RPT\??(?: (?:PSE|K|KN))*$/.test(text)) return this.last || this.cq();
    const topic = topics.find(([,pattern]) => pattern.test(text))?.[0];
    const repeat = /\b(?:AGN|REPEAT|PSE RPT)\b/.test(text) || /^\?+(?: K)?$/.test(text);
    if (repeat && !topic) return this.last || this.cq();
    if (/\b(?:QRZ|CALL)\s*\?/.test(text)) return this.send('DE ' + this.dx + ' ' + this.dx + ' K');
    const theirCall = text.match(/\bDE ([A-Z0-9/]{3,16})\b/)?.[1];
    if (theirCall && /\d/.test(theirCall) && theirCall !== this.dx) this.me = theirCall;
    if (/\bCQ\b/.test(text)) {
      this.state = 'working';
      return this.send(this.me + ' DE ' + this.calling + ' K');
    }
    if (this.state === 'quiet' && !theirCall && !text.includes(this.dx)) return this.send('AGN PSE K');
    if (this.state === 'calling' && !theirCall && !text.includes(this.dx) && !/\d/.test(text)) return this.send('QRZ? DE ' + this.dx + ' K');
    const first = this.state !== 'working';
    this.state = 'working';
    if (text.includes('HHHH') || /\?{2,}/.test(text) || text.includes('�') &&
        (this.style!=='learner' || !topic)) return this.send('SRI QSB PSE AGN K');
    const correction = text.match(/\b(?:NAME|OP) (?:IS )?([A-Z]{2,12})\b/g)?.at(-1);
    if (correction && !repeat && !text.includes('?')) this.otherName = correction.split(' ').at(-1);
    const requested = topic && (repeat || text.includes('?') || /\b(?:PSE|HW|WHAT)\b/.test(text));
    const next = requested ? topic : this.remaining[0];
    if (!next) return this.finish();
    this.remaining = this.remaining.filter(key => key !== next);
    const parts = [this.facts[next]];
    if (!requested && this.style === 'experienced' && this.remaining.length && this.random()<this.challenge)
      parts.push(this.facts[this.remaining.shift()]);
    const intro = first ? this.me + ' DE ' + this.calling + ' ' :
      this.otherName && !requested ? 'FB ' + this.otherName + ' ' : this.pick(['R ','RR ','TNX ','FB ','']);
    if (!requested) for (const [key,pattern] of topics) {
      if (pattern.test(text)) this.questions.delete(key);
    }
    let end=' K';
    if (this.style!=='learner') {
      if (!requested && this.questions.size && this.random()<this.challenge*.45) {
        const [key,question]=this.pick([...this.questions]);
        this.questions.delete(key);
        end=question;
      } else end=this.pick([' K',' <BK>',' HW? K',' KN']);
    }
    return this.send(intro + parts.join(' = ') + end);
  }
}
