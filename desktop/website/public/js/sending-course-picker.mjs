import { randomPracticeCalls, sanitizePractice, sendingStage, validPracticeCall, validPracticePlace } from './sending-course.mjs';

const byId = id => document.getElementById(id);
const fields = new Map([[201,'callsigns'], [203,'name'], [209,'location']]);
const titles = { callsigns:'Your five callsigns', list:'Custom callsigns', name:'Your operator name', location:'Your station location' };

export class SendingCoursePicker {
  constructor(sender) {
    this.sender = sender;
    this.offered = new Set();
    const dialog = byId('tx-courses-dialog'), activity = byId('tx-activity'), level = byId('tx-picker-level');
    const showChoices = () => {
      byId('tx-picker-level-row').hidden = activity.value !== 'guided';
      byId('tx-edit-calls').hidden = activity.value !== 'callsigns';
    };
    byId('tx-course-picker').onclick = () => {
      const source = byId('send-level');
      level.replaceChildren(...Array.from(source.children, option => option.cloneNode(true)));
      level.value = String(this.sender.getProfile().sending.level);
      activity.value = this.sender.stage.level ? 'guided' : 'callsigns';
      showChoices();
      dialog.showModal();
    };
    activity.onchange = showChoices;
    byId('tx-picker-done').onclick = () => {
      const sending = this.sender.getProfile().sending;
      dialog.close();
      if (activity.value === 'guided') {
        if (this.sender.stage.level === Number(level.value)) return;
        sending.practice = sanitizePractice({...sending.practice, course:'guided'});
        this.sender.selectLevel(Number(level.value));
      } else if (!sending.practice?.list?.length) this.edit('list');
      else if (this.sender.stage.level) this.save({course:'callsigns'});
    };
    byId('tx-edit-calls').onclick = () => { dialog.close(); this.edit('list'); };
    byId('tx-personalise').onclick = () => this.edit(this.key);
    byId('tx-random-calls').onclick = () => {
      const values = randomPracticeCalls();
      [...byId('tx-personal-fields').querySelectorAll('input')].forEach((input,i) => { input.value = values[i]; input.setCustomValidity(''); });
    };
    byId('tx-personal-form').onsubmit = event => {
      event.preventDefault();
      const inputs = [...byId('tx-personal-fields').querySelectorAll('input,textarea')];
      const values = inputs.map(el => el.value.normalize('NFC').trim().toUpperCase());
      const key = this.editing;
      const calls = key === 'list' ? values[0].split(/[\s,;]+/).filter(Boolean) : values;
      const valid = key === 'list' || key === 'callsigns' ? calls.length > 0 && calls.length <= 64 && calls.every(validPracticeCall) : validPracticePlace(values[0]);
      if (!valid) {
        const bad = inputs.find((el,i) => key === 'callsigns' && !validPracticeCall(values[i])) || inputs[0];
        bad.setCustomValidity(key === 'list' || key === 'callsigns' ? 'Enter callsigns of 2–16 letters, numbers or slashes. Use up to 64 callsigns.' : 'Enter up to 32 supported Morse characters.');
        bad.reportValidity(); return;
      }
      byId('tx-personal-dialog').close();
      this.save(key === 'list' ? { list:calls, course:'callsigns' } : { [key]:key === 'callsigns' ? calls : values[0] });
    };
  }
  save(changes) {
    const s = this.sender.getProfile().sending;
    s.practice = sanitizePractice({...s.practice,...changes});
    this.sender.next({reset:true}); this.sender.persist(); this.sender.render();
  }
  render(stage) {
    this.key = stage.level === 0 ? 'list' : fields.get(stage.level);
    byId('tx-personalise').hidden = !this.key;
    byId('tx-personalise').textContent = titles[this.key] || '';
    byId('tx-course-name').textContent = stage.level === 0 ? 'Custom callsigns' : 'Guided courses';
    byId('tx-level-row').hidden = stage.level === 0;
  }
  offer(level) {
    const key = fields.get(level);
    if (!key || this.sender.getProfile().sending.practice?.[key] || !this.sender.active() || this.sender.keyTarget || this.offered.has(level)) return;
    this.offered.add(level); this.edit(key);
  }
  edit(key) {
    if (!titles[key]) return;
    const dialog = byId('tx-personal-dialog'), body = byId('tx-personal-fields'), s = this.sender.getProfile().sending;
    this.editing = key; body.replaceChildren(); byId('tx-personal-title').textContent = titles[key];
    byId('tx-random-calls').hidden = key !== 'callsigns';
    const fallback = sendingStage(201).items.map(item => item.target);
    const values = key === 'callsigns' ? Array.from({length:5}, (_,i)=>s.practice?.callsigns?.[i] || fallback[i] || '') :
      [key === 'list' ? (s.practice?.list || fallback).join('\n') : s.practice?.[key] || ''];
    values.forEach((value,index) => {
      const label = document.createElement('label');
      label.textContent = key === 'callsigns' ? 'Callsign ' + (index+1) : key === 'list' ? 'Callsigns, one per line' : titles[key];
      const input = document.createElement(key === 'list' ? 'textarea' : 'input');
      input.required = true; input.maxLength = key === 'list' ? 1100 : key === 'callsigns' ? 16 : 32;
      if (key === 'list') input.rows = 6;
      input.value = value; input.spellcheck = false; input.oninput = () => input.setCustomValidity('');
      label.append(input); body.append(label);
    });
    if (!dialog.open) dialog.showModal();
  }
}
