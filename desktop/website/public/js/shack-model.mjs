import { LETTERS, DIGITS } from './morse.mjs';
import { mergePractice } from './qso-progress.mjs';

export const alphabet = LETTERS + DIGITS;
export const slots = ['Morse key', 'Radio', 'Antenna'];
const originalTiers = [
  ['Starter', [50, 150, 100], ['Straight key', 'Used QRP radio', 'Wire dipole']],
  ['Club', [100, 500, 200], ['Portable straight key', 'Club transceiver', 'Linked dipole']],
  ['Full band', [150, 1000, 350], ['Twin-lever paddle', 'Multiband CW rig', 'End-fed wire']],
  ['Field', [500, 3000, 1500], ['Travel paddle', 'Field QRP rig', 'Packable vertical']],
  ['Home', [2500, 15000, 7500], ['Precision paddle', 'Base transceiver', 'Roof-mounted beam']],
  ['Dream', [10000, 60000, 30000], ['Hand-finished paddle', 'Flagship transceiver', 'Tower-mounted array']],
];
export const SHACK_UNLOCK_XP = 5000;
export const QSL_XP = 100;
const validCardId = id => typeof id === 'string' && /^[\w-]{1,80}$/.test(id) && !Object.hasOwn(Object.prototype,id);
export const qslCount = shack => shack?.qslReceipts?.length ?? Object.keys(shack?.cards || {}).length;
export const localLifetimeXP = p => Math.min(1e9,p.stats.xp + QSL_XP * qslCount(p.shack));
export const shackUnlocked = lifetime => Number.isSafeInteger(lifetime) && lifetime >= SHACK_UNLOCK_XP && lifetime <= 1e9;
const originalStarterPrice = originalTiers[0][1].reduce((sum, price) => sum + price, 0);
export const tiers = originalTiers.map(([name, prices, labels]) => [
  name, prices.map(price => Math.round(price * SHACK_UNLOCK_XP / originalStarterPrice)), labels,
]);
const stationPrices = tiers.map(([, prices]) => prices.reduce((sum, price) => sum + price, 0));
export const maxStationPrice = stationPrices.at(-1);
export const items = tiers.flatMap(([tier, prices, names], level) =>
  names.map((name, slot) => ({ id: `${slot}-${level}`, slot, level, tier, price: prices[slot], originalPrice: originalTiers[level][1][slot], name })));
const models = [
  ['kubbur-paddle',0,0,'kubbur.digital 3D-printed paddle','Two printed levers operate tactile switches and a 3.5 mm jack.','https://github.com/kubbur/Morse/tree/main/docs/assembly#latest-paddle-kit','https://www.printables.com/model/1940160-morse-paddle-v11-dual-lever-cw-key'],
  ['bencher-by1',0,2,'Bencher BY-1','Twin-lever iambic paddle with a black base.','https://www.vibroplex.com/contents/en-us/d67.html'],
  ['vibroplex-original',0,3,'Vibroplex Original bug','Semi-automatic mechanical key. The weighted pendulum repeats dots. The operator times each dash by hand.','https://www.vibroplex.com/contents/en-us/p36_Original_Standard.html'],
  ['qrplabs-qmx',1,2,'QRP Labs QMX','Five-band QRP transceiver kit with keyed CW. Band coverage depends on the kit version.','https://qrp-labs.com/qmx'],
  ['elecraft-kh1',1,3,'Elecraft KH1','Handheld CW transceiver for 40, 30, 20, 17 and 15 metres.','https://elecraft.com/products/kh1-transceiver'],
  ['xiegu-x6200',1,3,'Xiegu X6200','Portable HF and 6 m SDR with an integrated battery and a colour spectrum display.','https://www.radioddity.com/products/xiegu-x6200'],
  ['elecraft-kx2',1,3,'Elecraft KX2','Pocket-size HF transceiver for portable CW operation.','https://elecraft.com/pages/kx2-fully-portable-transceiver-manuals'],
  ['yaesu-ft891',1,3,'Yaesu FT-891','Compact 100 W HF and 6 m mobile rig with an electronic keyer.','https://www.yaesu.com/Files/4CB893D7-1018-01AF-FA97E9E9AD48B50C/FT-891_Advance_Manual_ENG_1806-F.pdf'],
  ['icom-ic705',1,4,'Icom IC-705','Portable all-mode transceiver with a touchscreen and battery operation.','https://www.icomjapan.com/lineup/products/IC-705/'],
  ['icom-ic7300',1,4,'Icom IC-7300','HF and 6 m base rig with direct sampling and a real-time spectrum scope.','https://www.icomjapan.com/lineup/products/146/'],
  ['band-hopper-iv',2,1,'SOTABEAMS Band Hopper IV','Portable linked dipole for 80, 40, 30 and 20 metres.','https://www.sotabeams.co.uk/band-hopper-iv-four-band-20m-30m-40m-80m-portable-dipole-antenna-system/'],
];
for (const [id,slot,level,name,spec,url,printablesUrl] of models) {
  const [tier,prices] = tiers[level];
  const printed = id==='kubbur-paddle';
  const item={id,slot,level,tier,name,price:printed ? 500 : prices[slot],originalPrice:printed ? tiers[1][1][0] : prices[slot],spec,url,printablesUrl};
  if (printed) items.unshift(item);
  else items.push(item);
}
const catalog = new Map(items.map(item => [item.id, item]));
export const equipment = id => catalog.get(id);
// A low-cost key still completes a Starter station on the slow channel.
export const stationValue = id => id==='kubbur-paddle' ? tiers[0][1][0] : equipment(id)?.price || 0;
export const SLOW_CW_CALLING_KHZ = 7026;
export const speedGroups = [
  {name:'Slow CW', calling:SLOW_CW_CALLING_KHZ, min:8, max:12, tier:0, preference:'morse.shack.slowWpm'},
  {name:'Medium CW', calling:7031, min:12, max:25, tier:1, preference:'morse.shack.mediumWpm'},
  {name:'Fast CW', calling:7036, min:25, max:80, tier:1, preference:'morse.shack.fastWpm'},
];
export const speedGroup = f => Number.isInteger(f) ? speedGroups.find(group=>Math.abs(f-group.calling)<=2) : undefined;
export const limitWpm = (group,wpm) => group ? Math.min(group.max,Math.max(group.min,wpm)) : wpm;
export function channelSpeeds(group, preferred, spacing, linked = false) {
  const wpm = limitWpm(group, preferred);
  return { wpm, farnsworth: linked ? wpm : Math.min(wpm, limitWpm(group, spacing ?? preferred)) };
}
export const paceLabel = group => (group.max===80 ? group.min+'+' : group.min+'–'+group.max)+' WPM';
export const frequency = f => (f / 1000).toFixed(3);
export const validFrequency = f => Number.isInteger(f) && f >= 7020 && f <= 7050;
// Prices are derived from a known catalogue, never an amount supplied in a save.
const legacyPrice = id => id === 'send-first' ? 35 : id === 'send-ten' ? 75 : 25;
const badgePrices = new Map(Object.entries({
  first:25, five:50, twenty:150, double:75, rhythm:100, explorer:125,
  'ten-copies':60, 'hundred-copies':350, 'five-hundred':1000, 'thousand-copies':1750,
  'first-quick':40, 'quick-25':175, 'quick-100':550, 'clean-20':200,
  'session-20':80, 'session-five':55, 'sessions-three':90, week:350, month:2000,
  'head-ten':125, alphabet:1500, focus:225, graduate:5000, 'radio-contact':400,
  'send-first':25, 'send-group':50, 'send-ten':75, 'send-hundred':500,
  'send-alphabet':1500, 'send-thousand':750, 'send-clean-25':150, 'send-clean-50':250,
  'send-clean-250':1000, 'send-clean-500':1750, 'send-clean-1000':3000,
  'send-characters-50':100, 'send-characters-250':250, 'send-characters-500':450,
  'send-characters-2500':1500, 'send-characters-5000':2500, 'send-dit-dah':45,
  'send-vowels':100, 'send-cq':80, 'send-report':175, 'send-digits':550,
  'send-punctuation':850, 'send-first-try-10':125, 'send-first-try-50':450, 'send-first-try-100':800,
}));
export const badgePrice = id => badgePrices.get(id) ?? 0;
const symbols = text => [...alphabet].filter(c => typeof text === 'string' && text.includes(c)).join('');
const time = n => Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000 ? n : 0;
// The first Dev release stored a timestamp alone. Each new receipt identifies its price list.
const orderTime = receipt => time([2,3].includes(receipt?.version) ? receipt.at : receipt);
const entries = value => Object.entries(value && typeof value === 'object' ? value : {});
const call = value => typeof value === 'string' && /^[A-Z0-9/]{2,16}$/.test(value);
const boundedRhythm = (a, maxMs) => Array.isArray(a) && a.length >= 1 && a.length <= 160 && a.every(p =>
  Array.isArray(p) && p.length === 2 && Number.isInteger(p[0]) && p[0] >= 8 && p[0] <= 10000 &&
  Number.isInteger(p[1]) && p[1] >= 0 && p[1] <= 15000) && a.reduce((n,[d,g])=>n+d+g,0) <= maxMs;
export const validRhythm = a => boundedRhythm(a, 120000);
// The longest callsigns can take more than two minutes at 1 WPM spacing.
export const MAX_SIGNATURE_MS = 300000;
export const validSignature = a => boundedRhythm(a, MAX_SIGNATURE_MS);
// Old saves recorded badge sales without dates. Their proceeds were available in the old wallet.
// Replay receipts in time order so selling a badge today cannot refund XP spent yesterday.
// Legacy orders are the first purchase of each model. Later sales reference the
// exact purchase timestamp so two devices cannot refund one acquisition twice.
function tradeHistory(raw) {
  const result = {};
  for (const [key,row] of entries(raw)) {
    if (!catalog.has(row?.id) || !time(row.at) || !['buy','sell'].includes(row.kind)) continue;
    const source = row.kind === 'sell' ? time(row.source) : 0;
    if (row.kind === 'sell' && (!source || source >= row.at)) continue;
    if (key !== [row.kind,row.id,row.at,source].join(':')) continue;
    result[key] = {kind:row.kind,id:row.id,at:row.at,...(source ? {source} : row.version===3 ? {version:3} : {})};
  }
  return result;
}
// v1 and v2 orders keep their actual prices, including the old free claims.
function checkoutPrice(item,owned,version) {
  const price = i => version===1 ? i.originalPrice : version===2 && i.id==='kubbur-paddle' ? tiers[1][1][0] : i.price;
  const full=price(item), best=Math.max(0,...owned.filter(i=>i.slot===item.slot).map(price));
  return version===3 && full<=best ? full : Math.max(0,full-best);
}
function ledger(s, orders = s?.originalOrders || s?.orders, trades = s?.trades, acceptedTrades) {
  const accepted = {}, originals = {}, paid = {};
  const sales = (s?.sold || []).map(id => ({at:time(s?.soldAt?.[id]),amount:s.pricedSales?.includes(id) ? badgePrice(id) : legacyPrice(id)})).sort((a,b)=>a.at-b.at);
  let issued=0, used=0, spent=0, refunds=0, nextSale=0, peakSpent=0;
  const events = entries(orders).filter(([id,r])=>catalog.has(id) && orderTime(r))
    .map(([id,receipt])=>({id,at:orderTime(receipt),receipt,kind:'buy'}));
  events.push(...Object.values(trades || {}));
  events.sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id) || a.kind.localeCompare(b.kind));
  for (const e of events) {
    const {id,at} = e, item = catalog.get(id);
    if (e.kind === 'sell') {
      if (orderTime(accepted[id]) !== e.source) continue;
      acceptedTrades?.add(e);
      refunds += Math.floor(paid[id]/2); delete accepted[id]; delete paid[id]; continue;
    }
    if (accepted[id]) continue;
    while (nextSale < sales.length && sales[nextSale].at <= at) issued += sales[nextSale++].amount;
    const version = typeof e.receipt==='number' ? 1 : e.receipt?.version ?? e.version ?? 2;
    const price = checkoutPrice(item,Object.keys(accepted).map(equipment),version);
    const credit = Math.min(price,issued-used), xp = price-credit;
    if (spent-refunds+xp > s.converted) continue;
    if (!e.receipt) acceptedTrades?.add(e);
    accepted[id] = version===1 ? at : {at,version};
    if (e.receipt) originals[id] = accepted[id];
    paid[id]=price; spent+=xp; used+=credit;
    peakSpent=Math.max(peakSpent,spent-refunds);
  }
  return {orders:accepted, originals, paid, peakSpent, spent:spent-refunds, credits:sales.reduce((n,row)=>n+row.amount,0)-used};
}
export const resalePrice = (s,id) => Math.floor((ledger(s).paid[id] || 0)/2);
function addTrade(s,kind,id,stamp,source=0) {
  const key=[kind,id,stamp,source].join(':');
  (s.trades ||= {})[key] = {kind,id,at:stamp,...(source ? {source} : {version:3})};
}
export function sellEquipment(s,id,at=Date.now()) {
  const item=equipment(id), source=orderTime(s.orders[id]);
  if (!item || !source || !time(at)) return false;
  const stamp=nextReceipt(s,at);
  s.originalOrders ||= {...s.orders};
  addTrade(s,'sell',id,stamp,source);
  if (s.equipped[item.slot]?.id===id) equip(s,'',item.slot,stamp);
  s.orders=ledger(s).orders;
  return true;
}
export function balances(s, lifetime) {
  const book=ledger(s), credits=book.credits;
  // One net amount feeds both the wallet and the leaderboard. Old unused
  // badge proceeds count once, even when no equipment has been purchased.
  const spent=Math.max(0,book.spent-(s?.prepaidXP || 0))-credits;
  return {xp:Math.max(0,lifetime-spent), spent};
}
export function sanitizeShack(raw = {}) {
  const converted = Math.max(0, Math.min(1e9, Math.floor(Number(raw?.converted) || 0)));
  const sold = [...new Set(Array.isArray(raw?.sold) ? raw.sold.filter(s => typeof s === 'string' && /^[a-z0-9-]{1,60}$/.test(s)).slice(0,240) : [])].sort();
  const state = { converted, sold, orders: {}, equipped: [null,null,null], copied: symbols(raw?.copied), sent: symbols(raw?.sent), cards: {} };
  const practice=mergePractice(raw?.practice);
  if (practice) state.practice=practice;
  state.soldAt = Object.fromEntries(sold.filter(id=>time(raw?.soldAt?.[id])).map(id=>[id,raw.soldAt[id]]));
  const priced=sold.filter(id=>state.soldAt[id] && badgePrices.has(id) && Array.isArray(raw?.pricedSales) && raw.pricedSales.includes(id));
  if (priced.length) state.pricedSales=priced;
  const trades=tradeHistory(raw?.trades);
  const book=ledger(state,raw?.originalOrders || raw?.orders,trades);
  if (Number.isSafeInteger(raw?.prepaidXP) && raw.prepaidXP>0 && book.spent>0)
    state.prepaidXP=Math.min(raw.prepaidXP,book.spent);
  state.orders=book.orders;
  if (Object.keys(trades).length) { state.originalOrders=book.originals; state.trades=trades; }
  state.equipped = slots.map((_, slot) => {
    const selection = raw?.equipped?.[slot];
    if (!time(selection?.at)) return null;
    return { id: state.orders[selection.id] && catalog.get(selection.id)?.slot === slot ? selection.id : '', at: selection.at };
  });
  const cards = entries(raw?.cards).filter(([id,c]) => validCardId(id) && c && time(c.at) && call(c.from) && validFrequency(c.f));
  // Keep one small receipt per card even after its recording rolls off the logbook.
  const receipts = new Set(Array.isArray(raw?.qslReceipts) ? raw.qslReceipts.filter(validCardId) : []);
  for (const [id] of cards) receipts.add(id);
  if (receipts.size) state.qslReceipts = [...receipts].sort();
  for (const [id, c] of cards.sort((a,b)=>b[1].at-a[1].at || a[0].localeCompare(b[0])).slice(0,80)) {
    state.cards[id] = { at:c.at, from:c.from, f:c.f, beacon:c.beacon === true,
      ...(validSignature(c.audio) ? {audio:c.audio} : {}), ...(validSignature(c.mine) ? {mine:c.mine} : {}) };
  }
  return state;
}
export function mergeShack(a,b,{combineAccounts=false}={}) {
  const left = sanitizeShack(a), right = sanitizeShack(b);
  const orders = {...(left.originalOrders || left.orders)}, cards = {...left.cards};
  for (const [id,receipt] of entries(right.originalOrders || right.orders)) {
    const previous = orderTime(orders[id]), at = orderTime(receipt);
    if (!previous || at < previous || (at === previous && (receipt.version || 1) > (orders[id].version || 1))) orders[id] = receipt;
  }
  for (const [id,card] of entries(right.cards)) cards[id] = {...cards[id], ...card};
  const equipped = slots.map((_,i) => [left.equipped[i],right.equipped[i]].filter(Boolean)
    .sort((x,y) => y.at-x.at || x.id.localeCompare(y.id))[0]);
  const soldAt = {...left.soldAt};
  for (const id of right.sold) soldAt[id] = left.sold.includes(id)
    ? Math.min(left.soldAt[id] || 0,right.soldAt[id] || 0) : right.soldAt[id];
  const merged={converted:Math.max(left.converted,right.converted), sold:[...new Set([...left.sold,...right.sold])], soldAt, orders,equipped,cards,trades:{...left.trades,...right.trades},
    qslReceipts:[...(left.qslReceipts || []),...(right.qslReceipts || [])], copied:left.copied+right.copied, sent:left.sent+right.sent};
  merged.practice=mergePractice(left.practice,right.practice);
  // Earliest sale wins. Preserve its price version on all devices, including
  // a round trip through an older client which omitted the version marker.
  merged.pricedSales=merged.sold.filter(id=>[left,right].some(side=>
    side.pricedSales?.includes(id) && side.soldAt[id]===soldAt[id]));
  merged.prepaidXP=Math.max(left.prepaidXP || 0,right.prepaidXP || 0);
  if (combineAccounts) {
    // The two accounts each paid for their own inventory. The receipt replay
    // ceiling preserves those purchases without increasing the learner's XP.
    const acceptedTrades=new Set();
    for (const source of [left,right]) ledger(source,undefined,undefined,acceptedTrades);
    merged.trades=Object.fromEntries([...entries(left.trades),...entries(right.trades)].filter(([,trade])=>acceptedTrades.has(trade)));
    const replay=()=>ledger({...merged,converted:1e9});
    const book=replay();
    for (const id of [...new Set([...Object.keys(left.orders),...Object.keys(right.orders)])].sort()) {
      if (book.orders[id]) continue;
      const sources=[left.orders[id],right.orders[id]].map(orderTime).filter(Boolean);
      const trades=Object.values(merged.trades).filter(row=>row.id===id);
      // A sale cancels its own acquisition, including copies on stale devices.
      const unsold=sources.filter(at=>!trades.some(row=>row.kind==='sell' && row.source===at));
      if (unsold.length) {
        const at=Math.max(...unsold,1+Math.max(0,...trades.map(row=>row.at)));
        addTrade(merged,'buy',id,at);
      }
    }
    merged.converted=Math.max(merged.converted,replay().peakSpent);
  }
  return sanitizeShack(merged);
}
export function highestPrice(s,slot) {
  return Math.max(0,...items.filter(i => i.slot === slot && s.orders[i.id]).map(i => i.price));
}
export const invested = s => slots.reduce((n,_,slot) => n + highestPrice(s,slot),0);
export const installed = s => slots.reduce((n,_,i)=>n+stationValue(s?.equipped?.[i]?.id),0);
export const receiving = s => !!(s?.equipped?.[1]?.id && s?.equipped?.[2]?.id);
export const stationTier = s => tiers.filter(([,prices])=>installed(s)>=prices.reduce((a,b)=>a+b,0)).at(-1)?.[0];
export function equipmentSnapshot(s) {
  if (!s || !Object.keys(s.orders).length && !s.trades && !s.sold?.length) return null;
  const {orders,equipped,sold,soldAt} = s;
  return {converted:s.converted, orders,equipped,sold,soldAt:soldAt || {}, ...(s.pricedSales?.length ? {pricedSales:s.pricedSales} : {}), ...(s.trades ? {originalOrders:s.originalOrders,trades:s.trades} : {})};
}
export function wallet(s, lifetime=s.converted) {
  return balances(s,lifetime).xp;
}
export const cost = (s,item) => checkoutPrice(item,Object.keys(s.orders).map(equipment),3);
function nextReceipt(s,at) {
  return Math.max(at,1+Math.max(0,...Object.values(s.trades || {}).map(r=>r.at),...Object.values(s.orders).map(orderTime),...Object.values(s.soldAt || {})));
}
export function sellBadge(s,id,at=Date.now()) {
  if (!badgePrices.has(id) || s.sold.includes(id)) return false;
  const stamp=nextReceipt(s,at);
  s.sold.push(id);
  (s.pricedSales ||= []).push(id);
  (s.soldAt ||= {})[id]=stamp;
  return true;
}
export function purchase(s, ids, at = Date.now(), lifetime=s.converted) {
  if (!Array.isArray(ids) || !ids.length || !time(at) || !shackUnlocked(lifetime)) return false;
  const order = ids.map(equipment);
  if (order.some(i=>!i) || new Set(order.map(i=>i.slot)).size !== order.length) return false;
  const purchases=order.filter(i=>!s.orders[i.id]);
  if (!purchases.length) return true;
  const total=purchases.reduce((n,i)=>n+cost(s,i),0);
  if (total<=0 || total>wallet(s,lifetime)) return false;
  s.converted = Math.max(s.converted,lifetime);
  const stamp=nextReceipt(s,at);
  for (const item of order) {
    if (s.orders[item.id]) continue;
    if (s.trades) addTrade(s,'buy',item.id,stamp);
    else s.orders[item.id] = {at:stamp, version:3};
  }
  if (s.trades) s.orders=ledger(s).orders;
  return true;
}
export function equip(s, id, slot, at = Date.now()) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= slots.length || (id && (!s.orders[id] || equipment(id)?.slot !== slot))) return false;
  s.equipped[slot] = { id, at:Math.max(at,(s.equipped[slot]?.at || 0)+1) };
  return true;
}
export const assembled = s => slots.every((_,slot)=>!!s.equipped[slot]?.id);
export const minimumStation = f => stationPrices[speedGroup(f)?.tier ?? 2];
export function coverage(p) {
  const s = p.shack || {};
  return { copied:symbols((s.copied || '') + [...alphabet].filter(c=>p.stats.characters[c]?.correct > 0).join('')),
    sent:symbols((s.sent || '') + [...alphabet].filter(c=>p.sending.sounds[c]?.good > 0).join('')) };
}
export const qualified = p => Object.values(coverage(p)).every(c=>c.length === alphabet.length);
export const qualificationCredit = '6a081eff-dacd-4af8-b2ff-564348534143';
export function certify(p) {
  if (!qualified(p) || p.credits[qualificationCredit]) return false;
  p.credits[qualificationCredit] = 300;
  p.stats.xp = Math.min(1e9, p.stats.xp + 300);
  return true;
}
export function canTransmit(f, value) {
  return validFrequency(f) && value>=minimumStation(f);
}
export function hunt(date = new Date()) {
  const day = date.toISOString().slice(0,10), seed = Math.floor(Date.parse(day)/86400000);
  return { day, f:7040+(seed*7+3)%10, pin:String(100+(seed*37+113)%900) };
}
