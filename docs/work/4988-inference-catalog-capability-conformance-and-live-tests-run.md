---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
plan: model-facts
---

# Inference catalog, capability, conformance and live tests run the product without copies

## What

Fix the audit findings in `tests/inference/catalog/`, `tests/inference/capability/`, `tests/inference/conformance/` and `tests/inference/live/`: the hand-assembled cost fold in `catalog/openrouter-no-price-marker.int.test.ts`, redeclared week and day constants in `catalog/mirror-unchanged-refresh.int.test.ts`, the control that cannot fail in `conformance/unsupported-settings.suite.int.test.ts`, the hand-listed billing codes in `conformance/rate-limit-retry.suite.int.test.ts`, the planner rules re-derived in `live/cross-route.fixtures.ts`, the hand-built rows that replace the shipped capability in the live built-in cases, and the P3 bundle (warn-line text to move into `list-copy.ts`, endless chat edges to `finiteReplies`, recomputed cost formulas to stated literals, tautologies, same-case controls).

## Why

The full-read audit found cases that copy production rules or tables so they agree with a broken product. Findings with file and line are in the scratchpad audit reports for shards four and five.

## Done when

Each listed finding is fixed or refused with evidence; each changed case is proved red against a planted production break; live cases still pass with `E2E_LIVE=1` where run; `pnpm test` on the changed files and `pnpm lint:eslint:changed` pass.

## Evidence

Filled at landing: what ran and where its output is.
