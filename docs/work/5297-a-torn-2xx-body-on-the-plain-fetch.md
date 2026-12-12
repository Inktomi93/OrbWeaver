---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a85ede1656c9f3c44
plan: inference-flow
---

# A torn 2xx body on the plain fetch path ends as a final unknown with its status

## What

`packages/inference/src/backends/http/fetch-json.ts` lets a body that tears mid-read escape as a raw `TypeError` with no status, so a connection reset becomes retryable (Retry offered on a request the vendor may have billed) and key checks read unreachable. The SDK path's `cutOffReading` already maps it; move that mapping to one home for both paths. Source: `reports/code-reviewer/2026-12-11-inference-read-7-http-wire.md` P2-1.

## Why

`docs/law/ai-sdk-surface.md` Fetch row rules a torn 2xx a final `unknown` that keeps its status.

## Done when

A 200, 429 or 500 with a torn body becomes a final `ProviderError` with its status on both paths, proven red first.

## Evidence

Filled at landing: what ran and where its output is.
