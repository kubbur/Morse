import { decodeSending } from './sending.mjs';

// The relay clock includes network jitter. Decode the operator's original
// offsets instead, keeping overlapping operators and retunes independent.
export class BandDecoder {
  streams = new Map();
  clear() { this.streams.clear(); }
  read(event, fallback, fallbackSpacing) {
    const { peer, stream, offset } = event;
    if (!Number.isFinite(offset) || offset < 0) return '';
    if (event.edge==='cancel') { this.streams.delete(peer); return ''; }
    let s = this.streams.get(peer);
    if (s?.stream !== stream || !s) {
      if (!s && this.streams.size >= 32) this.streams.delete(this.streams.keys().next().value);
      const wpm=event.wpm || fallback;
      const farnsworth=event.farnsworth ?? fallbackSpacing ?? wpm;
      // A long transmission may roll over in the middle of a character.
      // Only carry marks across an explicit continuation at the same speed.
      const linked = s?.edges.length && s.stream===event.previous && offset===0 && event.edge==='down' &&
        Number.isInteger(event.gap) && event.gap>=0 && event.gap<=6000 && s.wpm===wpm && s.farnsworth===farnsworth;
      const base = linked ? s.edges.at(-1).at + event.gap : 0;
      s = {stream, edges:linked ? s.edges : [], wpm, farnsworth, base};
      this.streams.set(peer,s);
    }
    const at = s.base + offset;
    const mark = (start,end) => {
      if (start == null || start <= (s.edges.at(-1)?.at ?? -1) || end <= start) return;
      s.edges.push({down:true,at:start},{down:false,at:end});
      if (s.edges.length > 480) s.edges.splice(0,2);
    };
    if (event.type==='signal') {
      let t=at;
      for (const [length,gap] of event.audio) { mark(t,t+length); t+=length+gap; }
    } else if (event.edge==='down') {
      s.start=at;
      if (!event.duration) return '';
      mark(at,at+event.duration);
    } else {
      mark(s.start,at); s.start=null;
    }
    // The rolling 240-mark buffer bounds work even after several rollovers.
    return decodeSending(s.edges,{wpm:s.wpm,farnsworth:s.farnsworth},{maxDurationMs:Infinity}).decoded.slice(-40);
  }
}
