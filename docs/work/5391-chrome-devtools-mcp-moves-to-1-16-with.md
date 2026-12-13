---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: major-dep-upgrades
---

# chrome-devtools-mcp moves to 1.16 with its heap adapter

## What

The `chrome-devtools-mcp` pin stays on 1.11.0. Version 1.16 moves its build output to `out/Default/gen/src` and minifies the heap worker, so the snap heap adapter's import path, its patch and the planted parse case must be re-derived.

## Why

The snap heap reader depends on internal paths of this package; staying pinned blocks every later fix in it.

## Done when

The adapter imports the 1.16 path, the patch is re-derived, and the snap heap cases pass on 1.16.

## Evidence

Filled at landing: what ran and where its output is.
