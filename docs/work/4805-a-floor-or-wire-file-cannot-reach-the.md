---
kind: tooling
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,1,1,2
area: tooling
plan: model-facts
---

# A floor or wire file cannot reach the shell through a tier-free inference file

## What

Dependency-cruiser checks the inference tier edges only between named areas, so a loose root file, an unclassified area directory or the package door `packages/inference/src/index.ts` relays a floor-to-shell edge with no violation. Add `inference-area-classified`, built from `INFERENCE_AREAS` and the root files, and `inference-no-own-door`; build the tier rules from one tier table so a new area must name its tier. Source: `reports/lanes/2026-12-05-inference-gate-audit.md` item 1.

## Why

The filing rule in `docs/plans/model-facts/design.md` says the floor imports kit, contracts and itself; today it holds only for direct edges. ADR 0015 claims a gate catches a loose root module, and an imported one passes every gate.

## Done when

Both rules are on at zero sites; each plant shape in the audit report fails `pnpm depcruise` under the new rule's name; ADR 0015's enforcement sentence names the rule; `tests/tooling/native-inference-area-classification.test.ts` joins the repository integrity tests in `lefthook.yml` or is deleted as redundant with the rule.

## Evidence

Filled at landing: what ran and where its output is.
