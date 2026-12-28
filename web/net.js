// One peer of a game: solo, host (slot 0, runs the sim) or guest (predicts itself, shows the others from snapshots).
//
// The relay forwards text and stamps each message "<sender slot>:<message>" (a peer cannot pass for another).
// It speaks for itself in JSON, {"t":"relay","ev":"hello|joined|left|full",...}.
//
//   guest -> host   "i<first> <codes>"  the guest's inputs from number <first> on, two chars per fixed step
//                   (encodeInput, encodeAction); the newest ones, so a lost message is covered by the next
//   host -> guests  "s<base64>"         snapshot, 20 per second (see encodeSnapshot): every player's state and,
//                                       for each guest, the number of its last input the host has used
//
//   host -> guests  "a<base64>"         the bodies the physics has (non-walking characters' bones, the props), 20 per second
//   host -> all     "x<base64>"         a shot: who, from where, to where (a tracer)
//
// Host: takes one input per guest per fixed step, in order, and ticks everybody.
// Guest: ticks its own player at once from its own input (prediction); a snapshot says where the host has it
// after input <ack>, so the guest restarts from there and replays the inputs after <ack>. Other players are shown
// about 100 ms in the past, between two snapshots (interpolation).
import { SLOTS } from './game.js';
import { MODE } from './arena.js';

const TICK = 1 / 60;
const SNAP_EVERY = 3;            // host ticks between snapshots (20 Hz)
const INTERP_TICKS = 6;          // others are shown this many ticks behind the newest snapshot (100 ms)
const MAX_SEND = 40;             // most inputs in one message
const MAX_BACKLOG = 10;          // host: inputs queued for one guest before it skips ahead
const KEEP_BACKLOG = 4;
const MAX_HISTORY = 300;         // guest: inputs kept for replay (5 s)
const SAMPLES = 40;              // snapshots over which the worst lateness is taken (2 s)
const SLEW = 0.02;               // the playback point of others may drift 2% of real time toward a new target
const EXTRAPOLATE = 9;           // ticks (150 ms) others may be carried on past the newest snapshot when one is late or lost
const MIN_ERROR = 0.02;          // metres: a smaller gap after replay is not counted as a correction

const b64 = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// An input is [forward, side, turn, look, flags], four characters: forward and side in -1..1 ('0'..'8'), the flags
// (bit 0 fire mode, 1 fire, 2 jump, 3-4 stance) ('0'..'O'), turn and look in 1/16 steps of -1..1 ('0'..'P').
// Turn and look are fractions of the maximum rates, so a mouse can turn slowly or fast; quantize() is what both
// ends of the wire (and the guest's own prediction) see.
export const quantize = v => Math.round(Math.max(-1, Math.min(1, v || 0)) * 16) / 16;
export const encodeInput = (f, s, t, look = 0, flags = 0) => String.fromCharCode(48 + (Math.sign(f) + 1) * 3 + (Math.sign(s) + 1), 48 + ((flags | 0) & 31),
  48 + Math.round(quantize(t) * 16) + 16, 48 + Math.round(quantize(look) * 16) + 16);
export const decodeInput = str => {
  if (str.length !== 4) return null;
  const a = str.charCodeAt(0) - 48, fl = str.charCodeAt(1) - 48, t = str.charCodeAt(2) - 48, l = str.charCodeAt(3) - 48;
  if (a < 0 || a > 8 || fl < 0 || fl > 31 || t < 0 || t > 32 || l < 0 || l > 32) return null;
  return [Math.floor(a / 3) - 1, a % 3 - 1, (t - 16) / 16, (l - 16) / 16, fl];
};

// snapshot: u32 tick, u8 count, then per player u8 slot, f32 x, f32 z, f32 yaw, u32 ack, u8 mode, u8 health (0-100),
// u8 aim, i8 pitch (hundredths of a radian), u8 stance, f32 height, f32 vertical speed (30 bytes), little endian
const PSIZE = 30;
export function encodeSnapshot(tick, players) {
  const u = new Uint8Array(5 + players.length * PSIZE), d = new DataView(u.buffer);
  d.setUint32(0, tick >>> 0, true); d.setUint8(4, players.length);
  players.forEach((p, i) => {
    const o = 5 + i * PSIZE;
    d.setUint8(o, p.slot); d.setFloat32(o + 1, p.x, true); d.setFloat32(o + 5, p.z, true); d.setFloat32(o + 9, p.yaw, true); d.setUint32(o + 13, p.ack >>> 0, true);
    d.setUint8(o + 17, p.mode | 0); d.setUint8(o + 18, Math.max(0, Math.min(100, Math.round(p.health ?? 100)))); d.setUint8(o + 19, p.aim ? 1 : 0);
    d.setInt8(o + 20, Math.max(-100, Math.min(100, Math.round((p.pitch || 0) * 100))));
    d.setUint8(o + 21, p.stance | 0); d.setFloat32(o + 22, p.y || 0, true); d.setFloat32(o + 26, p.vy || 0, true);
  });
  return u;
}
export function decodeSnapshot(u) {
  if (u.length < 5) return null;
  const d = new DataView(u.buffer, u.byteOffset, u.byteLength), n = d.getUint8(4);
  if (n > SLOTS || u.length !== 5 + n * PSIZE) return null;
  const players = [], seen = new Set();
  for (let i = 0; i < n; i++) {
    const o = 5 + i * PSIZE, slot = d.getUint8(o);
    if (slot >= SLOTS || seen.has(slot)) return null;
    seen.add(slot);
    const p = { slot, x: d.getFloat32(o + 1, true), z: d.getFloat32(o + 5, true), yaw: d.getFloat32(o + 9, true), ack: d.getUint32(o + 13, true),
      mode: d.getUint8(o + 17), health: d.getUint8(o + 18), aim: d.getUint8(o + 19), pitch: d.getInt8(o + 20) / 100,
      stance: d.getUint8(o + 21), y: d.getFloat32(o + 22, true), vy: d.getFloat32(o + 26, true) };
    if (![p.x, p.z, p.yaw, p.y, p.vy].every(Number.isFinite) || p.mode > 3 || p.health > 100 || p.aim > 1 || p.stance > 2) return null;
    players.push(p);
  }
  return { tick: d.getUint32(0, true), players };
}

const lerpAngle = (a, b, k) => a + (((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI) * k;
const BOTTLES = [[-0.55, 10], [0.6, 10.5], [2.45, 10], [3.6, 10.5]];   // ahead of the spawns (slot 0 and slot 1 shoot from x -0.55 and 2.45)
const RESPAWN_AFTER = 4;                                       // seconds a dead player lies there

// the snapshot or world message of host tick `at` is made from the two kept messages around it
function bracket(list, at) {
  const n = list.length;
  if (!n) return null;
  if (n === 1) return { a: list[0], b: list[0], k: 1 };
  let a, b;
  if (at >= list[n - 1].tick) { a = list[n - 2]; b = list[n - 1]; }
  else { a = b = list[0]; for (const s of list) { if (s.tick <= at) a = s; if (s.tick >= at) { b = s; break; } b = s; } }
  const span = b.tick - a.tick;
  return { a, b, k: span === 0 ? 1 : Math.min(1 + EXTRAPOLATE / span, Math.max(0, (at - a.tick) / span)) };
}

// bone transforms (x y z, quaternion x y z w) blended: position lerp, rotation nlerp
function blendXf(out, A, B, k, nb) {
  for (let i = 0; i < nb; i++) {
    const o = i * 7;
    for (let c = 0; c < 3; c++) out[o + c] = A[o + c] + (B[o + c] - A[o + c]) * k;
    let dot = 0; for (let c = 3; c < 7; c++) dot += A[o + c] * B[o + c];
    const sg = dot < 0 ? -1 : 1;
    let l = 0; for (let c = 3; c < 7; c++) { out[o + c] = A[o + c] + (sg * B[o + c] - A[o + c]) * k; l += out[o + c] * out[o + c]; }
    l = Math.sqrt(l) || 1; for (let c = 3; c < 7; c++) out[o + c] /= l;
  }
}

// world message: u32 tick, u8 count, per actor u8 slot + nb*7 f32; u8 props, props*7 f32
function encodeWorld(tick, nb, acts, props) {
  const u = new Uint8Array(5 + acts.length * (1 + nb * 28) + 1 + props.length * 4), d = new DataView(u.buffer);
  d.setUint32(0, tick >>> 0, true); d.setUint8(4, acts.length);
  let o = 5;
  for (const a of acts) { d.setUint8(o++, a.slot); for (let i = 0; i < nb * 7; i++, o += 4) d.setFloat32(o, a.xf[i], true); }
  d.setUint8(o++, props.length / 7);
  for (let i = 0; i < props.length; i++, o += 4) d.setFloat32(o, props[i], true);
  return u;
}
function decodeWorld(u, nb) {
  if (u.length < 6) return null;
  const d = new DataView(u.buffer, u.byteOffset, u.byteLength), n = d.getUint8(4);
  if (n > SLOTS) return null;
  let o = 5; const acts = new Map();
  for (let k = 0; k < n; k++) {
    if (o + 1 + nb * 28 > u.length) return null;
    const slot = d.getUint8(o++); if (slot >= SLOTS) return null;
    const xf = new Float32Array(nb * 7); for (let i = 0; i < nb * 7; i++, o += 4) xf[i] = d.getFloat32(o, true);
    acts.set(slot, xf);
  }
  if (o >= u.length) return null;
  const np = d.getUint8(o++);
  if (o + np * 28 !== u.length) return null;
  const props = new Float32Array(np * 7); for (let i = 0; i < np * 7; i++, o += 4) props[i] = d.getFloat32(o, true);
  if (![...props].every(Number.isFinite)) return null;
  for (const xf of acts.values()) if (!xf.every(Number.isFinite)) return null;
  return { tick: d.getUint32(0, true), acts, props };
}
const encodeShot = (slot, kind, a, b) => { const u = new Uint8Array(26), d = new DataView(u.buffer); d.setUint8(0, slot); d.setUint8(1, kind); [...a, ...b].forEach((v, i) => d.setFloat32(2 + i * 4, v, true)); return u; };
function decodeShot(u) {
  if (u.length !== 26) return null;
  const d = new DataView(u.buffer, u.byteOffset, u.byteLength), v = [];
  for (let i = 0; i < 6; i++) v.push(d.getFloat32(2 + i * 4, true));
  if (!v.every(Number.isFinite) || d.getUint8(0) >= SLOTS) return null;
  return { slot: d.getUint8(0), kind: d.getUint8(1), from: v.slice(0, 3), to: v.slice(3) };
}
export { encodeWorld, decodeWorld, encodeShot, decodeShot };

export class Session {
  // url: the relay's WebSocket address with ?room=CODE, or null for a solo game. arena: the physics (optional)
  constructor(game, url, WS = globalThis.WebSocket, arena = null) {
    this.g = game; this.ar = arena; this.role = null; this.slot = null; this.peers = 0; this.status = 'connecting';
    this.clock = 0; this.ticksSinceSnap = 0;
    this.guests = new Map();                       // host: slot -> { expected, q: Map(seq -> code), last: [f, s, t, look, flags] }
    this.seq = 0; this.hist = []; this.sendTick = 0; this.lastSnapTick = -1; this.snaps = []; this.samples = []; this.offset = null; this.target = 0;   // guest
    this.worlds = []; this.lastWorldTick = -1; this.myMode = 0; this.tmp = null;
    this.modes = [0, 0, 0, 0]; this.health = [100, 100, 100, 100]; this.shots = [];
    this.stats = { snapsSent: 0, snapsApplied: 0, corrections: 0, maxError: 0, inputsDropped: 0, inputsReceived: 0 };
    if (arena) { for (const [x, z] of BOTTLES) arena.propAdd(x, 0.2, z); this.tmp = new Float32Array(arena.nbones * 7); }
    if (!url) { this.role = 'host'; this.slot = 0; this.peers = 1; this.status = 'solo'; this._add(0); return; }
    this.ws = new WS(url);
    this.ws.onmessage = e => this._message(String(e.data));
    this.ws.onclose = () => { this.status = this.status === 'full' ? 'full' : 'disconnected'; };
    this.ws.onerror = () => { this.status = 'disconnected'; };
  }
  get open() { return this.ws && this.ws.readyState === 1; }
  get snapsSent() { return this.stats.snapsSent; }
  get snapsApplied() { return this.stats.snapsApplied; }
  close() { if (this.ws) this.ws.close(); }
  get viewSlot() { return this.slot === null ? 0 : this.slot; }
  drainShots() { const s = this.shots; this.shots = []; return s; }

  _add(slot) { this.g.addPlayer(slot); if (this.ar) { const [x, z, h] = this.g.pos(slot); this.ar.add(slot, x, z, h); } }
  _remove(slot) { this.g.removePlayer(slot); if (this.ar) this.ar.remove(slot); }

  _message(m) {
    if (m[0] === '{') {                            // only the relay speaks JSON (it drops such messages from peers)
      let r; try { r = JSON.parse(m); } catch { return; }
      if (r.t !== 'relay') return;
      if (r.ev === 'hello') {
        this.slot = r.slot; this.role = r.role; this.peers = r.peers;
        this.status = this.role === 'host' ? 'hosting' : 'joined';
        this._add(this.slot);
      } else if (r.ev === 'joined') {
        this.peers = r.peers;
        if (this.role === 'host') this._addGuest(r.slot);
      } else if (r.ev === 'left') {
        this.peers = r.peers;
        if (this.role === 'host') { this._remove(r.slot); this.guests.delete(r.slot); }
        else if (r.slot === 0) this.status = 'host left';
      } else if (r.ev === 'full') this.status = 'full';
      return;
    }
    const c = m.indexOf(':');
    if (c < 1) return;
    const from = Number(m.slice(0, c)), body = m.slice(c + 1);
    if (this.role === 'host' && body[0] === 'i') this._inputs(from, body);
    else if (this.role === 'guest' && from === 0) {
      if (body[0] === 's') this._snapshot(body.slice(1));
      else if (body[0] === 'a' && this.ar) this._world(body.slice(1));
      else if (body[0] === 'x') this._shot(body.slice(1));
    }
  }

  // ---- host

  _addGuest(slot) {
    this._add(slot);
    this.guests.set(slot, { expected: 1, q: new Map(), last: [0, 0, 0, 0, 0] });
  }

  _inputs(from, body) {
    const st = this.guests.get(from), mm = /^i(\d{1,9}) ((?:[0-8][0-O][0-P][0-P]){1,64})$/.exec(body);
    if (!st || !mm) return;
    const first = Number(mm[1]);
    for (let k = 0; k < mm[2].length / 4; k++) {
      const seq = first + k;
      this.stats.inputsReceived++;
      if (seq >= st.expected && !st.q.has(seq)) st.q.set(seq, mm[2].slice(k * 4, k * 4 + 4));
    }
  }

  _hostTick(input) {
    const g = this.g;
    g.setInput(0, input[0], input[1], quantize(input[2]), quantize(input[3]), input[4] | 0);
    for (const [slot, st] of this.guests) {
      if (st.q.size > MAX_BACKLOG) {               // far ahead: skip the oldest rather than run late for ever
        for (let i = 0; st.q.size > KEEP_BACKLOG && i < 1000; i++) { if (st.q.delete(st.expected)) this.stats.inputsDropped++; st.expected++; }
      }
      const code = st.q.get(st.expected);
      if (code !== undefined) {                    // the next input in order; if it is missing the last one holds
        st.q.delete(st.expected);
        st.last = decodeInput(code) || st.last;
        g.setAck(slot, st.expected);
        st.expected++;
      }
      g.setInput(slot, ...st.last);
    }
    g.tickAll();
    if (this.ar) this._arenaTick();
    for (let s = 0; s < SLOTS; s++) if (g.active(s) && this.ar) { this.modes[s] = this.ar.mode(s); this.health[s] = this.ar.health(s); }
    if (++this.ticksSinceSnap >= SNAP_EVERY) {
      this.ticksSinceSnap = 0;
      if (this.open && this.peers > 1) {
        const players = [];
        for (let s = 0; s < SLOTS; s++) if (g.active(s)) {
          const [x, z, yaw] = g.pos(s);
          players.push({ slot: s, x, z, yaw, ack: g.ack(s), mode: this.modes[s], health: this.health[s], aim: g.aim(s), pitch: g.pitch(s), stance: g.stance(s), y: g.height(s), vy: g.vspeed(s) });
        }
        this.ws.send('s' + b64(encodeSnapshot(g.ticks, players)));
        this.stats.snapsSent++;
        if (this.ar) {
          const acts = [];
          for (let s = 0; s < SLOTS; s++) if (g.active(s) && this.ar.mode(s) !== MODE.KIN) acts.push({ slot: s, xf: this.ar.xf(s) });
          this.ws.send('a' + b64(encodeWorld(g.ticks, this.ar.nbones, acts, this.ar.props())));
        }
      }
    }
  }

  // the bodies: who is on his feet and who the physics has, the rifles, the physics step
  _arenaTick() {
    const g = this.g, ar = this.ar;
    for (let s = 0; s < SLOTS; s++) {
      if (!g.active(s)) continue;
      if (ar.resync(s)) { const [x, z, h] = ar.pos(s); g.setState(s, x, z, h); }      // the physics gave him back on his feet
      g.setMode(s, ar.mode(s));
      if (ar.mode(s) === MODE.KIN) { const [x, z, yaw] = g.pos(s); ar.pose(s, x, z, yaw, g.aim(s), g.pitch(s), TICK, g.stance(s), g.height(s)); }
    }
    for (let s = 0; s < SLOTS; s++) {
      if (!g.active(s)) continue;
      const shot = g.takeShot(s);
      if (!shot) continue;
      const r = ar.shoot(s, shot.eye, shot.dir);
      this._tracer(s, r.kind, shot.muzzle, r.kind ? r.at : [shot.eye[0] + shot.dir[0] * 80, shot.eye[1] + shot.dir[1] * 80, shot.eye[2] + shot.dir[2] * 80]);
      if (r.kind === 2) g.setMode(r.slot, ar.mode(r.slot));
    }
    ar.step(TICK);
    for (let s = 0; s < SLOTS; s++) {
      if (!g.active(s)) continue;
      g.setMode(s, ar.mode(s));
      if (ar.mode(s) === MODE.DEAD && ar.deadTime(s) > RESPAWN_AFTER) {
        ar.respawn(s, s * 3, 0, 0); g.setState(s, s * 3, 0, 0); g.setMode(s, 0);
      }
    }
  }

  _tracer(slot, kind, from, to) {
    this.shots.push({ slot, kind, from, to });
    if (this.open && this.peers > 1) this.ws.send('x' + b64(encodeShot(slot, kind, from, to)));
  }

  // ---- guest

  _shot(text) {
    let u; try { u = unb64(text); } catch { return; }
    const sh = decodeShot(u);
    if (sh) this.shots.push(sh);
  }

  _world(text) {
    let u; try { u = unb64(text); } catch { return; }
    const w = decodeWorld(u, this.ar.nbones);
    if (!w || w.tick <= this.lastWorldTick || w.props.length !== this.ar.propCount * 7) return;
    this.lastWorldTick = w.tick;
    this.worlds.push(w);
    if (this.worlds.length > 40) this.worlds.shift();
  }

  _snapshot(text) {
    let u; try { u = unb64(text); } catch { return; }
    const snap = decodeSnapshot(u);
    if (!snap || snap.tick <= this.lastSnapTick) return;       // old, repeated or damaged
    this.lastSnapTick = snap.tick;
    this.stats.snapsApplied++;
    const g = this.g, me = this.slot;
    // how far our clock runs ahead of the host's, as this snapshot arrived: the latest of the recent ones is how
    // late a snapshot can be, and others are shown that much further back (plus INTERP_TICKS) so one is always there
    this.samples.push(this.clock - snap.tick * TICK);
    if (this.samples.length > SAMPLES) this.samples.shift();
    this.target = Math.max(...this.samples);
    if (this.offset === null) this.offset = this.target;
    this.snaps.push(snap);
    if (this.snaps.length > 40) this.snaps.shift();
    // players come and go with the snapshot
    const inSnap = new Set(snap.players.map(p => p.slot));
    for (let s = 0; s < SLOTS; s++) {
      if (s === me) continue;
      if (inSnap.has(s) && !g.active(s)) this._add(s);
      if (!inSnap.has(s) && g.active(s)) this._remove(s);
    }
    // our own player: restart from what the host says, replay what it has not yet used
    const mine = snap.players.find(p => p.slot === me);
    if (!mine) return;
    this.myMode = mine.mode; this.health[me] = mine.health; this.modes[me] = mine.mode;
    while (this.hist.length && this.hist[0].seq <= mine.ack) this.hist.shift();
    const before = g.pos(me);
    g.setState(me, mine.x, mine.z, mine.yaw);
    g.setVert(me, mine.stance, mine.y, mine.vy);
    g.setMode(me, mine.mode);
    for (const h of this.hist) g.tickSlot(me, h.f, h.s, h.t, h.look, h.flags);
    const after = g.pos(me), err = Math.hypot(after[0] - before[0], after[1] - before[1]);
    if (err > MIN_ERROR) { this.stats.corrections++; this.stats.maxError = Math.max(this.stats.maxError, err); }
  }

  _guestTick(input) {
    const g = this.g, me = this.slot;
    this.seq++;
    const [f, s, t, look] = [Math.sign(input[0]), Math.sign(input[1]), quantize(input[2]), quantize(input[3])], flags = (input[4] | 0) & 31;
    this.hist.push({ seq: this.seq, f, s, t, look, flags, code: encodeInput(f, s, t, look, flags) });
    if (this.hist.length > MAX_HISTORY) this.hist.shift();
    g.tickSlot(me, f, s, t, look, flags);
    if (++this.sendTick >= 2 && this.open) {                    // every other tick: the newest inputs, with their numbers
      this.sendTick = 0;
      const pend = this.hist.slice(-MAX_SEND);
      this.ws.send(`i${pend[0].seq} ${pend.map(h => h.code).join('')}`);
    }
  }

  // others, between the two snapshots around (host time now - worst lateness - INTERP_TICKS); a little past the
  // newest one if it is late, carried on at the speed of the last two
  _showOthers(dt) {
    if (this.offset === null || !this.snaps.length) return;
    const g = this.g, step = SLEW * dt;
    this.offset += Math.max(-step, Math.min(step, this.target - this.offset));
    const at = (this.clock - this.offset) / TICK - INTERP_TICKS;
    const { a, b, k } = bracket(this.snaps, at);
    for (const pb of b.players) {
      if (pb.slot === this.slot || !g.active(pb.slot)) continue;
      const pa = a.players.find(p => p.slot === pb.slot) || pb;
      g.setState(pb.slot, pa.x + (pb.x - pa.x) * k, pa.z + (pb.z - pa.z) * k, lerpAngle(pa.yaw, pb.yaw, k));
      g.setMode(pb.slot, pb.mode); g.setAim(pb.slot, pb.aim, pa.pitch + (pb.pitch - pa.pitch) * Math.min(k, 1));
      g.setVert(pb.slot, pb.stance, pa.y + (pb.y - pa.y) * Math.min(k, 1), pb.vy);
      this.modes[pb.slot] = pb.mode; this.health[pb.slot] = pb.health;
    }
    if (!this.ar) return;
    // bodies the physics has, and the props, from the world messages at the same host time
    const w = bracket(this.worlds, at);
    if (w) {
      const kk = Math.min(w.k, 1), props = this.ar.props();
      if (w.b.props.length === props.length) for (let i = 0; i < props.length; i++) props[i] = w.a.props[i] + (w.b.props[i] - w.a.props[i]) * kk;
      for (let s = 0; s < SLOTS; s++) {
        if (!g.active(s) || this.modes[s] === MODE.KIN) continue;
        const B = w.b.acts.get(s); if (!B) continue;
        blendXf(this.tmp, w.a.acts.get(s) || B, B, kk, this.ar.nbones);
        this.ar.xf(s).set(this.tmp);
      }
    }
  }

  // the guest's bodies: those on their feet are posed from where the game has them, the others were set from the world messages
  _guestPoses(dt) {
    const g = this.g;
    for (let s = 0; s < SLOTS; s++) {
      if (!g.active(s)) continue;
      if (this.modes[s] === MODE.KIN) { const [x, z, yaw] = g.pos(s); this.ar.pose(s, x, z, yaw, g.aim(s), g.pitch(s), Math.max(dt, 1e-3), g.stance(s), g.height(s)); }
    }
  }

  // once per frame: dt in seconds, input = [forward, side, turn, look, flags] of the local player
  update(dt, input) {
    const g = this.g;
    this.clock += Math.min(dt, 0.1);
    if (this.role === 'host') {
      const n = g.advance(dt);
      for (let i = 0; i < n; i++) this._hostTick(input);
    } else if (this.role === 'guest') {
      const n = g.advance(dt);
      for (let i = 0; i < n; i++) this._guestTick(input);
      this._showOthers(Math.min(dt, 0.1));
      if (this.ar) this._guestPoses(Math.min(dt, 0.1));
    }
  }
}
