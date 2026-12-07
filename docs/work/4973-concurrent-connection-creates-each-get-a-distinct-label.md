---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,0,1,1,0
area: server
plan: model-facts
---

# Concurrent connection creates each get a distinct label

## What

From the cross-route suite (4961): `mintConnectionLabel` in `packages/server/src/domain/connection/verbs/connections.ts` reads the owned labels, then inserts, so two concurrent creates for one provider and model fail with a raw `UNIQUE constraint failed: user_connections.owner_id, user_connections.label`.

## Why

A double submit or two tabs shows the user a raw database error.

## Done when

Concurrent creates each get a distinct label, or the second gets a typed refusal, pinned by a concurrent case.

## Evidence

Filled at landing: what ran and where its output is.
