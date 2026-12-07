---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
lane: wt/agent-a9335882c567531f6
plan: model-facts
---

# The inference tree's files and contract folder match its stage layout

## What

Owner-relayed review of the rebuilt package (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the top-level stages are right, but the files inside were reorganised around, not through. `packages/inference/src/resolve/resolve-task.ts` grew from 662 to 901 lines and mixes the warm, reader registration and the fact fold; `packages/inference/src/catalog/endpoint.ts` (1,260), `packages/inference/src/backends/openai-compat/chat.ts` and `packages/inference/src/backends/agent-sdk/runner.ts` are each one file doing several jobs. `packages/inference/src/contract/` is 40 flat files: `funnel.ts` names a concept the tree no longer has, `side-gen.ts` sits beside `side-generation.ts`, `structured.ts` beside `structured-turn.ts`, and three `agent-sdk-*` files. `backends/v4/` names a spec version, not what it is. The door's own logic is 4811.

## Why

A cold agent finds code by its stage name; a file named for a removed concept or two files with one name send it to the wrong place.

## Done when

After the keys and backends lanes merge: `resolve-task.ts` and `endpoint.ts` split along their seams (warm, registration, fold; per reader), with no behaviour change; `contract/funnel.ts` is renamed or folded; the side-gen and structured pairs each become one home or carry names that say how they differ; `contract/` groups by stage if the inference type-home ruling allows it, otherwise the reason is recorded; `backends/v4/` is renamed for the adapter it holds; depcruise and every inference suite pass.

## Evidence

Filled at landing: what ran and where its output is.
