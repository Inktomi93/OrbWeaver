---
kind: work
status: doing
updated: 2026-11-28
priority: P3
area: infra
lane: wt/agent-a5bc01e5bb64c794f
plan: unwired-code
---

# Track unhandled promise rejections in plugin guests

## What

Report an unhandled promise rejection inside a QuickJS plugin guest to the plugin's log ring, through `JS_SetHostPromiseRejectionTracker`, when the QuickJS binding exposes it.

## Why

The plugin-host float visibility work deferred this because quickjs-emscripten-core does not expose the tracker. A guest's rejected promise is invisible today.

## Done when

The pinned QuickJS WASM (quickjs-emscripten 0.32.0) exports no promise rejection tracker and no callback import, so exposing it needs a forked C wrapper and a WASM rebuild vendored through a pnpm override, redone on each QuickJS bump; once that build exists, an unhandled rejection in a guest lands in the plugin's log ring, with an int test through a real plugin child.

## Evidence

Filled at landing: what ran and where its output is.

## Blocker

The real blocker is upstream. In quickjs-emscripten-core 0.32.0, `promiseRejectionHandler` is typed `TODO<...>`, which resolves to `never`, and the dist build has no rejection-tracker code. Recheck when a newer quickjs-emscripten release exposes it. The board grammar has no upstream blocker, so the item stays `blocked: owner` until then.
