---
kind: work
status: doing
updated: 2026-12-15
priority: P1
challenge: B
scores: 2,1,2,1,2
area: tooling
lane: wt/agent-a0f8798cfe95573db
plan: package-and-domain-layering
---

# Every plan-23 move on main is held by a dependency rule that is on at zero

## What

Owner ruling: every plan-23 move was meant to be born whole and enforced, with a rule for each move shape (deja:97933d8c-900f-4f62-977c-25fff656bf66). For each plan-23 move already on main, name the rule that refuses its shape coming back, add any that is missing, and plant the edge to prove it. Moves and holders:

- server-to-server op and port types into the ports tier: the generated `ports-file-*` and `domain-tier-*` rules in `.dependency-cruiser.ts`;
- the rpg engine into its domain, and the client data layer and server entry folder-cycle fixes: their own rules, named or added;
- one-side engines leaving contracts (5177, 5178): not an import edge, so no dependency-cruiser rule can hold them; their holder is 5176, which is not built, so this shape is unheld until 5176 lands.
  The server layer rules `server-primitives-reaches-up-to-nothing`, `foundation-reaches-up-to-nothing` and `infra-below-domain`, and `SERVER_TEST_TIERS`, never name `ports`, though `SERVER_TIERS` in `tooling/src/floor/shared-facts/placement.ts` ranks it above infra: add it, deriving the alternation from `SERVER_TIERS`. Every `DOMAIN_TIERS` row reads `enforced: false`; whole-tree `pnpm depcruise` reads zero `domain-tier-*` warnings for every tier, and the table's header requires the compose census to read zero too before a tier turns on.

## Why

The ports tier landed with no layer rows and the domain tier rules off, so nothing stops a moved shape from drifting back. Plan 23's test plan asks each dependency rule to refuse a planted edge.

## Done when

Each landed move shape with an import edge has a named rule that refuses a planted edge, a planted import from `infra`, `foundation` or `primitives` into `packages/server/src/ports/` is refused, and every tier that reads zero in both `pnpm depcruise` and the compose census reads `enforced: true`, with the rest listed with their edges.

## Evidence

The move rules and the ports tier in the server layer rules landed in 139a7e8d5f: each plan-23 move shape with an import edge has a named rule that refuses a planted edge. 767a8048b3 enforces the base, turns, host and aggregators tiers. Each reads zero in the compose census (`main-all9/out/shapes.json` in the claude-b job folder, on 68a996a672) and zero in whole-tree `pnpm depcruise`, which stays at zero errors with the placement rule on. The suites reading the tier table pass: `tests/tooling/native-domain-tiers.test.ts`, `native-domain-codecs`, `native-config-paths`, `compose-edges`, `ports-census` and the codemod fixtures. Left: entities, rooms and features, held by the census's six refused edges (see 5184).
