---
kind: work
status: doing
updated: 2026-12-14
priority: P1
challenge: B
scores: 2,1,2,1,2
area: tooling
lane: wt/agent-a0f8798cfe95573db
plan: package-and-domain-layering
---

# Every plan-23 move on main is held by a dependency rule that is on at zero

## What

Owner ruling: every plan-23 move was meant to be born whole and enforced, with a rule for each move shape. For each plan-23 move already on main, name the `.dependency-cruiser.ts` rule that refuses the shape coming back, and add any rule that is missing. The moves include one-side engines leaving contracts, the server-to-server op types moving into the ports tier, the rpg engine moving to its domain, and the client data layer and server entry folder-cycle fixes. Rules are on at zero, never baselined. The ports tier is the known case: the server layer rules never name `ports`, and every `DOMAIN_TIERS` row still reads `enforced: false`. Turn on each tier the tree already satisfies.

## Why

The ports tier landed with no layer rows and the domain tier rules off, so nothing stops a moved shape from drifting back. Plan 23's test plan asks each dependency rule to refuse a planted edge.

## Done when

Each landed plan-23 move shape has a named rule that refuses a planted edge, every `DOMAIN_TIERS` row the tree satisfies reads `enforced: true`, and `pnpm depcruise` passes on main with no exception added for an existing site.

## Evidence

Filled at landing: what ran and where its output is.
