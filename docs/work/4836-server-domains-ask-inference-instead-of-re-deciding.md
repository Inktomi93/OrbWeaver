---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: A
scores: 2,1,2,2,2
area: server
plan: model-facts
---

# Server domains ask inference instead of re-deciding route facts

## What

Owner asked "what other shapes are wrong" (deja:46c4a72e-b143-4127-90fd-269d7193fc55). Server code re-decides what inference owns: `honorsAssistantPrefill` and `prefillStoodDownByTools` in `packages/server/src/domain/chat/engine/pipeline.ts` repeat the compose row and its warning, and the same file drops tools before the request beside the compose tools-uncarried row; `hasStructuredWriter` in `packages/server/src/domain/rpg/substrate/readonly-axis.ts` reads the structured carriers itself; `packages/server/src/domain/connection/persistence/local-light-seed.ts` tests provider id and model name to decide the image role; `packages/server/src/entry/boot/local-light-prefetch.ts` tests a re-declared provider id instead of the wire; `packages/server/src/domain/stats/substrate/rebuild-rollups.ts` holds a third copy of the agent-sdk notional rule; `resolveChat` takes a loose `wire` option from three domains; `packages/server/src/domain/credentials/persistence/runtime-scope.ts` and `packages/server/src/domain/connection/persistence/provider-rows.ts` take the first route as the wire; `packages/server/src/domain/buddy/persistence/loop.ts` re-declares the OpenRouter sidecar shape; `packages/server/src/domain/connection/contract/stored.ts` and the seed migrate old capability shapes on read; provider-definition identity is spelled twice. Each moves to inference or contracts, or reads its answer.

## Why

The domain decides what to send and inference decides whether a route carries it (`docs/plans/model-facts/design.md`); a second decider drifts from the planner and emits a second witness for one fact.

## Done when

No server file branches on provider id, model name or wire for a route fact; the prefill and tools stand-downs come from the compose result only; the notional rule and sidecar shape have one home; `resolveChat` takes the connection; the touched suites and the server typecheck pass.

## Evidence

Filled at landing: what ran and where its output is.
