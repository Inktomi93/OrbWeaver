---
kind: bug
status: open
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: embeddings
plan: inference-flow
---

# The rebuild guard keeps a second guarded edit made while the first asks

## What

In the connection editor, two different rebuild-checked fields edited within one preview round trip lose the first write silently: the second preview replaces the first. Source: `reports/lanes/2026-12-11-cn15-connection-p2s.md` leg 3 draft.

## Why

A user's edit vanishes with no notice, which is data loss on a settings surface.

## Done when

A CT edits two guarded fields within one round trip and both land, each through its own confirm or one combined confirm, red first.

## Evidence

Filled at landing: what ran and where its output is.
