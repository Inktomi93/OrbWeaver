---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,0
area: inference
plan: model-facts
---

# Pricing, stop-keep and embedding ledger test gaps from the price, cut-call and ledger lanes

## What

From the three overflow lanes (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the cache TTL passed into the fallback-iteration cost path (`packages/inference/src/backends/anthropic-messages/iterations.ts`) is untested; a fee-priced rerank with no `search_units` is untested (`packages/inference/src/backends/wire/embedding-cost.ts`); a boundary mutant survives in `packages/contracts/src/inference/usage.ts`; no case pins the stored leg on a first-call Stop (`completedCalls === 0` in `packages/server/src/domain/chat/engine/engine.ts`); the keep path counts a cut call twice if the view load throws after the commit; image-embed concurrent batches have no ledger-order case. Unproven: the Anthropic five-minute and one-hour write split is not read.

## Why

Each is a branch a regression could break unseen; the double count is a real bug reachable by a fault.

## Done when

Each gap has a red-first case, the double count is closed in `keepStoppedReply`, and the Anthropic write split is read or shown not to reach usage.

## Evidence

Filled at landing: what ran and where its output is.
