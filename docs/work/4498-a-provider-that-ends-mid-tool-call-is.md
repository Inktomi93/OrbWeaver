---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,2,2,2
area: inference
lane: truncation
plan: buddy
---

# A provider that ends mid-tool-call is reported as provider-failed

## What

When a stream ends inside a tool call, the wire throws a `server` error (`packages/inference/src/backends/v4/stream.ts:485-499`), and the build ends `provider-failed`. Measured live on Sonnet 5.5: step 7 died mid-tool-call this way (run `workload_01m8tbjt…`, trace `sonnet-remeasure-736729`), the wire reporting a truncated call rather than a provider refusal. A truncated call is a recoverable transport condition, not a provider that refused the request.

## Why

The console says the provider failed when it simply stopped mid-call, so the person is told to check a connection that is fine and the build gives up on a step it could retry.

## Done when

A mid-tool-call cut keeps its own kind through the wire and the loop, is retried once if the budget allows and otherwise ends the build with a named truncation; a scripted stream that ends inside a tool call asserts the kind, not `provider-failed`.

## Evidence

Filled at landing: what ran and where its output is.
