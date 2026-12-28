// Host and guest through the real relay over a bad network (100 ms each way, jitter, 5% loss, duplicates):
// node tests/chaos_test.js   (after ./build.sh and relay/build.sh)
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { loadGame } from '../web/game.js';
import { Session } from '../web/net.js';
import { chaos } from './chaos.js';

const root = path.join(import.meta.dirname, '..');
const PORT = 49900 + Math.floor(Math.random() * 90);
const bytes = fs.readFileSync(path.join(root, 'web/game.wasm'));
let bad = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? ': ' + info : '')); if (!ok) bad++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const relay = spawn(path.join(root, 'relay/vc-relay'), [], { env: { ...process.env, VC_PORT: String(PORT), VC_WEB: path.join(root, 'web'), VC_MAX_PEERS: '4' }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/_health`)).ok) break; } catch {} await sleep(100); }

async function peer(room, WS) {
  const game = await loadGame(bytes);
  return { game, net: new Session(game, `ws://127.0.0.1:${PORT}/ws?room=${room}`, WS), input: [0, 0, 0] };
}
async function run(peers, seconds, onFrame) {
  const end = performance.now() + seconds * 1000;
  let last = performance.now();
  while (performance.now() < end) {
    await sleep(16);
    const now = performance.now(), dt = (now - last) / 1000; last = now;
    for (const p of peers) p.net.update(dt, p.input);
    if (onFrame) onFrame(now);
  }
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

async function scenario(label, opts) {
  console.log(`--- ${label}`);
  const WS = opts ? chaos(opts) : undefined;
  const room = 'c' + Math.random().toString(36).slice(2, 8);
  const host = await peer(room, WS);
  await run([host], 0.6);                   // the host is in first (two sockets opened at once may arrive in either order)
  const guest = await peer(room, WS);
  await run([host, guest], 1.2);            // join, first snapshots
  check('joined', host.net.role === 'host' && guest.net.role === 'guest' && host.game.active(1) && guest.net.stats.snapsApplied > 0, `snapshots ${guest.net.stats.snapsApplied}`);

  // 1. the guest's own cube answers at once, long before the host has even heard of the key
  guest.input = [1, 0, 0];
  await run([host, guest], 0.25);
  const lead = guest.game.pos(1)[1] - host.game.pos(1)[1];
  if (opts) check('prediction: own cube moves ahead of the host copy', guest.game.pos(1)[1] > 0.8 && lead > 0.4, `guest ${guest.game.pos(1)[1].toFixed(2)} m, host ${host.game.pos(1)[1].toFixed(2)} m`);
  else check('own cube moves at once', guest.game.pos(1)[1] > 0.8);

  // 2. the host walks while the guest watches: the guest sees steady motion, never a jump
  host.input = [1, 0, 0];
  const seen = []; let prev = null, maxStep = 0, back = 0, lastT = performance.now();
  await run([host, guest], 2.0, now => {
    const p = guest.game.pos(0)[1];
    if (prev !== null) { maxStep = Math.max(maxStep, Math.abs(p - prev)); back = Math.min(back, p - prev); }
    prev = p; seen.push(p);
  });
  check('remote player is smooth (no jump bigger than 0.4 m per frame)', maxStep < 0.4, `largest step ${maxStep.toFixed(3)} m, 5 m/s is 0.083 m per 16 ms frame`);
  check('remote player never steps backward by more than 0.05 m', back > -0.05, back.toFixed(3));
  check('remote player is shown behind the host, not ahead', guest.game.pos(0)[1] <= host.game.pos(0)[1] + 0.01, `host ${host.game.pos(0)[1].toFixed(2)}, shown ${guest.game.pos(0)[1].toFixed(2)}`);

  // 3. everybody stops: both sides agree, to the last bit
  guest.input = [0, 0, 0]; host.input = [0, 0, 0];
  await run([host, guest], 1.8);
  const eg = dist(guest.game.pos(1), host.game.pos(1)), eh = dist(guest.game.pos(0), host.game.pos(0));
  check('own cube converges to the host\'s copy', eg < 1e-3, eg.toExponential(2) + ' m');
  check('remote cube converges to the host', eh < 1e-3, eh.toExponential(2) + ' m');
  check('guest yaw equals host yaw', Math.abs(guest.game.pos(1)[2] - host.game.pos(1)[2]) < 1e-5);
  const st = guest.net.stats;
  console.log(`     guest: ${st.snapsApplied} snapshots applied, ${st.corrections} corrections (largest ${st.maxError.toFixed(2)} m); host: ${host.net.stats.inputsReceived} inputs received, ${host.net.stats.inputsDropped} dropped${WS ? '; network: ' + JSON.stringify(WS.stats) : ''}`);
  return { guest, host, st };
}

try {
  const clean = await scenario('no chaos (baseline)', null);
  check('baseline: almost no corrections', clean.st.corrections <= 3, clean.st.corrections);

  const bad1 = await scenario('100 ms each way, jitter 30, loss 5%, duplicates 2%', { latency: 100, jitter: 30, loss: 0.05, dup: 0.02, seed: 7 });
  check('chaos: corrections stay small (largest < 1.5 m)', bad1.st.maxError < 1.5, bad1.st.maxError.toFixed(2) + ' m');

  const worse = await scenario('200 ms each way, jitter 80, loss 15%, duplicates 5%', { latency: 200, jitter: 80, loss: 0.15, dup: 0.05, seed: 11 });
  check('worse network: corrections stay bounded (< 3 m)', worse.st.maxError < 3, worse.st.maxError.toFixed(2) + ' m');

  // a guest cannot pose as the host to another guest
  console.log('--- spoofing');
  const room = 'sp' + Math.random().toString(36).slice(2, 7);
  const h = await peer(room);
  await run([h], 0.3);
  const g1 = await peer(room);
  await run([h, g1], 0.3);
  const g2 = await peer(room);
  await run([h, g1, g2], 1.0);
  const { encodeSnapshot } = await import('../web/net.js');
  const before = g1.game.pos(0).join();
  const fake = encodeSnapshot(h.game.ticks + 1000, [{ slot: 0, x: 999, z: 999, yaw: 0, ack: 0 }, { slot: 1, x: 999, z: 999, yaw: 0, ack: 0 }]);
  let bin = ''; for (const b of fake) bin += String.fromCharCode(b);
  g2.net.ws.send('s' + btoa(bin));
  await run([h, g1, g2], 0.5);
  check('a guest\'s fake snapshot is ignored by the other guest', g1.game.pos(0).join() === before && g1.game.pos(1)[0] < 100, g1.game.pos(1).join());
  g2.net.ws.send('i' + (g2.net.seq + 1) + ' ' + 'J'.repeat(30));
  await run([h, g1, g2], 0.4);
  check('a guest\'s inputs drive only its own slot', h.game.pos(1).join() === '3,0,0' && h.game.pos(0).join() === '0,0,0', JSON.stringify([h.game.pos(0), h.game.pos(1), h.game.pos(2)].map(p => p.map(v => +v.toFixed(2)))));
} finally {
  relay.kill();
}
console.log(bad ? bad + ' FAILED' : 'all ok');
process.exit(bad ? 1 : 0);
