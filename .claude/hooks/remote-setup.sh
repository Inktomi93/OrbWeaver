#!/usr/bin/env bash
# SessionStart hook for Claude Code cloud sessions (CLAUDE_CODE_REMOTE=true); a no-op everywhere else.
# A cloud session starts from a fresh shallow clone with no node_modules, no tags and Node 22 on PATH:
#   - install: nothing runs until the dependencies and the lefthook git hooks are in place.
#   - Node: bare `node tooling/... .ts` needs the pinned Node 26 (`using`, RegExp.escape, Map.getOrInsert).
#     pnpm downloads that runtime into node_modules on install; CLAUDE_ENV_FILE puts its bin first on the PATH of
#     every later Bash command. `pnpm runtime set node -g` is no use here: it resolves the newest 26.x from
#     unofficial-builds.nodejs.org, which the cloud network refuses.
#   - history: the pre-push showcase check runs `git describe --tags`, which finds nothing in a shallow clone.
#   - search tools: ast-grep and CodeGraph at the versions cloud-pins.sh names, and a CodeGraph index.
# stdout lands in the session's context, so it carries a few lines; the tool output goes to stderr.
set -uo pipefail
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}" || exit 0

FETCH_PID=""
if [ "$(git rev-parse --is-shallow-repository 2>/dev/null)" = "true" ]; then
  git fetch --quiet --unshallow --tags origin >&2 &
  FETCH_PID=$!
fi

FAILED=()
CI=1 pnpm install --frozen-lockfile >&2 || FAILED+=("pnpm install --frozen-lockfile")

# The recon skill, the scout agent and the lanes search with ast-grep and CodeGraph.
# shellcheck source=cloud-pins.sh
source .claude/hooks/cloud-pins.sh
# CodeGraph sends usage stats unless told not to. Exported here for the index build; written to CLAUDE_ENV_FILE below
# for every later Bash command. codegraph-mcp.sh sets it for the MCP server.
export CODEGRAPH_TELEMETRY=0
command -v ast-grep >/dev/null 2>&1 ||
  npm install --global --no-fund --no-audit "$AST_GREP_PACKAGE" >&2 || FAILED+=("npm install --global $AST_GREP_PACKAGE")
command -v codegraph >/dev/null 2>&1 ||
  npm install --global --no-fund --no-audit "$CODEGRAPH_PACKAGE" >&2 || FAILED+=("npm install --global $CODEGRAPH_PACKAGE")

# The index build takes about a minute and several GB on a large machine, so it runs detached and the session starts
# at once; the MCP server picks the index up when it lands. This hook also runs on resume, compact and clear:
#   - a finished index (the marker) is left to the server's own watcher; `codegraph sync` fails on the server's lock.
#   - a build whose lock holder is alive is still running.
#   - anything else is a build that died part way, and a partial database answers wrongly, so it is rebuilt.
# CODEGRAPH_PPID_POLL_MS=0 stops codegraph's parent watchdog, which otherwise ends the build when this hook exits.
INDEX_NOTE=""
INDEX_DONE=.codegraph/cloud-index-complete
INDEX_LOCK=.codegraph/codegraph.lock
INDEX_LOG="${TMPDIR:-/tmp}/codegraph-index.log"
if ! command -v codegraph >/dev/null 2>&1 || [ -f "$INDEX_DONE" ]; then
  :
elif [ -f "$INDEX_LOCK" ] && kill -0 "$(cat "$INDEX_LOCK")" 2>/dev/null; then
  INDEX_NOTE="--- codegraph: the index is still building (log: $INDEX_LOG). Until it finishes, use rg and ast-grep."
else
  rm -rf .codegraph
  CODEGRAPH_PPID_POLL_MS=0 nohup setsid sh -c 'codegraph init -y . && touch "$1"' sh "$INDEX_DONE" </dev/null >"$INDEX_LOG" 2>&1 &
  INDEX_NOTE="--- codegraph: the index is building in the background (log: $INDEX_LOG). Until it finishes, use rg and ast-grep."
fi

[ -n "${CLAUDE_ENV_FILE:-}" ] && echo 'export CODEGRAPH_TELEMETRY=0' >>"$CLAUDE_ENV_FILE"

NODE_BIN=$(readlink -f node_modules/.bin/node 2>/dev/null || true)
if [ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ] && [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  printf 'export PATH="%s:$PATH"\n' "$(dirname "$NODE_BIN")" >>"$CLAUDE_ENV_FILE"
else
  FAILED+=("Node $(node -v 2>/dev/null) stays on PATH: no pinned runtime in node_modules or no CLAUDE_ENV_FILE")
fi

if [ -n "$FETCH_PID" ]; then
  wait "$FETCH_PID" || FAILED+=("git fetch --unshallow --tags origin")
fi

echo "--- cloud session: the bridge, the second account and the worktree lanes live on the owner's machine, not here. Work the task you were given on this branch."
MISSING=()
for tool in codegraph ast-grep; do
  command -v "$tool" >/dev/null 2>&1 || MISSING+=("$tool")
done
if [ "${#MISSING[@]}" -gt 0 ]; then
  echo "--- not installed here: ${MISSING[*]}. Answer code questions with rg and the TypeScript tools."
fi
[ -n "$INDEX_NOTE" ] && echo "$INDEX_NOTE"
if [ "${#FAILED[@]}" -eq 0 ]; then
  echo "--- cloud setup: dependencies and git hooks installed, Node $("$NODE_BIN" -v) first on PATH, full history and tags fetched"
else
  echo "!!! cloud setup FAILED: $(IFS=';'; echo "${FAILED[*]}"). Run the failed step by hand before any check or push."
fi
