---
kind: tooling
status: open
updated: 2026-11-28
priority: P2
challenge: C
area: security
---

# The QuickJS sandbox engine is pinned exact with its re-proof suites named

## What

pnpm-workspace.yaml holds quickjs-emscripten-core and @jitl/quickjs-ng-wasmfile-release-sync on ^0.32.0, while packages/server/src/infra/plugin-host/README.md names the exact 0.32.0 build its memory and stack ceilings were measured on; every comparable dependency is pinned exact with a bump note.

## Why

A routine update can move the sandbox engine under measurements the plugin boundary relies on.

## Done when

Both are pinned exact in the catalog with a comment naming the suites a bump re-runs (worker-escape-containment, cpu-guard, the memory-bomb proof), and the lockfile is unchanged.

## Evidence

Filled at landing: what ran and where its output is.
