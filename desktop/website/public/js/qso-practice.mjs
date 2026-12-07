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

export class PracticeContact {
  constructor(call, random = Math.random) {
    this.pick = choices => choices[Math.floor(random() * choices.length)];
    this.me = /^[A-Z0-9/]{2,16}$/.test(call) ? call : 'N0CW';
    const [prefix,name,town] = this.pick(stations);
    this.dx = prefix + this.pick(alphabet) + this.pick(alphabet);
    if (this.dx === this.me) this.dx += 'P';
    this.style = this.pick(['short','casual','learner','experienced']);
    const [rig,power] = this.pick([['QMX',5],['KX2',10],['IC7300',100],['KH1',5],['FT891',50],['X6200',8]]);
    const repeat = text => this.style === 'learner' ? text + ' ' + text : text;
    this.facts = {
      report:'UR RST ' + repeat(this.pick(['559','579','589','599','5NN'])),
      name:'NAME ' + repeat(name), town:'QTH ' + repeat(town),
      rig:'RIG ' + rig + ' ' + power + ' W',
      antenna:'ANT ' + this.pick(['DIPOLE','VERTICAL','EFHW','LOOP','INV V']),
      weather:'WX ' + this.pick(['SUNNY','RAIN','CLOUDY','WINDY','CLEAR']) + ' ' + this.pick([4,8,12,15,18,22]) + ' C',
    };
    this.remaining = ['report','name','town','rig','antenna','weather'];
    if (random() < .5) this.remaining.splice(1,2,'town','name');
    if (this.style === 'short') this.remaining.length = 1;
    this.offset = this.style === 'learner' ? -2 : 0;
    this.last = '';
    this.state = 'quiet';
  }
  send(text) { this.last = text; return text; }
  cq() {
    this.state = 'calling';
    return this.send(this.pick(['CQ CQ DE ','CQ CQ CQ DE ','CQ DE ']) + this.dx + ' ' + this.dx + ' K');
  }
  finish() {
    this.state = 'closed';
    return this.send(this.pick(['TNX FER QSO ','TU ','FB TNX ','CUL ']) + '73 ' + this.me + ' DE ' + this.dx + ' <SK>');
  }
  reply(raw) {
    const text = raw.toUpperCase().replace(/[<>]/g,' ').replace(/\s+/g,' ').trim();
    if (!text || this.state === 'closed') return '';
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
      return this.send(this.me + ' DE ' + this.dx + (this.style === 'short' ? '' : ' ' + this.dx) + ' K');
    }
    if (this.state === 'quiet' && !theirCall && !text.includes(this.dx)) return this.send('AGN PSE K');
    if (this.state === 'calling' && !theirCall && !text.includes(this.dx) && !/\d/.test(text)) return this.send('QRZ? DE ' + this.dx + ' K');
    const first = this.state !== 'working';
    this.state = 'working';
    if (text.includes('HHHH') || /\?{2,}/.test(text)) return this.send('SRI QSB PSE AGN K');
    const correction = text.match(/\b(?:NAME|OP) (?:IS )?([A-Z]{2,12})\b/g)?.at(-1);
    if (correction && !repeat && !text.includes('?')) this.otherName = correction.split(' ').at(-1);
    const requested = topic && (repeat || text.includes('?') || /\b(?:PSE|HW|WHAT)\b/.test(text));
    const next = requested ? topic : this.remaining[0];
    if (!next) return this.finish();
    this.remaining = this.remaining.filter(key => key !== next);
    const parts = [this.facts[next]];
    if (!requested && this.style === 'experienced' && this.remaining.length) parts.push(this.facts[this.remaining.shift()]);
    const intro = first ? this.me + ' DE ' + this.dx + ' ' :
      this.otherName && !requested ? 'FB ' + this.otherName + ' ' : this.pick(['R ','RR ','TNX ','FB ','']);
    const end = this.style === 'learner' ? ' K' : this.pick([' K',' <BK>',' HW? K',' KN']);
    return this.send(intro + parts.join(' = ') + end);
  }
}
