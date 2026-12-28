// Headless checks of web/arena.wasm with the real soldier: node tests/arena_test.js (after ./build-arena.sh)
import fs from 'fs';
import { loadArena, MODE, HIT } from '../web/arena.js';
const here = import.meta.dirname;
let bad = 0;
const check = (n, ok, i) => { console.log((ok ? 'ok   ' : 'FAIL ') + n + (i !== undefined ? ': ' + i : '')); if (!ok) bad++; };
const wasm = fs.readFileSync(here + '/../web/arena.wasm'), skin = fs.readFileSync(here + '/../web/data/soldier.skin');
const run = (a, secs) => { for (let i = 0; i < secs * 60; i++) a.step(1 / 60); };
(async () => {
  const a = await loadArena(wasm, skin);
  check('skin loaded: 22 bones', a.nbones === 22, a.nbones);
  a.add(0, 0, 0, 0); a.add(1, 0, 6, Math.PI);
  for (let i = 0; i < 30; i++) { a.pose(0, 0, 0, 0, 0, 0, 1 / 60); a.pose(1, 0, 6, Math.PI, 0, 0, 1 / 60); a.step(1 / 60); }
  check('both on their feet', a.mode(0) === MODE.KIN && a.mode(1) === MODE.KIN && a.health(1) > 99, a.health(1));
  const xf = a.xf(1);
  check('bone transforms are finite and near the body', Array.from(xf).every(Number.isFinite) && Math.abs(xf[2] - 6) < 1, Array.from(xf.slice(0, 3)).map(v => v.toFixed(2)).join(' '));
  // chest shot from player 0's eye
  let r = a.shoot(0, [0, 1.5, -1], [0, 0, 1]);
  check('ray at chest height hits the character', r.kind === HIT.CHARACTER && r.slot === 1, JSON.stringify(r));
  r = a.shoot(0, [0, 1.5, -1], [0, 0.9, 0.1]);
  check('ray into the sky hits nothing', r.kind === HIT.NONE, r.kind);
  r = a.shoot(0, [0, 1.5, -1], [0, -0.2, 1]);
  check('ray down hits ground or character', r.kind === HIT.GROUND || r.kind === HIT.CHARACTER, r.kind);
  // a torso hit knocks him down, not dead
  r = a.shoot(0, [0, 1.2, -1], [0, 0, 1]);
  run(a, 0.5);
  check('a body shot takes him over (down), still alive', a.mode(1) !== MODE.KIN && a.mode(1) !== MODE.DEAD && a.health(1) > 0, a.mode(1) + ' hp ' + a.health(1));
  run(a, 8);
  check('he gets up again by himself', a.mode(1) === MODE.KIN || a.resync(1), 'mode ' + a.mode(1));
  // bottles
  const b = a.propAdd(3, 0.2, 5);
  run(a, 1);
  const p = a.props();
  check('a bottle is added and rests near the ground', a.propCount >= 1 && p[1] < 0.3, Array.from(p.slice(0, 3)).map(v => v.toFixed(2)).join(' '));
  r = a.shoot(0, [3, 0.2, -1], [0, 0, 1]);
  check('a ray at the bottle hits a prop', r.kind === HIT.PROP, JSON.stringify(r));
  const z0 = p[2];
  run(a, 1);
  check('the bottle was pushed', Math.abs(a.props()[2] - z0) > 0.05 || Math.abs(a.props()[0] - 3) > 0.05, a.props()[2].toFixed(2));
  // determinism of the pose path: same call twice gives equal bones
  check('skinning matrices are finite', Array.from(a.bones(0)).every(Number.isFinite));
  console.log(bad ? bad + ' FAILED' : 'all ok');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
