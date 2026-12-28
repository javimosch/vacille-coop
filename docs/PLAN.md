# vacille-coop: spike plan

A spike, parked. The goal: a third-person, CS-like coop shooter in the browser, written in machin (wasm) with a thin
JS/WebGL2 host, to try physics-driven hit reactions on animated humanoids in a real game, and to dogfood the asset and
animation tools along the way. V1 was two browser tabs on one relay.

## Decisions

| Topic | Decision |
|---|---|
| Language | machin owns the sim (fixed 60 Hz step, movement, camera, fire mode). A thin JS host owns WebGL2, input, the WebSocket. |
| Physics | A second wasm module (C++, engine-free reaction core plus Jolt) owns the characters' bodies, props and hit tests. It is not part of this repository (see `AGENTS.md`). |
| Relay | One machin binary: serves `web/` and WebSocket rooms (`/ws?room=CODE`); forwards text, stamps the sender slot, no game logic. |
| Netcode | Host authority. Slot 0 simulates everything. Guests send numbered inputs, predict themselves, replay after each snapshot, and interpolate others. |
| Sim and net | In a Web Worker, because a hidden tab stops animation frames. |
| Assets | Low poly (soldier 408 triangles), 256x256 textures, made with our own tools: see `docs/ASSETS.md`, `docs/ELAN_FINDINGS.md`. |

## Techniques borrowed from coop-anything

Host authority, single owner per entity, chaos testing between real clients, bots as real clients, headless
checks for every step.

## Steps

1. One tab: wasm fixed step, WebGL2 cube, third-person camera. Done.
2. Relay, host and guest sessions, worker. Done (local).
3. Guest prediction and replay, interpolation, sender-stamped slots, chaos test. Done (local).
4. Humanoids: skinned soldier on the GPU, fire mode with a shoulder camera, rifle ray, bottles to shoot, tracers,
   knock-down and get-up through the physics module, its body transforms and props streamed to guests. Done (local).
5. Input and stances: mouse look, jump, crouch, prone. Done.
6. Animation from elan clips (idle, walk, run, strafe, crouch, prone, crawl, jump). Done; quality mixed, see findings.
7. Not done: bot as a peer, bot waves, round loop, deployment.

## Findings

- A hidden tab stops its animation frames (0 host ticks/s); a worker keeps 60/s.
- A peer could pass for the relay; the relay drops peer messages starting with `{` and stamps `<slot>:` on the rest.
- Snapshots are base64 over text frames. Fine at this scale; many characters' bone transforms want binary frames.
- Corrections after a snapshot are hard. Measured: baseline 0 of 105 snapshots; 100 ms / 5% loss: 2 of 80 (0.08 m);
  200 ms / 15% loss: 16 of 53 (up to 0.83 m). Smooth them once players collide.
- The chaos wrapper models loss and reordering a real WebSocket (TCP) lacks; real trouble is delay and stalls.
- elan, ossature and the asset packer gaps are in `docs/ELAN_FINDINGS.md`.

## Open

- Smoothing of corrections; binary frames; a bot; a multi-character physics variant tested at scale.
