const curves = ['smooth', 'linear', 'exponential'];
const fields = ['wpm', 'farnsworth', 'tone', 'volume', 'rise', 'fall', 'curve'];

// Until the first dial edit, old saves supply the starting values for all three modes.
export function practiceSpeeds(settings, mode) {
  if (mode === 'tx') return {
    wpm: settings.sendWpm ?? settings.wpm,
    farnsworth: settings.sendFarnsworth ?? settings.farnsworth,
    linkSpeeds: settings.sendLinkSpeeds ?? (settings.linkSpeeds && (settings.sendWpm ?? settings.wpm) === settings.farnsworth),
  };
  if (mode === 'shack') return {
    wpm: settings.shackWpm ?? settings.wpm,
    farnsworth: settings.shackFarnsworth ?? settings.farnsworth,
    linkSpeeds: settings.shackLinkSpeeds ?? settings.linkSpeeds,
  };
  return { wpm:settings.wpm, farnsworth:settings.farnsworth, linkSpeeds:settings.linkSpeeds };
}

export function splitSpeeds(settings) {
  const tx = practiceSpeeds(settings, 'tx'), shack = practiceSpeeds(settings, 'shack');
  return { sendWpm:tx.wpm, sendFarnsworth:tx.farnsworth, sendLinkSpeeds:tx.linkSpeeds,
    shackWpm:shack.wpm, shackFarnsworth:shack.farnsworth, shackLinkSpeeds:shack.linkSpeeds };
}

export function nativeSound(settings) {
  return { wpm: settings.wpm, farnsworth: Math.min(settings.wpm, settings.farnsworth), keyer: settings.keyer,
    pitch: settings.tone, volume: settings.volume, rise: settings.rise, fall: settings.fall, curve: curves.indexOf(settings.curve) };
}

// Only offer choices backed by an old save. A new helper's defaults do not
// imply a player chose a second pitch, volume or envelope.
export function previousSounds(profile, native) {
  const current = Object.fromEntries(fields.map(key => [key, profile.settings[key]]));
  const options = [{ label: 'Listen', settings: current }];
  function add(label, settings) {
    if (!options.some(o => fields.every(k => o.settings[k] === settings[k]))) options.push({ label, settings });
  }
  if (profile.previousTiming) add('Send', { ...current, ...profile.previousTiming });
  if (native && !native.sharedSound && (native.hasTone || native.hasVolume)) {
    const settings = { ...current };
    if (native.hasTone) Object.assign(settings, { wpm: native.wpm, farnsworth: native.spacing,
      tone: 50 * Math.round(native.pitch / 50), rise: native.rise, fall: native.fall, curve: curves[native.curve] });
    if (native.hasVolume) settings.volume = native.volume;
    add('Paddle', settings);
  }
  return options;
}
