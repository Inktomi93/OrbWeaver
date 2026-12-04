---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,2
area: inference
plan: model-facts
---

# Wire capture is one server-wide switch, so debugging a route means everything or nothing

## What

Capture is threaded properly — a `WireCaptureSink` in the backend contract, capture points in `backends/v4/fetch.ts` and `http/turn-span.ts`, a spill directory and a ring the buddy trace joins by step — but it is enabled by a single `wireCaptureOn` boolean for the whole server (`entry/app.ts:243`, `entry/compose/services.ts:429`). Nothing scopes it to a connection or a route, so debugging one route means capturing every turn of every route, or capturing none. OpenRouter's `debug.echo_upstream_body` is already parsed with its api key stripped (`tests/inference/backends/v4/wire-capture-echo.test.ts`), and no other vendor ships an echo at all.

## Why

Capture is what we reach for when a route misbehaves, and a switch with two settings makes the cheap case expensive and the private case risky.

## Done when

Capture can be scoped to a connection or a route key for a bounded number of turns, with the spill naming which route produced it and the same secret scrubbing; the global switch still exists for a whole-server trace; and a case proves a scoped capture leaves another route's turns uncaptured.

## Evidence

Filled at landing: what ran and where its output is.
