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

# Inference backend tests run the product without copies or vacuous checks

## What

Fix the audit findings in `tests/inference/backends/` and `tests/contracts/inference/`: the tautological leaf equality in `facts-wire.contract.test.ts`, the testkit self-test in `agent-sdk/regression-edge.int.test.ts`, the fake throwing Query in `agent-sdk/child-credential.fixtures.ts`, overclaiming titles in `sampler-account.test.ts` and `warnings.contract.test.ts`, the swap-blind order check in `openai-compat/image-edit-references.int.test.ts`, the any-throw refusal row in `openai-compat/image-embed-route.int.test.ts`, the hand-copied own-server feature list and `vllm_xargs` spelling in `own-server-refusals.int.test.ts`, and the P3 bundle in the audit digests (copied sentences and constants to export from zero-import homes, missing same-case controls, stale history comments, the spare reply in `server-refusals.int.test.ts`).

## Why

An audit of every inference test read in full against Spine-Testing §9 found cases that cannot fail or restate production instead of importing it, so a regression passes green. Findings with file and line are in the scratchpad audit reports for shards one to three.

## Done when

Each listed finding is fixed or refused with evidence; each changed case is proved red against a planted production break; copied constants import a production export; `pnpm test` on the changed files and `pnpm lint:eslint:changed` pass.

## Evidence

Filled at landing: what ran and where its output is.
