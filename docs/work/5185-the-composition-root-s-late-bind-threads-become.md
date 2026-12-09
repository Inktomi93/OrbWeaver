---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: A
scores: 2,2,2,1,2
area: server
blocked: on 5189
plan: package-and-domain-layering
---

# The composition root's late-bind threads become ports or events

## What

Judge each late-bind thread `packages/server/src/entry/compose/services.ts` names (`materializeBackgroundOp`, `embedReindex`, `resolveViewerVisibility`): turn each into a port the lower domain declares or an event the lower domain publishes, or fix it as a real cycle.

## Why

Each late-bind exists because two domains need each other at construction time, which is the loop the tier table forbids.

## Done when

No late-bind thread remains in `services.ts`, or each remaining one is a port or an event the tier table allows, with its composed integration test passing.

## Evidence

Filled at landing: what ran and where its output is.
