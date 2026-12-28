#!/bin/sh
# src/game.src -> web/game.wasm (needs machin and zig)
set -e
cd "$(dirname "$0")"
MACHIN=${MACHIN:-$(command -v machin || echo "$HOME/.local/bin/machin")}
mkdir -p build
"$MACHIN" encode src/game.src > build/game.mfl
"$MACHIN" build build/game.mfl --target wasm -o web/game.wasm
echo "built web/game.wasm"
