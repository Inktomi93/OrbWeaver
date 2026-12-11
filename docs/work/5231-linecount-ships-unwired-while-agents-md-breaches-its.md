---
kind: tooling
status: blocked
updated: 2026-12-11
priority: P2
challenge: SS
scores: 2,2,0,0,1
override: SS
area: tooling
blocked: owner
---

# lineCount ships unwired while AGENTS.md breaches its own 200-line cap

## What

`tooling/src/floor/prose/prose-rules.ts:198` exports `lineCount` with zero importers since the floor refactor — `scripts/hotspots.ts:90` defines a namesake local that would pass a careless grep re-derivation. `writing.md:55-56` caps always-on text under 200 lines; AGENTS.md stands at 206, breached since `146154334e` after riding exactly 200 for two commits.

## Why

An unwired checker caught nothing while the cap it guards broke silently; the near-miss history shows the boundary hugging was chronic.

## Done when

After the cap-shape ruling: wire `lineCount` into the prose floor check (`prose-references.ts` already imports the module), bring the tree to the ruled shape, and plant the red-before case.

## Evidence

Filled at landing: what ran and where its output is.
