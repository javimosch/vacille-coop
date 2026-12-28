// Pure checks of the wire formats in web/net.js: node tests/proto_test.js
import { encodeInput, decodeInput, encodeSnapshot, decodeSnapshot } from '../web/net.js';
let bad = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? ': ' + info : '')); if (!ok) bad++; };

// inputs: four chars, all fields round trip
import { quantize } from '../web/net.js';
let all = true;
for (const f of [-1, 0, 1]) for (const sd of [-1, 0, 1]) for (const t of [-1, -0.5, 0, 0.0625, 1]) for (const l of [-1, 0, 0.75]) for (const fl of [0, 1, 3, 4, 8, 16, 31]) {
  const c = encodeInput(f, sd, t, l, fl), d = decodeInput(c);
  all = all && c.length === 4 && /^[0-8][0-O][0-P][0-P]$/.test(c) && d && d[0] === f && d[1] === sd && d[2] === quantize(t) && d[3] === quantize(l) && d[4] === fl;
}
check('inputs round trip, each in its alphabet', all);
check('forward/side beyond 1 are clamped by sign, turn by value', encodeInput(5, -9, 0) === encodeInput(1, -1, 0) && quantize(9) === 1 && quantize(-9) === -1);
check('turn is in 1/16 steps', quantize(0.03) === 0 && quantize(0.05) === 0.0625);
check('bad chars are refused', decodeInput('9000') === null && decodeInput('0P00') === null && decodeInput('00Q0') === null && decodeInput('000') === null && decodeInput('0000') !== null);

// snapshots
const players = [{ slot: 0, x: 1.5, z: -2.25, yaw: 0.5, ack: 0, mode: 0, health: 100, aim: 1, pitch: 0.25, stance: 1, y: 0.5, vy: -1.5 }, { slot: 2, x: 100.125, z: 7, yaw: -3, ack: 123456, mode: 3, health: 0, aim: 0, pitch: -0.6, stance: 2, y: 0, vy: 0 }];
const u = encodeSnapshot(777, players);
check('size = 5 + 30 per player', u.length === 5 + 2 * 30);
const d = decodeSnapshot(u);
check('snapshot round trip', d && d.tick === 777 && d.players.length === 2 && d.players.every((p, i) => p.slot === players[i].slot && p.x === players[i].x && p.z === players[i].z && Math.abs(p.yaw - players[i].yaw) < 1e-6 && p.ack === players[i].ack));
check('mode, health, aim and pitch round trip', d.players.every((p, i) => p.mode === players[i].mode && p.health === players[i].health && p.aim === players[i].aim && Math.abs(p.pitch - players[i].pitch) < 0.006));
check('stance, height and vertical speed round trip', d.players.every((p, i) => p.stance === players[i].stance && p.y === players[i].y && p.vy === players[i].vy));
check('a mode beyond 3 is refused', decodeSnapshot(encodeSnapshot(1, [{ ...players[0], mode: 9 }])) === null);
check('empty snapshot is fine', decodeSnapshot(encodeSnapshot(1, [])).players.length === 0);
check('short, long and truncated snapshots are refused', decodeSnapshot(new Uint8Array(3)) === null && decodeSnapshot(new Uint8Array([...u, 0])) === null && decodeSnapshot(u.slice(0, u.length - 1)) === null);
const dup = encodeSnapshot(1, [players[0], { ...players[0] }]);
check('the same slot twice is refused', decodeSnapshot(dup) === null);
const big = encodeSnapshot(1, [{ ...players[0], slot: 9 }]);
check('a slot out of range is refused', decodeSnapshot(big) === null);
const nan = encodeSnapshot(1, [{ ...players[0], x: NaN }]);
check('NaN position is refused', decodeSnapshot(nan) === null);
const five = new Uint8Array(5 + 5 * 17); five[4] = 5;
check('more players than slots is refused', decodeSnapshot(five) === null);
check('tick wraps as u32', decodeSnapshot(encodeSnapshot(2 ** 32 + 5, [])).tick === 5);
console.log(bad ? bad + ' FAILED' : 'all ok');
process.exit(bad ? 1 : 0);
