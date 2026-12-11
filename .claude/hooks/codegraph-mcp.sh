#!/usr/bin/env bash
# Starts the CodeGraph MCP server for .mcp.json. A cloud session can launch its MCP servers before remote-setup.sh
# has installed codegraph, so a missing binary falls back to the pinned npm package. A server started before the
# index exists picks it up once remote-setup.sh's background build writes it.
set -euo pipefail
# shellcheck source=cloud-pins.sh
source "$(dirname "${BASH_SOURCE[0]}")/cloud-pins.sh"
# The server records every tool call as a usage stat unless told not to.
export CODEGRAPH_TELEMETRY=0
if command -v codegraph >/dev/null 2>&1; then
  exec codegraph serve --mcp -p .
fi
exec npx --yes "$CODEGRAPH_PACKAGE" serve --mcp -p .
