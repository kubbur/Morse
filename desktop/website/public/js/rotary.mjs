// Keep the native range for keyboard and assistive technology. Pointer drags use
// relative steps so touching a knob cannot jump to an absolute slider position.
export function paintRotary(range) {
  const dial = range.closest('.rotary');
  if (!dial) return;
  const span = Number(range.max) - Number(range.min);
  const fraction = span > 0 ? (range.valueAsNumber - Number(range.min)) / span : 0;
  dial.style.setProperty('--angle', (-135 + 270 * fraction) + 'deg');
}

export function setupRotary(root) {
  for (const range of root.querySelectorAll('input[data-rotary]')) {
    if (range.closest('.rotary')) continue;
    const wrap = document.createElement('span'), dial = document.createElement('span'), buttons = document.createElement('span');
    wrap.className = 'rotary-controls';
    dial.className = 'rotary';
    buttons.className = 'dial-buttons';
    range.before(wrap);
    wrap.append(dial, buttons);
    dial.append(range);
    const label = range.labels?.[0]?.textContent || range.getAttribute('aria-label') || 'value';
    const emit = name => range.dispatchEvent(new Event(name, {bubbles:true}));
    const preview = value => {
      const before = range.value;
      range.value = value;
      if (before !== range.value) emit('input');
    };
    for (const sign of [-1,1]) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'dial-step'; button.textContent = sign < 0 ? '−' : '+';
      button.setAttribute('aria-label', (sign < 0 ? 'Decrease ' : 'Increase ') + label);
      button.onclick = () => {
        if (range.disabled) return;
        const before = range.value;
        preview(range.valueAsNumber + sign * Number(range.step));
        if (range.value !== before) emit('change');
      };
      buttons.append(button);
    }
    let drag = null;
    dial.onpointerdown = event => {
      if (drag || range.disabled || event.button !== 0) return;
      event.preventDefault();
      range.focus({preventScroll:true});
      if (event.isTrusted) dial.setPointerCapture(event.pointerId);
      dial.dataset.dragging = '';
      // A capture can be lost at the edge of a native window.
      window.addEventListener('pointerup', finish, true);
      window.addEventListener('blur', finish);
      drag = {id:event.pointerId, x:event.clientX, y:event.clientY, value:range.valueAsNumber, touch:event.pointerType !== 'mouse', horizontal:false};
    };
    dial.onpointermove = event => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (drag.touch && !drag.horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (Math.abs(dy) > Math.abs(dx)) { finish(event); return; }
        drag.horizontal = true;
      }
      const steps = drag.touch ? Math.trunc(dx / 16) : Math.trunc((dx - dy) / 8);
      drag.last = Math.min(+range.max,Math.max(+range.min,drag.value + steps * Number(range.step)));
      preview(drag.last);
    };
    function finish(event) {
      if (!drag || (event.type !== 'blur' && drag.id !== event.pointerId)) return;
      const {value,last} = drag;
      drag = null;
      delete dial.dataset.dragging;
      window.removeEventListener('pointerup',finish,true);
      window.removeEventListener('blur',finish);
      preview(event.type === 'pointercancel' ? value : last ?? value);
      if (range.valueAsNumber !== value) emit('change');
    }
    dial.onpointerup = dial.onpointercancel = dial.onlostpointercapture = finish;
    range.addEventListener('input', () => paintRotary(range));
    paintRotary(range);
  }
}
