# orb-board

Model tools and a `/board` pane over the work board. Each tool runs `tooling/src/doc/cli.ts` in the session's checkout. The CLI owns every rule; its refusal reaches the model as the call's error, word for word.

## Tools

| Tool | Runs |
| - | - |
| `board_item` | `pnpm doc item --from -` with the items as JSON on standard input; each entry needs `scores` (the rank is the band they earn) and may carry `challenge` above it with a matching `override`; `check: true` adds `--check` (judge every text rule, write nothing, a fix hint per refusal); `noDupCheck: true` adds `--no-dup-check` |
| `board_edit` | `pnpm doc set <id> --title --kind`, then `pnpm doc edit <id> --what --why --done --evidence` |
| `board_set` | `pnpm doc set <ids> [state] --lane --blocked --priority --area --plan --challenge --override`, or `--scores reach,unknowns,risk,proof,coupling` (the CLI derives the rank); `null` clears a field |
| `board_land` | `pnpm doc land <ids> --stage`, `--evidence <sha>`, or `land --merged [--head-merge]` |
| `board_show` | `pnpm doc show <ids>`; `ids` is an array or a range string (`4218-4228,4230`, as `--ids`); `brief: true` adds `--brief`; `sections` adds `--sections what,done` |
| `board_search` | `pnpm doc search [words] [filters]`; `ids` adds `--ids` |
| `board_view` | `overview [--by <field>]`, `drift [--summary]`, `path <ids>`, one lane, or `docs/plans/README.md` for the work order; `ids` adds `--ids` to the filter views |
| `board_stats` | `pnpm doc stats [--days <n>]` |
| `board_next` | `pnpm doc next [--plan <slug>] [--area <a>] [--limit <n>]` |
| `board_bulk` | `pnpm doc search --json`, then `pnpm doc set` over the matched ids |
| `plan_new` | `pnpm doc new plan <slug> --rank <n>` with its sections |
| `plan_edit` | `pnpm doc edit-plan`, `pnpm doc status` and `pnpm doc set --plan` for its tasks |

- `commit: true` passes `--commit`. The CLI refuses it during a merge, with a staged landing, or with an uncommitted doc outside `docs/work/`.
- A plan tool takes no `commit`, because the board commit covers `docs/work/` only. Commit a plan design by hand.
- `board_bulk` without `apply` is a dry run. It prints the matched ids, each field change and the exact command. To apply, send `apply: true` with those ids. A different match refuses.
- A subagent is not offered the write tools, and its call of one is refused. The read tools stay open to lanes.

## Pane

Run `/board`. The view picker chooses the board or the stats. The board shows `pnpm doc overview` for the picked plan, status and lane, then `pnpm doc drift`. The stats view shows `pnpm doc stats`. The pane polls `docs/work/` and redraws when a file changes. It writes nothing.

## Checks

```bash
claude plugin validate .claude/marketplace/plugins/orb-board
claude plugin test .claude/marketplace/plugins/orb-board
pnpm exec tsc -p .claude/marketplace/plugins/orb-board
```

The type check needs the engine's declarations in `.claude-plugin/types/claude-code/index.d.ts`. That folder is ignored. Copy `types/claude-code.d.ts` from the `plugin-authoring` skill there first.
