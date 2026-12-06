---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,0,1,1,0
area: server
plan: model-facts
---

# Stats money paths left unpinned by the price-and-usage lane

## What

P3s from the price-and-usage lane's final review, boarded under the owner's ruling (deja:46c4a72e-b143-4127-90fd-269d7193fc55). `canonRowOf` in `packages/server/src/domain/chat/substrate/stats-delta.ts` passes stored legs unparsed though its comment says they are parsed; the Models tab input line and a local day spanning two UTC buckets (the stats feature's local calendar fold) are unpinned; the character grain's leg sample counters in `packages/server/src/domain/stats/substrate/rebuild-rollups.ts` survive mutation; the unstated-reason change in `packages/server/src/domain/chat/persistence/canon-write.ts` has no reaching test; mutants survive in the agent-sdk runner's synthetic frame, the usage cache-write guard, the embedding usage writer's estimated direction and the engine's cut-call cost details. Suspicion: a hand-made restore bundle could store an estimated image cost that stats show unmarked.

## Why

Money paths with surviving mutants can change a user's totals with every test green.

## Done when

Each listed path has a case that goes red under its mutant; `canonRowOf` parses or its comment matches; the restore suspicion is reproduced and closed by a type, or recorded as unreachable with evidence.

## Evidence

Filled at landing: what ran and where its output is.
