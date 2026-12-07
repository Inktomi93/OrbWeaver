---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 3,1,1,1,2
area: inference
lane: wt/agent-a6fb906dd8c056998
plan: model-facts
---

# Resolved narrows its base URL on HTTP wires and backends derive their methods from the served tasks

## What

Split the resolved connection type by wire so HTTP wires carry a `string` base URL, removing the no-base-URL throws in the Google, Anthropic and OpenAI-compatible model factories. Derive `ProviderBackend`'s methods from each wire's served tasks so the dispatcher's missing-method throw cannot be reached. Give the folded route features a type whose `concurrency` caps are required, since `foldFeatures` always starts from `WIRE_DEFAULT_FEATURES`, and delete the dead concurrency fallbacks in the Anthropic, Google, OpenAI-compatible and agent-sdk backends and the OpenAI-compatible embed and image-embed paths.

## Why

These throws guard states the types allow but no product path produces: connection writes refuse a missing URL and every served task has a method. The owner's rule is to close an unreachable branch with a type rather than leave it.

## Done when

The base-URL guards, the missing-method throw and the concurrency fallbacks are gone because the types forbid their states, and the typecheck passes on every world.

## Evidence

Filled at landing: what ran and where its output is.
