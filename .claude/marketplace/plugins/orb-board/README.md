# orb-board

Model tools and a `/board` pane over the work board. Each tool runs `tooling/src/doc/cli.ts` in the session's checkout. The CLI owns every rule; its refusal reaches the model as the call's error, word for word.

## Tools

| Tool | Runs |
| - | - |
| `board_item` | `pnpm doc item --from -` with the items as JSON on standard input |
| `board_edit` | `pnpm doc set <id> --title --kind`, then `pnpm doc edit <id> --what --why --done --evidence` |
| `board_set` | `pnpm doc set <ids> [state] --lane --blocked --priority --area --plan --challenge`; `null` clears a field |
| `board_land` | `pnpm doc land <ids> --stage`, `--evidence <sha>`, or `land --merged [--head-merge]` |
| `board_show` | `pnpm doc show <ids>` |
| `board_search` | `pnpm doc search [words] [filters]` |
| `board_view` | `overview [--by <field>]`, `drift`, one lane, or `docs/plans/README.md` for the work order |
| `board_bulk` | `pnpm doc search --json`, then `pnpm doc set` over the matched ids |
| `plan_new` | `pnpm doc new plan <slug> --rank <n>` with its sections |
| `plan_edit` | `pnpm doc edit-plan`, `pnpm doc status` and `pnpm doc set --plan` for its tasks |

- `commit: true` passes `--commit`. The CLI refuses it during a merge, with a staged landing, or with an uncommitted doc outside `docs/work/`.
- A plan tool takes no `commit`, because the board commit covers `docs/work/` only. Commit a plan design by hand.
- `board_bulk` without `apply` is a dry run. It prints the matched ids, each field change and the exact command. To apply, send `apply: true` with those ids. A different match refuses.
- A subagent is not offered the write tools, and its call of one is refused. The read tools stay open to lanes.

## Pane

Run `/board`. The pane shows `pnpm doc overview` for the picked plan, status and lane, then `pnpm doc drift`. It polls `docs/work/` and redraws when a file changes. It writes nothing.

## Checks

```bash
claude plugin validate .claude/marketplace/plugins/orb-board
claude plugin test .claude/marketplace/plugins/orb-board
pnpm exec tsc -p .claude/marketplace/plugins/orb-board
```

The type check needs the engine's declarations in `.claude-plugin/types/claude-code/index.d.ts`. That folder is ignored. Copy `types/claude-code.d.ts` from the `plugin-authoring` skill there first.
