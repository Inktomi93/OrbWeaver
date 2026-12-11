---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 2,2,1,1,1
area: testing
plan: test-enforcement
---

# Test-constant rows that drive a state production cannot reach are ruled

## What

Read every `TEST_CONSTANT_HOMES` reason in `.dependency-cruiser.ts` that says the state is never stored, no door reaches it, or nothing ships it. For each, either make the state unrepresentable and delete the branch and the row, or name the route that does reach it (an import, an older stored row, a backup) in the reason.

## Why

The Spine-Testing law forbids minting a state production cannot produce, and `AGENTS.md` closes an impossible case with a type. A reason such as the one on `packages/inference/src/resolve/coherence.ts` says no door reaches the state.

## Done when

Every such reason names a real route, or its branch and row are gone.

## Evidence

Filled at landing: what ran and where its output is.
