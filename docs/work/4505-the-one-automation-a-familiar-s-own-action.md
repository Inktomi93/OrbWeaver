---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,1
area: server
lane: loop-polish
plan: buddy
---

# The one automation a familiar's own action causes has no trace join

## What

A build step cannot fire a rule (4482, refuted). The hatch can: the hatch's pet-sheet store writes an asset, and that write emits `asset.created` at depth 0 (`packages/server/src/domain/buddy/verbs/hatch-run.ts:172` → `packages/server/src/domain/assets/verbs/store.ts:34`), which is a member of `DOMAIN_TRIGGER_TYPES` (`packages/contracts/src/automation/index.ts:76`). So a person hatching a familiar can have a rule fire, and nothing records which action caused it.

`automation_fires` carries no workload or step ref (`packages/db/src/schema/automation.ts:204-244`), and the hatch is not on the build's ring: the ring's union (`packages/contracts/src/buddy/trace.ts:123-130`) is exhaustive, so a new record kind is a `tsc` failure rather than a silent gap.

The refutation report names this as the nearest real producer — a different join from the one 4482 asked for, with an actual writer.

## Why

It is the one side effect of the familiar's own action a person cannot infer from what they saw: they hatched a familiar and a lore entry or a transcript changed. One record joining the fire to the hatch action is the whole ask, and the hatch id is already the asset's.

## Done when

A fire caused by a hatch records the hatch (and its asset) on the hatch run's trace, naming the trigger, the rule and the fire's outcome; a test hatches with a rule watching `asset.created` and asserts the record reads back in order with the hatch's other records. The union's exhaustive switch is extended, never defaulted.

## Evidence

Filled at landing: what ran and where its output is.
