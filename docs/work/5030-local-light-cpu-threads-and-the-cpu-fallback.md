---
kind: tooling
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,2,1,1,1
area: tests
lane: wt/agent-a3f063f5b368db437
plan: model-facts
---

# Local-light CPU threads and the CPU fallback can be reached by a test

## What

Give local-light a production seam for the device it runs on and for the cgroup CPU reads behind `localLightCpuThreads`, as host facts the env parse reads, so a test can boot a root that takes the CPU fallback or a capped CPU budget.

## Why

The out-of-process pass found both reachable only on real hardware, so the CPU budget and the fallback have no case.

## Done when

A kernel-harness case states the thread count from a capped budget and the fallback path, each proved red.

## Evidence

Filled at landing: what ran and where its output is.
