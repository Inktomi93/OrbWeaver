---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,0,1,1,0
area: plugins
lane: tooling-p3
plan: buddy
---

# The Research Familiar example plugin gets a name that does not collide with the Familiar

## What

The example plugin "Research Familiar" shares its noun with the Familiar companion that lives in the Den, so the wiki, Settings → Plugins and the plugin list show two different things called a Familiar.

## Why

A new user reading "Familiar" cannot tell the lookup plugin from the companion.

## Done when

The showcase plugin carries a name without "Familiar" in its manifest, copy and wiki rows, and its version is bumped so seeded installs take the rename.

## Evidence

Filled at landing: what ran and where its output is.
