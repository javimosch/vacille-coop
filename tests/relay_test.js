// Headless checks of relay/vc-relay with real WebSocket clients: node tests/relay_test.js (after relay/build.sh and ./build.sh)
import { spawn } from 'child_process';
import path from 'path';
const root = path.join(import.meta.dirname, '..');
const PORT = 48000 + Math.floor(Math.random() * 1000);
let bad = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? ': ' + info : '')); if (!ok) bad++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client(room) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?room=${room}`);
    const q = [], waiters = [];
    const c = {
      ws, q, closed: false,
      next: (ms = 1500) => new Promise(res => {
        if (q.length) return res(q.shift());
        const t = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); res(null); }, ms);
        const w = m => { clearTimeout(t); res(m); };
        waiters.push(w);
      }),
      send: s => ws.send(s),
    };
    ws.onmessage = e => { const w = waiters.shift(); if (w) w(e.data); else q.push(e.data); };
    ws.onclose = () => { c.closed = true; };
    ws.onopen = () => resolve(c);
    ws.onerror = () => reject(new Error('connect failed'));
  });
}
const json = s => { try { return JSON.parse(s); } catch { return null; } };

async function run(maxPeers) {
  const p = spawn(path.join(root, 'relay/vc-relay'), [], { env: { ...process.env, VC_PORT: String(PORT), VC_WEB: path.join(root, 'web'), VC_MAX_PEERS: String(maxPeers) }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/_health`)).ok) break; } catch {} await sleep(100); }
  return p;
}

(async () => {
  let relay = await run(2);
  const base = `http://127.0.0.1:${PORT}`;
  try {
    // files
    let r = await fetch(base + '/_health');
    check('health', r.ok && (await r.json()).ok === true);
    r = await fetch(base + '/');
    check('index served as html', r.ok && (r.headers.get('content-type') || '').startsWith('text/html'));
    r = await fetch(base + '/game.wasm');
    const wasm = new Uint8Array(await r.arrayBuffer());
    check('wasm served whole, with its type', r.ok && r.headers.get('content-type') === 'application/wasm' && wasm[0] === 0 && wasm[1] === 0x61 && wasm[2] === 0x73 && wasm[3] === 0x6d, wasm.length + ' bytes');
    for (const bad of ['/../relay/relay.src', '/%2e%2e/relay/relay.src', '/.git/config', '/relay.src', '/nothing.js', '//etc/passwd'])
      check('refuses ' + bad, (await fetch(base + bad)).status === 404);

    // room code rules
    for (const code of ['', 'UPPER', 'a b', 'x'.repeat(33)]) {
      let refused = false; try { await client(encodeURIComponent(code)); } catch { refused = true; }
      check('refuses room code ' + JSON.stringify(code.slice(0, 8)), refused);
    }

    // two peers: roles, forwarding, no echo
    const a = await client('r1');
    const ha = json(await a.next());
    check('first peer is host, slot 0', ha && ha.t === 'relay' && ha.ev === 'hello' && ha.slot === 0 && ha.role === 'host' && ha.peers === 1, JSON.stringify(ha));
    const b = await client('r1');
    const hb = json(await b.next());
    check('second peer is guest, slot 1', hb && hb.ev === 'hello' && hb.slot === 1 && hb.role === 'guest' && hb.peers === 2, JSON.stringify(hb));
    const ja = json(await a.next());
    check('host is told about the guest', ja && ja.ev === 'joined' && ja.slot === 1 && ja.peers === 2, JSON.stringify(ja));
    a.send('snap 1');
    check('guest gets the host message stamped with slot 0', (await b.next()) === '0:snap 1');
    check('sender is not echoed', (await a.next(300)) === null);
    b.send('input 1,0,0');
    check('host gets the guest message stamped with slot 1', (await a.next()) === '1:input 1,0,0');

    // a message that already looks stamped gets the true stamp in front, so it cannot lie about its sender
    b.send('0:pretend');
    check('a spoofed stamp is stamped again', (await a.next()) === '1:0:pretend');

    // a peer cannot pass for the relay
    a.send('{"t":"relay","ev":"joined","slot":2}');
    check('a peer message starting with { is dropped', (await b.next(300)) === null);

    // rooms are isolated
    const o = await client('r2'); await o.next();
    a.send('for r1 only');
    check('other room hears nothing', (await o.next(300)) === null);

    // capacity (VC_MAX_PEERS=2)
    const f = await client('r1');
    const full = json(await f.next());
    check('third peer is refused as full', full && full.ev === 'full', JSON.stringify(full));
    f.ws.close();

    // a peer leaves: the other is told, the slot is free again
    b.ws.close();
    const left = json(await a.next());
    check('host told the guest left', left && left.ev === 'left' && left.slot === 1 && left.peers === 1, JSON.stringify(left));
    const b2 = await client('r1');
    const hb2 = json(await b2.next());
    check('freed slot is reused', hb2 && hb2.slot === 1, JSON.stringify(hb2));
    await a.next();   // joined

    // a message over the limit drops that sender, not the relay
    b2.send('x'.repeat(20000));
    await sleep(400);
    check('oversized message drops its sender', b2.closed);
    const lf = json(await a.next());
    check('host told about the drop', lf && lf.ev === 'left', JSON.stringify(lf));
    check('relay still up', (await fetch(base + '/_health')).ok);

    // many small messages in order
    const c2 = await client('r1'); await c2.next(); await a.next();
    for (let i = 0; i < 500; i++) a.send('m' + i);
    let ordered = true, got = 0;
    for (let i = 0; i < 500; i++) { const m = await c2.next(); if (m !== '0:m' + i) { ordered = false; break; } got++; }
    check('500 messages arrive in order', ordered && got === 500, got);

    // a host that vanishes: the room is empty and reusable
    a.ws.close(); c2.ws.close(); o.ws.close();
    await sleep(300);
    const again = await client('r1');
    const h = json(await again.next());
    check('empty room starts over with a host', h && h.slot === 0 && h.peers === 1, JSON.stringify(h));
    again.ws.close();
  } finally {
    relay.kill();
  }
  console.log(bad ? bad + ' FAILED' : 'all ok');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
