---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: test-foundation
---

# The native OpenAI factory's other request rewrites have no fixtures

## What

4756 pinned sampler stripping, schema rewriting and service-tier gating for `@ai-sdk/openai`. Three more rewrites it applies are unpinned: the removal of `prompt_cache_retention`, the reasoning-effort list on GPT-6 models, and `max_tokens` renamed to `max_completion_tokens` on reasoning models. Add a fixture for each, sourced to the pinned SDK. Source: the 4764, 4756 and 4761 lane report.

## Why

An SDK rewrite with no fixture changes the body silently on a version bump.

## Done when

Each rewrite has a case sourced to the pinned SDK, so a bump that changes it shows as a difference.

## Evidence

Filled at landing: what ran and where its output is.
