---
kind: work
status: doing
updated: 2026-11-28
priority: P2
challenge: A
area: plugins
lane: wt/agent-a5bc01e5bb64c794f
plan: unwired-code
---

# The plugin sandbox runs a current quickjs-ng built from our own wrapper fork

## What

The pinned @jitl/quickjs-ng-wasmfile-release-sync 0.32.0 (pnpm-workspace.yaml) ships quickjs-ng v0.12.1, while quickjs-ng is at v0.18.0 and quickjs-emscripten has not released since; the releases between fix use-after-free, integer overflow, out-of-bounds read and heap over-read bugs a hostile guest can reach. The same wrapper exports no promise rejection tracker (0076).

## Why

Plugin guests are attacker code, and an engine six releases behind carries memory-safety bugs fixed upstream; one rebuild also unblocks the rejection tracker.

## Done when

A wrapper fork of quickjs-emscripten 0.32.0 is built against quickjs-ng v0.18.0 with a JS_SetHostPromiseRejectionTracker export and callback, vendored through a pnpm override with its build recipe in the repo; the server broker and the client UI guest load it; the plugin-host pin suites (worker-escape-containment, cpu-guard, the memory-bomb proof) and the full plugin-host suites pass; the plugin-host README's runtime pin names the new build; 0076 lands on the same branch.

## Evidence

Filled at landing: what ran and where its output is.
