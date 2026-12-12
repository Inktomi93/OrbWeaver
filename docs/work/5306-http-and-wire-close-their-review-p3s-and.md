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

# Http and wire close their review P3s and lockstep hazards

## What

Every P3 finding and lockstep hazard in `reports/code-reviewer/2026-12-11-inference-read-7-http-wire.md` beyond its torn-body P2: the misquoted `shape.ts` comment in `wire/cache-control.ts`, the untyped SSE line-limit refusal, the unsourced spend code, no check on the four-breakpoint limit, the copied transient regex, pinned jitter numbers, SDK versions in prose, three spellings of rate-limit units, the response cache keyed by literal api names, a test copying backoff constants; and suspicion S1, cause-chain walks with no cycle bound.

## Why

One more cache marker would refuse every Anthropic turn with no check going red, and the cycle walk can hang.

## Done when

Each finding in that report is fixed or ruled with a reason here, and a test or type holds the breakpoint ceiling.

## Evidence

Filled at landing: what ran and where its output is.
