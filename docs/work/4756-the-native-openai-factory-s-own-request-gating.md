---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The native OpenAI factory's own request gating has no fixtures

## What

Moving the OpenAI chat route to `@ai-sdk/openai` brings that SDK's own gating: it strips samplers on reasoning models, normalises schemas and gates service tiers. Capture fixtures for each so a version bump that changes the gating shows as a parity difference. Source: lane report `reports/lanes/2026-12-04-model-facts-4653-4689-4693.md`.

## Why

Behaviour the SDK applies silently is a drop with no witness on our side.

## Done when

Parity cells or cases pin the native factory's sampler stripping, schema normalisation and tier gating, each sourced to the SDK.

## Evidence

Filled at landing: what ran and where its output is.
