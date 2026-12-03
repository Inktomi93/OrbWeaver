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

Every file the plan names has a verdict and a `MUTATION_TARGETS` row in `tooling/src/mutation-run/lib/targets.ts`. The sweep ran in the `mutation-sweep` lane. The full records — verdict tables, survivors, equivalences and named-uncovered reasons — are in `reports/lanes/2026-12-02-mutation-sweep.md` (substrates and portability) and `reports/lanes/2026-12-02-mutation-sweep-verbs.md` (verbs). Each target's JSON and HTML pair is in `reports/mutation/targets/` under its path with `/` written `__`.

| File | Before (total / covered) | After (total / covered) | Killed / Survived / Timeout / No cov | Final run |
| - | - | - | - | - |
| `substrate/context.ts` | 78.38 / 78.80 | 97.30 / 97.83 | 180 / 4 / 0 / 1 | 28m17s |
| `substrate/prompt.ts` | 85.16 / 86.51 | 100.00 / 100.00 | 128 / 0 / 0 / 0 | 12m28s |
| `substrate/companion.ts` | 45.80 / 48.39 | 100.00 / 100.00 | 131 / 0 / 0 / 0 | 9m19s |
| `persistence/loop.ts` | 75.76 / 79.37 | 87.88 / 87.88 | 56 / 8 / 2 / 0 | 5m11s |
| `primitives/serde/buddy/index.ts` | 75.81 / 75.81 | 91.94 / 91.94 | 57 / 5 / 0 / 0 | 4m34s |
| `substrate/portability.ts` | 95.00 / 95.80 | 99.17 / 100.00 | 119 / 0 / 0 / 1 | 8m26s |
| `verbs/portability.ts` | 87.41 / 87.41 | 98.60 / 98.60 | 134 / 2 / 7 / 0 | 15m05s |
| `persistence/portability.ts` | 84.04 / 84.04 | 89.36 / 89.36 | 84 / 10 / 0 / 0 | 8m23s |
| `verbs/approval.ts` | 83.51 / 89.01 | 98.45 / 99.48 | 191 / 1 / 0 / 2 | 7m29s |
| `verbs/memory.ts` | 89.74 / 89.74 | 97.44 / 97.44 | 76 / 2 / 0 / 0 | 2m32s |
| `verbs/chat.ts` | 64.29 / 68.35 | 85.71 / 90.00 | 70 / 8 / 2 / 4 | 5m00s |
| `verbs/hatch.ts` | 74.24 / 81.67 | 93.94 / 95.38 | 62 / 3 / 0 / 1 | 2m52s |
| `verbs/hatch-run.ts` | 67.65 / 75.41 | 98.53 / 100.00 | 67 / 0 / 0 / 1 | 7m39s |
| `verbs/fork.ts` | 55.43 / 60.00 | 90.22 / 90.22 | 83 / 9 / 0 / 0 | 4m34s |
| `verbs/agent-tools.ts` | 57.80 / 64.29 | 77.06 / 83.17 | 81 / 17 / 3 / 8 | 10m18s |
| `verbs/expert-tools.ts` | 74.53 / 82.29 | 93.40 / 94.74 | 198 / 11 / 0 / 3 | 8m44s |
| `verbs/drafts.ts` | 88.89 / 94.12 | 94.44 / 94.44 | 34 / 2 / 0 / 0 | 1m33s |
| `verbs/sessions.ts` | 73.68 / 82.35 | 94.74 / 94.74 | 18 / 1 / 0 / 0 | 1m18s |
| `verbs/history.ts` | 71.74 / 78.57 | 100.00 / 100.00 | 46 / 0 / 0 / 0 | 1m56s |
| `verbs/pane-reads.ts` | 83.33 / 83.33 | 100.00 / 100.00 | 18 / 0 / 0 / 0 | 1m12s |
| `verbs/chat-tools.ts` | 56.00 / 77.78 | 76.00 / 82.61 | 19 / 4 / 0 / 2 | 1m03s |
| `verbs/react.ts` | — | 80.77 / 91.30 | 21 / 2 / 0 / 3 | 1m05s |
| `verbs/delete.ts` | 90.91 / 90.91 | 100.00 / 100.00 | 11 / 0 / 0 / 0 | 48s |
| `verbs/set-grants.ts` | — | 100.00 / 100.00 | 3 / 0 / 0 / 0 | 58s |
| `verbs/trace.ts` | 38.46 / 62.50 | 84.62 / 84.62 | 11 / 2 / 0 / 0 | 1m57s |
| `verbs/pet.ts` | — | 100.00 / 100.00 | 7 / 0 / 0 / 0 | 36s |

A dash means the first run decided: the existing cases already covered the file, so no weak case needed correcting. Scores count a timeout as detected and exclude `CompileError` mutants as instrumentation-only. Across the swept set the final runs kill 1,905 of 2,036 tested mutants: 94.25 total and 95.47 covered.

Open coverage after the sweep: 91 survivors and 26 no-coverage mutants, each with its recorded reason in the two lane reports; 14 timeouts are disclosed there. For the rest of the buddy tree, the plan's exclusion list above is the full statement: every file left out is a declaration, the drawn-sheet pipeline, a persistence helper other than the two swept, or the loop and workbench runner runs kept from before. No file the plan names lacks a run.
