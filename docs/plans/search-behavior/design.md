---
kind: plan
status: active
updated: 2026-12-13
rank: 29
---

# Every search surface escapes, matches and falls back the same way

## Goal

Every search box in the app escapes the user's input, matches terms, and falls back when it finds nothing, the same way everywhere, from one shared implementation.

## Shape

Each item gets re-derived against the tree first. The search surfaces are listed, the matching and escaping rule goes in one home, and each surface reads it, with a case that fails on drift.

## Rejected

One line per option and the reason it lost.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each red-first test and its planted control; the suites that run.
