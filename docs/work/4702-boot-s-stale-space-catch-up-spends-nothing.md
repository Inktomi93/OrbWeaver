---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,2,1
area: embeddings
plan: model-facts
---

# Boot's stale-space catch-up spends nothing on a re-enabled owner's encoder

## What

`tests/server/domain/embeddings/persistence/disabled-owner-memory-trigger.int.test.ts` builds its own embedding connection against the corpus and asserts the boot catch-up spends a request on the alternate encoder once the owner is re-enabled. `spentSince()` comes back empty, so nothing was re-embedded: the disabled-owner half passes (nothing spent while disabled), the re-enable half does not (line 129).

## Why

The test is the only one left red in the embeddings tree after the route migration and the corpus republish, and its two halves are the whole point — a disabled owner's vectors are kept, and the sweep runs only once the owner is on. A catch-up that never fires on re-enable means the vectors stay in the old space silently, which is the class of bug decision 7 exists to prevent.

## Done when

The cause is named in the test or the code: either the space no longer reads as stale for that connection after `0046`/the corpus republish, or `detachStaleSpaceReindex` no longer reaches it. The case passes on a tree booted from `packages/db/src/migrations`, and if the fixture was what changed, the case says so in its comment rather than being deleted.

## Evidence

Filled at landing: what ran and where its output is.
