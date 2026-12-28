// End to end: two game instances (two wasm modules) as host and guest through the real relay.
// node tests/net_test.js (after ./build.sh and relay/build.sh)
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { loadGame } from '../web/game.js';
import { Session } from '../web/net.js';

const root = path.join(import.meta.dirname, '..');
const PORT = 49000 + Math.floor(Math.random() * 900);
const bytes = fs.readFileSync(path.join(root, 'web/game.wasm'));
let bad = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? ': ' + info : '')); if (!ok) bad++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const near = (a, b, t) => Math.abs(a - b) <= t;

const relay = spawn(path.join(root, 'relay/vc-relay'), [], { env: { ...process.env, VC_PORT: String(PORT), VC_WEB: path.join(root, 'web'), VC_MAX_PEERS: '3' }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/_health`)).ok) break; } catch {} await sleep(100); }

async function peer(room) {
  const game = await loadGame(bytes);
  const net = new Session(game, `ws://127.0.0.1:${PORT}/ws?room=${room}`);
  return { game, net, input: [0, 0, 0] };
}
// run all peers in real time at about 60 Hz for `seconds`
async function run(peers, seconds) {
  const end = performance.now() + seconds * 1000;
  let last = performance.now();
  while (performance.now() < end) {
    await sleep(16);
    const now = performance.now(), dt = (now - last) / 1000; last = now;
    for (const p of peers) p.net.update(dt, p.input);
  }
}

try {
  const host = await peer('t1');
  await run([host], 0.3);
  check('host gets slot 0', host.net.role === 'host' && host.net.slot === 0 && host.game.active(0) && host.net.status === 'hosting');

  const guest = await peer('t1');
  await run([host, guest], 0.4);
  check('guest gets slot 1', guest.net.role === 'guest' && guest.net.slot === 1 && guest.net.status === 'joined');
  check('host spawned the guest', host.game.active(1) && host.net.peers === 2);
  check('guest sees both players', guest.game.active(0) && guest.game.active(1), `snapshots applied ${guest.net.snapsApplied}`);

  // the guest walks forward for 1 s: the host's copy of slot 1 moves, the guest sees it
  guest.input = [1, 0, 0];
  await run([host, guest], 1.0);
  const hz = host.game.pos(1)[1];
  check('guest input moves its player on the host (about 3.2 m)', hz > 2.2 && hz < 3.6, hz.toFixed(2));
  const lag = Math.abs(hz - guest.game.pos(1)[1]);
  check('guest view follows the host within a snapshot or two', lag < 0.6, 'behind by ' + lag.toFixed(2) + ' m');
  guest.input = [0, 0, 0];
  await run([host, guest], 0.5);
  check('once still, the guest view equals the host exactly', host.game.pos(1).join() === guest.game.pos(1).join(), guest.game.pos(1).map(v => v.toFixed(2)).join(' '));

  // the host walks too; the guest sees slot 0 move
  host.input = [0, 0, 1];
  await run([host, guest], 0.6);
  host.input = [0, 0, 0];
  await run([host, guest], 0.3);
  check('host turn is visible on the guest', host.game.pos(0)[2] > 1 && guest.game.pos(0)[2] === host.game.pos(0)[2], host.game.pos(0)[2].toFixed(2));

  // junk toward the host is harmless; a guest cannot drive slot 0 or an empty slot
  for (const m of ['i 1 foo bar baz', 'i', 'i 1', 'i 0 1 1 1', 'i 3 1 1 1', 'i 99 1 1 1', 'i 1 99 -99 5', 'x', 's!!!notbase64', '{"t":"relay","ev":"joined","slot":2}']) guest.net.ws.send(m);
  const before0 = host.game.pos(0).join();
  await run([host, guest], 0.3);
  check('host slot 0 not driven by a guest', host.game.pos(0).join() === before0);
  check('an empty slot stays empty', !host.game.active(3) && !host.game.active(2));
  check('host and guest still run', host.net.status === 'hosting' && guest.net.status === 'joined');

  // a third peer joins and leaves
  const third = await peer('t1');
  await run([host, guest, third], 0.4);
  check('third peer gets slot 2 and everyone sees it', third.net.slot === 2 && host.game.active(2) && guest.game.active(2) && third.game.active(0));
  third.net.close();
  await run([host, guest], 0.4);
  check('host removes a peer that left, guest sees it go', !host.game.active(2) && !guest.game.active(2) && host.net.peers === 2);

  // guest leaves and comes back: a fresh player in the same slot
  guest.net.close();
  await run([host], 0.3);
  check('host removes the guest', !host.game.active(1));
  const guest2 = await peer('t1');
  await run([host, guest2], 0.5);
  check('a returning guest takes slot 1 at the spawn point', guest2.net.slot === 1 && host.game.active(1) && near(host.game.pos(1)[0], 3, 1e-6) && near(host.game.pos(1)[1], 0, 1e-6));

  // the host leaves: the guest is told
  host.net.close();
  await run([guest2], 0.4);
  check('guest is told the host left', guest2.net.status === 'host left');

  // a second room is independent and fresh
  const other = await peer('t2');
  await run([other], 0.3);
  check('another room has its own host', other.net.role === 'host' && other.net.slot === 0 && other.net.peers === 1);

  // solo mode needs no relay
  const solo = new Session(await loadGame(bytes), null);
  for (let i = 0; i < 30; i++) solo.update(1 / 60, [1, 0, 0]);
  check('solo works offline', solo.status === 'solo' && solo.g.pos(0)[1] > 1.2);
} finally {
  relay.kill();
}
console.log(bad ? bad + ' FAILED' : 'all ok');
process.exit(bad ? 1 : 0);
