---
kind: work
status: doing
updated: 2026-12-11
priority: P2
challenge: A
scores: 2,1,2,2,2
area: inference
lane: wt/agent-adb707ec80f020faf
plan: model-facts
---

# Inference task paths share one HTTP door: deadlines, classification, clamps and error wrapping

## What

Fold the task-path findings of `reports/sweep/2026-12-11-dup-shared-homes.md` and `reports/sweep/2026-12-11-dup-openai-compat.md` (plus the embed, local-light and image-generation items of the other sweep reports): rerank, image embed, image generation and tokenize get a request deadline; `fetchJson` classifies through the same path as SDK errors and records the vendor request id; rerank clamps with `safeTokenWindow`, image embed clamps its input; every task path wraps failures with `providerErrorOf`; one home each for the embed count refusal, clamp event, worker pool, usage schema and `authHeaders`/router headers; local-light logs its cuts, wraps its errors and fits vectors with `fitToDim`.

## Why

The sweep found each task path hand-rolling the same job with drift: a stuck endpoint hangs rerank and image paths with no deadline, router replies lose moderation and overflow classification, and local-light cuts text silently where hosted siblings log it.

## Done when

Each listed finding is fixed with a test red without it, or refused with path:line evidence in the lane report, and no task path keeps its own copy of a shared job.

## Evidence

Filled at landing: what ran and where its output is.
