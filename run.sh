#!/bin/sh
# Run the relay locally: it serves web/ and the WebSocket at /ws. Usage: ./run.sh [port]   (build first: ./build.sh && relay/build.sh)
cd "$(dirname "$0")"
PORT=${1:-8741}
echo "http://127.0.0.1:$PORT/   (a second tab with the same ?room= joins the game)"
VC_PORT=$PORT VC_WEB=web exec relay/vc-relay
