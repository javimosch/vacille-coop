// End to end with the physics: host and guest, each with its own game and arena instance, through the real relay.
// The host shoots a bottle and the guest; the guest must see the bottle fly and itself go down.
// node tests/arena_net_test.js (after ./build.sh, ./build-arena.sh and relay/build.sh)
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { loadGame } from '../web/game.js';
import { loadArena, MODE } from '../web/arena.js';
import { Session } from '../web/net.js';

const root = path.join(import.meta.dirname, '..');
const PORT = 49000 + Math.floor(Math.random() * 900);
const gameBytes = fs.readFileSync(path.join(root, 'web/game.wasm'));
const arenaBytes = fs.readFileSync(path.join(root, 'web/arena.wasm'));
const skin = fs.readFileSync(path.join(root, 'web/data/soldier.skin'));
let bad = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? ': ' + info : '')); if (!ok) bad++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const relay = spawn(path.join(root, 'relay/vc-relay'), [], { env: { ...process.env, VC_PORT: String(PORT), VC_WEB: path.join(root, 'web'), VC_MAX_PEERS: '3' }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/_health`)).ok) break; } catch {} await sleep(100); }

async function peer(room) {
  const game = await loadGame(gameBytes), arena = await loadArena(arenaBytes, skin);
  return { game, arena, net: new Session(game, `ws://127.0.0.1:${PORT}/ws?room=${room}`, globalThis.WebSocket, arena), input: [0, 0, 0, 0, 0] };
}
async function run(peers, seconds, each) {
  const end = performance.now() + seconds * 1000;
  let last = performance.now();
  while (performance.now() < end) {
    await sleep(16);
    const now = performance.now(), dt = (now - last) / 1000; last = now;
    if (each) each();
    for (const p of peers) p.net.update(dt, p.input);
  }
}
try {
  const host = await peer('a1');
  await run([host], 0.3);
  const guest = await peer('a1');
  await run([host, guest], 0.6);
  check('both joined, both have the bottles', guest.net.slot === 1 && host.arena.propCount === 4 && guest.arena.propCount === 4);

  // host in fire mode, straight ahead along its shoulder line: the first bottle is on the ray
  const bz0 = host.arena.props()[2];
  host.input = [0, 0, 0, -0.33, 1];                // look down a little: the bottles stand on the ground
  await run([host, guest], 0.14);
  host.input = [0, 0, 0, 0, 3];
  await run([host, guest], 0.25);
  host.input = [0, 0, 0, 0, 1];
  await run([host, guest], 1.2);
  const hb = host.arena.props(), gb = guest.arena.props();
  check('the shot moved the first bottle on the host', Math.abs(hb[2] - bz0) > 0.3 || Math.abs(hb[0] + 0.55) > 0.3, `z ${bz0} -> ${hb[2].toFixed(2)}`);
  check('the guest sees the bottle where the host has it (a physics body streamed)', Math.hypot(gb[0] - hb[0], gb[2] - hb[2]) < 1.5, `host ${hb[0].toFixed(2)},${hb[2].toFixed(2)} guest ${gb[0].toFixed(2)},${gb[2].toFixed(2)}`);
  check('the guest got a tracer', guest.net.drainShots().length >= 1);
  check('the host recorded tracers', host.net.drainShots().length >= 1);

  // the guest steps into the host's line of fire; the host fires
  host.input = [0, 0, 0, 0, 1];
  await run([host, guest], 0.1);
  await run([host, guest], 3, () => { guest.input = [0, guest.game.pos(1)[0] > -0.5 ? 1 : 0, 0, 0, 0]; });
  host.input = [0, 0, 0, 0, 3];
  await run([host, guest], 0.3);
  host.input = [0, 0, 0, 0, 1];
  await run([host, guest], 0.5);
  check('the host physics took the guest over', host.arena.mode(1) !== MODE.KIN, 'mode ' + host.arena.mode(1) + ' hp ' + host.arena.health(1).toFixed(0) + ' x ' + host.game.pos(1)[0].toFixed(2));
  check('the guest knows it is down and hurt', guest.net.modes[1] !== MODE.KIN && guest.net.health[1] < 100, 'mode ' + guest.net.modes[1] + ' hp ' + guest.net.health[1]);
  check('the guest sees the host-side bones (finite, near the body)', Array.from(guest.arena.bones(1)).every(Number.isFinite) && Math.abs(guest.arena.xf(1)[0] - host.arena.xf(1)[0]) < 1.5, Array.from(guest.arena.xf(1).slice(0, 3)).map(v => v.toFixed(2)).join(' ') + ' vs ' + Array.from(host.arena.xf(1).slice(0, 3)).map(v => v.toFixed(2)).join(' '));
  host.input = [0, 0, 0, 0, 0];
  await run([host, guest], 9);
  check('and he gets up again on both', host.arena.mode(1) === MODE.KIN && guest.net.modes[1] === MODE.KIN, host.arena.mode(1) + ' ' + guest.net.modes[1]);
  check('the guest and host agree on where he is', Math.hypot(host.game.pos(1)[0] - guest.game.pos(1)[0], host.game.pos(1)[1] - guest.game.pos(1)[1]) < 0.3, host.game.pos(1).map(v => v.toFixed(2)).join(' ') + ' vs ' + guest.game.pos(1).map(v => v.toFixed(2)).join(' '));
} finally {
  relay.kill();
}
console.log(bad ? bad + ' FAILED' : 'all ok');
process.exit(bad ? 1 : 0);
