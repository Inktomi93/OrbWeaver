---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,0
area: client
plan: model-facts
---

# The connection limits step is reachable by a test, and the DeepSeek state round names its strict-tools route

## What

From the route-scoped declared lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): no add flow creates a connection with route facts and the limits step has no door a test can mount, so its write is covered only at the lib level; the DeepSeek state round on the plain route does not say whether the `/beta` strict-tools route would carry its tools more strictly.

## Why

A write path no test reaches can break unseen; a route choice with no reason is a guess.

## Done when

A CT drives the limits step through a product flow that sets route facts; the state round states which DeepSeek route it prefers and why, with a case.

## Evidence

The limits-step half: add-model-on-key carries the source connection's server block and each route entry's features and body fields for the routes the row still offers (packages/client/src/features/credentials/lib/connection-route-scope.ts serverStatementsOf), and tests/client/features/credentials/components/add-model-on-key-limits.ct.tsx drives the limits step through that flow with route facts set, a stale route entry included; red with the carry removed and with the route filter removed. The DeepSeek half: the state round now goes to whichever route carries it, which states the route and the reason, and the DeepSeek state-round suite passes on main.
