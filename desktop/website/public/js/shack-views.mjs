import { slots, items, equipment, assembled, receiving, stationTier, installed, minimumStation, canTransmit, wallet, resalePrice, cost, frequency, badgePrice, SLOW_CW_CALLING_KHZ, speedGroups, speedGroup, paceLabel, qslCount, QSL_XP } from './shack-model.mjs';
import { hissControls } from './shack-radio.mjs';
import { operatorBadges, validAchievements } from './operator-achievements.mjs';
import { COURSE_LEVELS } from './lessons.mjs';
import { SENDING_LEVELS } from './sending-course.mjs';
export const esc = v => String(v).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => n.toLocaleString();
export const button = (label, action, attrs='', type='quiet') => `<button type="button" class="${type}" data-act="${action}" ${attrs}>${esc(label)}</button>`;
export const paddleControls = `<div class="shack-paddles paddle-pair" role="group" aria-label="On-screen paddles" hidden>
  <button type="button" data-shack-paddle="dit">Dot</button>
  <button type="button" data-shack-paddle="dah">Dash</button></div>`;
const portrait = item => `<canvas width="144" height="72" data-portrait="${item.id}" aria-hidden="true"></canvas>`;
export const tabs = new Map([['air','On air'],['bench','Workbench'],['shop','Shop'],['log','Logbook']]);
const tabIcons = {
  air:'<rect x="2.5" y="6" width="19" height="14" rx="2"/><path d="m5 6 12-4M6 10h8m-8 4h6"/><circle cx="17.5" cy="14" r="2"/>',
  bench:'<path d="M3 12h18v5H3zm2 5v4m14-4v4M7 12V7l3-3 2 2-3 3v3m7 0V5h2v7"/>',
  shop:'<path d="M3 10l2-6h14l2 6M4 10v10h16V10M3 10q2 4 5 0 2 4 4 0 2 4 4 0 3 4 5 0M8 20v-6h5v6"/>',
  log:'<path d="M4 4h13a2 2 0 0 1 2 2v15H6a2 2 0 0 1-2-2zm0 13h15M8 8h7m-7 4h5"/>',
};
export function heading(ui) {
  const station=assembled(ui.s) ? stationTier(ui.s)+' station' : receiving(ui.s) ? 'Receive-only station' : 'Station under construction';
  return `<div class="hero"><div><p class="kicker">Virtual 40 m band</p><h1>The Shack</h1></div>
    <button type="button" class="callout profile-call" data-act="profile" aria-haspopup="dialog" aria-controls="operator-profile-dialog" aria-label="My profile, ${esc(ui.call)}">
      <span class="label">${station}</span><strong>${esc(ui.call)}</strong><small>My profile</small></button></div>
    <div class="shack-nav"><nav class="tabs" aria-label="The Shack">${[...tabs].map(([id,label])=>
      `<button type="button" data-act="tab" data-id="${id}" ${ui.tab===id?'aria-current="page"':''}><svg class="svg" viewBox="0 0 24 24" aria-hidden="true">${tabIcons[id]}</svg>${label}</button>`).join('')}</nav>
    ${button('← Progress','progress','','textbtn')}</div>`;
}
function activity(ui) {
  const rows=new Map(speedGroups.map(group=>[group.calling,group.name+' calling · '+paceLabel(group)]));
  for (const f of [...Object.keys(ui.band.activity || {}).map(Number),ui.f]) {
    if (!speedGroup(f)) rows.set(f,'Open frequency');
  }
  return [...rows].sort(([a],[b])=>a-b).map(([f,label])=>`<button type="button" class="activity ${f===ui.f?'selected':''}" data-act="tune" data-f="${f}">
    <span><span class="activityfreq">${frequency(f)} MHz</span><small>${label}</small></span>
    <span class="count" aria-label="${ui.band.state==='live' ? (ui.band.activity[f] || 0)+' operators' : 'Occupancy unavailable'}">${ui.band.state==='live' ? (ui.band.activity[f] || 0) : '—'}</span></button>`).join('');
}
export { activity };
function hissDialog(ui) {
  return `<dialog id="hiss-dialog" aria-labelledby="hiss-title">
    <div class="head"><h2 id="hiss-title">Radio hiss</h2>${button('Done','hiss-done','','quiet')}</div>
    ${hissControls.map(({key,label,unit,min,max,step,initial})=>{
      const value=ui.hissOptions?.[key] ?? initial;
      return `<div class="hiss-setting"><div><label for="hiss-${key}">${label}</label><output for="hiss-${key}">${value} ${unit}</output></div>
        <input id="hiss-${key}" data-hiss="${key}" data-unit="${unit}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></div>`;
    }).join('')}
  </dialog>`;
}
function connectedGear(ui,slot) {
  const item=equipment(ui.s.equipped[slot]?.id);
  if (!item) return '';
  const antenna=slot===2;
  const cord=antenna?'M45 2 C45 28 90 6 90 38':'M8 2 C8 42 78 2 78 38';
  return `<div class="station-part ${antenna?'station-aerial':'station-key'}">
    <button class="gear-details" data-act="details" data-id="${item.id}" aria-label="${esc(item.name)}" aria-haspopup="dialog">${portrait(item)}</button>
    <svg class="patch-cord" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><g class="intact"><path d="${cord}" stroke="#080f10" stroke-width="5"/><path d="${cord}" stroke="#687872" stroke-width="2"/></g>
    ${antenna?'':'<g class="broken" stroke-linecap="round"><path d="M8 2Q8 21 31 17 M56 27Q78 19 78 38" stroke="#748881" stroke-width="3"/><path d="M31 17l7 -4m-7 4 7 3m18 7-8 -2m8 2-6 5" stroke="#dca26f" stroke-width="2"/></g>'}
    <circle cx="${antenna?90:8}" cy="${antenna?38:2}" r="4" fill="#d7b97e" stroke="#25352c" stroke-width="2"/></svg></div>`;
}
function radioConsole(ui) {
  const rig=equipment(ui.s.equipped[1]?.id);
  if (!rig) {
    const owned=items.some(item=>item.slot===1 && ui.s.orders[item.id]);
    return `<section class="empty radio-empty"><h2>No radio equipped</h2><p>${owned ? 'Equip a radio from your inventory to go on air.' : 'Buy a radio in the Shop, then equip it in the Workbench.'}</p>
      ${owned ? button('Open Workbench','tab','data-id="bench"','quiet') : button('Shop radios','shop-radios','','quiet')}</section>`;
  }
  return `<div class="radio-console">${connectedGear(ui,2)}<section class="instrument" data-rig="${rig.level}" aria-label="CW transceiver">
    <div class="facehead"><button type="button" class="label" data-act="details" data-id="${rig.id}" aria-haspopup="dialog">∿ &nbsp; ${rig.name}</button><span class="tiny">1 kHz / step</span>${button('Sound','more-sound','aria-expanded="false" aria-controls="air-dials"','textbtn')}</div>
    <div class="face"><div class="lcd"><div class="lcd-top"><span class="lcd-state" data-face="mode">RX</span><span data-face="pace"></span></div>
    <div class="freqline"><strong class="frequency" data-face="frequency"></strong><span class="mhz">MHz</span></div>
    <output class="lcd-decoded" aria-label="Decoded Morse"><span data-face="decoded"></span></output><div class="lcd-foot"><span data-face="room"></span><span class="relay-delay" title="Round-trip time to the live CW relay"><span data-face="delay"></span><span class="meter" aria-hidden="true">${'<i></i>'.repeat(11)}</span></span></div></div>
    <div class="knobgroup"><div class="knob" role="slider" tabindex="0" aria-label="Tuning knob in kilohertz" aria-valuemin="7020" aria-valuemax="7050"></div>
    <div class="tuneops">${button('−','step','data-step="-1" aria-label="Tune down 1 kHz"','mini')}${button('+','step','data-step="1" aria-label="Tune up 1 kHz"','mini')}</div></div></div>
    <div class="scale"><input type="range" data-dial aria-label="Tune frequency in kilohertz" min="7020" max="7050" step="1" value="${ui.f}">
    <div class="scale-labels">${[7020,7025,7030,7035,7040,7045,7050].map(f=>`<span>${frequency(f)}</span>`).join('')}</div></div>
    <div class="radio-dials" id="air-dials"><div class="pitch-control"><div><span class="label">CW pitch</span><output data-face="pitch"></output></div>
    <div class="knob pitch-knob" role="slider" tabindex="0" aria-label="Receive and send tone" aria-valuemin="200" aria-valuemax="2000"></div>
    <div class="tuneops">${button('−','pitch-step','data-step="-50" aria-label="Lower CW pitch by 50 Hz"','mini')}${button('+','pitch-step','data-step="50" aria-label="Raise CW pitch by 50 Hz"','mini')}</div></div>
    <div class="pitch-control"><div><label class="label" for="air-speed">Key speed</label><output id="air-speed-output" for="air-speed"></output></div>
    <input type="range" data-rotary id="air-speed" min="5" max="80" step="1" aria-label="On air sending speed"></div>
    <button type="button" class="air-link" data-act="link-speeds" aria-label="Link speeds"><svg class="svg" aria-hidden="true"><use href="#i-link"/></svg></button>
    <div class="pitch-control"><div><label class="label" for="air-spacing">Spacing</label><output id="air-spacing-output" for="air-spacing"></output></div>
    <input type="range" data-rotary id="air-spacing" min="1" max="80" step="1"></div>
    <div class="pitch-control"><div><label class="label" for="air-volume">Volume</label><output id="air-volume-output" for="air-volume"></output></div>
    <input type="range" data-rotary id="air-volume" min="0" max="100" step="1"></div></div>
    <div class="transmit">${button('Practice','practice',`aria-pressed="${!!ui.practice}" title="Offline QSO practice"`,'hiss-toggle practice-switch')}${button('Copy beacon','hunt','hidden','textbtn')}${receiving(ui.s) || ui.practice?'':button(Object.keys(ui.s.orders).length?'Equip your station':'Get starter equipment','tab',`data-id="${Object.keys(ui.s.orders).length?'bench':'shop'}"`,'btn')}${button('Input','settings','aria-label="Input settings" aria-haspopup="dialog"','textbtn')}${button('Decoder','decoder',`aria-pressed="${ui.decoder!==false}"`,'hiss-toggle')}${button('Hiss','hiss',`aria-label="Radio hiss" aria-pressed="${ui.hiss === true}"`,'hiss-toggle')}<button type="button" class="hiss-adjust" data-act="hiss-settings" aria-label="Adjust radio hiss" title="Adjust radio hiss" aria-haspopup="dialog" aria-controls="hiss-dialog"><svg class="svg" aria-hidden="true"><use href="#i-sliders"></use></svg></button></div>
    ${hissDialog(ui)}
    </section><div class="rig-foot">${connectedGear(ui,0)}<p class="radio-note" data-face="note" role="status"></p></div>${paddleControls}</div>`;
}
export function air(ui) {
  return `<div class="radio-layout">${radioConsole(ui)}
    <aside class="card band"><div class="head"><h2>Band activity</h2><small class="tiny">Operators</small></div><div data-band>${activity(ui)}</div></aside></div>`;
}
function gearItem(item, mounted, shack) {
  return `<article class="kit" draggable="true" data-gear="${item.id}">
    <button type="button" class="gear-details" data-act="details" data-id="${item.id}" aria-haspopup="dialog">
      <span class="portrait">${portrait(item)}</span><span class="label">${item.tier}</span><strong>${esc(item.name)}</strong></button>
    ${button(mounted?'Unequip':'Equip',mounted?'unequip':'equip',`data-id="${item.id}" aria-label="${mounted?'Unequip':'Equip'} ${esc(item.name)}"`,'textbtn')}${button('Sell · '+resalePrice(shack,item.id)+' coins','sell-gear',`data-id="${item.id}"`,'textbtn')}</article>`;
}
export function bench(ui) {
  const s=ui.s, unmounted=items.filter(i=>s.orders[i.id] && s.equipped[i.slot]?.id!==i.id);
  return `<div class="bench-windows"><section class="card"><div class="head"><h2>Equipped</h2><span class="tiny">${s.equipped.filter(x=>x?.id).length} / 3 slots</span></div>
    <div class="mounts">${slots.map((name,i)=>{const item=equipment(s.equipped[i]?.id);
      return `<div class="mount" data-slot="${i}"><h3>${name}</h3>${item ? gearItem(item,true,s) : '<div class="empty-slot">Empty slot</div>'}</div>`;}).join('')}</div></section>
    <section class="card inventory" data-inventory><div class="head"><h2>Inventory</h2><span class="tiny">${unmounted.length} available</span></div>
    ${unmounted.length ? `<div class="inventory-grid">${unmounted.map(i=>gearItem(i,false,s)).join('')}</div>` :
      `<p class="empty-note">${Object.keys(s.orders).length?'Every owned item is equipped. Drop an item here to store it.':'Equipment you buy in the Shop appears here.'}</p>`}
    </section></div><p class="tiny bench-help">Drag an item to its slot, or use Equip. Drop equipped gear in Inventory to put it away.</p>`;
}
// Use the same 1 kHz steps and access checks as the On air dial.
const band = Array.from({length:31}, (_,i)=>7020+i);
const thresholds = [...new Set(band.map(minimumStation))].sort((a,b)=>a-b);
const channels = value => band.filter(f=>canTransmit(f,value));
const range = list => frequency(list[0])+'–'+frequency(list.at(-1));

export function equipmentStats(s,item) {
  const owned=!!s.orders[item.id], current=s.equipped[item.slot]?.id;
  const price=owned ? resalePrice(s,item.id) : cost(s,item);
  const preview={equipped:s.equipped.map((part,i)=>i===item.slot ? {id:item.id} : part)};
  const missing=['a Morse key','a radio','an antenna'].filter((_,i)=>!preview.equipped[i]?.id);
  const total=installed(preview), next=thresholds.find(limit=>limit>total);
  const before=assembled(s) ? channels(installed(s)) : [];
  const after=missing.length ? [] : channels(total);
  const change=after.length-before.length;
  let summary;
  if (missing.length) {
    summary='To send with this item, also equip '+missing.join(' and ')+'.';
  } else if (!after.length) {
    summary='You can listen. Upgrade your equipped gear to start sending.';
  } else if (item.id===current) {
    summary='You can send to other players on these frequencies now.';
  } else if (!before.length) {
    summary='Equipping this item lets you send to other players on these frequencies.';
  } else if (!change) {
    summary='Equipping this item keeps the same TX frequencies.';
  } else {
    summary=`You can currently send on ${range(before)} MHz. Equipping this item ${change>0?'adds':'removes'} ${Math.abs(change)} frequencies.`;
  }
  const txHelp=missing.length
    ? 'To send to other players in The Shack, equip a Morse key, a radio and an antenna in Workbench. Buying gear puts it in your inventory.'
    : `TX frequencies are where you can send Morse to other players. With this item equipped, your key, radio and antenna are worth ${fmt(total)} coins together. `+
      (next ? `At a combined value of ${fmt(next)} coins, you unlock ${range(channels(next))} MHz.` : 'That unlocks the entire virtual band.');
  const priceHelp=owned
    ? 'Selling returns half of what you paid, rounded down to whole coins.'+(current===item.id?' Selling this item also unequips it.':'')
    : price<item.price
      ? `Your most expensive item in this category gives you a ${fmt(item.price-price)}-coin discount. You keep both items.`
      : 'You pay the full list price. You get a discount when you upgrade beyond the most expensive item you own in this category.';
  const stats=[
    {label:'List price',value:fmt(item.price),unit:'coins',help:'The full shop price before any upgrade discount.'},
    {label:owned?'Resale':'You pay',value:fmt(price),unit:'coins',help:priceHelp},
    {label:'TX frequencies',value:after.length ? range(after) : receiving(preview) ? 'Receive only' : 'Incomplete',unit:after.length?'MHz':'',help:txHelp},
  ];
  return {owned,current,price,stats,summary};
}

const pitches = [
  [
    'Try the Vibroplex bug. Hold for a run of dots, then give each dash your own swing.',
    'That little printed paddle? You can build one yourself.',
    'A straight key puts every dot and dash in your hands.',
    'The Bencher has a heavy base. I like a paddle that stays where I put it.',
    'Here’s my straight key test. Send your own callsign twice. How does it feel?',
    'I keep a travel paddle in my bag. The trick is remembering the cable.',
  ],
  [
    'Taking your station out for a walk? That little KH1 fits in one hand.',
    'Want to practise a contact? Press Practice on the radio and listen for a CQ.',
    'The QMX is the one I’d pick for a rainy weekend at the workbench.',
    'See that X6200? I could spend all afternoon watching the spectrum.',
    'There’s a KX2 in my coat pocket. Somewhere.',
    'The used QRP radio will get you started. Leave a few coins for an antenna.',
  ],
  [
    'Got room for a wire? Pair a dipole with your radio and listen in.',
    'No handy trees? Have a look at the packable vertical.',
    'The Band Hopper folds up small. Untangling it is half the sport.',
    'An end-fed wire only needs the feed line at one end. Handy by a window.',
    'That roof-mounted beam looks a lot smaller in the catalogue.',
    'Just here to listen? Equip a radio and an antenna. The key can wait.',
  ],
];

// Keep each category's remaining lines and last pick between visits.
export function createShopkeeper() {
  const decks = pitches.map(() => ({ remaining: [] }));
  return slot => {
    const deck = decks[slot];
    if (!deck.remaining.length) deck.remaining = [...pitches[slot]];
    const choices = deck.remaining.filter(line => line !== deck.last);
    deck.last = choices[Math.floor(Math.random() * choices.length)];
    deck.remaining.splice(deck.remaining.indexOf(deck.last), 1);
    return deck.last;
  };
}

export function shop(ui) {
  const s=ui.s, money=wallet(s,ui.xp(ui.p));
  const payment = price => fmt(price)+' coins';
  const shelf=items.filter(item=>item.slot===ui.slot).map(item=>{
    const owned=!!s.orders[item.id], equipped=s.equipped[item.slot]?.id===item.id;
    const price=cost(s,item);
    return `<article class="kit shelf${owned?' owned':''}">
      <button type="button" class="gear-details" data-act="details" data-id="${item.id}" aria-haspopup="dialog">
        <span class="portrait">${portrait(item)}</span><span class="label">${esc(item.tier)}</span><strong>${esc(item.name)}</strong>
        <span class="inspect">View profile <span aria-hidden="true">↗</span></span></button>
      <div class="shelf-checkout">${owned ? `<span class="ownership">${equipped?'Equipped':'Owned'}</span>` :
        button(`Buy · ${payment(price)}`,'buy',`data-id="${item.id}" ${price>money?'disabled':''}`,'mini')}</div></article>`;
  }).join('');
  const badges=ui.badges(ui.p);
  const pitch=ui.shopPitch ?? pitches[ui.slot][0];
  return `<div class="storefront"><header class="store-header"><div class="shopkeeper"><img src="/shopkeeper.png" alt="The Shack shopkeeper at his counter" width="96" height="96"><div><h2>Equipment shop</h2><p>“${pitch}”</p></div></div>
    <div class="wallet"><div><span class="label">Available coins</span><strong>${payment(money)}</strong></div></div></header>
    <section class="catalog" aria-label="Equipment catalog">
    <nav class="tabs" aria-label="Shop categories">${slots.map((name,i)=>button(name,'category',`data-slot="${i}" ${ui.slot===i?'aria-current="page"':''}`,'')).join('')}</nav>
    <p class="tiny">For an upgrade, pay the difference from your most expensive item in that slot. Other purchases cost the full price.</p><div class="inventory-grid">${shelf}</div></section>
    <section class="card badge-counter"><h2>Badge counter</h2><p class="panel-copy">Sell each badge once for coins. Your achievement stays in Progress.</p>
    ${badges.map(b=>`<div class="sale"><span class="badge-symbol" aria-hidden="true"><svg class="icon"><use href="#i-${esc(b.icon)}"/></svg></span><strong>${esc(b.title)}</strong>${s.sold.includes(b.id)?'<span class="tiny">Sold</span>':button(`Sell · ${badgePrice(b.id)} coins`,'sell',`data-id="${esc(b.id)}"`,'mini')}</div>`).join('') || '<p class="tiny">Earn badges in RX and TX.</p>'}</section></div>`;
}
export function logbook(ui) {
  const cards=Object.entries(ui.s.cards).sort((a,b)=>b[1].at-a[1].at);
  const count=qslCount(ui.s);
  return `<div class="head"><h2>Contact log &amp; QSL wall</h2><span class="tiny">${fmt(count)} collected · ${count ? fmt(count*QSL_XP)+' coins earned' : QSL_XP+' coins per card'}</span></div>
    <section class="card contact-guide"><h3>Make a two-way contact</h3><p>Tune both stations to the same frequency. One operator sends. The other replies within 90 seconds of hearing them. <strong>Even one dit counts.</strong> No callsign or specific message is required. Stay on that frequency until the reply goes through. Both operators automatically get a QSL card worth ${QSL_XP} coins in their logbooks.</p>
    <details class="log-help"><summary>How contacts count</summary><p>For example, TF3KBR sends CQ on 7.026 MHz. EA5ABC hears it and keys a reply 20 seconds later. The reply goes to the last station heard. Further replies between the same two live sessions use the same card.</p><p>Signing a card is optional. Send your own callsign correctly to add a recording.</p><p>Copy the Reykjavík beacon code for one additional QSL per UTC day. The latest 80 recordings appear here. Earlier cards still count toward your total.</p></details></section>
    ${cards.length ? `<div class="record-grid">${cards.map(([id,c])=>{
      const stamp=new Date(c.at).toISOString();
      return `<article class="card"><div class="ticket ticket-full ${c.beacon?'':'remote'}"><span class="ticket-header">${c.beacon?'BEACON QSL':'TWO-WAY CW'}</span><b>${esc(c.from)}</b><span class="ticket-foot">${frequency(c.f)} MHz · ${c.beacon?'Reykjavík':'To '+esc(ui.call)}</span></div>
        <div class="ticket-body"><p class="tiny">${stamp.slice(0,10)} · ${stamp.slice(11,16)} UTC</p><div class="actions">
        ${button('Play card','play',`data-id="${id}" ${c.audio?'':'disabled'}`,'mini')}${c.beacon?'':c.mine?button('Play my signature','mine',`data-id="${id}"`,'mini'):button('Sign return QSL','sign',`data-id="${id}"`,'mini')}</div></div></article>`;
    }).join('')}</div>` : `<section class="empty"><strong>Your wall is ready for its first card.</strong><p class="panel-copy">Make a two-way contact or copy the Reykjavík beacon.</p>${button('Tune Slow CW','tune',`data-f="${SLOW_CW_CALLING_KHZ}"`)}</section>`}`;
}
export function operatorProfile({callsign,xp,lifetimeXP,equipped,achievements}) {
  const trophies = validAchievements(achievements);
  return `<p class="operator-call">${esc(callsign)}</p>
    <div class="operator-xp"><div><span>Available coins</span><strong>${fmt(xp)}</strong></div>
    <div><span>Lifetime coins earned</span><strong>${fmt(lifetimeXP)}</strong></div></div>
    ${trophies ? `<dl class="operator-milestones">
      <div><dt>Listen levels cleared</dt><dd>${achievements.listen}<small> / ${COURSE_LEVELS}</small></dd></div>
      <div><dt>Send levels cleared</dt><dd>${achievements.send}<small> / ${SENDING_LEVELS}</small></dd></div>
      <div><dt>QSL cards</dt><dd>${fmt(achievements.qsls)}<small> · ${fmt(achievements.qsls*QSL_XP)} coins</small></dd></div></dl>` : ''}
    <h3>Equipped station</h3><div class="operator-gear">${slots.map((slot,index)=>{
      const item=equipment(equipped?.[index]);
      return `<div><span>${slot}</span>${item ? portrait(item) : ''}<strong>${item ? esc(item.name) : 'Empty slot'}</strong></div>`;
    }).join('')}</div>
    ${trophies ? `<section class="operator-awards"><h3>Badge cabinet <small>${achievements.badges.length} earned</small></h3>
      ${achievements.badges.length ? `<ul>${achievements.badges.map(id=>{
        const badge=operatorBadges.get(id);
        return `<li><span class="badge-symbol"><svg class="icon" aria-hidden="true"><use href="#i-${badge.icon}"/></svg></span><div><strong>${esc(badge.title)}</strong><small>${esc(badge.description)}</small></div></li>`;
      }).join('')}</ul>` : '<p class="muted small-copy">Earn badges by practising Listen and Send.</p>'}</section>` : ''}`;
}
