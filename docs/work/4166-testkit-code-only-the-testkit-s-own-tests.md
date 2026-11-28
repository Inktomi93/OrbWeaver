---
kind: tooling
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: tooling
lane: wt/agent-a880ecc8557247461
plan: unwired-code
---

# Testkit code only the testkit's own tests reach reports as testkit-self-only

## What

The graph roots testkit self-tests (tests/support/\*\*/\*.int.test.ts, a knip tests/support entry) as consumer roots (graph/roots.ts), and livenessBucket (graph/analyse.ts:646) files a unit any consumer reaches as consumer-only, so testkit helpers that exist only for the testkit's own tests read the same as code a consumer really uses; a whole-tree run reports consumer-only=2 and testkit-only=0, and tests/support/iso/corpus-search.ts was live through tests/support/node/corpus-search-publication.int.test.ts alone.

## Why

The owner wants to see testkit code built only to keep tests alive; a unit only its own self-test reaches is that case, and a consumer root hides it.

## Done when

A unit reached only from a testkit self-test, and from no product test or other consumer, reports in its own testkit-self-only bucket naming the self-test, a red-first test in tests/tooling/unwired plants the case, and a whole-tree run lists the units that move.

## Evidence

Filled at landing: what ran and where its output is.
