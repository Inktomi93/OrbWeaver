---
kind: tooling
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,2,2,1
area: inference
lane: wt/agent-a85ede1656c9f3c44
plan: typed-enforcers
---

# Every server-side stream reader cancels its request on a failing exit

## What

Extend `orb/no-unbounded-reply-read` to refuse a raw `getReader()` or a `releaseLock()` on a response or SDK stream in `packages/inference` and `packages/server` outside one shared reader helper whose every exit cancels the body and aborts the request. The fix lane for 5294 moves the two known sites (`language-model/stream.ts`, `http/sse.ts`) to `for await`; this keeps a third from appearing. The ip12 review found two readers that rely on the turn abort instead of cancelling their own request when `pull` throws: `sseFromNdjson` in `ollama-native.ts` and `reshapedStream` in `response-map.ts`. Both move to the shared helper here. Client code is already held by `react-web-api/no-leaked-*`.

## Why

A reader released without cancelling leaves a possibly billed request open that Stop cannot reach (inference read 8 P2-1).

## Done when

A planted raw reader with a release-only exit fails the rule, the rule runs at zero, and the shared helper's cancel-on-throw is pinned by a test.

## Evidence

Filled at landing: what ran and where its output is.
