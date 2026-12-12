---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# The openai-compat backend closes its review P3s and lockstep hazards

## What

Every P3 finding and lockstep hazard in `reports/code-reviewer/2026-12-11-inference-read-2-openai-compat.md` beyond its two secret leaks: `tokensOut` missing a cut first attempt's reasoning in `phrase-ban.ts`, the rerank shape defaulting an unknown server to vLLM's, reachability cached per base URL across credentials, the `Partial` `CAP_REASONS` record, the two-way delta check without a never sink, the image-embed route matched by name, the hand-copied SDK frame and item tables, the embed provider-option key spelling, and the hand lists in router frames and the Ollama native reader.

## Why

Each is a silent default, a name comparison or a hand copy of an SDK set that drifts on a bump.

## Done when

Each finding in that report is fixed or ruled with a reason here, with the type-level fixes making `tsc` refuse the drift.

## Evidence

Filled at landing: what ran and where its output is.
