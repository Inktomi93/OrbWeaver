#!/usr/bin/env bash
# SessionStart hook for Claude Code cloud sessions (CLAUDE_CODE_REMOTE=true); a no-op everywhere else.
# A cloud session starts from a fresh shallow clone with no node_modules, no tags and Node 22 on PATH:
#   - install: nothing runs until the dependencies and the lefthook git hooks are in place.
#   - Node: bare `node tooling/... .ts` needs the pinned Node 26 (`using`, RegExp.escape, Map.getOrInsert).
#     pnpm downloads that runtime into node_modules on install; CLAUDE_ENV_FILE puts its bin first on the PATH of
#     every later Bash command. `pnpm runtime set node -g` is no use here: it resolves the newest 26.x from
#     unofficial-builds.nodejs.org, which the cloud network refuses.
#   - history: the pre-push showcase check runs `git describe --tags`, which finds nothing in a shallow clone.
# stdout lands in the session's context, so it carries one line; the tool output goes to stderr.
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

# The recon skill and the scout agent search code shape with ast-grep; the pin matches the owner's machine.
AST_GREP_PACKAGE="@ast-grep/cli@0.51.3"
if ! command -v ast-grep >/dev/null 2>&1; then
  npm install --global --no-fund --no-audit "$AST_GREP_PACKAGE" >&2 || FAILED+=("npm install --global $AST_GREP_PACKAGE")
fi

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
  echo "--- not installed here: ${MISSING[*]}. Answer code questions with rg and the TypeScript tools; the codegraph MCP server cannot start."
fi
if [ "${#FAILED[@]}" -eq 0 ]; then
  echo "--- cloud setup: dependencies and git hooks installed, Node $("$NODE_BIN" -v) first on PATH, full history and tags fetched"
else
  echo "!!! cloud setup FAILED: $(IFS=';'; echo "${FAILED[*]}"). Run the failed step by hand before any check or push."
fi
