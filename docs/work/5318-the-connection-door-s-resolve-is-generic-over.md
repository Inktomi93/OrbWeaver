---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 2,1,1,1,2
area: inference
plan: typed-enforcers
---

# The connection door's resolve is generic over the task and casts to a resolved task are refused

## What

`ConnectionService.resolve` in `packages/server/src/domain/connection/contract/service.ts` drops the runtime's task generic, forcing `as Resolved<...>` casts at `services.ts`, `image-provider-ops.ts`, `runtime-inference.ts`, `populate.ts`, `resync.ts` and `round-connection.ts`. Make it generic, remove every cast, and add a rule refusing `as Resolved<` so the next one fails lint. Fold in the sole-item reply read: one door function replaces the `items[0]?.text ?? ""` sites that silently accept a broken contract `side-turn.ts` throws on. Sources: inference reads 11 (P3-2, L4), 12 (F5) and 13 (F3, F6, L2, L4).

## Why

A cast to a resolved task hides a wrong task kind from `tsc` in every domain that resolves a connection.

## Done when

No `as Resolved<` remains, a planted one fails lint, and the sole-item read has one home with the broken-contract case refused.

## Evidence

Filled at landing: what ran and where its output is.
