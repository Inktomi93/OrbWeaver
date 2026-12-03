---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: B
scores: 1,1,2,1,1
area: security
lane: buddy-security
plan: buddy
---

# A dev trial stamps a plugin slug the bundle cannot choose

## What

`trialRun` in `packages/server/src/domain/plugin/verbs/trial-run.ts` passes `slug: manifest.id` from the model-written bundle into `buildPluginBridge`. Stamp the trial with a slug derived from its minted `trialId`, or refuse slug-keyed card-state operations in the trial phase.

## Why

The card-state reads in `packages/server/src/domain/plugin/substrate/bridge.ts` key on that slug and the trial phase allows reads, so a bundle that declares an installed plugin's id with `character.card_state` reads that plugin's card data on the user's characters. That breaks D148. Found by the security review of the unpushed range and confirmed by reading the code.

## Done when

A red-first case in `tests/server/domain/plugin/verbs/trial-run.int.test.ts` proves a trial bundle that names an installed plugin's id cannot read that plugin's card data, and passes.

## Evidence

Filled at landing: what ran and where its output is.
