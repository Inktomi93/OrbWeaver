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

# Inference plan, resolve and roles tests run the product without copies

## What

Fix the audit findings in `tests/inference/plan/`, `tests/inference/resolve/` and `tests/inference/roles/`: the re-implemented sampler-key rule in `roles/hosted-openai-compat-wire.int.test.ts`, the embed body never recorded in `roles/embed-knob-warning.int.test.ts`, the hand-spelled catalog key absence in `resolve/cancellation.int.test.ts`, and the P3 bundle (warning and refusal sentences to export, recomputed cost in `side-gen.int.test.ts`, the vacuous property in `route-choice.int.test.ts`, raised timeouts to the `slow` tag, missing same-case controls).

## Why

The full-read audit found cases whose expected value comes from the same table production writes with, or that never observe the wire they claim. Findings with file and line are in the scratchpad audit reports for shards six and seven.

## Done when

Each listed finding is fixed or refused with evidence; each changed case is proved red against a planted production break; `pnpm test` on the changed files and `pnpm lint:eslint:changed` pass.

## Evidence

Filled at landing: what ran and where its output is.
