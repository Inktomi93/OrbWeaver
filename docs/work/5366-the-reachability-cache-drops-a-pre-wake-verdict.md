---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# The reachability cache drops a pre-wake verdict and a superseded key's entry

## What

Two cache issues in openai-compat reachability from `reports/code-reviewer/2026-12-12-iw24-review.md`: an in-flight `probe` that resolves after a wake's `invalidate(baseUrl)` can `remember` a pre-wake verdict (a race older than iw24), and a rotated credential's entry is never evicted until the next wake. Make a probe started before an invalidation unable to write after it, and evict a key's entry when its credential changes.

## Why

A pre-wake verdict can report a woken server as unreachable.

## Done when

A case starts a probe, invalidates before it resolves, and reads the post-wake verdict; a rotated key's old entry is gone.

## Evidence

Filled at landing: what ran and where its output is.
