(async () => {
  const el = id => document.getElementById(id);
  const tab = view => document.querySelector(`.main-nav [data-view="${view}"]`).click();
  const check = (ok, label) => { if (!ok) throw Error(label); };
  const wait = async (condition, label) => {
    for (let i = 0; i < 100; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw Error(label + ' · ' + el('send-target-label').textContent + ' · ' + el('send-feedback').textContent);
  };
  const change = (id, value) => {
    const input = el(id);
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const ready = () => el('send-target-label').textContent === 'SEND' && testPaddleMuted() === false;
  const attempts = () => {
    const state = testState();
    return state.profiles.find(p => p.id === state.activeId).sending.attempts;
  };
  let focused = true, hidden = false;
  Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => focused });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  const focus = value => {
    focused = value;
    window.dispatchEvent(new Event(value ? 'focus' : 'blur'));
  };
  const visible = value => {
    hidden = !value;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  let plays = 0, finishPlayback;
  const { MorseAudio } = await import('/js/audio.mjs');
  let unlocks = 0;
  MorseAudio.prototype.unlock = async () => { unlocks++; };
  MorseAudio.prototype.play = () => {
    plays++;
    return new Promise(resolve => { finishPlayback = () => resolve({ completed: true }); });
  };
  if (el('callsign-intro-dialog').open) el('skip-callsign').click();
  if (el('guidance-dialog').open) el('guidance-close').click();
  focus(true);
  tab('lab');
  await wait(() => el('sound-choices').textContent.includes('Use Paddle'), 'Saved sound choices');
  el('sound-choices').firstElementChild.click();
  change('send-source', 'paddle');
  change('send-pause',0.5);
  testPaddleReady();
  tab('send');
  change('send-level', 1);
  const before = attempts();
  el('send-listen').click();
  await wait(() => plays === 1, 'First prompt started');
  focus(false);
  focus(true);
  finishPlayback();
  await new Promise(resolve => setTimeout(resolve, 0));
  check(el('send-target-label').textContent === 'LISTEN FIRST' && testPaddleMuted(), 'Interrupted first playback unlocked sending');
  const resume = el('tx-resume-dialog'), play = el('tx-resume-play'), skip = el('tx-resume-continue');
  check(resume.open && document.activeElement === play, 'Returning must offer the current prompt with Play focused');
  const a = play.getBoundingClientRect(), b = skip.getBoundingClientRect();
  check(a.height >= 44 && b.height >= 44 && (b.left - a.right >= 12 || b.top - a.bottom >= 12),
    'Both resume actions need separate, finger-sized buttons');
  const press = (key, options = {}) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles:true, cancelable:true, ...options}));
  press('t', {ctrlKey:true}); press('t', {repeat:true});
  check(resume.open, 'A modified or repeating T must leave the prompt open');
  const target = el('send-target').textContent;
  press('T');
  await wait(ready, 'T must enable sending even when the first playback was interrupted');
  check(!resume.open && plays === 1 && attempts() === before && el('send-target').textContent === target &&
    !el('send-decoded').textContent, 'T must keep the current exercise without replaying or entering an answer');
  focus(false); focus(true);
  skip.click();
  await wait(ready, 'Continue without replay button must enable sending');
  check(!resume.open && plays === 1 && attempts() === before, 'Clicking Continue must be silent');
  focus(false); focus(true);
  press('e');
  await wait(() => plays === 2, 'Second prompt started');
  change('send-wpm', 26);
  check(el('send-listen').disabled && testPaddleMuted(), 'Slider interrupted prompt playback');
  finishPlayback();
  await wait(ready, 'Finished prompt unlocked the paddle');

  testPaddleElement(0, 0); testPaddleElement(1, 100);
  check(el('sender').classList.contains('is-key-down'), 'First answer started');
  focus(false); visible(false);
  testPaddleElement(2, 140); testPaddleElement(0, 1500);
  const buffered = [[0,1510], [1,1520], [2,1560], [0,2800]].map(([kind, ms]) => testPaddleElement(kind, ms, true));
  visible(true); focus(true);
  check(el('tx-resume-dialog').open && plays===2,'No automatic playback after returning');
  el('tx-resume-play').click();
  await wait(()=>plays===3,'Replay after returning'); finishPlayback();
  await wait(ready, 'Returning to Morse muted a completed prompt');
  buffered.forEach(deliver => deliver());
  // The paddle was held outside Morse. Wait for neutral before accepting a new press.
  testPaddleElement(1, 2810); testPaddleElement(2, 2850); testPaddleElement(0, 3000);
  check(!el('send-decoded').textContent && attempts() === before && plays === 3, 'Background input entered the answer');

  for (const [id, field, value] of [['send-volume','volume',72], ['send-pitch','pitch',850], ['send-wpm','wpm',30], ['send-farnsworth','farnsworth',19]]) {
    el(id).focus();
    change(id, value);
    await wait(() => testSound()?.[field] === value && ready(), id + ' required another Play');
  }
  testPaddleElement(0, 3100); testPaddleElement(1, 3200);
  focus(true);
  check(el('sender').classList.contains('is-key-down'), 'Answer started at the new speed');
  change('send-wpm', 20);
  await wait(() => testSound()?.wpm === 20 && ready(), 'Speed change during an answer muted the paddle');
  testPaddleElement(2, 3250); testPaddleElement(0, 4500);
  check(!el('send-decoded').textContent && attempts() === before, 'Mixed-speed answer was graded');

  testPaddleElement(1, 4600);
  testPaddleReconnect();
  testPaddleReady();
  await new Promise(resolve => setTimeout(resolve,20)); testPaddleElement(0,0);
  await wait(() => ready() && el('send-input-status').textContent.includes('Paddle ready'), 'Reconnected output required another Play');
  testPaddleElement(2, 10); testPaddleElement(0, 1400);
  check(!el('send-decoded').textContent && attempts() === before, 'Interrupted route was graded');
  testPaddleElement(1, 1500); testPaddleElement(2, 1560); testPaddleElement(0, 3000);
  await wait(() => attempts() === before + 1 && el('send-capture').dataset.result === 'good', 'Fresh answer after reconnect');
  focus(false); focus(true);
  check(el('send-target-label').textContent === 'ATTEMPT COMPLETE' && attempts() === before + 1 && plays === 3, 'Returning changed the graded result');

  tab('lab'); change('send-pause', 2); tab('send');
  change('send-level', 1); change('send-farnsworth', 20);
  el('send-listen').click();
  await wait(() => plays === 4, 'Timed prompt started');
  finishPlayback(); await wait(ready, 'Timed prompt finished');
  testPaddleElement(0, 8000); testPaddleElement(1, 8100); testPaddleElement(2, 8160);
  testPaddleElement(0, 10159);
  check(attempts() === before + 1 && plays === 4, 'Timed answer advanced early at 20 WPM');
  testPaddleElement(0, 10160);
  await wait(() => attempts() === before + 2 && plays === 4, '20 WPM did not grade at the selected two-second pause');
  await new Promise(resolve => setTimeout(resolve,1300));
  check(plays===4 && el('send-decoded').textContent, 'Graded answer disappeared too soon');
  await wait(() => plays === 5 && !el('send-decoded').textContent, 'Automatic review did not clear and continue');
  finishPlayback();
  await wait(ready,'Next timed prompt finished');
  let clock = 20000;
  for (const other of ['journey','lab','practice']) {
    tab(other);
    if (el('guidance-dialog').open) el('guidance-close').click();
    const stale = [[0,0],[1,40],[2,100],[0,300]].map(([kind,t]) => testPaddleElement(kind,clock+t,true));
    const beforePlays = plays, beforeUnlock = unlocks, beforeAttempts = attempts();
    tab('send');
    await new Promise(resolve => setTimeout(resolve,20));
    check(unlocks === beforeUnlock+1 && !el('send-input-status').textContent.includes('Paddle ready'), 'Audio and capture rearmed on entry from '+other);
    stale.forEach(deliver => deliver());
    testPaddleElement(1,clock+400); testPaddleElement(2,clock+460); testPaddleElement(0,clock+500);
    check(plays === beforePlays && el('send-input-status').textContent.includes('Paddle ready'), 'Old or held dit started playback from '+other);
    testPaddleElement(1,clock+700); testPaddleElement(2,clock+880); testPaddleElement(0,clock+1000);
    check(plays === beforePlays, 'A dah started a prompt');
    testPaddleElement(1,clock+1100); testPaddleElement(2,clock+1160); testPaddleElement(0,clock+1300);
    await wait(()=>plays===beforePlays+1,'Single dit played prompt after '+other);
    finishPlayback(); await wait(ready,'Ready to send after dit');
    check(attempts()===beforeAttempts && !el('send-decoded').textContent,'Prompt command counted as an answer');
    clock += 3000;
  }
  window.testComplete = true;
})().catch(error => { window.testFailure = error.message; });
