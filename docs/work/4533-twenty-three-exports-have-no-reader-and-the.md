---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,2,2,2,1
area: tooling
lane: knip-debt
plan: buddy
---

# Twenty-three exports have no reader, and the pre-push knip checks fail on them

## What

`pnpm knip` reports 15 unused exports and 8 unused exported types, and `pnpm knip:prod` reports unused `@internal` tags in `packages/server/src/transport/trpc/context.ts`. The exports are the day's own contract work: the rule-proposal mode tuple and schemas (`contracts/src/buddy/index.ts`), the reasoning/compaction tuples (`contracts/src/buddy/trace.ts`), the `resolveExplain` fact schemas (`contracts/src/inference/capability/explain.ts`), `resolveRulePresetKnobs`, `outputReserveOf`, `NAMED_WAIT_SELECTORS`, and `DenChoice`.

Each is either a tuple that should be the one source and has no importer, or an internal symbol exported for no reason.

## Why

Both knip checks are pre-push gates. An export with no reader is a public promise nobody keeps, and a tuple that is supposed to be the one vocabulary but is only read by its own mapped Record is a second copy waiting to drift.

## Done when

Both knip checks exit 0 on main: each symbol either gains its real importer (the tuple is imported where its union is used), loses its `export`, or records why it is a deliberate door with the mechanism the repo already has; the unused `@internal` tags are removed or their readers found.

## Evidence

Filled at landing: what ran and where its output is.
