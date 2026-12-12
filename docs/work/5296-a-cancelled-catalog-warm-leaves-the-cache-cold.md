---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a85ede1656c9f3c44
plan: inference-flow
---

# A cancelled catalog warm leaves the cache cold instead of holding a failure

## What

`packages/inference/src/catalog/mirror.ts` holds every warm failure for `FAILED_WARM_HOLD_MS`, including one the warm's own abort caused when its last caller cancelled (`joined-warm.ts`), so for ten seconds healthy servers read as failed: estimated windows, "not listed" models, undetected Custom servers. Source: `reports/code-reviewer/2026-12-11-inference-read-6-catalog-roles.md` P2-1.

## Why

A user's Stop during a cold list fetch should not poison the next ten seconds of resolves.

## Done when

After a cancelled warm a healthy fetch succeeds at once, proven red first.

## Evidence

Filled at landing: what ran and where its output is.
