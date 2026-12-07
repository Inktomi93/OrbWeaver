---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
plan: model-facts
---

# Connection and embedding identity tests run the product without copies

## What

Fix the audit findings in `tests/server/domain/connection/` and `tests/server/primitives/embedding-generation/`: the hand-copied generation id in the cold and warm case of `identity.int.test.ts`, the fabricated probe result in `verbs/revoked-key-readout.int.test.ts`, the copied stored-config code and the missing control in `persistence/connections.int.test.ts`, the raw temp folder in `local-light-cold-cache.suite.int.test.ts`, and the P3 bundle (single-element absence check, redeclared peer address and warm-hold window, copied refusal sentences, overclaiming titles, the real sleep in `sdk-probe-abort.int.test.ts`, raised timeouts, the relative import of a door file).

## Why

The full-read audit found the cold and warm identity case can agree with itself while production re-indexes, and other cases that skip the production path they name. Findings with file and line are in the scratchpad audit reports for shards seven and eight.

## Done when

Each listed finding is fixed or refused with evidence; the identity case mints both ids through `resolveGeneration` and goes red when the cold read moves the id; `pnpm test` on the changed files and `pnpm lint:eslint:changed` pass.

## Evidence

Filled at landing: what ran and where its output is.
