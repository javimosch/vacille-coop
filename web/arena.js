// A typed wrapper over arena.wasm (C++: vacille + Jolt): the characters' bodies, the props, the rifle's hit tests.
// C ABI: ints and doubles are plain numbers. Same in the browser (worker) and in node tests.
export const MODE = { KIN: 0, DOWN: 1, RISE: 2, DEAD: 3 };
export const HIT = { NONE: 0, GROUND: 1, CHARACTER: 2, PROP: 3 };

export async function loadArena(wasmBytes, skinBytes) {
  const stubs = new Proxy({ proc_exit: c => { throw new Error('arena exited ' + c); } }, { get: (o, k) => o[k] || (() => 0) });
  const { instance } = await WebAssembly.instantiate(wasmBytes, { wasi_snapshot_preview1: stubs });
  return new Arena(instance.exports, skinBytes);
}

export class Arena {
  constructor(x, skinBytes) {
    this.x = x;
    if (x._initialize) x._initialize();
    const p = x.ar_alloc(skinBytes.length);
    new Uint8Array(x.memory.buffer, p, skinBytes.length).set(skinBytes);
    if (x.ar_init(p, skinBytes.length) !== 0) throw new Error('arena: bad skin file');
    this.nbones = x.ar_bone_count();
  }
  get mem() { return this.x.memory.buffer; }
  add(s, x, z, h) { this.x.ar_add(s, x, z, h); }
  remove(s) { this.x.ar_remove(s); }
  mode(s) { return this.x.ar_mode(s); }
  health(s) { return this.x.ar_health(s); }
  deadTime(s) { return this.x.ar_dead_time(s); }
  resync(s) { return this.x.ar_resync(s) === 1; }
  pos(s) { return [this.x.ar_x(s), this.x.ar_z(s), this.x.ar_heading(s)]; }
  pose(s, x, z, h, aim, pitch, dt, stance = 0, y = 0) { this.x.ar_pose(s, x, z, h, aim, pitch, dt, stance, y); }
  step(dt) { this.x.ar_step(dt); }
  xf(s) { return new Float32Array(this.mem, this.x.ar_xf(s), this.nbones * 7); }
  bones(s) { return new Float32Array(this.mem, this.x.ar_bones(s), this.nbones * 16); }
  propAdd(x, y, z) { return this.x.ar_prop_add(x, y, z); }
  get propCount() { return this.x.ar_prop_count(); }
  props() { return new Float32Array(this.mem, this.x.ar_props(), this.propCount * 7); }
  shoot(shooter, o, d, range = 80) {
    const r = this.x.ar_shoot(shooter, o[0], o[1], o[2], d[0], d[1], d[2], range);
    return { kind: r, slot: this.x.ar_shot_slot(), part: this.x.ar_shot_part(), at: [this.x.ar_shot_x(), this.x.ar_shot_y(), this.x.ar_shot_z()] };
  }
  respawn(s, x, z, h) { this.x.ar_respawn(s, x, z, h); }
}
