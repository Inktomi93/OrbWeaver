---
kind: bug
status: open
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,2,1,2,1
area: inference
plan: model-facts
---

# A dated snapshot misses the explicit prompt-cache rows

## What

The widened explicit-cache rows match `gpt-6.2-astra` and `gpt-6.2-sol` but not a dated snapshot of either, while the window and reasoning rows accept an optional `-YYYY-MM-DD` suffix. A connection pinned to a dated snapshot therefore loses cache markers its generation supports.

## Why

A snapshot is the same generation with a fixed version; dropping the suffix is how a point release inherits, and a dated one should too. The omission under-charges every repeated prefix on that id.

## Done when

Every explicit-cache row accepts the same optional dated suffix its sibling window and reasoning rows do, a case pins a dated `gpt-6.2-*` id to its cache markers, and the vendor cite covers the snapshot spelling.

## Evidence

Filled at landing: what ran and where its output is.
