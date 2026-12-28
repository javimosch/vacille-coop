// Thin host: WebGL2, input, the animation loop. All game logic is in game.wasm (machin) and arena.wasm (vacille).
// The soldier is skinned on the GPU from the bone matrices the arena makes; the props are plain meshes.
const SLOTS = 4;
const canvas = document.getElementById('c');
// WebGL2 can fail (GPU process restarted, too many contexts, hardware acceleration off): retry plainer, then say so
const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true }) || canvas.getContext('webgl2', { preserveDrawingBuffer: true }) || canvas.getContext('webgl2');
if (!gl) {
  document.getElementById('hud').textContent = 'WebGL2 is not available in this tab (check chrome://gpu and hardware acceleration, close other tabs, reload).';
  throw new Error('no WebGL2 context');
}
const q = new URLSearchParams(location.search);
let room = q.get('room');
if (!room && !q.has('solo')) { room = Math.random().toString(36).slice(2, 8); history.replaceState(null, '', '?room=' + room); }
const wsUrl = room ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?room=${encodeURIComponent(room)}` : null;
// the game and the network run in a worker (see worker.js); `state` is the last frame it posted
const worker = new Worker('worker.js', { type: 'module' });
let state = null;
const tracers = [];
worker.onmessage = e => {
  if (e.data.t !== 'frame') return;
  state = e.data; window.__state = state;
  for (const s of state.shots) { tracers.push({ ...s, t: performance.now() }); (window.__shots ||= []).push(s); }
};
worker.postMessage({ t: 'start', url: wsUrl });

function program(vs, fs) {
  const p = gl.createProgram();
  for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.bindAttribLocation(p, 0, 'pos'); gl.bindAttribLocation(p, 1, 'nrm'); gl.bindAttribLocation(p, 2, 'uv');
  gl.bindAttribLocation(p, 3, 'joints'); gl.bindAttribLocation(p, 4, 'weights');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}
const NB = 22;
const prog = program(`#version 300 es
in vec3 pos; in vec3 nrm; in vec2 uv; in uvec4 joints; in vec4 weights;
uniform mat4 vp; uniform mat4 model; uniform mat4 bones[${NB}]; uniform float skinned; uniform float uvscale;
out vec3 n; out vec3 w; out vec2 t;
void main(){
  vec4 p = vec4(pos, 1.0); vec3 nn = nrm;
  if (skinned > 0.5) {
    mat4 m = bones[joints.x] * weights.x + bones[joints.y] * weights.y + bones[joints.z] * weights.z + bones[joints.w] * weights.w;
    p = m * p; nn = mat3(m) * nrm;
  } else { p = model * p; nn = mat3(model) * nrm; }
  w = p.xyz; n = nn; t = uv * uvscale + (uvscale > 1.5 ? p.xz * 0.0 : vec2(0.0));
  gl_Position = vp * p;
}`, `#version 300 es
precision highp float; in vec3 n; in vec3 w; in vec2 t; uniform sampler2D tex; uniform vec3 tint; uniform float ground; out vec4 o;
void main(){
  vec2 uv = ground > 0.5 ? w.xz * 0.25 : t;
  vec3 c = texture(tex, uv).rgb * tint;
  float l = 0.4 + 0.6 * max(dot(normalize(n), normalize(vec3(0.4,1.0,0.3))), 0.0);
  float fog = clamp((length(w.xz) - 60.0) / 120.0, 0.0, 1.0);
  o = vec4(mix(c * l, vec3(0.55,0.65,0.75), fog), 1.0);
}`);
const U = {}; for (const n of ['vp', 'model', 'bones', 'skinned', 'uvscale', 'tex', 'tint', 'ground']) U[n] = gl.getUniformLocation(prog, n);
const lineProg = program(`#version 300 es
in vec3 pos; uniform mat4 vp; void main(){ gl_Position = vp * vec4(pos, 1.0); }`, `#version 300 es
precision mediump float; uniform vec3 colour; out vec4 o; void main(){ o = vec4(colour, 1.0); }`);
const LU = { vp: gl.getUniformLocation(lineProg, 'vp'), colour: gl.getUniformLocation(lineProg, 'colour') };
const lineVao = gl.createVertexArray(), lineBuf = gl.createBuffer();
gl.bindVertexArray(lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);

// static meshes have no joints: the integer attribute still needs an integer value or the draw is refused
gl.vertexAttribI4ui(3, 0, 0, 0, 0); gl.vertexAttrib4f(4, 0, 0, 0, 0);
const ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const fetchBytes = async f => new Uint8Array(await (await fetch(f)).arrayBuffer());
async function texture(file) {
  const img = await createImageBitmap(await (await fetch(file)).blob());
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return t;
}
// vertex layout of the files: pos3 nor3 uv2 [u8 joint4 f32 weight4]; skinned vertices are 52 bytes, static ones 32
function buildMesh(vbuf, ibuf, skinned) {
  const stride = skinned ? 52 : 32;
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, vbuf, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
  if (skinned) {
    gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_BYTE, stride, 32);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, stride, 36);
  }
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ibuf, gl.STATIC_DRAW);
  return { vao, count: ibuf.length };
}
function loadSkin(u8) {   // SKN2: 'SKN2', u32 bones verts indices clips; bones 64 B; verts 52 B; u16 indices
  const d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), nb = d.getUint32(4, true), nv = d.getUint32(8, true), ni = d.getUint32(12, true);
  const vo = 20 + nb * 64;
  return buildMesh(u8.slice(vo, vo + nv * 52), new Uint16Array(u8.slice(vo + nv * 52, vo + nv * 52 + ni * 2).buffer), true);
}
function loadMsh(u8) {    // MSH1: 'MSH1', u32 verts indices; verts 32 B; u16 indices
  const d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), nv = d.getUint32(4, true), ni = d.getUint32(8, true);
  return buildMesh(u8.slice(12, 12 + nv * 32), new Uint16Array(u8.slice(12 + nv * 32, 12 + nv * 32 + ni * 2).buffer), false);
}
const R = 400;
const floorMesh = (() => {
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-R, 0, -R, 0, 1, 0, 0, 0, R, 0, -R, 0, 1, 0, 0, 0, R, 0, R, 0, 1, 0, 0, 0, -R, 0, -R, 0, 1, 0, 0, 0, R, 0, R, 0, 1, 0, 0, 0, -R, 0, R, 0, 1, 0, 0, 0]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
  return { vao, count: 6 };
})();

let assets = null;
(async () => {
  const [soldier, bottle, rifle, tSoldier, tProps, tGround] = await Promise.all([fetchBytes('data/soldier.skin'), fetchBytes('data/bottle.mesh'), fetchBytes('data/rifle.mesh'),
    texture('data/soldier.png'), texture('data/props.png'), texture('data/ground.png')]);
  assets = { soldier: loadSkin(soldier), bottle: loadMsh(bottle), rifle: loadMsh(rifle), tSoldier, tProps, tGround };
})();

// ---- input. W/S forward/back, A/D strafe, Q/E or ←/→ turn, mouse turn and look (click the view to capture it),
// F or right mouse: fire mode (↑/↓ look), Enter or left mouse fires, space jumps, C crouches (hold C: prone)
const keys = new Set();
let fireToggle = false, mouseAim = false, mouseFire = false, stance = 0, cDown = 0, cDone = false, mdx = 0, mdy = 0;
const HOLD_MS = 350, SENS = 0.0025, TURN_MAX = 6, LOOK_MAX = 3;
addEventListener('keydown', e => {
  if (e.code === 'KeyF' && !e.repeat) fireToggle = !fireToggle;
  if (e.code === 'KeyC' && !e.repeat) { cDown = performance.now(); cDone = false; }
  if (e.code === 'Space' || e.code === 'Enter' || e.code.startsWith('Arrow')) e.preventDefault();
  keys.add(e.code);
});
addEventListener('keyup', e => {
  keys.delete(e.code);
  if (e.code === 'KeyC' && cDown && !cDone) stance = stance === 0 ? 1 : 0;     // a tap: crouch / stand up
  if (e.code === 'KeyC') cDown = 0;
});
addEventListener('blur', () => { keys.clear(); mouseAim = mouseFire = false; cDown = 0; });
addEventListener('contextmenu', e => e.preventDefault());
const locked = () => document.pointerLockElement === canvas;
canvas.addEventListener('mousedown', e => { if (!locked()) { canvas.requestPointerLock?.(); return; } if (e.button === 2) mouseAim = true; if (e.button === 0) mouseFire = true; });
addEventListener('mouseup', e => { if (e.button === 2) mouseAim = false; if (e.button === 0) mouseFire = false; });
addEventListener('mousemove', e => { if (locked()) { mdx += e.movementX; mdy += e.movementY; } });
document.addEventListener('pointerlockchange', () => { if (!locked()) mouseAim = mouseFire = false; });
const axis = (neg, pos) => (neg.some(k => keys.has(k)) ? -1 : 0) + (pos.some(k => keys.has(k)) ? 1 : 0);
let lastFrame = performance.now();

// ---- matrices (column major)
// ?side: a debug camera 3.5 m to the player's right, to judge poses and animations
function sideView(aspect, pos) {
  const [px, pz, yaw] = pos, k = 3.5, ex = px - Math.cos(yaw) * k, ez = pz + Math.sin(yaw) * k, ey = 1.0, tx = px, ty = 0.9, tz = pz;
  let f = [tx - ex, ty - ey, tz - ez]; const fl = Math.hypot(...f); f = f.map(v => v / fl);
  let r = [-f[2], 0, f[0]]; const rl = Math.hypot(r[0], r[2]); r = [r[0] / rl, 0, r[2] / rl];
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const g = 1 / Math.tan(0.45), n = 0.1, fa = 300, m = new Float32Array(16);
  const rows = [[g / aspect * r[0], g / aspect * r[1], g / aspect * r[2], -g / aspect * (r[0] * ex + r[1] * ey + r[2] * ez)],
    [g * u[0], g * u[1], g * u[2], -g * (u[0] * ex + u[1] * ey + u[2] * ez)],
    [(fa + n) / (fa - n) * f[0], (fa + n) / (fa - n) * f[1], (fa + n) / (fa - n) * f[2], -(fa + n) / (fa - n) * (f[0] * ex + f[1] * ey + f[2] * ez) - 2 * fa * n / (fa - n)],
    [f[0], f[1], f[2], -(f[0] * ex + f[1] * ey + f[2] * ez)]];
  for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) m[c * 4 + rr] = rows[rr][c];
  return m;
}
function modelFromQuat(p, o) {      // position p[o..o+3], quaternion x y z w at p[o+3..o+7]
  const [x, y, z, w] = [p[o + 3], p[o + 4], p[o + 5], p[o + 6]];
  return new Float32Array([1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, p[o], p[o + 1], p[o + 2], 1]);
}
function modelAlong(d, at) {        // z axis along d, kept upright
  let x = [d[2], 0, -d[0]]; const l = Math.hypot(x[0], x[2]) || 1; x = [x[0] / l, 0, x[2] / l];
  const y = [d[1] * x[2] - d[2] * x[1], d[2] * x[0] - d[0] * x[2], d[0] * x[1] - d[1] * x[0]];
  return new Float32Array([...x, 0, ...y, 0, ...d, 0, ...at, 1]);
}

const TINTS = [[1, 1, 1], [0.85, 0.9, 1.15], [0.9, 1.1, 0.9], [1.15, 1.1, 0.85]];
const MODE_NAMES = ['on his feet', 'down', 'getting up', 'dead'];
const chk = tag => { if (q.has('dbg')) { const e = gl.getError(); if (e) (window.__errs ||= []).push(tag + ':' + e); } };
function draw() {
  const dpr = devicePixelRatio || 1, w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  gl.viewport(0, 0, w, h);
  gl.clearColor(0.55, 0.65, 0.75, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  if (!state || !assets) return;
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.useProgram(prog);
  if (q.has('side')) state.vp = sideView(canvas.clientWidth / Math.max(canvas.clientHeight, 1), state.pos[state.slot === null ? 0 : state.slot]);
  gl.uniformMatrix4fv(U.vp, false, state.vp); gl.uniform1i(U.tex, 0); gl.activeTexture(gl.TEXTURE0);
  // ground
  gl.disable(gl.CULL_FACE);
  gl.bindTexture(gl.TEXTURE_2D, assets.tGround); gl.uniform1f(U.ground, 1); gl.uniform1f(U.skinned, 0); gl.uniform1f(U.uvscale, 1);
  gl.uniformMatrix4fv(U.model, false, ident); gl.uniform3f(U.tint, 1, 1, 1);
  gl.bindVertexArray(floorMesh.vao); gl.drawArrays(gl.TRIANGLES, 0, floorMesh.count); chk('floor');
  gl.enable(gl.CULL_FACE); gl.uniform1f(U.ground, 0);
  // soldiers
  gl.bindTexture(gl.TEXTURE_2D, assets.tSoldier); gl.uniform1f(U.skinned, 1);
  gl.bindVertexArray(assets.soldier.vao);
  for (let s = 0; s < SLOTS; s++) {
    if (!state.active[s]) continue;
    gl.uniformMatrix4fv(U.bones, false, state.bones.subarray(s * NB * 16, (s + 1) * NB * 16));
    gl.uniform3f(U.tint, ...TINTS[s]);
    gl.drawElements(gl.TRIANGLES, assets.soldier.count, gl.UNSIGNED_SHORT, 0);
  } chk('soldier');
  // props and the rifles use the props atlas
  gl.bindTexture(gl.TEXTURE_2D, assets.tProps); gl.uniform1f(U.skinned, 0); gl.uniform3f(U.tint, 1, 1, 1);
  gl.bindVertexArray(assets.bottle.vao);
  for (let i = 0; i < state.props.length / 7; i++) {
    gl.uniformMatrix4fv(U.model, false, modelFromQuat(state.props, i * 7));
    gl.drawElements(gl.TRIANGLES, assets.bottle.count, gl.UNSIGNED_SHORT, 0);
  } chk('bottle');
  gl.bindVertexArray(assets.rifle.vao);
  for (let s = 0; s < SLOTS; s++) {
    if (!state.active[s] || state.modes[s] !== 0) continue;
    const [x, z, yaw] = state.pos[s];
    let p = state.pitch[s] || 0, at = state.hands[s];
    if (!state.aim[s]) {            // slung across the chest, muzzle down and forward
      const c = state.chests[s]; p = -0.5;
      at = [c[0] + Math.sin(yaw) * 0.22 - Math.cos(yaw) * 0.12, c[1] - 0.18, c[2] + Math.cos(yaw) * 0.22 + Math.sin(yaw) * 0.12];
    }
    const d = [Math.sin(yaw) * Math.cos(p), Math.sin(p), Math.cos(yaw) * Math.cos(p)];
    gl.uniformMatrix4fv(U.model, false, modelAlong(d, at));
    gl.drawElements(gl.TRIANGLES, assets.rifle.count, gl.UNSIGNED_SHORT, 0);
  } chk('rifle');
  // tracers
  const now = performance.now();
  while (tracers.length && now - tracers[0].t > 150) tracers.shift();
  if (tracers.length) {
    gl.disable(gl.CULL_FACE); gl.useProgram(lineProg); gl.uniformMatrix4fv(LU.vp, false, state.vp); gl.uniform3f(LU.colour, 1, 0.9, 0.4);
    gl.bindVertexArray(lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tracers.flatMap(t => [...t.from, ...t.to])), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.LINES, 0, tracers.length * 2);
  }
}

const hud = document.getElementById('hud'), cross = document.getElementById('cross');
function frame() {
  const now = performance.now(), dt = Math.max((now - lastFrame) / 1000, 0.004); lastFrame = now;
  if (cDown && !cDone && now - cDown >= HOLD_MS) { stance = stance === 2 ? 0 : 2; cDone = true; }   // held: prone / stand up
  const aim = fireToggle || mouseAim, fire = keys.has('Enter') || mouseFire, jump = keys.has('Space');
  // keys turn and look at a fraction of the top rate; the mouse as fast as it moved (what is over the top rate is carried on)
  let turn = axis(['KeyE', 'ArrowRight'], ['KeyQ', 'ArrowLeft']) * (aim ? 0.28 : 0.42), look = axis(['ArrowDown'], ['ArrowUp']) * 0.33;
  const wantYaw = -mdx * SENS, wantPitch = -mdy * SENS;
  const ty = Math.max(-1, Math.min(1, wantYaw / (dt * TURN_MAX))), tp = Math.max(-1, Math.min(1, wantPitch / (dt * LOOK_MAX)));
  mdx -= (ty * dt * TURN_MAX) / -SENS; mdy -= (tp * dt * LOOK_MAX) / -SENS;
  turn = Math.max(-1, Math.min(1, turn + ty)); look = Math.max(-1, Math.min(1, look + tp));
  worker.postMessage({ t: 'input', aspect: canvas.clientWidth / Math.max(canvas.clientHeight, 1),
    input: [axis(['KeyS'], ['KeyW']), axis(['KeyA'], ['KeyD']), turn, look, (aim ? 1 : 0) | (fire ? 2 : 0) | (jump ? 4 : 0) | (stance << 3)] });
  draw();
  if (state) {
    const me = state.slot === null ? 0 : state.slot;
    cross.style.display = state.aim[me] ? 'block' : 'none';
    hud.textContent = `WASD move · mouse/Q/E turn (click view to capture) · F or right mouse: fire mode · Enter or click fires · space jump · C crouch, hold C prone · ${state.status}${state.slot === null ? '' : ' · slot ' + state.slot + ' (' + state.role + ')'} · players ${state.peers}` +
      ` · hp ${Math.round(state.health[me])} ${MODE_NAMES[state.modes[me]] || ''}` +
      (room ? ` · room ${room}${state.role === 'host' && state.peers < 2 ? ' · open this address in another tab to join' : ''}` : '') +
      (state.role === 'guest' ? ` · corrections ${state.stats.corrections} (max ${state.stats.maxError.toFixed(2)} m)` : '');
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
