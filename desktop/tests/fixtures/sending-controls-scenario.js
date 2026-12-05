(async () => {
  const el = id => document.getElementById(id);
  const tab = view => document.querySelector('.main-nav [data-view="' + view + '"]').click();
  const waitMs = ms => new Promise(resolve => setTimeout(resolve, ms));
  const check = (ok, label) => { if (!ok) throw Error(label); };
  const wait = async (check, label) => {
    for (let i = 0; i < 140; i++) { if (check()) return; await waitMs(20); }
    throw Error(label + ' · ' + el('send-feedback').textContent + ' · ' + el('send-instruction').textContent);
  };
  function change(id, value) {
    el(id).value = String(value);
    el(id).dispatchEvent(new Event('input', { bubbles: true }));
    el(id).dispatchEvent(new Event('change', { bubbles: true }));
  }
  function key(type, key, code, extra = {}, target = document.body) {
    const e = new KeyboardEvent(type, { key, code, ...extra, bubbles: true, cancelable: true });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  }
  const tap = (char, code) => { key('keydown', char, code); key('keyup', char, code); };
  const current = () => { const s = testState(); return s.profiles.find(p => p.id === s.activeId); };
  if (el('callsign-intro-dialog').open) el('skip-callsign').click();
  if (el('guidance-dialog').open) el('guidance-close').click();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true });
  window.dispatchEvent(new Event('focus'));
  check(el('nav-shack').hidden && el('progress-total').disabled,'The Shack is open below the coins threshold');
  location.hash='shack';
  await wait(()=>location.hash==='#journey' && !el('view-journey').hidden,'Locked Shack link did not return to Progress');
  check(document.querySelector('.shack-xp').disabled && !el('shack-station').children.length,'Locked Progress entry or station mounted');
  const { MorseAudio } = await import('/js/audio.mjs');
  const { KeyTone } = await import('/js/send-ui.mjs');
  const { loadKeyboardPaddles } = await import('/js/keyboard-paddles.mjs');
  const heard = [];
  MorseAudio.prototype.play = async text => { heard.push(text); return { completed: true }; };
  KeyTone.prototype.set = async () => {};

  tab('lab');
  if (fixture.mode.startsWith('mac')) await wait(() => el('sound-choices').textContent.includes('Use Paddle'), 'Native settings');
  el('sound-choices').firstElementChild.click();
  change('send-source', 'vband');
  check(el('keyboard-paddle-options').hidden, 'USB offered keyboard assignments');
  change('send-source', 'straight'); tab('send');
  const link = el('send-link-speeds');
  link.focus();
  check(!key('keydown',' ','Space',{},link), 'Straight key intercepted Space on the speed link');
  key('keyup',' ','Space',{},link);
  tab('lab');
  change('send-source', 'keyboard');
  check(!el('keyboard-paddle-options').hidden && el('paddle-dot-key').value === 'Z' && el('paddle-dash-key').value === 'X', 'Default keys');
  const savedNotice = el('paddle-keys-saved');
  el('paddle-dot-key').value = 'X';
  el('paddle-bindings').requestSubmit();
  check(!savedNotice.textContent && el('paddle-key-message').textContent.includes('different') && loadKeyboardPaddles().dit === 'z', 'Duplicate keys saved');
  el('paddle-dot-key').value = 'Ö'; el('paddle-dash-key').value = 'E';
  const setItem = Storage.prototype.setItem;
  try {
    Storage.prototype.setItem = function(key, value) {
      if (key === 'morse.keyboard-paddles.v1') throw new Error('Storage unavailable');
      return setItem.call(this, key, value);
    };
    el('paddle-bindings').requestSubmit();
    check(!savedNotice.textContent && el('paddle-key-message').textContent.includes('for this session'), 'Storage failure showed a successful save');
  } finally { Storage.prototype.setItem = setItem; }
  el('paddle-bindings').requestSubmit();
  check(savedNotice.textContent === 'Saved' && !el('paddle-key-message').textContent, 'Successful save did not replace the error');
  change('paddle-dot-key', 'Ö');
  check(!savedNotice.textContent, 'Editing a binding kept the previous save confirmation');
  el('show-paddle-buttons').click();
  check(!loadKeyboardPaddles().showButtons && loadKeyboardPaddles().dit === 'ö', 'Character or visibility lost');
  el('send-reverse').click();
  check(el('paddle-dot-key').value === 'E' && el('send-dah').querySelector('kbd').textContent === 'Ö', 'Reversed key labels');
  el('send-reverse').click();
  change('send-pause', 0.5);
  check(!el('send-pause-control').hidden && !el('send-continue-mode') && current().sending.settings.pauseSeconds === 0.5, 'Combined automatic and E mode');
  tab('send'); change('send-level', 1); change('send-wpm', 30); change('send-farnsworth', 30);
  check(el('send-key-controls').hidden && el('send-paddles').hidden && el('send-input-status').textContent.includes('Dot Ö'), 'Hidden paddle controls');
  el('send-listen').click(); await wait(() => heard.length === 1 && !el('send-listen').disabled, 'Heard E');
  const attempts = current().sending.attempts;
  for (const [char, code, modifiers] of [['x','KeyX',{}], ['z','KeyZ',{}], ['ö','KeyO',{ metaKey:true }], ['e','KeyE',{ isComposing:true }]]) {
    check(!key('keydown', char, code, modifiers), 'Unbound character or shortcut was consumed'); key('keyup', char, code, modifiers);
  }
  // The literal E is a dash during an answer, and a command after grading.
  const volume = el('send-volume');
  volume.focus();
  check(!key('keydown','ArrowRight','ArrowRight',{},volume), 'Sending stole a slider adjustment');
  check(key('keydown','e','KeyL',{},volume), 'Focused Send slider blocked the assigned paddle');
  key('keyup','e','KeyL',{},volume);
  await wait(() => el('send-capture').dataset.result === 'retry', 'Remapped dash was graded');
  check(heard.length === 1 && current().sending.attempts === attempts + 1, 'Retry ran early');
  check(!key('keydown','e','KeyL',{},el('send-level')), 'Continue stole keyboard input from a control');
  key('keydown','e','KeyL'); key('keydown','e','KeyL',{repeat:true}); key('keyup','e','KeyL');
  await wait(() => heard.length === 2 && !el('send-listen').disabled, 'E did not replay');
  check(heard[1] === heard[0] && !el('send-decoded').textContent && current().sending.attempts === attempts + 1, 'Command entered the retry');
  key('keydown','Ö','Semicolon',{shiftKey:true}); key('keyup','ö','Semicolon');
  await wait(() => el('send-capture').dataset.result === 'good', 'Layout-aware dot was graded');
  check(current().stats.xp>=5000 && !el('nav-shack').hidden,'Sending across the threshold did not reveal the tab');
  await wait(()=>el('shack-unlocked').open,'No introduction on reaching 5,000 coins');
  check(current().shackIntroSeen && el('shack-unlocked-copy').textContent.includes('live'),'Shack introduction missing or unsaved');
  el('shack-unlocked').querySelector('[data-close]').click();
  const xp = current().sending.earned;
  await waitMs(1300);
  check(heard.length === 2 && el('send-instruction').textContent.includes('Press E'), 'Result disappeared before two seconds');
  window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'));
  tap('ö','Semicolon');
  await wait(() => heard.length === 3 && !el('send-listen').disabled, 'Single dit did not continue after focus returned');
  check(!el('send-decoded').textContent && current().sending.earned === xp, 'Continue dit affected the score');

  tab('lab'); el('show-paddle-buttons').click(); tab('send');
  check(!el('shack-unlocked').open,'Shack introduction repeated');
  check(!el('send-key-controls').hidden && !el('send-paddles').hidden, 'On-screen paddles did not return');
  if (fixture.mode === 'browser') {
    el('send-listen').click(); await wait(() => heard.length === 4 && !el('send-listen').disabled, 'On-screen listen');
    const button = el('send-dit');
    // Synthetic pointers in the offscreen host have no platform pointer to capture.
    button.setPointerCapture = () => {};
    const pointer = type => button.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, button: 0 }));
    pointer('pointerdown'); key('keydown','ö','Semicolon'); pointer('pointerup');
    await wait(() => el('send-trace').querySelectorAll('.trace-sent').length >= 2, 'Pointer release cut off the held keyboard paddle');
    key('keyup','ö','Semicolon');
    await wait(() => el('send-capture').dataset.result === 'retry', 'Mixed pointer and keyboard input');
    for (const replay of [false,true]) {
      const heardBefore = heard.length;
      change('send-level', 2);
      el('send-listen').click(); await wait(() => heard.length === heardBefore + 1 && !el('send-listen').disabled, 'Manual level start');
      if (replay) check(el('send-progress-copy').textContent.includes('Replay · 0/3'), 'Replayed level retained its old answers');
      for (let i = 0; i < 3; i++) {
        tap('e','KeyL'); // configured dash sends T
        await wait(() => el('send-capture').dataset.result === 'good', 'Manual level answer');
        if (i < 2) check(!current().sending.pendingLevel, 'Replayed lesson advanced too soon');
        if (i === 2) check(current().sending.pendingLevel === 231 && current().sending.level === 2, 'Mastered level advanced before E');
        const n = heard.length;
        tap('e','KeyL'); // the same key now continues
        await wait(() => (i === 2 ? current().sending.level === 231 && heard.length === n : heard.length === n + 1) && !el('send-listen').disabled, 'Manual next signal or silent level');
      }
      check(current().sending.level === 231 && !current().sending.pendingLevel, 'Manual next level');
    }
    // The silent T lesson retries without reference playback. The next dit
    // is a real answer, whereas the E shortcut only dismisses the old graph.
    const previousAttempts = current().sending.attempts;
    const wrongDit = async count => {
      tap('ö','Semicolon');
      await wait(() => current().sending.attempts === previousAttempts+count &&
        el('send-decoded').textContent === 'E' && el('send-feedback').textContent.includes('Try again'), 'Wrong silent answer not reviewed');
    };
    await wrongDit(1);
    tap('e','KeyL');
    check(!el('send-decoded').textContent && !el('send-feedback').textContent.includes('Try again'), 'E did not clear silent review');
    await wrongDit(2);
    await waitMs(1100);
    await wrongDit(3);
    await waitMs(750);
    check(el('send-decoded').textContent==='E','Previous timer erased fresh feedback');
    await wait(()=>!el('send-decoded').textContent && !el('send-trace').querySelector('.trace-sent') &&
      !el('send-feedback').textContent.includes('Try again'), 'Silent review did not expire');
    check(current().sending.attempts===previousAttempts+3,'Clearing feedback counted as an answer');
    tap('e','KeyL'); // a dash for the silent T
    await wait(() => el('send-hit').dataset.finish === 'clean', 'Silent T missed its release cue');
    const effect = el('send-capture').querySelector('.send-fireworks');
    let finishedNaturally = false;
    effect?.addEventListener('animationend', event => {
      if (event.target === effect && !event.pseudoElement) finishedNaturally = true;
    });
    await wait(() => current().sending.attempts === previousAttempts+4, 'Silent T was not graded');
    if (effect) {
      check(effect.isConnected || finishedNaturally, 'Grading cut off the silent T celebration');
      // Offscreen WebKit can suspend the CSS timeline. Simulate its end if needed.
      if (effect.isConnected) effect.dispatchEvent(new Event('animationend'));
      check(!el('send-capture').querySelector('.send-fireworks'), 'Silent T celebration did not finish');
    }
    tap('e','KeyL');
    tab('lab'); change('send-pause',0.8); tab('send');
    el('send-listen').click(); await wait(() => !el('send-listen').disabled, 'Timed keyboard listen');
    const n = heard.length, prior = current().sending.attempts;
    tap('ö','Semicolon'); await wait(() => el('send-decoded').textContent, 'Start incomplete input'); tab('lab');
    await waitMs(950);
    check(heard.length === n && current().sending.attempts === prior, 'Leaving Send played or graded an interrupted answer');
  } else {
    tab('lab'); change('send-source', 'paddle'); testPaddleReady(); tab('send'); await new Promise(resolve => setTimeout(resolve,20)); testPaddleElement(0,0);
    await wait(() => el('send-input-status').textContent.includes('Paddle ready'), 'Converter ready');
    el('send-listen').click();
    await wait(() => heard.length === 4 && !el('send-listen').disabled, 'Native listen');
    const nativeBefore = current().sending.attempts;
    testPaddleElement(0, 0); testPaddleElement(1, 100); testPaddleElement(2, 140); testPaddleElement(0, 1140);
    await wait(() => current().sending.attempts === nativeBefore + 1, 'Native manual grade');
    testPaddleElement(0, 16000);
    testPaddleElement(1, 16100); testPaddleElement(2, 16140); testPaddleElement(1, 16180); testPaddleElement(2, 16220); testPaddleElement(0, 16300);
    check(heard.length === 4, 'A timer or held paddle continued');
    testPaddleElement(1, 16400); testPaddleElement(2, 16440); testPaddleElement(0, 16520);
    await wait(() => heard.length === 5 && !el('send-listen').disabled, 'One generated dit did not continue');
    check(current().sending.attempts === nativeBefore + 1 && !el('send-decoded').textContent, 'Native command was graded');
    tab('lab'); change('send-pause', 3); tab('send');
    el('send-listen').click(); await wait(() => heard.length === 6 && !el('send-listen').disabled, 'Timed native listen');
    el('native-background').click();
    check(el('native-write').disabled && testShackRadio.listening && !testShackRadio.keys,'Background trainer must not type into another application');
    Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});
    window.dispatchEvent(new Event('blur'));
    testPaddleElement(0, 20000); testPaddleElement(1, 20100); testPaddleElement(2, 20140); testPaddleElement(0, 23139);
    check(heard.length === 6 && current().sending.attempts === nativeBefore + 1, 'Native replay before the requested quiet interval');
    testPaddleElement(0, 23140);
    await wait(() => current().sending.pendingLevel === 228 && heard.length === 6, 'Background native grade missed the requested watermark');
    await wait(() => current().sending.level === 228 && heard.length === 6, 'Background review did not enter silent recall');
    Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});
    window.dispatchEvent(new Event('focus'));
    el('native-background').click();
    check(!testShackRadio.listening,'Background mode stayed active after opting out');

    // A long, unguided paddle answer must pan the letters as well as the plot.
    const decoded = el('send-decoded'), row = decoded.parentElement;
    const atEnd = () => decoded.scrollWidth > decoded.clientWidth &&
      Math.abs(decoded.scrollWidth - decoded.clientWidth - decoded.scrollLeft) <= 1;
    testPaddleElement(0, 24000);
    for (let i = 0; i < 80; i++) {
      const start = 24100 + i * 160;
      testPaddleElement(1, start); testPaddleElement(2, start + 40);
    }
    check(decoded.textContent === 'E'.repeat(80), 'Long paddle message was truncated');
    await wait(atEnd, 'Decoded text did not follow the latest letter');
    check(el('send-hit').hidden && decoded.clientWidth === row.clientWidth, 'Hidden verdict left half the readout blank');
    decoded.scrollLeft = 0;
    testPaddleElement(1, 36900); testPaddleElement(2, 37020);
    await wait(() => decoded.textContent.endsWith('T') && atEnd(), 'New input did not resume text scrolling');
    testPaddleElement(0, 40020);
    await wait(() => !el('send-hit').hidden && atEnd(), 'Grading hid the end of the decoded message');
    tap('e','KeyL');
    check(!decoded.textContent && decoded.scrollLeft === 0, 'Clearing the review left the readout scrolled');
    // Accelerate the native clock across grading while the real animation is running.
    await waitMs(35);
    testPaddleElement(0, 40900); testPaddleElement(1, 41000); testPaddleElement(2, 41040); testPaddleElement(0, 41100);
    const fireworks = () => el('send-capture').querySelector('.send-fireworks');
    const release = fireworks();
    check(release || matchMedia('(prefers-reduced-motion: reduce)').matches, 'Silent paddle E missed the release animation');
    testPaddleElement(0, 44040);
    check(el('send-feedback').textContent.includes('Correct') && decoded.textContent === 'E', 'Silent paddle E was not graded');
    check(fireworks() === release, 'Grading removed or restarted the paddle animation');
    testPaddleElement(1, 44200);
    check(!fireworks(), 'New input retained the previous celebration');
  }
  window.testComplete = true;
})().catch(error => { window.testFailure = error.message; });
