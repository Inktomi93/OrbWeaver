---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,0,1,0,1
area: inference
plan: model-facts
---

# Paused NanoGPT models stay out of the model list

## What

Drop rows with `available: false` in the NanoGPT reader (`packages/inference/src/catalog/endpoint.ts:279`), which ignores the field today.

## Why

Live, `TEE/qwen3.6-27b` (`available: false`) answered 503 `tee_verification_unavailable` with `Retry-After: 30` after a long wait, so a user who picks a paused model waits and fails (`docs/law/nanogpt-api-surface.md`, <https://docs.nano-gpt.com/api-reference/endpoint/models>).

## Done when

A planted `available: false` row is absent from the listed models and an `available: true` row stays.

## Evidence

Filled at landing: what ran and where its output is.
