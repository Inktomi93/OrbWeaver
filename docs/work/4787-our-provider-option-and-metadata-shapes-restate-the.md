---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Our provider option and metadata shapes restate the SDK's exported types by hand

## What

The wires declare their own provider-option bags and provider-metadata readers beside the option and metadata types `@ai-sdk/openai`, `@ai-sdk/anthropic` and `@ai-sdk/google` export, so an SDK bump that renames or retypes a field compiles green against our copy. Bind each to the SDK's exported type (`satisfies` or derive from it), keeping only the fields the SDK does not type. The site list is in the re-mine report `reports/lanes/2026-12-05-ai-sdk-remine.md`.

## Why

A hand copy of a vendor type drifts silently on a bump; a bound one fails `tsc`.

## Done when

Every provider option and metadata shape in the wires derives from or satisfies the SDK's exported type, typecheck passes, and the doc's ledger row moves to Adopted.

## Evidence

Filled at landing: what ran and where its output is.
