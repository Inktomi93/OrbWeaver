---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,2
area: tests
lane: tail-work
plan: buddy
---

# Mutation coverage of the buddy tree is two files of eighty-eight

## What

The instrument mutates only what it is handed (`tooling/src/floor/testing/stryker-config.ts:55`, `mutate: []`), so coverage is whatever a lane names. So far that is `verbs/loop.ts` (907 mutants, 69.89 total / 72.49 covered), `verbs/run-workbench.ts` (a `--tests`-scoped verdict), and outside the domain `workbench/src/check-command.ts` + `check-verdict.ts` and `inference/src/catalog/detect.ts`.

`packages/server/src/domain/buddy` holds **88** source files and `packages/workbench/src` holds 27; the swept set is two of the first and two of the second. The substrate (`context.ts`'s copy/trim/compaction math, `prompt.ts`, `companion.ts`), the persistence helpers, the serde and portability checks, and every verb except the loop and the workbench runner have no run at all.

## Why

4379 and 4391 read like a tree-wide verdict, and a reader will take them that way. Mutation is expensive per file (about eleven minutes for 85 mutants on a loaded box), so it should be a scoped plan with the scope written down, not an impression of coverage.

## Done when

The pure, high-churn substrates are swept in a named order (context, prompt, companion, persistence/loop, serde + portability, then the remaining verbs), each with a recorded verdict in its report; files deliberately left out say why. The plan is stated where the items live so the next reader can see what is and is not mutation-tested.

## Evidence

Filled at landing: what ran and where its output is.
