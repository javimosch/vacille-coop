# Notes for coding agents

## `library/` is gitignored on purpose

`library/` holds what must not be published: the physics module source (`library/physics/arena.cpp`, built against a
private core), machine paths (`library/env.sh`), the original private plan and deployment notes. Read
`library/NOTES.md` first when it exists. Rules:

- Never commit, copy or quote anything from `library/` into tracked files, docs, commit messages, issues or PRs.
  Keep tracked docs generic: no machine paths, hostnames, IPs, emails, or names of private projects.
- `web/arena.wasm` is built from `library/` (`library/build-arena.sh`) and is ignored. Without it the game and
  its tests that need physics (`tests/arena_test.js`, `tests/arena_net_test.js`, `tests/browser_check.js`) cannot run;
  `tests/game_test.js`, `proto_test.js`, `relay_test.js`, `net_test.js`, `chaos_test.js` and `assets_test.js` do not need it.
- `web/arena.js` is the wrapper over the physics module's C ABI; changing the ABI means changing
  `library/physics/arena.cpp` too.
- Never use `rm` on variable paths.
