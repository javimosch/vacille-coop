# History before the reset (2026-12-19 to 2026-12-21)

The repository's git history was reset to publish it without private details. These are the useful commit messages
from before, oldest first.

- **Plan.** The spike plan: machin owns the sim, a thin JS host owns WebGL2 and the socket, host-authoritative netcode,
  a relay, techniques from coop-anything.
- **Step 1.** A machin wasm fixed step and a WebGL2 host draw a third-person cube. Headless checks cover the fixed step,
  movement axes, determinism and the camera.
- **Step 2.** Relay, host and guest sessions, sim and network in a worker. The relay is one machin binary (files plus
  WebSocket rooms). The host (slot 0) runs the sim; guests send inputs and get snapshots. A hidden tab stops animation
  frames, so the game runs in a worker. A peer message starting with `{` is dropped so none can pass for the relay.
  Tests: relay, game, two instances through the relay, two real Chrome tabs.
- **Relay host option.** The relay binds a configurable host (`VC_HOST`, loopback by default).
- **Step 3.** Guest prediction and replay, interpolation, the relay stamps the sender slot. Inputs are numbered, sent
  redundantly and taken in order by the host; snapshots carry each guest's last used input. The relay prefixes every
  forwarded message with the sender's slot. The chaos test wraps the client socket with latency, jitter, loss and
  duplicates (and a worse network); wire formats have their own tests.
- **Fire mode and the physics module.** Aim, pitch, shot ray and a shoulder camera in the game core; the physics
  module for characters, props and hit tests.
- **Assets.** Low poly soldier (SKN2, 408 triangles, 6 clips), bottle, crate, rifle, ground; 256 px textures; build
  script, preview and test.
- **Arena wrapper and test.** A typed wrapper and a headless test with the real soldier. A skinned vertex is 52 bytes
  (the brief said 48): check the field list, not the stated size.
- **Net with physics.** Aim and fire inputs, richer snapshots, physics bodies and props streamed to guests, tracers,
  an end-to-end test with the physics module.
- **Humanoids in the page.** GPU-skinned soldier, fire mode (F or right mouse), shoulder camera, crosshair, rifle,
  bottles, tracers; the relay serves `data/`. Static meshes need a default value for the integer joints attribute or
  Chrome refuses the draw.
- **Mouse look, stances.** Mouse look, A/D fixed, jump, crouch, prone; analog turn and look on the wire (1/16 steps);
  walking backwards; a side debug camera (`?side`) for judging poses.
- **Procedural locomotion (replaced).** A hand-written, speed-scaled walk/run cycle with arm swing and hip twist. Better
  than the first clips but it bypassed the animation tool; replaced by the next two entries.
- **Clips from elan.** Prone, crawl, crouch, planted walk and run, jump and strafe made with elan; `clips.json`;
  findings written up in `ELAN_FINDINGS.md`.
- **Animation driven by elan clips.** Idle, walk, run, strafe, crouch, prone, crawl and jump phases blended by speed,
  direction and stance; speeds retuned to the clips.
