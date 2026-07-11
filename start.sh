#!/bin/sh
# Launch the Trading 212 MCP server over HTTP.
#
#   ./start.sh          # demo (paper trading), port 8212
#   ./start.sh live     # live (real money)
#   ./start.sh demo 9000

set -e
cd "$(dirname "$0")"

ENVIRONMENT="${1:-demo}"
PORT="${2:-8212}"

npm run build --silent
exec node dist/index.js --env "$ENVIRONMENT" --port "$PORT"
