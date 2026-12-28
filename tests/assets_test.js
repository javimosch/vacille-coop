// Checks the game assets in web/data (SKN2 / MSH1 / 256 px pngs): node tests/assets_test.js
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'data');
let bad = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? ': ' + info : '')); if (!ok) bad++; };
const file = (n) => { const b = readFileSync(join(dir, n)); return new DataView(b.buffer, b.byteOffset, b.byteLength); };
const str = (dv, o, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = dv.getUint8(o + i); if (!c) break; s += String.fromCharCode(c); } return s; };

// png: 256x256, 8 bit
for (const n of ['soldier.png', 'props.png', 'ground.png']) {
  const d = file(n);
  const sig = d.getUint32(0) === 0x89504e47 && d.getUint32(4) === 0x0d0a1a0a && str(d, 12, 4) === 'IHDR';
  const w = d.getUint32(16), h = d.getUint32(20), depth = d.getUint8(24), type = d.getUint8(25);
  check(n + ' is a 256x256 8 bit png', sig && w === 256 && h === 256 && depth === 8, `${w}x${h} depth ${depth} type ${type}`);
}

// static meshes
const mesh = (n) => {
  const d = file(n); const magic = str(d, 0, 4);
  const nv = d.getUint32(4, true), ni = d.getUint32(8, true);
  const size = 12 + nv * 32 + ni * 2 + (ni & 1) * 2;
  const v = []; for (let i = 0; i < nv; i++) { const o = 12 + i * 32; v.push([0, 1, 2, 3, 4, 5, 6, 7].map((k) => d.getFloat32(o + k * 4, true))); }
  const io = 12 + nv * 32; const idx = []; for (let i = 0; i < ni; i++) idx.push(d.getUint16(io + i * 2, true));
  return { magic, nv, ni, size, len: d.byteLength, v, idx, pad: ni & 1 ? d.getUint16(io + ni * 2, true) : 0 };
};
const bbox = (v) => [0, 1, 2].map((k) => [Math.min(...v.map((p) => p[k])), Math.max(...v.map((p) => p[k]))]);
const budget = { 'bottle.mesh': 64, 'crate.mesh': 24, 'rifle.mesh': 100 };
const B = {};
for (const n of Object.keys(budget)) {
  const m = mesh(n); B[n] = bbox(m.v);
  check(n + ' magic MSH1, size matches the header', m.magic === 'MSH1' && m.size === m.len, `${m.len} bytes`);
  check(n + ' indices are triangles below nverts', m.ni % 3 === 0 && m.idx.every((i) => i < m.nv) && m.pad === 0);
  check(n + ' uvs inside 0..1', m.v.every((p) => p[6] >= 0 && p[6] <= 1 && p[7] >= 0 && p[7] <= 1));
  check(n + ' triangle budget', m.ni / 3 <= budget[n], `${m.ni / 3} <= ${budget[n]}`);
  check(n + ' normals are unit length', m.v.every((p) => Math.abs(Math.hypot(p[3], p[4], p[5]) - 1) < 0.02));
}
const bo = B['bottle.mesh'], cr = B['crate.mesh'], rf = B['rifle.mesh'];
check('bottle is 0.30 m tall, centred, radius 0.045', Math.abs(bo[1][1] - bo[1][0] - 0.30) < 0.005 && Math.abs(bo[1][0] + bo[1][1]) < 0.005 && Math.abs(bo[0][1] - 0.045) < 0.003);
check('crate is a 1 m cube with its origin at the centre of the base', cr.every((r, k) => Math.abs(r[1] - r[0] - 1) < 0.002) && Math.abs(cr[1][0]) < 0.002 && Math.abs(cr[0][0] + cr[0][1]) < 0.002 && Math.abs(cr[2][0] + cr[2][1]) < 0.002);
check('rifle is about 0.85 m long along +z, muzzle at +z, grip at the origin', Math.abs(rf[2][1] - rf[2][0] - 0.85) < 0.03 && rf[2][1] > 0.5 && rf[2][0] < 0 && rf[2][0] > -0.4);

// skinned mesh
{
  const d = file('soldier.skin');
  const magic = str(d, 0, 4);
  const nb = d.getUint32(4, true), nv = d.getUint32(8, true), ni = d.getUint32(12, true), nc = d.getUint32(16, true);
  let o = 20; const bones = [];
  for (let i = 0; i < nb; i++) { bones.push({ name: str(d, o, 32), parent: d.getInt32(o + 32, true) }); o += 32 + 4 + 28; }
  const vo = o; o += nv * 52;
  const io = o; o += ni * 2 + (ni & 1) * 2;
  const clips = {};
  for (let i = 0; i < nc; i++) {
    const name = str(d, o, 16), frames = d.getUint32(o + 16, true), fps = d.getFloat32(o + 20, true);
    clips[name] = { frames, fps, at: o + 24 }; o += 24 + frames * nb * 28;
  }
  check('soldier.skin magic SKN2, sizes match the header', magic === 'SKN2' && o === d.byteLength, `${d.byteLength} bytes`);
  check('soldier.skin triangle budget', ni % 3 === 0 && ni / 3 <= 700, `${ni / 3} <= 700`);
  const names = bones.map((b) => b.name);
  check('bones: parents before children, one root', bones.every((b, i) => b.parent < i) && bones.filter((b) => b.parent < 0).length === 1, `${nb} bones`);
  const has = (re) => names.some((n) => re.test(n));
  check('bones: hips root, head, two arms, two legs, two feet',
    /hips/i.test(names[0]) && has(/head/i) && has(/left.*(upper)?arm/i) && has(/right.*(upper)?arm/i) && has(/left.*(upper)?leg/i) && has(/right.*(upper)?leg/i) && has(/left.*foot/i) && has(/right.*foot/i), names.join(' '));
  let sumOk = true, jointOk = true, uvOk = true, idxOk = true, unit = true; let ymin = 1e9, ymax = -1e9;
  for (let i = 0; i < nv; i++) {
    const p = vo + i * 52;
    ymin = Math.min(ymin, d.getFloat32(p + 4, true)); ymax = Math.max(ymax, d.getFloat32(p + 4, true));
    const n = [12, 16, 20].map((k) => d.getFloat32(p + k, true)); if (Math.abs(Math.hypot(...n) - 1) > 0.02) unit = false;
    const u = d.getFloat32(p + 24, true), v = d.getFloat32(p + 28, true); if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) uvOk = false;
    let s = 0; for (let k = 0; k < 4; k++) { s += d.getFloat32(p + 36 + k * 4, true); if (d.getUint8(p + 32 + k) >= nb) jointOk = false; }
    if (Math.abs(s - 1) > 0.01) sumOk = false;
  }
  for (let i = 0; i < ni; i++) if (d.getUint16(io + i * 2, true) >= nv) idxOk = false;
  check('soldier.skin indices below nverts', idxOk);
  check('soldier.skin uvs inside 0..1', uvOk);
  check('soldier.skin normals are unit length', unit);
  check('soldier.skin joint indices below nbones', jointOk);
  check('soldier.skin weights sum to about 1', sumOk);
  check('soldier is 1.6 to 1.9 m tall with feet at y 0', ymax - ymin > 1.6 && ymax - ymin < 1.9 && Math.abs(ymin) < 0.03, `y ${ymin.toFixed(3)}..${ymax.toFixed(3)}`);
  for (const c of ['idle', 'walk', 'aim', 'back', 'front']) check('clip ' + c, clips[c] && clips[c].frames > 0 && clips[c].fps > 0 && clips[c].fps <= 30, JSON.stringify(clips[c]));
  const want = { prone_idle: 0, crawl: 1, crouch_idle: 0, crouch_walk: 1, walk: 1, run: 1, jump: 0, strafe_l: 1, strafe_r: 1, idle: 0, aim: 0, back: 0, front: 0 };
  const meta = JSON.parse(readFileSync(join(dir, 'clips.json'), 'utf8'));
  const frame = (c, f) => { const v = []; for (let k = 0; k < nb * 7; k++) v.push(d.getFloat32(c.at + (f * nb * 7 + k) * 4, true)); return v; };
  for (const [n, loop] of Object.entries(want)) {
    const c = clips[n]; check('clip ' + n + ' exists with frames and 30 fps', c && c.frames >= 2 && Math.abs(c.fps - 30) < 1e-3, JSON.stringify(c && { frames: c.frames, fps: c.fps }));
    if (!c) continue;
    let fin = true; for (let f = 0; f < c.frames; f++) if (!frame(c, f).every(Number.isFinite)) fin = false;
    check('clip ' + n + ' values are finite', fin);
    check('clip ' + n + ' in clips.json', meta[n] && meta[n].frames === c.frames && meta[n].loop === !!loop);
    if (loop) {
      // first and last frame close: per joint turn (1-|dot|) summed, and the step from last to first is like a step inside the clip
      const dist = (a, b) => { let s = 0; for (let j = 1; j < nb; j++) { let dp = 0; for (let k = 0; k < 4; k++) dp += a[j * 7 + 3 + k] * b[j * 7 + 3 + k]; s += 1 - Math.abs(dp); } return s; };
      let mx = 0; for (let f = 0; f + 1 < c.frames; f++) mx = Math.max(mx, dist(frame(c, f), frame(c, f + 1)));
      const wrap = dist(frame(c, c.frames - 1), frame(c, 0));
      check('clip ' + n + ' loop closes (last to first no bigger than the biggest step)', wrap <= mx * 1.5 + 1e-4, `wrap ${wrap.toFixed(5)} max step ${mx.toFixed(5)}`);
      check('clip ' + n + ' has metres_per_cycle', meta[n].metres_per_cycle > 0, meta[n].metres_per_cycle);
    }
  }
  check('jump has takeoff before landing inside the clip', meta.jump.marks.takeoff > 0 && meta.jump.marks.landing > meta.jump.marks.takeoff && meta.jump.marks.landing < clips.jump.frames, JSON.stringify(meta.jump.marks));
  check('clip names fit 15 characters', Object.keys(clips).every((n) => n.length <= 15), Object.keys(clips).join(' '));
}
console.log(bad ? bad + ' FAILED' : 'all ok');
process.exit(bad ? 1 : 0);
