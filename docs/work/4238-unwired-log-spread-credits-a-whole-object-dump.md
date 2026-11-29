---
kind: tooling
status: doing
updated: 2026-11-29
priority: P2
challenge: B
area: tooling
lane: claude-b
plan: unwired-code
---

# Unwired log-spread credits a whole-object dump wrapped in a literal

## What

The log-spread pass treats any object literal as built for the line (`tooling/src/unwired/graph/keys.ts` `#builder`, `freshObject`, `#builtForLine`), so `{ ...row }` wrapped in a helper or passed as a literal credits every member of the row.

## Why

D360 excludes whole-object dumps; review planted `wrap(row)` and `probe(log, { ...stored })` and both credited unread members. Ride along: the product-module set ignores the two separate programs, an `import type` from a build script pulls it into the product, and nothing tests the transitive depth.

## Done when

Both planted shapes stay reported, a planted control goes red on today's code, the law row in `docs/law/unwired-fields-scan.md` states the rule, and the three ride-along gaps each have a test.

## Evidence

Filled at landing: what ran and where its output is.
