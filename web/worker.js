// The game runs here, not on the page: a hidden tab stops its animation frames, and with the host in it the
// whole game would freeze. A worker keeps ticking. The page only reads the keys and draws what this posts.
import { loadGame, SLOTS } from './game.js';
import { loadArena } from './arena.js';
import { Session } from './net.js';

let game = null, arena = null, net = null, input = [0, 0, 0, 0, 0], aspect = 1.6, last = 0, lastPost = 0;

onmessage = async e => {
  const m = e.data;
  if (m.t === 'start') {
    const get = async f => new Uint8Array(await (await fetch(f)).arrayBuffer());
    game = await loadGame(await get('game.wasm'));
    arena = await loadArena(await get('arena.wasm'), await get('data/soldier.skin'));
    net = new Session(game, m.url, globalThis.WebSocket, arena);
    last = performance.now();
    setInterval(loop, 8);
  } else if (m.t === 'input') { input = m.input; aspect = m.aspect; }
};

function loop() {
  const now = performance.now(), dt = (now - last) / 1000; last = now;
  net.update(dt, input);
  if (now - lastPost < 15) return;
  lastPost = now;
  const vp = game.frame(aspect, net.viewSlot).slice();
  const nb = arena.nbones, bones = new Float32Array(SLOTS * nb * 16);
  const active = [], pos = [], aim = [], pitch = [], hands = [], chests = [];
  for (let s = 0; s < SLOTS; s++) {
    const a = game.active(s);
    active.push(a); pos.push(game.pos(s)); aim.push(game.aim(s)); pitch.push(game.pitch(s));
    const xf = a ? arena.xf(s) : null; hands.push(xf ? [xf[13 * 7], xf[13 * 7 + 1], xf[13 * 7 + 2]] : [0, 0, 0]); chests.push(xf ? [xf[2 * 7], xf[2 * 7 + 1], xf[2 * 7 + 2]] : [0, 0, 0]);
    if (a) bones.set(arena.bones(s), s * nb * 16);
  }
  const props = arena.props().slice();
  postMessage({ t: 'frame', vp, bones, props, active, pos, aim, pitch, hands, chests, modes: net.modes.slice(), health: net.health.slice(), shots: net.drainShots(),
    status: net.status, role: net.role, slot: net.slot, peers: net.peers, ticks: game.ticks, stats: net.stats }, [vp.buffer, bones.buffer, props.buffer]);
}
