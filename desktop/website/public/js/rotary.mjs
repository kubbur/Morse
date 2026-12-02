// The range remains the focusable control, including the platform's keyboard and accessibility actions.
export function paintRotary(range) {
  const dial = range.closest('.rotary');
  if (!dial) return;
  const fraction = (range.valueAsNumber - Number(range.min)) / (Number(range.max) - Number(range.min));
  dial.style.setProperty('--angle', (-135 + 270 * fraction) + 'deg');
}

export function setupRotary(root) {
  for (const range of root.querySelectorAll('input[data-rotary]')) {
    if (range.closest('.rotary')) continue;
    const wrap = document.createElement('span'), dial = document.createElement('span');
    wrap.className = 'rotary-controls'; dial.className = 'rotary';
    range.before(wrap); wrap.append(dial); dial.append(range);
    const label = range.labels?.[0]?.textContent || range.getAttribute('aria-label') || 'value';
    const commit = () => range.dispatchEvent(new Event('change',{bubbles:true}));
    const preview = () => { paintRotary(range); range.dispatchEvent(new Event('input',{bubbles:true})); };
    for (const sign of [-1,1]) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'dial-step'; button.textContent = sign < 0 ? '−' : '+';
      button.setAttribute('aria-label',(sign < 0 ? 'Decrease ' : 'Increase ') + label);
      button.onclick = () => { if (sign < 0) range.stepDown(); else range.stepUp(); preview(); commit(); };
      if (sign < 0) wrap.prepend(button); else wrap.append(button);
    }
    let drag;
    range.onpointerdown = e => {
      if (drag || e.button !== 0) return;
      e.preventDefault(); range.focus({preventScroll:true}); range.setPointerCapture(e.pointerId);
      drag = {id:e.pointerId, y:e.clientY, x:e.clientX, value:range.valueAsNumber};
    };
    range.onpointermove = e => {
      if (drag?.id !== e.pointerId) return;
      const steps = Math.round((drag.y - e.clientY + e.clientX - drag.x) / 4);
      range.value = drag.value + steps * Number(range.step); preview();
    };
    range.onpointerup = e => { if (drag?.id === e.pointerId) { drag = null; commit(); } };
    range.onlostpointercapture = () => { if (drag) { range.value = drag.value; drag = null; preview(); } };
    range.addEventListener('input', () => paintRotary(range)); paintRotary(range);
  }
}
