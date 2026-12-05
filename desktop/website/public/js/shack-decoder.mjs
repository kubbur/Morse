import { decodeSending } from './sending.mjs';

// The relay clock includes network jitter. Decode the operator's original
// offsets instead, keeping overlapping operators and retunes independent.
export class BandDecoder {
  streams = new Map();
  clear() { this.streams.clear(); }
  read(event, fallback) {
    const { peer, stream, offset } = event;
    if (!Number.isFinite(offset) || offset < 0) return '';
    if (event.edge==='cancel') { this.streams.delete(peer); return ''; }
    let s = this.streams.get(peer);
    if (s?.stream !== stream || !s) {
      if (this.streams.size >= 32) this.streams.delete(this.streams.keys().next().value);
      s = {stream, edges:[], wpm:event.wpm || fallback};
      this.streams.set(peer,s);
    }
    const mark = (start,end) => {
      if (start == null || start <= (s.edges.at(-1)?.at ?? -1) || end <= start) return;
      s.edges.push({down:true,at:start},{down:false,at:end});
      if (s.edges.length > 480) s.edges.splice(0,2);
    };
    if (event.type==='signal') {
      let t=offset;
      for (const [length,gap] of event.audio) { mark(t,t+length); t+=length+gap; }
    } else if (event.edge==='down') {
      s.start=offset;
      if (!event.duration) return '';
      mark(offset,offset+event.duration);
    } else {
      mark(s.start,offset); s.start=null;
    }
    return decodeSending(s.edges,{wpm:s.wpm,farnsworth:s.wpm}).decoded.slice(-40);
  }
}
