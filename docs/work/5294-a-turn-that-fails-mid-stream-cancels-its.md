---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
lane: wt/agent-a85ede1656c9f3c44
plan: inference-flow
---

# A turn that fails mid-stream cancels its provider request

## What

`packages/inference/src/backends/language-model/stream.ts` releases the reader on a failing exit without cancelling it, and `turn.ts` then detaches the caller's signal, so the vendor request stays open, a later Stop reaches nothing, and a retry before the first delta dials a second request while the first is open. `packages/inference/src/backends/http/sse.ts` has the same shape. Source: `reports/code-reviewer/2026-12-11-inference-read-8-language-model-local-light.md` P2-1.

## Why

A malformed chunk or a throwing wire callback leaves an open, possibly billed request the user cannot stop.

## Done when

After a mid-stream error part the body is cancelled and the fetch signal aborted on every failing exit, proven through `runChatTurn` red first.

## Evidence

Filled at landing: what ran and where its output is.
