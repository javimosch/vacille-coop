// Headless checks of web/game.wasm: node tests/game_test.js (after ./build.sh)
import fs from 'fs';
import { loadGame, SLOTS } from '../web/game.js';
const here = import.meta.dirname;
let bad = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? ': ' + info : '')); if (!ok) bad++; };
const near = (a, b, t) => Math.abs(a - b) <= t;

(async () => {
  const bytes = fs.readFileSync(here + '/../web/game.wasm');
  const fresh = async () => { const g = await loadGame(bytes); g.addPlayer(0); return g; };

  // fixed step: 1 s of uneven frames is 59 or 60 ticks
  let g = await fresh(), n = 0;
  for (let t = 0, i = 0; t < 1 - 1e-12; i++) { const dt = Math.min(1 - t, [0.016, 0.017, 0.033, 0.05, 0.1][i % 5]); t += dt; n += g.step(dt); }
  check('1 s of uneven frames is 59 or 60 ticks (float edge)', n === g.ticks && n >= 59 && n <= 60, n);
  g = await fresh();
  check('one long frame is capped to 6 ticks', g.step(5.0) === 6);

  // forward from yaw 0 goes south (+z) at 5 m/s; strafe right goes west
  g = await fresh(); g.setInput(0, 1, 0, 0);
  for (let i = 0; i < 60; i++) g.step(1 / 60);
  let [x, z] = g.pos(0);
  check('forward 1 s = 3.2 m south', near(z, 3.2, 0.05) && near(x, 0, 1e-6), z.toFixed(3));
  g = await fresh(); g.setInput(0, 0, 1, 0);
  for (let i = 0; i < 60; i++) g.step(1 / 60);
  [x, z] = g.pos(0);
  check('strafe right 1 s = 3.2 m west', near(x, -3.2, 0.05) && near(z, 0, 1e-6), x.toFixed(3));

  // inputs are clamped
  g = await fresh(); g.setInput(0, 9, 0, 0);
  for (let i = 0; i < 60; i++) g.step(1 / 60);
  check('input beyond 1 is clamped', near(g.pos(0)[1], 3.2, 0.05), g.pos(0)[1].toFixed(3));

  // players are independent; unknown or inactive slots are harmless
  g = await fresh(); g.addPlayer(2);
  g.setInput(0, 1, 0, 0); g.setInput(2, 0, 0, 1); g.setInput(1, 1, 1, 1); g.setInput(9, 1, 1, 1); g.setInput(-1, 1, 1, 1);
  for (let i = 0; i < 60; i++) g.step(1 / 60);
  check('slot 0 walked, slot 2 turned only', near(g.pos(0)[1], 3.2, 0.05) && near(g.pos(2)[0], 6, 1e-6) && near(g.pos(2)[1], 0, 1e-6) && g.pos(2)[2] > 2, JSON.stringify(g.pos(2)));
  check('inactive slot did not move', !g.active(1) && !g.active(3) && g.pos(1)[0] === 0);
  g.removePlayer(2);
  check('removed player is inactive', !g.active(2));

  // deterministic: same inputs, same result
  const run = async () => { const h = await fresh(); for (let i = 0; i < 300; i++) { h.setInput(0, Math.sign(Math.sin(i / 7)), Math.sign(Math.cos(i / 11)), i % 50 < 25 ? 1 : -1); h.step(1 / 60); } return h.pos(0).join(','); };
  check('deterministic', (await run()) === (await run()));

  // advance/tick: the caller owns time; a guest ticks one slot, replays, and is overwritten by the host's state
  g = await fresh(); g.addPlayer(1);
  check('advance reports due steps without moving anyone', g.advance(1 / 30) === 2 && g.pos(0)[1] === 0 && g.ticks === 0);
  g.tickSlot(1, 1, 0, 0); g.tickSlot(1, 1, 0, 0);
  check('tickSlot moves only that slot, by one step each', near(g.pos(1)[1], 2 * 3.2 / 60, 1e-5) && g.pos(0)[1] === 0 && g.ticks === 0, g.pos(1)[1].toFixed(4));
  g.setState(1, 10, 20, 1.5);
  check('setState overwrites a player', g.pos(1).join() === [10, 20, 1.5].join());
  g.setAck(1, 42);
  check('ack is stored per slot', g.ack(1) === 42 && g.ack(0) === 0);
  g.removePlayer(1); g.addPlayer(1);
  check('a new player starts with ack 0 at the spawn point', g.ack(1) === 0 && g.pos(1)[0] === 3);

  // replay is exact: the same inputs from the same state give the same result as the original run
  const A = await fresh(), B = await fresh();
  const inputs = Array.from({ length: 200 }, (_, i) => [Math.sign(Math.sin(i / 5)), Math.sign(Math.cos(i / 9)), i % 40 < 20 ? 1 : -1]);
  for (const i of inputs) A.tickSlot(0, ...i);
  for (const i of inputs.slice(0, 80)) B.tickSlot(0, ...i);
  const mid = B.pos(0);
  B.setState(0, 0, 0, 0);
  for (const i of inputs) B.tickSlot(0, ...i);
  check('replaying all inputs from the start reaches the same state', A.pos(0).join() === B.pos(0).join(), mid.map(v => v.toFixed(2)).join(' '));

  // camera: the viewed player is near the screen centre, in front of the camera, in both views
  const project = (m, x, y, z) => { const v = [0, 1, 2, 3].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]); return [v[0] / v[3], v[1] / v[3], v[2] / v[3], v[3]]; };
  g = await fresh(); g.addPlayer(1);
  for (const view of [0, 1]) {
    const [cx, cy, cz, w] = project(g.frame(1.6, view), g.pos(view)[0], 1.2, g.pos(view)[1]);
    check(`camera of slot ${view} centres its player`, near(cx, 0, 0.01) && cy > -0.5 && cy < 0.5 && cz > -1 && cz < 1 && w > 0, [cx, cy, cz].map(q => q.toFixed(3)).join(' '));
  }

  // fire mode: slower, pitch from look, a shot only while aiming and firing, with a cooldown
  g = await fresh();
  g.setInput(0, 1, 0, 0, 0, 1);
  for (let i = 0; i < 60; i++) g.step(1 / 60);
  check('walking in fire mode is 1.4 m/s', near(g.pos(0)[1], 1.4, 0.05) && g.aim(0) === 1, g.pos(0)[1].toFixed(3));
  g = await fresh(); g.setInput(0, 0, 0, 0, 1, 1);
  for (let i = 0; i < 120; i++) g.step(1 / 60);
  check('look up tilts the aim and clamps at 0.6', near(g.pitch(0), 0.6, 1e-5), g.pitch(0).toFixed(3));
  g.setInput(0, 0, 0, 0, 0, 0); g.tickAll();
  check('leaving fire mode drops the pitch', g.pitch(0) === 0);
  g = await fresh();
  g.setInput(0, 0, 0, 0, 0, 2); g.tickAll();
  check('no shot when not aiming', g.takeShot(0) === null);
  g.setInput(0, 0, 0, 0, 0, 3); g.tickAll();
  const sh = g.takeShot(0);
  check('a shot is a ray along +z from the shoulder camera', sh && near(sh.dir[2], 1, 1e-5) && sh.eye[2] < 0 && near(sh.eye[0], -0.55, 1e-5), JSON.stringify(sh));
  check('the muzzle is ahead of the player', sh && sh.muzzle[2] > 0.5);
  check('the rifle has a cooldown', g.takeShot(0) === null);
  for (let i = 0; i < 9; i++) g.tickAll();
  check('and fires again after it', g.takeShot(0) !== null);
  g.setMode(0, 2); g.setInput(0, 1, 0, 0, 0, 3); g.tickAll();
  check('a knocked down player cannot move, aim or shoot', g.takeShot(0) === null && g.aim(0) === 0 && g.mode(0) === 2);
  g = await fresh(); g.setInput(0, 0, 0, 0, 0, 1);
  for (let i = 0; i < 40; i++) g.tickAll();
  const [ax, , az, aw] = project(g.frame(1.6, 0), 0, 1.45, 40);
  check('shoulder camera aims at the crosshair: far point ahead is near screen centre', near(ax, 0, 0.03) && aw > 0, [ax, az].map(q => q.toFixed(3)).join(' '));
  // stances and jump
  g = await fresh(); g.setInput(0, 1, 0, 0, 0, 8);
  for (let i = 0; i < 60; i++) g.step(1 / 60);
  check('crouched walking is 1.2 m/s', g.stance(0) === 1 && near(g.pos(0)[1], 1.2, 0.05), g.pos(0)[1].toFixed(3));
  g = await fresh(); g.setInput(0, 1, 0, 0, 0, 16);
  for (let i = 0; i < 60; i++) g.step(1 / 60);
  check('prone crawling is 0.7 m/s', g.stance(0) === 2 && near(g.pos(0)[1], 0.7, 0.05), g.pos(0)[1].toFixed(3));
  g = await fresh(); g.setInput(0, 0, 0, 0, 0, 4); g.tickAll();
  check('jump leaves the ground', g.height(0) > 0 && g.vspeed(0) > 0);
  let top = 0; for (let i = 0; i < 80; i++) { g.setInput(0, 0, 0, 0, 0, 0); g.tickAll(); top = Math.max(top, g.height(0)); }
  check('and lands again after a jump of about 0.85 m', g.height(0) === 0 && near(top, 0.84, 0.1), top.toFixed(3));
  g = await fresh(); g.setInput(0, 0, 0, 0, 0, 12); g.tickAll();
  check('crouched players cannot jump', g.height(0) === 0);
  g = await fresh(); g.setInput(0, 0, 0, 0, 0, 16);
  for (let i = 0; i < 60; i++) g.tickAll();
  const [, py] = [0, 0]; 
  const pr = project(g.frame(1.6, 0), 0, 0.45, 0);
  check('the camera still centres a prone player', near(pr[0], 0, 0.02) && pr[3] > 0, pr.map(q => q.toFixed(3)).join(' '));
  console.log(bad ? bad + ' FAILED' : 'all ok');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
