---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: A
scores: 2,2,2,2,3
area: contracts
plan: model-facts
---

# A connection's declared facts and body shaping scope to a route

## What

Owner asked "what other shapes are wrong" (deja:46c4a72e-b143-4127-90fd-269d7193fc55). `user_connections.declared` in `packages/db/src/schema/connection.ts` holds one capability document and one flat features block (`packages/contracts/src/inference/capability/override.ts`, `packages/contracts/src/inference/connection.ts`), and `extras` and the transport body maps are connection-wide, so a declared price, prefill or window and the chat body extras apply to whichever route resolves. Split declared into a server block and entries keyed by route, with price on the route entry, and scope extras and transport to a route or api. Ship the numbered migration and move the stored rows.

## Why

Decision 3 gives a connection several route entries and decision 12 makes price route-owned; a flat declared block cannot state a fact for one route, and chat extras leak onto the responses body.

## Done when

A connection can declare a price and extras for one route and the other route resolves without them, with a case per field; the migration moves existing declared rows and the db tests pass; the client edit flow writes the scoped shape.

## Evidence

Filled at landing: what ran and where its output is.
