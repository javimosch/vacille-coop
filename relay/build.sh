#!/bin/sh
# relay/relay.src -> relay/vc-relay (one native binary; needs machin and a C compiler)
set -e
cd "$(dirname "$0")"
MACHIN=${MACHIN:-$(command -v machin || echo "$HOME/.local/bin/machin")}
mkdir -p ../build
"$MACHIN" encode framework/machweb.src framework/ws.src relay.src > ../build/relay.mfl
"$MACHIN" build ../build/relay.mfl -o vc-relay
echo "built relay/vc-relay"
