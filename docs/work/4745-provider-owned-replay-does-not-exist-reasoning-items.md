---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: A
scores: 2,2,1,2,2
area: inference
plan: model-facts
---

# Provider-owned replay does not exist: reasoning items and provider-executed tool results are not re-sent by id

## What

The turns planner was meant to own provider-owned replay: Responses reasoning items re-sent with their stored item id and provider-executed tool items re-sent verbatim. Today `responses.ts` sends `store: false`, the vendor metadata witness records the item id as unread because nothing the vendor kept is named, and `v4/stream.ts` replays nothing of a provider-executed result. Building it needs the vendor to keep the items (`store: true` or encrypted reasoning include), item persistence on our side, and the turns planner choosing the replay per route. Source: the 4669 lane's design note.

## Why

A route that loses its reasoning between turns pays for it again and can answer worse; the plan named this as the turns planner's job and the mechanism was never built.

## Done when

On a route that supports it, a multi-turn conversation re-sends prior reasoning by item id or encrypted content and provider-executed tool results verbatim, chosen by the turns planner, with cases per route; on a route that does not, the drop is witnessed with its source.

## Evidence

Filled at landing: what ran and where its output is.
