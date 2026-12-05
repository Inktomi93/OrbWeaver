---
kind: tooling
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,2,1,2
area: server
---

# The router declaration stays under the TS7056 size limit

## What

`packages/server/tsconfig.router.json` emits the `AppRouter` declaration right at the TS7056 limit: adding two fields to `MessageView` tripped "inferred type exceeds the maximum length the compiler will serialize" until `messageViewSchema` in `packages/contracts/src/chat/messages.ts` was annotated with its named type. Any procedure output that inlines a large object type can trip it again. Name the large output types at their schemas, or split the emitted router type, so the declaration has room. Source: `reports/lanes/2026-12-05-price-and-usage.md`.

## Why

A field added to any large wire view fails the router build with an error that names no field, and the next author has no way to tell why.

## Done when

Every procedure output over a size threshold emits as a named type, checked by a case or lint that names the offending schema; the router declaration builds with measured headroom stated in the report.

## Evidence

Filled at landing: what ran and where its output is.
