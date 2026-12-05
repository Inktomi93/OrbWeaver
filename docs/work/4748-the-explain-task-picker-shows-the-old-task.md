---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: client
plan: model-facts
---

# The explain task picker shows the old task and flashes a skeleton on every switch

## What

In `connection-editor.tsx` the pick is held in the transition, so the trigger reads the old task until the new explanation loads; `connection-explain.tsx` swaps every switch to a skeleton, even for a cached answer, collapsing and regrowing the block. Keep the pick in plain state, defer only the read with `useDeferredValue`, and keep the old facts on screen marked busy until the new ones land; update the explain-task CT that pins the skeleton. Source: `reports/ux-reviewer/2026-12-04-model-facts-small-surfaces.md` P2-1 and P2-2.

## Why

The picker names the wrong task for up to half a second and the page shifts twice per switch.

## Done when

The trigger names the picked task at once, a cached switch shows no skeleton and no layout shift, a slow switch keeps the old facts marked busy, with CTs.

## Evidence

Filled at landing: what ran and where its output is.
