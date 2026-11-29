---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: client
lane: wt/agent-a475cc31a5b2a225e
plan: unwired-code
---

# View transition calls use the object form or drop it

## What

VtStartArgument.update and .types (packages/client/src/lib/view-transition.ts) are untouched; the product never passes the object form.

## Why

An untouched union member is a promise no caller keeps.

## Done when

The argument type narrows to the forms the product passes, or a caller uses typed transitions.

## Evidence

Filled at landing: what ran and where its output is.
