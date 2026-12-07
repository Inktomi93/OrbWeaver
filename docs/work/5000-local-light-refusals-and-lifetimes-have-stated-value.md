---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: A
scores: 2,2,2,2,1
area: inference
lane: wt/agent-a3f063f5b368db437
plan: model-facts
---

# Local-light refusals and lifetimes have stated-value cases

## What

Cover the local-light outcomes the audit found untested: CPU budget from cgroup reads; scheduled-cache batching and queue cap; text windows; ST head refusals; task refusals, MRL cut and rerank ordering; worker failure provenance round trip, shutdown, call cap and lost worker; model-cache rerank batching, tensor refusals, CPU fallback, single flight, eviction, head refetch and kernel shape; prefetch failure; and readiness wrapping. Use injected readers and stub caches where the module takes them, and the model-kernel harness for worker paths.

## Why

These paths run in a worker thread or under opt-in weight tests, so the suites never assert them; a wrong batch, window or refusal reaches stored vectors. Findings are in `reports/test-audit/2026-12-07/` report three.

## Done when

Each listed outcome has a case with a stated value through the module's production entry or the kernel harness, proved red against a planted break; worker-only paths name the harness case that owns them.

## Evidence

Filled at landing: what ran and where its output is.
