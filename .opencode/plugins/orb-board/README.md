# orb-board (OpenCode)

The work board as OpenCode v2 tools and a `/board` panel: the OpenCode port of the Claude mod at
`.claude/marketplace/plugins/orb-board`. Each tool runs `tooling/src/doc/cli.ts` in the calling session's checkout,
and the CLI owns every rule; its refusal reaches the model as the call's error, word for word.

The checkout is the one a `pnpm doc` typed there would read and write, so a session in a lane's worktree reads that
worktree's board.

## Tools

The effective name is the namespace and the short name. Three namespaces: `board`, `plan`, `doc`.

### board

| Tool | Runs |
| - | - |
| `board_item` | `pnpm doc item --from -` with the items as JSON on standard input; each entry needs `scores` (the rank is the band they earn) and may carry `challenge` above it with a matching `override`; `check: true` adds `--check` (judge every text rule, write nothing, a fix hint per refusal); `noDupCheck: true` adds `--no-dup-check`; `json: true` adds `--json` |
| `board_edit` | `pnpm doc set <id> --title --kind`, then `pnpm doc edit <id> --what --why --done --evidence` |
| `board_set` | `pnpm doc set <ids> [state] --lane --blocked --priority --area --plan --challenge --override`, or `--scores reach,unknowns,risk,proof,coupling` (the CLI derives the rank); `null` clears a field |
| `board_land` | `pnpm doc land <ids> --stage`, `--evidence <sha>`, or `land --merged [--head-merge]`; `json: true` |
| `board_show` | `pnpm doc show <ids>`; `ids` is an array or a range string (`4218-4228,4230`, as `--ids`); `brief: true` adds `--brief`; `sections` adds `--sections what,done` |
| `board_search` | `pnpm doc search [words] [filters]`; `ids` adds `--ids`; `json: true` returns the parsed items instead of lines |
| `board_view` | `overview [--by <field>]`, `drift [--summary]`, `path <ids>`, one lane, or `docs/plans/README.md` for the work order |
| `board_stats` | `pnpm doc stats [--days <n>]`; `json: true` returns the counts as an object |
| `board_next` | `pnpm doc next [--plan <slug>] [--area <a>] [--limit <n>]` |
| `board_bulk` | `pnpm doc search --json`, then `pnpm doc set` over the matched ids |

### plan

| Tool | Runs |
| - | - |
| `plan_new` | `pnpm doc new plan <slug> --rank <n>` with its sections |
| `plan_edit` | `pnpm doc edit-plan`, `pnpm doc status` and `pnpm doc set --plan` for its tasks |

### doc

| Tool | Runs |
| - | - |
| `doc_help` | `pnpm doc help` — every verb and its flags, on demand |
| `doc_due` | `pnpm doc due [glob…]` — docs whose cited code changed since their review |
| `doc_review` | `pnpm doc review <path|glob…>` — mark docs reviewed today |
| `doc_index` | `pnpm doc index` — regenerate the generated indexes |
| `doc_remove` | `pnpm doc remove <id|path…>` — delete a governed doc nothing cites |
| `doc_format` | `pnpm doc format --check` (default) or `--write` with `apply: true` |
| `doc_new` | `pnpm doc new adr|law <slug>` with a title, and an ADR's body sections |

- `commit: true` passes `--commit`. The CLI refuses it during a merge, with a staged landing, or with an uncommitted
  doc outside `docs/work/`.
- A plan tool takes no `commit`, because the board commit covers `docs/work/` only. Commit a plan design by hand.
- `board_bulk` without `apply` is a dry run. It prints the matched ids, each field change and the exact command. To
  apply, send `apply: true` with those ids. A different match refuses.
- A read verb returns the CLI's text even when it exits nonzero, so a `board_show` of forty ids with one gone keeps the
  thirty-nine it printed. A write verb's refusal is the call's error, word for word.
- The write tools' descriptions carry the CLI's own `pnpm doc help` text, read once at plugin load.

## Lanes

A session with a parent is a lane's child, and a write tool's call from one is refused at execution with a reason the
model reads and continues from. Every tool whose spec says `write: true` is covered — the board writes, the plan writes
and `doc_review`/`doc_index`/`doc_remove`/`doc_format`/`doc_new`. OpenCode's request `tools` snapshot does not carry
plugin-registered tools, so there is no offer to remove; the refusal is the enforcement. The read tools stay open.

## Panel

Run `/board`, or **Open the work board** from the palette. The header shows the counts under every filter and the
filters themselves: `v` view (board, stats, next), `p` plan, `s` status, `l` lane, `r` refresh, `f` fullscreen.

- **board** draws `pnpm doc overview` for the picked plan, status and lane, then `pnpm doc drift`.
- **stats** draws `pnpm doc stats`.
- **next** draws `pnpm doc next` — the actual ranked queue, which only contains challenge-ranked items.

The panel calls the plugin's RPC instead of spawning a process, and sends the signature it already draws: when
`docs/work/` has not moved, the server runs no CLI verb at all and answers `changed: false`. It writes nothing.

## Loading

A directory under `.opencode/plugins/` loads automatically for that project; this one is listed by
`opencode plugin list` as `orb-board`. To load it from elsewhere, add the directory to `plugins` in `opencode.json(c)`.
The TUI part loads with the server part, because a package exports both.

## Checks

```bash
cd .opencode/plugins/orb-board && pnpm install --ignore-workspace --lockfile=false   # once, for the types
cd - && pnpm exec tsc -p .opencode/plugins/orb-board/tsconfig.json
node --test .opencode/plugins/orb-board/tests/
pnpm exec biome check .opencode/plugins/orb-board
```

The tests drive the logic against a scripted CLI: the argv each input builds, a refusal's exact text, the bulk dry run
and its apply, the JSON flags, the read-vs-write refusal rule, and the pane's signature negotiation.
