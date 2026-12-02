---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,2,2,1
area: inference
lane: openai-cut
plan: buddy
---

# An OpenAI-compatible cut still reads as an unknown crash, not a truncation

## What

The truncation lane classified a mid-stream cut as `truncated` on the Anthropic and agent-sdk wires, where the cut was measured. On the OpenAI-compatible wire a cut still arrives with no finish reason, so it classifies `unknown` and the build ends `failed` — the same lie 4498 fixed, on the wire it was not measured on. The lane's report names it as residual and out of its scope.

## Why

The console tells the person their provider failed when it stopped mid-response, which sends them to check a connection that is fine. The fix exists and one wire is still without it, which is the state a later author will read as deliberate.

## Done when

A cut on the OpenAI-compatible wire is named `truncated` where the wire can tell, or the build says plainly that the response ended early and cannot be told from a failure where it cannot; a scripted stream that ends mid-response on that wire asserts the outcome.

## Evidence

Filled at landing: what ran and where its output is.
