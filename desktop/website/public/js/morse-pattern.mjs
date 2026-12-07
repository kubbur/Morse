// A prosign is a single group even when its letters occupy several positions.
// RX also uses the returned marks to animate playback and colour copy feedback.
export function renderMorsePattern(container, plan, { live = false } = {}) {
  const entries = [], groups = [];
  let group, index;
  for (const tone of plan.tones) {
    const start = tone.prosignStart ?? tone.characterIndex;
    if (start !== index) {
      index = start;
      group = document.createElement('span');
      group.className = 'morse-character';
      if (plan.text[start - 1] === ' ') group.classList.add('word-start');
      group.hidden = live;
      group.dataset.responseIndex = plan.text.slice(0, start).replaceAll(' ', '').length;
      group.dataset.responseCount = tone.prosign?.length || 1;
      groups.push(group);
    }
    const element = document.createElement('span');
    element.className = 'morse-symbol';
    element.dataset.symbol = tone.symbol;
    element.textContent = tone.symbol === '.' ? '·' : '−';
    element.hidden = live;
    group.append(element);
    entries.push({ element, group, tone });
  }
  container.replaceChildren(...groups);
  return { entries, groups };
}

export function renderHelpToggle(button, expanded) {
  button.setAttribute('aria-expanded', String(expanded));
  button.textContent = expanded ? 'Hide help' : 'Show help';
}
