---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: inference
lane: wt/agent-a443c924bc3c4031b
plan: unwired-code
---

# Delete the inference members nothing reads that the unwired judge pass found

## What

- `SdkMetadata.modelUsage.*` (packages/inference/src/backends/agent-sdk/runner.ts): written at inference agent-sdk/runner.ts:963; the runner keeps it out of the provider record on purpose (runner.ts:703) and takes tokens from usage, never modelUsage (runner.ts:944), so nothing reads it
- `InferenceRuntime.funnel.chat` (packages/inference/src/contract/api.ts): written at inference index.ts:408; the server calls runtime.funnel.embed only (server domain/embeddings/verbs/runtime-connection.ts:39,53); chat knobs resolve inside the turn path

## Why

Each member is written or declared and no production code reads it; the graph row, an ast-grep property-read sweep over ts and tsx and a literal rg found no reader outside tests. A dead member hides the live shape from the next author.

## Done when

Every listed member and its writers are gone; a scoped unwired graph run over the package reports none of the listed keys; the affected suites pass.

## Evidence

Filled at landing: what ran and where its output is.
