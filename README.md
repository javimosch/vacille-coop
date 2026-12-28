# vacille-coop

A spike experiment: a third-person, CS-like coop shooter in the browser, written in [machin](https://machin-technologies.intrane.fr/) (wasm) with a
thin JS/WebGL2 host, built to try physics-driven hit reactions on animated humanoids in a real game, and to dogfood
the asset and animation tools (forma, ossature, elan, texgen) while doing it. It is parked, not a product.

What exists: two browser tabs on one relay (host authority, guest prediction and interpolation), a GPU-skinned low poly
soldier, fire mode with a shoulder camera, jump, crouch and prone, bottles to shoot, animation from elan clips.
Not done: bots, rounds, deployment. See [docs/PLAN.md](docs/PLAN.md), [docs/ASSETS.md](docs/ASSETS.md) and
[docs/ELAN_FINDINGS.md](docs/ELAN_FINDINGS.md) (what the tools lacked), [docs/RELAY-VS-MACHIN-ROOMS.md](docs/RELAY-VS-MACHIN-ROOMS.md) (the relay compared with machin-rooms), and
[docs/pre-git-history.md](docs/pre-git-history.md) (the commit messages before this history was reset).

The physics module (characters' bodies, props, hit tests) is not in this repository; see `AGENTS.md`. Without it
the page cannot run as it is. The network, sim and relay parts work and are tested on their own.

## Build and run

    ./build.sh                 # src/game.src -> web/game.wasm (needs machin and zig)
    relay/build.sh             # relay/relay.src -> relay/vc-relay (needs machin and a C compiler)
    ./run.sh                   # the relay serves web/: open the printed address in two tabs
    tools/assets.sh            # regenerate web/data (needs the asset tools, see docs/ASSETS.md)

## Controls

WASD move, mouse or Q/E turn (click the view to capture the mouse), F or right mouse: fire mode, Enter or left click
fires, Space jumps, C crouches (hold C: prone), arrows look up and down in fire mode.

## Tests

    node tests/game_test.js     # the sim
    node tests/proto_test.js    # wire formats
    node tests/relay_test.js    # the relay with real WebSocket clients
    node tests/net_test.js      # host and guest through the relay
    node tests/chaos_test.js    # the same over a bad network
    node tests/assets_test.js   # asset files and clips
    # with the physics module built: tests/arena_test.js, tests/arena_net_test.js, tests/browser_check.js [outdir]

## Licence

MIT, see [LICENSE](LICENSE). The generated assets are ours; the tools that made them have their own licences, see `docs/ASSETS.md`.
