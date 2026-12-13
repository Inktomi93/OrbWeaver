---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: D
scores: 1,0,0,1,0
area: rpg
plan: inference-flow
---

# The rpg tool-round fallback to extraction loads its refs once and logs what it ran

## What

In `packages/server/src/domain/rpg/tools/rounds/tool-round.ts`, a round that falls back to extraction looks up its extraction refs twice, and the cancel log names the extraction a cheap tool round. Found by the cb-inference code review (F4).

## Why

A wasted read on every degrade, and a log line that misnames what ran.

## Done when

The degrade path reads the refs once, and the cancel log names the vehicle it actually ran, shown by a case.

## Evidence

Filled at landing: what ran and where its output is.
