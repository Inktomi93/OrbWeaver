# orb-guard (OpenCode)

The OpenCode half of orbweaver's shell guard: the same rules as the Claude mod at `~/.claude/skills/orb-guard`, judged
at OpenCode's tool boundary. A refused command or Code Mode script never runs, and the model gets the refusal with the
form to use instead.

OpenCode already has a coarse command guard in `~/.config/opencode/opencode.json` (`permissions`: `sudo`, `su`, `doas`,
`rm -rf /`, secret reads, external directories). That layer matches command text; it cannot see the session's checkout,
whether the caller is a lane, or a Code Mode script. This plugin adds exactly those three judgements:

| Call | Rule |
| - | - |
| `shell` | a chained `cd` in a primary session: use `git -C <abs path>` / `env -C <abs path>` / the tool's `workdir` |
| `shell` | a lane's (child session's) `git merge`, `commit` or `reset` in main's checkout — by the session's cwd, by the shell's `workdir`, or by a `git -C` / `--git-dir` / `--work-tree` pointed at main |
| `shell` | every rule the Claude mod carries: tool doors, piped scripts, wait loops, destructive git, board writes from lanes, the `sqlite3` ask, and the rest |
| `execute` | Code Mode script text: `.cwd`, a `cd` inside `$`, `eval`, `git add -A` for a lane, a commit after a check with no exit-code read |

The permission rules stay as they are; this is the context-aware layer beside them.

Parity notes: the mod's `rewrite` verdict is applied by replacing the tool's `command` (a piped package script runs
with its real exit code), and an `ask` verdict is refused with the reason, because this hook has no interactive path to
a person. OpenCode's shell carries no timeout, so the mod's Claude-only "send it again with `timeout: 600000`" rule is
skipped.

## One home for the rules, two copies

CI cannot read `~/.claude`, so this plugin carries a **vendored copy** of the Claude mod's rule modules in
`hooks/` (`rules.ts`, `repl.ts`, `repo.ts`, `shell.ts`). Both copies are checked: this one by the plugin's own suite
and `tsc`, the mod's by `claude plugin test`. The copy is excluded from the repo's Biome and ESLint populations (see
the policy comment) so it can stay byte-identical to the mod.

To resync after changing a rule in `~/.claude/skills/orb-guard/hooks`:

```bash
cp ~/.claude/skills/orb-guard/hooks/{rules,repl,repo,shell}.ts .opencode/plugins/orb-guard/hooks/
node --test .opencode/plugins/orb-guard/tests/
```

The adapter owns only what OpenCode spells differently: the `shell` tool's `command` and `workdir`, Code Mode's
`code`, `session.parentID` as the lane, and the `.git` pointer file that names main's root from a worktree. A guard
that faults allows the call (fail open, as the mod does); only a rule's own refusal blocks it.

## Lanes

A session with a parent is a lane's child. Its git writes in main are refused; commits in its own worktree still run.
The `git add -A` family is refused for a lane and is a note for the primary session.

## Why a permission block refused

OpenCode's permission `deny` is final and prints only `Permission denied: <action>`; a configured deny is not passed to
the `permission.evaluate` hook, so it cannot carry a reason. The guard's `context` hook appends a note to **every**
session's system prompt — primary and child — that lists each block with its reason and the move (`grep -r` → use `rg`,
in-place editors → the edit tool, credentials/env files → ask the owner, system changes → the owner, and so on). The
note rides each request.

## Checks

```bash
cd .opencode/plugins/orb-guard && pnpm install --ignore-workspace --lockfile=false   # once, for the types
cd - && pnpm exec tsc -p .opencode/plugins/orb-guard/tsconfig.json
node --test .opencode/plugins/orb-guard/tests/
pnpm exec biome check .opencode/plugins/orb-guard
claude plugin test /home/inktomi/.claude/skills/orb-guard   # the shared rules' own suite, in the mod's harness
```

## Loading and disabling

A directory under `.opencode/plugins/` loads automatically; `opencode plugin list` shows `orb-guard`. To stop it, rename
this directory or remove it from `plugins` in `opencode.json(c)`, then `/reload`.
