---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,2,2,2
area: tests
lane: mutation-sweep
plan: buddy
---

# Mutation coverage of the buddy tree is two files of eighty-eight

## What

The instrument mutates only what it is handed (`tooling/src/floor/testing/stryker-config.ts:55`, `mutate: []`), so coverage is whatever a lane names. So far that is `verbs/loop.ts` (907 mutants, 69.89 total / 72.49 covered), `verbs/run-workbench.ts` (a `--tests`-scoped verdict), and outside the domain `workbench/src/check-command.ts` + `check-verdict.ts` and `inference/src/catalog/detect.ts`.

`packages/server/src/domain/buddy` holds **88** source files and `packages/workbench/src` holds 27; the swept set is two of the first and two of the second. The substrate (`context.ts`'s copy/trim/compaction math, `prompt.ts`, `companion.ts`), the persistence helpers, the serde and portability checks, and every verb except the loop and the workbench runner have no run at all.

## Why

4379 and 4391 read like a tree-wide verdict, and a reader will take them that way. Mutation is expensive per file (about eleven minutes for 85 mutants on a loaded box), so it should be a scoped plan with the scope written down, not an impression of coverage.

## Plan

A file enters `MUTATION_TARGETS` (`tooling/src/mutation-run/lib/targets.ts`) only when its run lands a verdict, so that list stays a record of what ran. The sweep, in order:

1. `substrate/context.ts` — the copy, trim and compaction arithmetic every step reads.
2. `substrate/prompt.ts` — the system prompt and its assembly, the one string the model always receives.
3. `substrate/companion.ts` — the companion's mood, bond, sleep and voice.
4. `persistence/loop.ts` — a step's rows: the select, the append, and the asked state that ends a build.
5. serde and portability — `packages/server/src/primitives/serde/buddy/index.ts`, then `substrate/portability.ts`, `verbs/portability.ts`, `persistence/portability.ts`.
6. the remaining verbs, the ones that decide a refusal or a write first: `approval`, `memory`, `chat`, `hatch`, `hatch-run`, `fork`, `agent-tools`, `expert-tools`, `drafts`, `sessions`, `history`, `pane-reads`, `chat-tools`, `react`, `delete`, `set-grants`, `trace`, `pet`.

Cost: about eight seconds per mutant on a loaded box, plus the covering suite's dry run and a module-graph reload per mutant. A file's first run records its own mutant count in its report; the loop is a two-hour run at that rate.

A file the target lookup cannot reach through its mirror, an `@subject` header or an import does not run. Its row names its tests, or this plan records that its cases are owed.

Deliberate exclusions:

- `contract/*`, `packages/contracts/src/buddy/*`, `index.ts`, `service.ts`, `trace.ts`, `workload-contributions.ts`: declarations, zod shapes, re-exports and the composition that binds them. The native checker kills a declaration mutant as a compile error, so the run proves nothing a typecheck does not.
- `substrate/hatch/*` and `substrate/pet-sheet.ts`: the drawn-sheet pipeline. A mutant rasterizes a sheet, and the hatch cases assert the geometry it produces directly; the run costs minutes per mutant for an answer a rendered case already gives.
- `persistence/*` other than `loop.ts` and `portability.ts`: database reads and writes. A mutant there either fails the checker or needs a database-backed case per mutant; the persistence suites read each query end to end.
- `verbs/loop.ts` and `verbs/run-workbench.ts` keep their existing runs; they are not swept twice.
- `packages/workbench/src` outside `check-command.ts` and `check-verdict.ts`: a sandbox child is a process neither the parent nor the mutant observes; a mutant there stalls the run instead of being killed by a case.

## Done when

The pure, high-churn substrates are swept in a named order (context, prompt, companion, persistence/loop, serde + portability, then the remaining verbs), each with a recorded verdict in its report; files deliberately left out say why. The plan is stated where the items live so the next reader can see what is and is not mutation-tested.

## Evidence

Filled at landing: what ran and where its output is.
