# The relay compared with machin-rooms

`relay/relay.src` was written as a variant of machin-rooms' hub (`src/rooms.src`). This note is the diff in ideas, for
anyone deciding whether the relay should be a change to machin-rooms, a use of it, or stay a copy.

## Same

- Both build on machin's embedded `machweb` and `ws` framework modules (`machin encode framework/... ` resolves them from
  the binary); nothing is vendored.
- Same hub pattern: one goroutine owns the room registry, join/leave/say arrive over a channel, each subscriber has its
  own unbounded delivery channel, so the hub never blocks. Each connection has a reader (the `ws` handler) and a writer
  goroutine. The hub hands its state to a fresh goroutine now and then so memory is freed.

## Different (what the relay adds)

| | machin-rooms | relay |
|---|---|---|
| Purpose | team chat with names | game relay, no game logic |
| Identity | a name in the query | a slot: the first joiner in a room is slot 0 and the host; free slots are reused |
| Capacity | none | peers per room (`VC_MAX_PEERS`, default 4); a full room is told so |
| Fan-out | to everyone, sender included | to the other peers only |
| Message shape | JSON frames (`msg`, `sys`) | text passed through, prefixed `<sender slot>:` by the relay |
| Impersonation | not a concern | a peer message starting with `{` is dropped; only the relay speaks JSON |
| Relay events | `sys` join/leave with a count | `{"t":"relay","ev":"hello\|joined\|left\|full",...}` with slot, role, peers |
| Files | one embedded page | serves a directory (`VC_WEB`, plus `data/`), known content types only |
| Config | port | host, port, web dir, max peers (env) |

## What the relay does not have (open points)

- **Gate:** the room code is the only gate. It keeps rooms apart; it does not authenticate anyone. Add an Origin check
  at least before exposing it.
- **Host leaving:** guests are told `ev: left, slot 0` and the session ends; there is no host migration.
- **Late join:** the relay is indifferent. The game handles it: the host adds the guest and its snapshots carry full
  state. A lockstep game would need an explicit snapshot for the newcomer.
- **Text only:** binary payloads travel as base64. Fine for small state; many bone transforms want binary frames.
- **File serving** and **relaying** are in one binary and one handler; they should be separable.

## A possible shape

A game mode in machin-rooms (slots, host role, peer-only fan-out, sender stamping, peer limit, the `{` guard, relay
events), file serving as a separate optional handler, an Origin check, and the chaos wrapper (latency, jitter, loss,
duplicates; `tests/chaos.js`) and wire-format tests as the module's tests. The session logic (`web/net.js`: numbered
inputs, prediction and replay, interpolation) is JS today; a module would be an MFL relay plus a JS client kit unless
the session is ported to MFL.
