---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
lane: wt/agent-a7d058fb772a52417
plan: package-and-domain-layering
---

# The client data layer's bus, tRPC client and invalidation files form no import cycle

## What

A dependency-cruiser module graph of `packages/client/src` shows one strongly connected set: `data/bus`, `data/trpc.ts`, `data/invalidation.ts`, `data/invalidation-automation.ts`, `data/invalidation-carrier.ts`, `data/invalidation-reads.ts`, `data/invalidation-user.ts` and `data/use-invalidation.ts`, with `data/bus` and `data/trpc.ts` importing each other. Find the type or value each back edge carries and move it to the lower file so the set becomes a chain.

## Why

The files import each other across folders in both directions (no file-level cycle; the folders tangle), so no folder owns its half of the bus and invalidation contract and each change touches both.

## Done when

The `packages/client/src/data` folder graph holds no folder cycle, and a folder-scope circular rule (5165) scoped to it passes.

## Evidence

Filled at landing: what ran and where its output is.
