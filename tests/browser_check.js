// Two real Chrome tabs on one room: the guest holds W, the host sees it move. Writes screenshots to a directory.
// node tests/browser_check.js [outdir]   (needs google-chrome; builds first: ./build.sh && relay/build.sh)
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';

const root = path.join(import.meta.dirname, '..');
const out = process.argv[2] || '/tmp/vc-shot';
fs.mkdirSync(out, { recursive: true });
const PORT = 47000 + Math.floor(Math.random() * 900), DBG = 9300 + Math.floor(Math.random() * 500);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const procs = [];
const relay = spawn(path.join(root, 'relay/vc-relay'), [], { env: { ...process.env, VC_PORT: String(PORT), VC_WEB: path.join(root, 'web') }, stdio: 'ignore' }); procs.push(relay);
const profile = fs.mkdtempSync('/tmp/vc-chrome-');
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' }); procs.push(chrome);
let bad = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info !== undefined ? ': ' + info : '')); if (!ok) bad++; };

async function cdp(url) {
  const t = await (await fetch(`http://127.0.0.1:${DBG}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  let id = 0; const pending = new Map(), errors = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value).join(' ')); };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 450, deviceScaleFactor: 1, mobile: false });
  const evalJS = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
  const key = (type, code, k, vk) => send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk });
  const shot = async f => fs.writeFileSync(f, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  return { evalJS, key, shot, errors, send };
}

try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${DBG}/json/version`)).ok) break; } catch {} await sleep(100); }
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/_health`)).ok) break; } catch {} await sleep(100); }
  const url = `http://127.0.0.1:${PORT}/?room=bc1`;
  const A = await cdp(url);                 // opens first: the host
  await sleep(1500);
  const B = await cdp(url);                 // the guest
  await sleep(2000);
  const st = JSON.stringify;
  const sa = await A.evalJS('JSON.stringify({s:__state.status,r:__state.role,slot:__state.slot,p:__state.peers})');
  const sb = await B.evalJS('JSON.stringify({s:__state.status,r:__state.role,slot:__state.slot,p:__state.peers})');
  console.log('host ', sa, '\nguest', sb); if (!sa) console.log('page errors:', A.errors, B.errors);
  check('first tab hosts', JSON.parse(sa).r === 'host' && JSON.parse(sa).p === 2);
  check('second tab joins as slot 1', JSON.parse(sb).r === 'guest' && JSON.parse(sb).slot === 1);

  const t0 = await A.evalJS('__state.ticks'); await sleep(1000); const t1 = await A.evalJS('__state.ticks');
  console.log('host ticks in 1 s, both tabs open, B front:', t1 - t0, ' visibility A/B:', await A.evalJS('document.visibilityState'), await B.evalJS('document.visibilityState'));
  await B.send('Page.bringToFront');
  await B.key('rawKeyDown', 'KeyW', 'w', 87);
  await sleep(1500);
  await B.key('keyUp', 'KeyW', 'w', 87);
  await sleep(700);
  const ha = JSON.parse(await A.evalJS('JSON.stringify(__state.pos[1])'));
  const gb = JSON.parse(await B.evalJS('JSON.stringify(__state.pos[1])'));
  console.log('slot 1 on host', ha, ' on guest', gb);
  check('guest W key moved its cube on the host', ha[1] > 3, ha[1].toFixed(2) + ' m south');
  check('guest sees the same position', Math.abs(ha[1] - gb[1]) < 0.05 && Math.abs(ha[0] - gb[0]) < 0.05);
  await A.shot(path.join(out, 'host.png')); await B.shot(path.join(out, 'guest.png'));
  // fire mode on the host: F, look down a little, hold fire; a bottle flies, on both tabs
  await A.send('Page.bringToFront');
  const b0 = JSON.parse(await A.evalJS('JSON.stringify(Array.from(__state.props.slice(0, 7)))'));
  await A.key('rawKeyDown', 'KeyF', 'f', 70); await A.key('keyUp', 'KeyF', 'f', 70);
  await sleep(600);
  await A.shot(path.join(out, 'fire_mode.png'));
  check('F enters fire mode (shoulder camera, aim flag)', await A.evalJS('__state.aim[0] === 1'));
  await A.key('rawKeyDown', 'ArrowDown', 'ArrowDown', 40); await sleep(140); await A.key('keyUp', 'ArrowDown', 'ArrowDown', 40);
  // aiming by key taps in a headless browser is only so exact: up to 4 tries
  for (let attempt = 0; attempt < 4; attempt++) {
    // tune the aim onto the bottle (pitch about -0.14 rad) with short ArrowUp / ArrowDown holds (0.94 rad/s each), then fire
    for (let i = 0; i < 4; i++) {
      const p = await A.evalJS('__state.pitch[0]'), err = -0.14 + [0, 0.012, -0.012, 0.024][attempt] - p;
      if (Math.abs(err) < 0.006) break;
      const k = err < 0 ? 'ArrowDown' : 'ArrowUp', vk = err < 0 ? 40 : 38;
      await A.key('rawKeyDown', k, k, vk); await sleep(Math.max(Math.abs(err) / 0.94 * 1000 - 25, 10)); await A.key('keyUp', k, k, vk);
      await sleep(120);
    }
    await A.key('rawKeyDown', 'Enter', 'Enter', 13); await sleep(250); await A.key('keyUp', 'Enter', 'Enter', 13);
    await sleep(500);
    const bn = JSON.parse(await A.evalJS('JSON.stringify(Array.from(__state.props.slice(0, 7)))'));
    if (Math.hypot(bn[0] - b0[0], bn[2] - b0[2]) > 0.3) break;
  }
  await sleep(300);
  await A.shot(path.join(out, 'fire_shot.png'));
  await sleep(700);
  const b1 = JSON.parse(await A.evalJS('JSON.stringify(Array.from(__state.props.slice(0, 7)))'));
  const g1 = JSON.parse(await B.evalJS('JSON.stringify(Array.from(__state.props.slice(0, 7)))'));
  check('the shot moved the first bottle on the host', Math.hypot(b1[0] - b0[0], b1[2] - b0[2]) > 0.3, b0.slice(0, 3).map(v => v.toFixed(2)) + ' -> ' + b1.slice(0, 3).map(v => v.toFixed(2)));
  check('the guest tab sees the bottle where the host has it', Math.hypot(b1[0] - g1[0], b1[2] - g1[2]) < 0.8, g1.slice(0, 3).map(v => v.toFixed(2)).join(' '));
  await B.shot(path.join(out, 'guest_after.png'));
  check('no page errors', A.errors.length + B.errors.length === 0, st([...A.errors, ...B.errors]).slice(0, 300));
} finally {
  for (const p of procs) p.kill();
  await sleep(500);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}
console.log(bad ? bad + ' FAILED' : 'all ok');
process.exit(bad ? 1 : 0);
