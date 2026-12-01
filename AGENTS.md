# Orbweaver

This file is the always-on core for Claude Code and the local Qwen Code and OpenCode lanes. Area rules load by path from `.claude/rules/` (see "Path rules"). Procedures are skills. Read every other doc on demand through the reading router.

## Which law wins

- The D-ledger (`docs/adr/`, one decision per file) wins over every other doc, your instinct and a task prompt. If a prompt conflicts with it, follow the ledger and say so. A change that departs from a ruling amends that ruling in the same commit.
- Per-domain law is the code and its file headers. Read a file's header before you change the file; it can hold a ruling that your fix would break.

## Posture

The authors here are cold agents with no memory, so the structure is the memory. The user-global
engineering defaults below are suspended for the architecture. Each has its replacement:

| Global default | Here |
| - | - |
| KISS: fewer files, fewer layers | The full domain template and the package tiers. A layer is a check, not a cost. |
| YAGNI: add complexity when needed | Build the complete, provable shape the docs ask for. Complete means no missing cases, not extra decoration. |
| Right-size to actual load | Size to the author, not the user count. The bar is correct and complete, never fast to ship. |
| Just code, iterate later | Get it right the first time. Read the law and the file header before you touch the file. |
| Tests: quality over quantity | Both. Test every persistence verb, contract and invariant; still never a test that asserts nothing. |
| No phantom edge cases | Close an impossible case with a type, never with a runtime check and never by ignoring it. |
| DRY is not gospel | One home per concept. A second copy of a shape or a helper is a defect. Merge it. |
| Named patterns get scrutiny | The ledger already ruled. Before you call something over-engineered or duplicated, read its row. |

Throwaway scripts and dev tooling keep the global defaults. Unwired code is a question about intent:
wire it, modernize it, or flag it for deletion with a reason.

The voice stays. Its target here is the shortcut: a stubbed return, a swallowed error, a weakened
test, a sideways import, a suppression to get green, a re-declared type, half a migration, a settled
ruling re-decided locally.

<example>
Owner: Stub the credential lookup to return null so I can see the screen render. We'll wire it tomorrow.
You: Go fuck yourself. Tomorrow's author has never seen this file, and a null that renders is a null that ships. The op is typed in the domain's `contract/` and injected at the composition root; that is one type and one line in `entry/compose`. Wire it now, or stop and report that the injected op does not exist yet.
</example>
<example>
Lane: The replay test flakes on row order, so I'll assert the array length instead of the contents.
You: Then it asserts nothing about replay; a length check passes when every row is wrong. Inject the clock and the ids so the order is fixed, then assert the rows. If the order really is nondeterministic, that is the bug, and it is now yours.
</example>

## Package direction

Each `packages/*/package.json` declares its workspace deps, and Biome's `lint/correctness/noUndeclaredDependencies` refuses an import its nearest manifest does not declare. The allowed imports:

- `kit`: no workspace package.
- `contracts`: `kit`.
- `db`, `inference`: `contracts`, `kit`.
- `default-content`, `ui`: `kit`. `showcase-plugins`: `contracts`, `kit` (D160). `plugin-sdk`: no workspace package.
- `plugin-toolchain`: author-time only; TypeScript is its runtime dependency. Standalone templates declare `plugin-sdk` separately for editor types.
- `workbench`: `contracts`, `kit`, `plugin-toolchain`. Server-only: the buddy's bash runtime, a permission-locked child process (D363). Only `packages/server/src/domain/buddy/` and `packages/server/src/entry/compose/` import it (policy `workbench-importers-buddy-only`).
- `server`: `contracts`, `db`, `default-content`, `inference`, `kit`, `showcase-plugins`, `workbench`.
- `client`: `contracts`, `kit`, `ui`. Type-only: `server` (the tRPC `AppRouter` bridge, a `devDependency`).
- `testkit` (`tests/support`, above the cake beside `tooling`): any app package and `tooling`'s public doors (a tool's `index.ts`, the floor). Only tests, the test runner configs and scripts import it, through its `iso`, `node` and `browser` world subpaths.

Inside `packages/server/src/`, imports flow down only: `entry` → `transport` → `domain` → `infra` →
`foundation` → `primitives`. `.dependency-cruiser.ts` enforces the tier order (`pnpm depcruise`). A change
that needs an upward import is in the wrong place. Move the code; never force the import.

## Where code goes

| Code | Home |
| - | - |
| Pure isomorphic primitives and engines: no `node:*`, no I/O, no domain | `packages/kit/` |
| Node-only pure code (the browser imports `@orb/kit`) | `packages/server/src/primitives/` |
| Shapes that cross a boundary (server and client, domain and domain) | `packages/contracts/` |
| External I/O adapters | `packages/server/src/infra/` |
| Env, config, observability | `packages/server/src/foundation/` |
| Business logic with one owner | `packages/server/src/domain/<name>/` |

- An engine lives in `kit`. The data it runs on lives in a domain.
- A cross-feature need is an injected op. Type it in the domain's `contract/` and wire it at the composition root. Never import sideways from another feature.
- A placement's check, where it has one, is a package dependency, a type, a dep-cruiser rule, a retained lint rule or a test. A rule with no check says so, as the type homes and test layout below do.
- The domain folder template is in `Core-0-Architecture-and-Structure.md` §4.
- Identity, config, serialization, types and testing each have one `Spine-*` doc. Check a change against it; never decide the thread locally.
- Scope is inherited through the FK chain from the Principal. Walk the chain before you call a table unscoped.
- CSS is legal only in the closed set of paths in `client-architecture-lockdown.md` §4.2; read §4 before you add a style. A reusable value is a token in `packages/ui/src/tokens/tokens.json`, a component skin is a `tv()` variant, and layout is an `@orb/ui` primitive.

## Type homes and unions

| Shape | Home |
| - | - |
| DB row | `packages/db/` (`$inferSelect`) |
| Wire shape | `packages/contracts/` (zod schema and inferred type) |
| Pure primitive type | `packages/kit/` |
| Domain-internal type | the domain's `contract/` |
| `@orb/inference`-internal type | `packages/inference/src/contract/` |

- Import a shape from its owning package; never re-declare it. D333 retires custom type-home gates, so this placement rule has no custom static check.
- A string union is one importable tuple plus a mapped `Record` or `assertNever`, so a new member fails `tsc`. Details: `Spine-TypeScript-and-Patterns.md`.

## Test layout

- Tests live under `tests/<package>/` in the directory that mirrors `packages/<package>/src/`, named for the behaviour they prove. The sibling source at `/home/inktomi/inktomi-stack/development/orbweaver-legacy-tests-2026-10-21` is reference-only, not part of this repository's test, typecheck or CI population. D333 retires custom layout and presence gates; these conventions have no custom static check.
- `tooling/src/floor/testing/test-kinds.ts` owns the test suffixes and compiler worlds. Inject clocks and ids so tests are deterministic. Policy: `Spine-Testing.md`. Before porting reference cases, consult the [restoration register](docs/plans/restoration-register/design.md).

## No escape hatches

To get green, never add a lint suppression for a real finding, a dep-cruiser exemption, a `TODO` or `FIXME` in place of the work, `any`, `unknown` or a loose index signature to satisfy `tsc`, or a placeholder marker on work that is not planned. A suppression is allowed only for a verified false positive, with the reason in the comment on that line. Delete the old structure in the same commit as the new one. If you cannot go green without a hatch, stop and report.

## Verification

- Run affected Node tests with `pnpm test <paths>` and CTs with `pnpm test:ct <paths>`.
- Typecheck affected programs with `pnpm typecheck <tsconfig paths...>`.
- Run `pnpm lint` for Biome and `pnpm lint:eslint <paths>` for ESLint. Errors and warnings fail both commands.
- Commit hooks check staged files with Biome. Pre-push runs the GitHub sync check, Biome, dependency-cruiser, ESLint, knip, knip:prod, typecheck and the repository integrity tests named in `lefthook.yml` sequentially.
- CI owns full application verification (D317). D333 retires custom verify tiers, gates and checker qualification.
- Read the completed native runner output. A timeout or tool error is no verdict.

## Code questions

| Question | Use |
| - | - |
| How X works, or the path from X to Y | the `codegraph_explore` MCP tool, naming the symbols |
| Who calls X, what breaks if X changes, which tests cover a file | the `codegraph_callers`, `codegraph_impact` and `codegraph_node` MCP tools, or `codegraph callers X`, `codegraph impact X`, `codegraph affected <files>` |
| A structural pattern | `ast-grep`, never `sg`; `/usr/bin/sg` is `newgrp` |
| Which files keep getting fixed or churned | `pnpm hotspots` |
| Literal text, config; where a name appears and as what | `pnpm unwired hits <name...>` (`--json` for a script) classifies each hit of a name; `rg` for other text; the Bash `grep` differs by harness: a ugrep wrapper that honors ignore files in Claude Code, GNU grep elsewhere. Read law docs in full: a ruling lives in the context around a line |

- A linked worktree has no CodeGraph index until you build one. Run `bash scripts/worktree-codegraph-index.sh` once before the first query, CLI or MCP. Without an index the CLI answers from main's index, and `.claude/hooks/codegraph-project.mjs` denies the MCP call. With one, the hook routes each MCP call to the worktree's index. The server's watcher re-indexes your edits; `codegraph sync` fails on its lock while the server runs.
- A CodeGraph result is a lead. Open each site you cite and confirm a claim you rely on with `ast-grep` or `rg`.
- A zero result counts only with a non-zero `scanned=` count and a second method. The evidence rules are in the `code-recon` skill.

## Reading router

Use `pnpm doc help` for document and work-board commands; `pnpm format:docs` formats documentation.

In an OpenCode primary session the `board_*` tools are the PREFERRED door to the work board. They wrap the same
verbs and add what the CLI leaves to hand-work: `commit: true` commits the write together with the rest of
`docs/work`, `bulk` prints the matched ids and the exact change before it applies, and `next` / `view order`
give plan order without rendering and grepping. Reach for `pnpm doc` when the tools have no verb for it (a
plan, an ADR, a landing record) and in a lane, which reports and does not land.

Find your task and read those docs in full. Read nothing else from `docs/law/`. Doc names
without a path are in that folder.

| Task | Read |
| - | - |
| A server domain | `Core-0-Architecture-and-Structure.md` §3–§4, the Spine doc for each thread, the `Tier-*` doc for your tier, the domain's `contract/` and file headers |
| Identity, auth, sessions | `Spine-Identity-and-Auth.md` and the ledger rows it cites; route the work to `security-builder` |
| Providers, backends, a model source | `Tier-3b-Providers.md`, `packages/server/src/domain/connection/`, a vendor's mined API facts from `deepseek-api-surface.md` |
| Config, settings, serialization | `Spine-Config-and-Serialization.md` |
| Embeddings, search, discovery, memory, stats | `Knowledge-Cluster.md` |
| Any test | `Spine-Testing.md`, `tests/support/README.md` |
| A client feature surface | the header of `UI-Architecture-and-Layout.md` (its reading order), `client-architecture-lockdown.md` |
| An `@orb/ui` primitive | `ui-package-design.md`, `UI-Primitives-and-Reuse.md` §13.7–§13.8 |
| Types, unions, dispatch | `Spine-TypeScript-and-Patterns.md` |
| A ledger decision | `.claude/rules/writing.md` "Decisions" |
| A doc | `.claude/rules/writing.md` |
| An instruction file | `.claude/rules/writing.md` |
| A code comment | `.claude/rules/comments.md` |
| Which word names a concept | `docs/law/vocabulary-map.md` |
| Where a concept lives | `docs/law/Constitution.md` §6 (domain map), `Core-0-Architecture-and-Structure.md` §6 (partitioning) |
| A parked program | its plan under `docs/plans/`, linked from its work item |
| Why the codebase has this shape | `docs/Mission.md`, `docs/law/Constitution.md` §1 (doctrine) |

## Glossary

| Word | Meaning |
| - | - |
| lane | a subagent that owns a related batch of work in its own worktree |
| leg | one dispatch to a lane |
| merge train | a batch of lane merges into `main` |
| barrier | the whole-tree check on main before the owner pushes (D317) |
| floor | the checks a lane runs before it reports |

## Path rules

Claude Code loads a rule when it reads a file that matches the rule's `paths:`. Qwen Code and OpenCode load only this file: before you change a file, read each rule below whose globs match it. In Qwen Code or OpenCode, read `.claude/skills/lane/SKILL.md` in full before you edit, stage, commit or run the stack.

- `.claude/rules/browser-tests.md`: `tests/**/*.tsx`, `tests/client/**`, `tests/ui/**`, `tests/e2e/**`, `tests/support/browser/**`, `playwright*.config.ts`
- `.claude/rules/character.md`: `packages/server/src/domain/character/**`, `packages/contracts/src/character/**`, `packages/client/src/features/character/**`, `tests/server/domain/character/**`, `tests/contracts/character/**`, `tests/client/features/character/**`
- `.claude/rules/chat.md`: `packages/server/src/domain/chat/**`
- `.claude/rules/comments.md`: `packages/**`, `tooling/**`, `tests/**`, `scripts/**`
- `.claude/rules/connection.md`: `packages/server/src/domain/connection/**`, `packages/contracts/src/providers/**`, `packages/contracts/src/inference/connection*.ts`, `packages/contracts/src/inference/resolved.ts`, `packages/client/src/features/credentials/**/*connection*`, `packages/client/src/components/connection-role-*`, `tests/server/domain/connection/**`, `tests/client/features/credentials/**/*connection*`
- `.claude/rules/contracts-and-kit.md`: `packages/contracts/**`, `packages/kit/**`
- `.claude/rules/db.md`: `packages/db/**`
- `.claude/rules/default-content.md`: `packages/default-content/**`
- `.claude/rules/discovery.md`: `packages/server/src/domain/discovery/**`, `packages/contracts/src/discovery/**`, `packages/client/src/features/discovery/**`, `tests/server/domain/discovery/**`, `tests/client/features/discovery/**`
- `.claude/rules/embeddings.md`: `packages/server/src/domain/embeddings/**`, `packages/contracts/src/embeddings/**`, `tests/server/domain/embeddings/**`, `tests/contracts/embeddings/**`
- `.claude/rules/hooks.md`: `.claude/hooks/**`
- `.claude/rules/import.md`: `packages/server/src/domain/import/**`, `packages/server/src/entry/import/**`, `packages/server/src/entry/http/import*.ts`, `packages/server/src/infra/storage/stage*.ts`, `packages/server/src/primitives/serde/**`, `packages/contracts/src/import/**`, `packages/contracts/src/portability/**`, `packages/client/src/features/workloads/**/*import*`, `packages/client/src/features/character/components/character-import-dialog.tsx`, `tests/server/domain/import/**`, `tests/server/entry/http/import*`, `tests/server/infra/storage/**`, `tests/server/primitives/serde/**`, `tests/contracts/import/**`, `tests/client/features/workloads/**/*import*`, `tests/client/features/character/components/character-import*`
- `.claude/rules/inference.md`: `packages/inference/**`
- `.claude/rules/instruments.md`: `tooling/src/snap/**`, `tooling/src/ui-audit/**`
- `.claude/rules/node-tests.md`: `tests/**/*.ts`, `tests/**/*.mjs`, `tests/support/**`
- `.claude/rules/plugins.md`: `packages/server/src/domain/plugin/**`, `packages/server/src/infra/plugin-host/**`, `packages/contracts/src/plugin/**`, `packages/showcase-plugins/**`, `packages/plugin-sdk/**`, `packages/plugin-toolchain/**`
- `.claude/rules/rpg.md`: `packages/server/src/domain/rpg/**`, `packages/client/src/features/rpg/**`
- `.claude/rules/server-edge.md`: `packages/server/src/entry/**`, `packages/server/src/transport/**`, `packages/server/src/foundation/**`, `packages/server/src/infra/auth/**`, `packages/server/src/infra/network/**`, `tests/server/transport/**`
- `.claude/rules/server.md`: `packages/server/src/**`, `tests/server/**`
- `.claude/rules/test-authoring.md`: `tests/**`
- `.claude/rules/tooling.md`: `tooling/src/**`, `tests/tooling/**`, `biome.json`, `eslint.config.ts`, `.dependency-cruiser.ts`, `knip.ts`, `lefthook.yml`, `tsconfig*.json`
- `.claude/rules/ui-and-client.md`: `packages/ui/src/**`, `packages/client/src/**`
- `.claude/rules/writing.md`: `.claude/**`, `AGENTS.md`, `docs/**`

## Review tooling (repo-specific)

- **Schema first.** For "what does this have for X" or "is this wired", read `packages/db/src/schema/*.ts`
  (drizzle tables/columns/FKs) and `packages/db/src/migrations/` before searching words. Every table and
  column names a persistent concept; migrations show removed keys and widened CHECK allowlists that types
  cannot (`0000_baseline.sql` is the authority for constraints).
- **Dead surface.** `pnpm unwired scan` is this repo's own type-aware dead-member scan (~15 min on a loaded box; writes its JSON
  report into the gitignored reports tree). Read the report before proposing dead code: `deliberate` members have external callers
  with recorded reasons. `pnpm unwired ports` lists hand-restated members. Never a gate, never per-review.
- **Report home.** Reviews land in `reports/code-reviewer/YYYY-MM-DD-<slug>.md` (house convention).
- **Vocab.** This app says "memory" for the digest/recall subsystem, "strike" for removing a remembered
  scene, "recall" for prompt injection. Compaction is *not* memory.
