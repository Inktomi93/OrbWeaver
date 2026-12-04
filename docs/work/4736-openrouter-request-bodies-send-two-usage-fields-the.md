---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# OpenRouter request bodies send two usage fields the vendor documents as deprecated

## What

Both inference packages send `usage.include` and `stream_options.include_usage` on OpenRouter, which <https://openrouter.ai/docs/use-cases/usage-accounting> documents as deprecated with no effect. Stop sending them in the rebuilt package and move the parity claim to expect their absence. Source: lane report `reports/lanes/2026-12-04-parity-expected-column.md`.

## Why

A body field that does nothing is noise in every captured request and a reason to doubt the rest.

## Done when

The rebuilt package's OpenRouter body omits both fields, usage is still reported on a streamed turn, and a parity claim sourced to the vendor doc asserts the omission.

## Evidence

Filled at landing: what ran and where its output is.
