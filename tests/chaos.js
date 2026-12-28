// A WebSocket that behaves like a bad network, for Session's `WS` parameter. Delays every message by
// latency +/- jitter (so some arrive out of order), drops and duplicates peer messages, in both directions.
// The relay's own JSON messages (they start with {) are only delayed: they are control, not game traffic.
export function chaos({ latency = 100, jitter = 30, loss = 0.05, dup = 0.02, seed = 1 } = {}) {
  let s = seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  const stats = { sent: 0, sentDropped: 0, received: 0, receivedDropped: 0, duplicated: 0, reordered: 0 };
  class ChaosWS {
    constructor(url) {
      this.ws = new WebSocket(url);
      this.onmessage = null; this.onclose = null; this.onerror = null; this.lastIn = 0;
      this.ws.onmessage = e => this._in(String(e.data));
      this.ws.onclose = () => this.onclose && this.onclose();
      this.ws.onerror = () => this.onerror && this.onerror();
    }
    get readyState() { return this.ws.readyState; }
    close() { this.ws.close(); }
    _delay(control) { return Math.max(1, latency + (control ? 0 : (rnd() * 2 - 1) * jitter)); }
    _in(m) {
      const control = m[0] === '{';
      if (!control) { stats.received++; if (rnd() < loss) { stats.receivedDropped++; return; } }
      const copies = !control && rnd() < dup ? 2 : 1;
      if (copies === 2) stats.duplicated++;
      for (let i = 0; i < copies; i++) {
        const at = performance.now() + this._delay(control) + i * 5;
        if (at < this.lastIn) stats.reordered++;
        this.lastIn = Math.max(this.lastIn, at);
        setTimeout(() => this.onmessage && this.onmessage({ data: m }), at - performance.now());
      }
    }
    send(m) {
      stats.sent++;
      if (rnd() < loss) { stats.sentDropped++; return; }
      const copies = rnd() < dup ? 2 : 1;
      if (copies === 2) stats.duplicated++;
      for (let i = 0; i < copies; i++) setTimeout(() => { if (this.ws.readyState === 1) this.ws.send(m); }, this._delay(false) + i * 5);
    }
  }
  ChaosWS.stats = stats;
  return ChaosWS;
}
