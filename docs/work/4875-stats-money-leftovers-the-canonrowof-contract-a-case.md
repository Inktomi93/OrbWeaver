---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,0
area: server
plan: model-facts
---

# Stats money leftovers: the canonRowOf contract, a case that cannot fail, and price formulas restated in tests

## What

P3s from the stats money review (deja:46c4a72e-b143-4127-90fd-269d7193fc55). `canonRowOf`'s doc in `packages/server/src/domain/chat/substrate/stats-delta.ts` says rows arrive parsed, but the rebase snapshot passes raw rows, and the type does not enforce it; the warm-join case in `tests/inference/resolve/facts-changed-event.int.test.ts` stays green with its fix removed; the core physical helper and the stop-keeps suite derive expected cost from the subject's own formula; the imagery import case asserts a refusal by file name in the error text and hand-copies the schema version; suspicion that a chat bundle carrying estimated token provenance reaches the rebuild's leg counters; `MeteredRoomOptions` is exported and never re-exported.

## Why

A doc the type does not hold, a case that cannot fail and a formula checked against itself each let a money bug pass.

## Done when

`canonRowOf` takes a parsed type or its doc says raw; the warm-join case fails without its fix; each expected cost is a literal figure; the import case asserts a typed refusal and reads the schema version from its home; the bundle suspicion is reproduced or recorded unreachable; knip is clean.

## Evidence

Filled at landing: what ran and where its output is.
