// A typed wrapper over game.wasm (machin), the same in the browser and in node tests.
// machin ints are i64 at the boundary: BigInt in, BigInt out. Floats are plain numbers.
export const SLOTS = 4;

export async function loadGame(bytes) {
  const stubs = new Proxy({ proc_exit: c => { throw new Error('game exited ' + c); } }, { get: (o, k) => o[k] || (() => 0) });
  const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: stubs });
  return new Game(instance.exports);
}

export class Game {
  constructor(x) {
    this.x = x;
    x._initialize();
    this.buf = Number(x.init());
  }
  get mem() { return this.x.memory.buffer; }
  addPlayer(s) { this.x.add_player(BigInt(s)); }
  removePlayer(s) { this.x.remove_player(BigInt(s)); }
  active(s) { return Number(this.x.active(BigInt(s))) === 1; }
  setInput(s, f, a, t, look = 0, flags = 0) { this.x.set_input(BigInt(s), f, a, t, look, BigInt(flags)); }
  step(dt) { return Number(this.x.step(dt)); }                 // advance + tickAll: solo and tests
  advance(dt) { return Number(this.x.advance(dt)); }           // fixed steps due after dt seconds
  tickAll() { this.x.tick_all(); }
  tickSlot(s, f, a, t, look = 0, flags = 0) { this.x.tick_slot(BigInt(s), f, a, t, look, BigInt(flags)); }
  setState(s, x, z, yaw) { this.x.set_state(BigInt(s), x, z, yaw); }
  setAck(s, v) { this.x.set_ack(BigInt(s), BigInt(v)); }
  ack(s) { return Number(this.x.ack(BigInt(s))); }
  setAim(s, aim, pitch) { this.x.set_aim(BigInt(s), BigInt(aim), pitch); }
  setVert(s, st, y, vy) { this.x.set_vert(BigInt(s), BigInt(st), y, vy); }
  stance(s) { return Number(this.x.stance(BigInt(s))); }
  height(s) { return this.x.height(BigInt(s)); }
  vspeed(s) { return this.x.vspeed(BigInt(s)); }
  setMode(s, m) { this.x.set_mode(BigInt(s), BigInt(m)); }
  mode(s) { return Number(this.x.mode(BigInt(s))); }
  aim(s) { return Number(this.x.aim(BigInt(s))); }
  pitch(s) { return this.x.pitch(BigInt(s)); }
  // the rifle ray if player s fires this tick: {eye, dir, muzzle} (3 floats each), else null
  takeShot(s) {
    if (Number(this.x.take_shot(BigInt(s))) !== 1) return null;
    const f = new Float32Array(this.mem, Number(this.x.shot_buffer()), 9);
    return { eye: [f[0], f[1], f[2]], dir: [f[3], f[4], f[5]], muzzle: [f[6], f[7], f[8]] };
  }
  // the 16 floats of the view-projection of player `view`
  frame(aspect, view) { this.x.frame(aspect, BigInt(view)); return new Float32Array(this.mem, this.buf, 16); }
  pos(s) { return [this.x.pos_x(BigInt(s)), this.x.pos_z(BigInt(s)), this.x.heading(BigInt(s))]; }
  get ticks() { return Number(this.x.tick_count()); }
}
