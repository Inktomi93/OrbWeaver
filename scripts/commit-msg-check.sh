#!/usr/bin/env bash
# Commit-message contract, enforced at TWO doors because lanes commit with hooks bypassed:
#   1. lefthook `commit-msg` -> `scripts/commit-msg-check.sh <msgfile>`   (the author's own commit)
#   2. `scripts/commit-msg-check.sh --range main..<branch>`                (the orchestrator, at landing)
# Rules, DERIVED from the repository's own commit history (nearly all of it already conforms):
#   header   `type(scope): subject` — type in TYPES (the 11 the history uses; `gate`/`wip`/`client`-as-type
#            were always scopes), scope optional and free-form in the charset the history uses, `!` allowed,
#            subject non-empty, <= 200 chars (a 120 cap would have refused a tenth of history; 200 refuses
#            well under one percent)
#   body     OPTIONAL — docs and chore commits are routinely one-liners by long-standing practice — except a
#            revert (`Revert "..."` or type revert), whose body names why: git's own `This reverts commit` line
#            and trailers give no reason
#   finished a subject that says wip or work in progress is refused: an unfinished commit says what is left
#            in its body, not its subject
#   trailer  at least one `Co-Authored-By: Name <local@domain>` (every commit in history carries one; the
#            addresses are noreply@anthropic.com / noreply@openai.com) and every trailer
#            well-formed: no spaces or angle-bracket junk in the address (the Qwen lane emits `<qwen-lane @local>`)
#   notes    feat, fix, perf and revert are the types release-please writes into the public release notes, so they
#            never take an INTERNAL_SCOPES scope: work on the board, tooling, lanes, tests or migrations is a
#            chore, build, test or refactor, and the release page stays about the app
#   closes   an OPTIONAL `Closes: 12, 14` trailer names the work items (docs/work/) this commit lands;
#            `pnpm doc land --merged` and `pnpm doc drift` read it (no git hook runs them: lefthook.yml's
#            post-commit only restages formatted docs). Well-formed = comma-separated ids.
# Git-generated messages (merge, revert, fixup!, squash!) are exempt, save a revert's reason. ORB_HUMAN_COMMIT=1 waives the
# trailer rule only — for a hand-typed owner commit, never for a lane. --range waives it for GitHub bot authors.
set -uo pipefail
TYPES='feat|fix|docs|test|chore|refactor|perf|style|build|ci|revert'
HEADER_RE="^(${TYPES})(\([A-Za-z0-9#+,./-]+\))?!?: [^ ].*$"
TRAILER_RE='^Co-[Aa]uthored-[Bb]y: [^<>]+ <[^[:space:]<>@]+@[^[:space:]<>@]+>$'
CLOSES_RE='^Closes: [0-9]+(, [0-9]+)*$'
NOTE_TYPES='feat|fix|perf|revert'
# A body line that is only git's own revert line or a trailer gives no reason.
REVERTED_RE='^This reverts commit [0-9a-f]+\.$'
TRAILER_KEYS_RE='^(Co-[Aa]uthored-[Bb]y|Closes|Refs|Claude-Session|Signed-off-by): '
UNFINISHED_RE='(^|[^[:alnum:]])wip([^[:alnum:]]|$)|work[ -]in[ -]progress'
INTERNAL_SCOPES='board|ci|codemod|db|doc|docs|floor|guard|lane|lanes|lint|mutation|opencode|snap|stack|static|test|tests|tooling|unwired|work'

check_message() {  # $1 = label, stdin = full message (comments already stripped)
  local label="$1" msg header fails=0
  msg="$(grep -v '^#' | sed -e 's/[[:space:]]*$//')"
  header="$(printf '%s\n' "$msg" | grep -m1 -v '^$')"
  local rest; rest="$(printf '%s\n' "$msg" | grep -v '^$' | tail -n +2)"
  case "$header" in
    "Revert "*|revert:*|revert\(*|revert!*)
      if [ -z "$(printf '%s\n' "$rest" | grep -Ev "$REVERTED_RE|$TRAILER_KEYS_RE" || true)" ]; then
        echo "$label: a revert names the reason it reverts in its body"; fails=1
      fi ;;
  esac
  case "$header" in
    "Merge "*|"Revert "*|"fixup! "*|"squash! "*|"amend! "*) return $fails ;;
  esac
  if ! printf '%s' "$header" | grep -Eq "$HEADER_RE"; then
    echo "$label: header must be \`type(scope): subject\` with type in {${TYPES//|/,}} — got: $header"; fails=1
  fi
  if printf '%s' "$header" | grep -Eiq "$UNFINISHED_RE"; then
    echo "$label: the subject marks the commit unfinished; commit finished work, or say in the body what is left"; fails=1
  fi
  if printf '%s' "$header" | grep -Eq "^(${NOTE_TYPES})\((${INTERNAL_SCOPES})\)!?: "; then
    echo "$label: \`${header%%:*}\` would land in the public release notes; internal work takes chore, build, test or refactor"; fails=1
  fi
  if [ "${#header}" -gt 200 ]; then echo "$label: header is ${#header} chars (max 200)"; fails=1; fi
  local trailers; trailers="$(printf '%s\n' "$rest" | grep -i '^Co-Authored-By:' || true)"
  if [ -z "$trailers" ]; then
    if [ "${ORB_HUMAN_COMMIT:-0}" != "1" ]; then
      echo "$label: no \`Co-Authored-By: Name <local@domain>\` trailer (an owner hand-commit sets ORB_HUMAN_COMMIT=1)"; fails=1
    fi
  else
    while IFS= read -r t; do
      printf '%s' "$t" | grep -Eq "$TRAILER_RE" || { echo "$label: malformed trailer (address must be <local@domain>, no spaces): $t"; fails=1; }
    done <<< "$trailers"
  fi
  local closes; closes="$(printf '%s\n' "$rest" | grep -i '^Closes:' || true)"
  if [ -n "$closes" ]; then
    while IFS= read -r c; do
      printf '%s' "$c" | grep -Eq "$CLOSES_RE" || { echo "$label: malformed Closes trailer (expected \`Closes: 12, 14\` — work-item ids, comma-separated): $c"; fails=1; }
    done <<< "$closes"
  fi
  return $fails
}

case "${1:-}" in
  --range)
    rc=0
    for sha in $(git rev-list --no-merges "${2:?usage: --range <rev-range>}"); do
      # GitHub's bots (Dependabot, release-please) cannot add a Co-Authored-By trailer; their commits
      # arrive through `pnpm sync`, so only the trailer rule is waived for them.
      human=0
      case "$(git log -1 --format=%ae "$sha")" in *"[bot]@users.noreply.github.com") human=1 ;; esac
      git log -1 --format=%B "$sha" | ORB_HUMAN_COMMIT="$human" check_message "$(git log -1 --format=%h "$sha")" || rc=1
    done
    [ $rc -eq 0 ] && echo "commit-msg-check: $(git rev-list --no-merges --count "$2") commit(s) in $2 conform"
    exit $rc ;;
  -h|--help|"") sed -n '2,25p' "$0"; exit 2 ;;
  *)
    check_message "commit-msg" < "$1" || { echo "commit-msg-check: refused. Rules: scripts/commit-msg-check.sh --help"; exit 1; }
    exit 0 ;;
esac
