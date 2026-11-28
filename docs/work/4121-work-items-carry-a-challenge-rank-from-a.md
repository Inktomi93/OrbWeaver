---
kind: tooling
status: doing
updated: 2026-11-28
priority: P2
area: tooling
lane: wt/agent-aa403f379af150cd2
---

# Work items carry a challenge rank from a scored rubric, and the doc CLI sets, checks and filters it

## What

Board items have kind, priority, area and plan but no measure of how hard an item is, so every dispatch re-judges size and routing by hand. Add a rank field on the DMC scale D, C, B, A, S, SS, SSS, earned by a scored rubric, with doc CLI support and an overview by rank.

## Why

Owner ruling: a difficulty rank drives routing (local lane, fixer, builder, opus-builder, security-builder, owner), lane sizing and the unattended-run filter.

## Done when

The rank is one closed tuple in the doc tooling; pnpm doc item and pnpm doc set take --rank; the doc check refuses a value outside the tuple; a new overview groups open items by rank with plan and area filters; a written rubric scores each item on named axes and maps the total to a rank, with worked examples; red-first tests cover the tuple, the refusal, the flags and the overview.

## Evidence

Filled at landing: what ran and where its output is.
