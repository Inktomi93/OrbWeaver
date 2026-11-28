---
kind: work
status: doing
updated: 2026-11-28
priority: P3
area: infra
lane: wt/agent-a2e9109abb12a9da2
plan: unwired-code
---

# Track unhandled promise rejections in plugin guests

## What

Report an unhandled promise rejection inside a QuickJS plugin guest to the plugin's log ring, through `JS_SetHostPromiseRejectionTracker`, when the QuickJS binding exposes it.

## Why

The plugin-host float visibility work deferred this because quickjs-emscripten-core does not expose the tracker. A guest's rejected promise is invisible today.

## Done when

Owner ruling: patch the pinned QuickJS binding locally to expose JS_SetHostPromiseRejectionTracker (a pnpm patch the repo maintains, no upstream post); an unhandled rejection in a guest lands in the plugin's log ring, with an int test through a real plugin child.

## Evidence

Filled at landing: what ran and where its output is.

## Blocker

The real blocker is upstream. In quickjs-emscripten-core 0.32.0, `promiseRejectionHandler` is typed `TODO<...>`, which resolves to `never`, and the dist build has no rejection-tracker code. Recheck when a newer quickjs-emscripten release exposes it. The board grammar has no upstream blocker, so the item stays `blocked: owner` until then.
